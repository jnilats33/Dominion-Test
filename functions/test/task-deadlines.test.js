'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PROJECT, TEST_DATABASE_URL, applyTaskDeadlines, runTestTaskDeadlines } = require('../task-deadlines');
const startUtc = '2026-12-10T09:00:00Z';
const now = Date.parse('2026-12-10T10:00:00Z');
const options = { start: Date.parse(startUtc), now, deadlineTime: Date.parse,
  isRoleTwo: role => ['Daisy', 'role2'].includes(role), actorRole: 'Master' };
const task = overrides => ({ id: 'synthetic', itemNumber: 'A-0001', taskV26: true, cycle: 0,
  title: 'Synthetic task', status: 'open', assignee: 'Daisy', taskKind: 'reward',
  deadline: '2026-12-10T09:59:00Z', minusPoints: 5, plusPoints: 9, ...overrides });
const room = (tasks = [task()], rewardLedger = []) => ({ mgmt: { aufgaben: tasks }, rewardLedger,
  mgmtCounters: { aufgaben: 1 }, activityFeed: [], chatV2: { keep: true } });
const apply = (current, at = now) => applyTaskDeadlines(current, { ...options, now: at });

test('only due, open point-bearing tasks for role 2 are candidates', () => {
  for (const assignee of ['role1', 'role2', 'Master', 'Daisy', 'invalid', undefined]) {
    for (const taskKind of ['personal', 'reward']) {
      for (const status of ['open', 'overdue', 'review', 'done', 'rejected']) {
        assert.equal(Boolean(apply(room([task({ assignee, taskKind, status })]))),
          ['role2', 'Daisy'].includes(assignee) && taskKind === 'reward' && status === 'open');
      }
    }
  }
  for (const override of [{ deadline: new Date(now).toISOString() }, { deadline: 'invalid' },
    { deadline: '2026-12-10T08:59:00Z' }, { taskV26: undefined }, { done: true },
    { closedAt: now - 1000 }, { cycle: -1 }, { cycle: 1.5 }])
    assert.equal(apply(room([task(override)])), undefined);
  assert.equal(apply(room([task(), task()])), undefined);
});

test('status, history and ledger change together and unrelated entries remain intact', () => {
  const prior = { id: 'other', amount: 40 };
  const initial = room([task()], [prior]);
  const unchanged = structuredClone(initial);
  const next = apply(initial);
  assert.deepEqual(initial, unchanged);
  assert.equal(next.mgmt.aufgaben[0].status, 'overdue');
  assert.deepEqual(next.mgmt.aufgaben[0].history, [{ event: 'Frist überschritten', at: now }]);
  assert.deepEqual(next.rewardLedger, [prior, { id: 'task:synthetic:late:0', amount: -5,
    description: 'Frist überschritten: Synthetic task', timestamp: now, actorRole: 'Master' }]);
  assert.deepEqual(next.chatV2, initial.chatV2);
  assert.equal(apply(next, now + 60000), undefined);
  assert.equal(apply(room([task({ minusPoints: 0 })])).rewardLedger.length, 0);
  assert.equal(apply({ ...room(), rewardLedger: { 8: prior } }).rewardLedger[9].amount, -5);
});

test('same-cycle ledger rows, deletion markers and history prevent historical rebilling', () => {
  const key = 'task:synthetic:late:0';
  assert.equal(apply(room([task({ cycle: '01' })], [{ id: 'task:synthetic:late:01', amount: -5 }])), undefined);
  for (const initial of [room([task()], [{ id: key, amount: -5 }]), { ...room(), deletedRewardKeys: [key] },
    room([task({ history: [{ event: 'Frist überschritten', at: now - 1000 }] })])])
    assert.equal(apply(initial), undefined);
  assert.equal(apply({ ...room([]), taskTrash: { synthetic: { task: task() } } }), undefined);
});

function simulatedRtdb(initial) {
  let value = initial;
  let revision = 0;
  let fail = false;
  const snapshot = data => ({ val: () => structuredClone(data), exists: () => data != null });
  return {
    current: () => value,
    replace: data => { value = data; revision++; },
    failNext: () => { fail = true; },
    child(path) {
      assert.equal(path, 'mgmt/aufgaben');
      return { get: async () => snapshot(value.mgmt.aufgaben) };
    },
    async transaction(update, callback, localEvents) {
      assert.equal(localEvents, false);
      assert.equal(update(null), null);
      for (;;) {
        const version = revision;
        const next = update(value);
        await Promise.resolve();
        if (version !== revision) continue;
        if (fail) { fail = false; throw Error('simulated RTDB failure'); }
        if (next === undefined) return { committed: false, snapshot: snapshot(value) };
        value = next;
        revision++;
        return { committed: true, snapshot: snapshot(value) };
      }
    }
  };
}
const invoke = (ref, extra = {}) => runTestTaskDeadlines({ ...options, project: TEST_PROJECT,
  configuredStart: startUtc, openRoom: url => {
    assert.equal(url, TEST_DATABASE_URL);
    return ref;
  }, ...extra });

test('project and cutover checks reject execution before a database is opened', async () => {
  for (const extra of [{ project: 'wrong' }, { project: undefined }, { configuredStart: undefined },
    { configuredStart: '2026-12-10T11:00:00Z' }, { configuredStart: '2026-12-10T09:00:00' }]) {
    const result = await invoke(null, { ...extra, openRoom: () => assert.fail('database opened') });
    assert.equal(result.enabled, false);
  }
});

test('concurrent schedulers and a later replay produce one ledger entry', async () => {
  const ref = simulatedRtdb(room());
  const results = await Promise.all([invoke(ref), invoke(ref)]);
  assert.equal(results.filter(result => result.committed).length, 1);
  assert.equal(ref.current().rewardLedger.length, 1);
  assert.equal((await invoke(ref, { now: now + 60000 })).committed, false);
});

test('an aborted attempt can be retried without a partial booking', async () => {
  const initial = room();
  const ref = simulatedRtdb(initial);
  ref.failNext();
  await assert.rejects(invoke(ref), /simulated RTDB failure/);
  assert.deepEqual(ref.current(), initial);
  assert.equal((await invoke(ref, { now: now + 60000 })).committed, true);
});

test('the transaction rechecks deadline, cycle, status and presence after a concurrent client write', async () => {
  for (const after of [[task({ deadline: '2026-12-10T11:00:00Z', cycle: 1 })],
    [task({ status: 'done' })], [task({ status: 'review' })], [task({ status: 'rejected' })], []]) {
    const ref = simulatedRtdb(room());
    const job = invoke(ref);
    await Promise.resolve();
    ref.replace(room(after));
    assert.equal((await job).committed, false);
    assert.deepEqual(ref.current().rewardLedger, []);
  }
});

function lifecycle(initial) {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const identity = require('../../role-identity.js');
  const source = fs.readFileSync(require('node:path').join(__dirname, '../../index.html'), 'utf8');
  let state = initial;
  const ref = {
    once: async () => ({ val: () => state }),
    transaction(update, complete) {
      const next = update(state);
      if (next !== undefined) state = next;
      complete(null, next !== undefined);
    }
  };
  const ctx = vm.createContext({
    window: { DominionRoleIdentity: identity },
    sameKnownRole: (a, b) => identity.normalizeRole(a) !== null && identity.normalizeRole(a) === identity.normalizeRole(b),
    currentRole: 'Master', testAuthRole: 'Master', testAuthUser: {}, taskClosurePending: false,
    productionRoomLoaded: true, productionSyncConflict: false, isApplyingRemoteUpdate: false,
    recoveryPending: false, taskCreationPending: false, mgmtDecisionPending: false,
    pendingCollectionWrites: new Map(), firebaseDbRef: ref,
    firebaseRoomPathPending: 'isolated', DEVELOPMENT_TEST_ROOM: 'isolated',
    location: { hostname: 'jnilats33.github.io', pathname: '/Dominion-Test/' },
    roleWriteBusy: () => false, isRegularTestWriteEnvironment: () => true,
    discretionEnabled: () => false, confirm: () => true, showToast: () => {},
    sameRemoteValue: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    sanitizeForFirebase: value => structuredClone(value),
    taskStatus: value => value.status, getTaskAssigneeRole: value => value.assignee,
    storedRoleName: () => 'Synthetic', rewardAmount: value => Number(value),
    Date: class extends Date { static now() { return now; } }
  });
  vm.runInContext(source.slice(source.indexOf('async function closeTaskAtomically('),
    source.indexOf('function toggleTaskMasterLock(')), ctx);
  const refresh = () => { ctx.lastRemoteState = ctx.lastRemoteRawState = ctx.appState = state; };
  return {
    state: () => state,
    close: async (decision, deadline) => { refresh(); return ctx.closeTaskAtomically('synthetic', decision, '', deadline); },
    restore: async () => { refresh(); await ctx.restoreWithdrawnTask('synthetic'); }
  };
}

test('existing completion, correction, withdrawal and restore preserve the ledger contract', async () => {
  const path = lifecycle(apply(room()));
  assert.equal(await path.close('done'), true);
  assert.equal(await path.close('done'), true);
  assert.deepEqual(Array.from(path.state().rewardLedger, row => row.amount), [-5, 9]);
  assert.equal(await path.close('rejected'), true);
  assert.deepEqual(Array.from(path.state().rewardLedger, row => row.amount), [-5]);
  assert.equal(await path.close('withdraw'), true);
  assert.equal(path.state().rewardLedger.length, 0);
  assert.equal(path.state().mgmt.aufgaben.length, 0);
  await path.restore();
  assert.equal(path.state().mgmt.aufgaben[0].status, 'rejected');
  assert.deepEqual(Array.from(path.state().rewardLedger, row => row.amount), [-5]);
  assert.equal(apply(path.state(), now + 60000), undefined);
});

test('extension creates one more cycle and preserves the earlier penalty across restoration', async () => {
  const path = lifecycle(apply(room()));
  const later = '2026-12-10T11:00:00Z';
  assert.equal(await path.close('extend', later), true);
  assert.equal(await path.close('withdraw'), true);
  await path.restore();
  assert.equal(path.state().mgmt.aufgaben[0].cycle, 1);
  assert.equal(apply(path.state(), Date.parse(later)), undefined);
  const next = apply(path.state(), Date.parse(later) + 60000);
  assert.deepEqual(Array.from(next.rewardLedger, row => row.id), ['task:synthetic:late:0', 'task:synthetic:late:1']);
  assert.equal(apply(next, Date.parse(later) + 120000), undefined);
});
