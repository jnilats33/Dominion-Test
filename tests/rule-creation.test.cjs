const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const identity = require('../role-identity.js');
const ruleTree = require('../rule-tree.js');

const html = fs.readFileSync('index.html', 'utf8');
const draft = {title: 'Synthetische Regel', desc: 'Test'};
function section(start, end) {
  const offset = html.indexOf(start);
  const limit = html.indexOf(end, offset);
  assert.ok(offset >= 0 && limit > offset);
  return html.slice(offset, limit);
}
const source = section('    function ruleCreationMode', '    function attachRuleDrag') +
  section('    function recordRuleChange', '    function ruleMovePlan') +
  section('    let mgmtDecisionPending', '    function openApplicationDialog') +
  section('    function applicationAuthor', '    function ruleUnreadEvents') +
  section('    function submitApplicationDialog', '    function reviseMgmtApplication') +
  section('    function canonicalRemoteValue', "    // Queue each collection's writes");

function fixture() {
  let id = 0;
  let remote = {
    permissions: {regeln: {visible: true, add: true, reviewRequired: false}},
    mgmt: {regeln: [{id: 'root', title: 'Altbestand', itemNumber: 'R-0010', createdBy: 'Master'}]},
    mgmtCounters: {regeln: 10}, mgmtApplications: [], rewardRules: {regeln: 3},
    rewardLedger: [], ruleHistory: [], activityFeed: []
  };
  const clean = value => JSON.parse(JSON.stringify(value));
  const attempts = [], toasts = [];
  let dialog, form;
  let loseReply = false, beforeCommit;
  const user = {};
  const ref = {
    async once() {const snapshot = clean(remote); return {val: () => snapshot};},
    transaction(change, callback, optimistic) {
      assert.equal(optimistic, false);
      if (beforeCommit) {beforeCommit(); beforeCommit = null;}
      const next = change(clean(remote));
      if (next !== undefined) remote = clean(next);
      attempts.push(next !== undefined);
      if (loseReply) {loseReply = false; return Promise.reject(Error('Lost server response'));}
      if (callback) {callback(null, next !== undefined); return;}
      return Promise.resolve({committed: next !== undefined});
    }
  };
  const sameRole = (a,b) => !!identity.normalizeRole(a) && identity.normalizeRole(a) === identity.normalizeRole(b);
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity}, DominionRuleTree: ruleTree,
    appState: clean(remote), currentRole: 'Daisy', testAuthRole: 'Daisy', testAuthUser: user,
    activeAuthApp: {auth: () => ({currentUser: user})}, firebaseDbRef: ref, discretionSessionEpoch: 0,
    firebaseRoomPathPending: 'fixture', DEVELOPMENT_TEST_ROOM: 'fixture',
    productionRoomLoaded: true, productionSyncConflict: false, isApplyingRemoteUpdate: false,
    calendarWritePending: false, recoveryPending: false, deadlineTransactionPending: false,
    taskCreationPending: false, taskClosurePending: false, redemptionPending: false,
    mgmtReadReceiptPending: false, developmentBalancePending: false, developmentImportPending: false,
    collapsedRuleIds: new Set(), pendingCollectionWrites: new Map(),
    crypto: {randomUUID: () => String(++id)}, sameKnownRole: sameRole,
    isRegularTestWriteEnvironment: () => true,
    hasPermission: (category, action) => ctx.currentRole === 'Master' || !!ctx.appState.permissions[category][action],
    sanitizeForFirebase: clean, rewardAmount: Number, storedRoleName: role => role,
    openRuleDialog(value) {dialog = value;}, openApplicationDialog() {},
    document: {getElementById() {return form;}},
    showToast: msg => toasts.push(msg), renderVerwaltung() {}, refreshAllUI() {},
    closeApplicationDialog() {}, persistState() {remote.mgmtApplications = clean(ctx.appState.mgmtApplications);},
    applicationImageDraft: null, console: {warn() {}}
  });
  vm.runInContext(source,ctx);
  function sync() {
    ctx.appState = clean(remote);
    ctx.lastRemoteState = clean(remote);
    ctx.lastRemoteRawState = clean(remote);
  }
  sync();
  return {ctx, sync, attempts, toasts, state: () => remote, dialog: () => dialog,
    loseReply: () => {loseReply = true;}, intervene: action => {beforeCommit = action;},
    form: mode => {form = {dataset: {id: remote.mgmtApplications[0].id, mode}, querySelector: () => ({value: 'Nachgebessert'})};}};
}

test('role 2 keeps its rule, number, history and one award when a server reply is lost', async () => {
  const kit = fixture();
  const original = {...kit.state().mgmt.regeln[0]};
  kit.ctx.addRuleChild(null);
  assert.equal(kit.dialog().heading, 'Hauptregel anlegen');
  kit.loseReply();
  await assert.rejects(kit.dialog().submit(draft), /Lost server response/);
  const saved = structuredClone(kit.state());
  assert.equal(saved.mgmt.regeln[1].itemNumber, 'R-0011');
  assert.equal(saved.mgmt.regeln[1].createdBy, 'Daisy');
  assert.deepEqual(saved.mgmt.regeln[0], original);
  assert.equal(saved.ruleHistory.length, 1);
  assert.equal(saved.activityFeed.length, 1);
  assert.deepEqual(saved.rewardLedger.map(x => [x.id,x.amount]), [['item:mgmt-1',3]]);
  await assert.rejects(kit.dialog().submit({...draft, title: 'Abweichend'}), /andere Daten/);
  assert.equal(await kit.dialog().submit(draft), true);
  assert.deepEqual(kit.state(), saved);
  assert.match(kit.toasts.at(-1), /^Regel gespeichert/);
});

test('review settings and inherited branch locks create acknowledged, unpaid requests', async () => {
  for (const kind of ['configured', 'branch']) {
    const kit = fixture();
    const room = kit.state();
    room.permissions.regeln.reviewRequired = kind === 'configured';
    if (kind === 'branch') {
      room.mgmt.regeln[0].branchLocked = true;
      room.mgmt.regeln.push({id:'child', parentId:'root', itemNumber:'R-0011', createdBy:'Master'});
    }
    kit.sync();
    kit.ctx.addRuleChild(kind === 'branch' ? {id:'child'} : null);
    assert.match(kit.dialog().heading, /beantragen$/);
    const count = room.mgmt.regeln.length;
    kit.loseReply();
    await assert.rejects(kit.dialog().submit(draft), /Lost server response/);
    const saved = structuredClone(kit.state());
    assert.equal(await kit.dialog().submit(draft), true);
    assert.deepEqual(kit.state(), saved);
    assert.equal(saved.mgmt.regeln.length, count);
    assert.equal(saved.rewardLedger.length, 0);
    assert.equal(saved.mgmtApplications.length, 1);
    const [request] = saved.mgmtApplications;
    assert.equal(request.item.createdBy, 'Daisy');
    assert.equal(request.submittedBy, 'Daisy');
    assert.equal(request.status, 'pending');
    assert.equal(request.history[0].action, 'submitted');
    assert.match(kit.toasts.at(-1), /Regelantrag zur Prüfung/);
  }
});

test('a single rule lock preserves the parent while permission changes and stale sessions fail closed', async () => {
  const kit = fixture();
  kit.state().mgmt.regeln[0].masterLocked = true;
  kit.sync();
  const original = {...kit.state().mgmt.regeln[0]};
  kit.ctx.addRuleChild(original);
  assert.equal(kit.dialog().heading, 'Unterregel anlegen');
  kit.intervene(() => {kit.state().permissions.regeln.add = false;});
  await assert.rejects(kit.dialog().submit(draft), /Berechtigung, Sperre oder Prüfungspflicht/);
  assert.deepEqual(kit.state().mgmt.regeln, [original]);
  assert.equal(kit.state().rewardLedger.length, 0);
  kit.state().permissions.regeln.add = true;
  kit.ctx.discretionSessionEpoch++;
  assert.equal(await kit.dialog().submit(draft), false);
  assert.equal(kit.attempts.length, 1);
  kit.sync();
  kit.ctx.addRuleChild(original);
  assert.equal(await kit.dialog().submit(draft), true);
  assert.deepEqual(kit.state().mgmt.regeln[0], original);
  assert.equal(kit.state().mgmt.regeln[1].parentId, original.id);
});

test('server review changes while the form is open require a fresh decision', async () => {
  const kit = fixture();
  kit.ctx.addRuleChild(null);
  kit.intervene(() => {kit.state().permissions.regeln.reviewRequired = true;});
  await assert.rejects(kit.dialog().submit(draft), /Prüfungspflicht hat sich geändert/);
  assert.equal(kit.state().mgmt.regeln.length, 1);
  assert.equal(kit.state().mgmtApplications.length, 0);
  assert.equal(kit.state().mgmtCounters.regeln, 10);
  kit.sync();
  kit.ctx.addRuleChild(null);
  assert.equal(await kit.dialog().submit(draft), true);
  assert.equal(kit.state().mgmtApplications.length, 1);
  assert.equal(kit.state().rewardLedger.length, 0);
});

test('parallel distinct creation keeps both identities and allocates from the latest counter', async () => {
  const kit = fixture();
  kit.ctx.addRuleChild(null);
  kit.intervene(() => {
    const room = kit.state();
    room.mgmt.regeln.push({id:'other', itemNumber:'R-0011', createdBy:'Daisy'});
    room.mgmtCounters.regeln = 11;
    room.rewardLedger.push({id:'item:other', amount:3});
  });
  assert.equal(await kit.dialog().submit(draft), true);
  assert.deepEqual(kit.state().mgmt.regeln.map(x => x.itemNumber), ['R-0010','R-0011','R-0012']);
  assert.deepEqual(kit.state().rewardLedger.map(x => x.id), ['item:other','item:mgmt-1']);
});

test('rule revision and rejection stay unpaid, then approval books exactly once for the original author', async () => {
  for (const decision of ['revision', 'rejected']) {
    const kit = fixture();
    kit.state().permissions.regeln.reviewRequired = true;
    kit.sync();
    kit.ctx.addRuleChild(null);
    await kit.dialog().submit(draft);
    const id = kit.state().mgmtApplications[0].id;
    const changeRole = role => {kit.ctx.currentRole = kit.ctx.testAuthRole = role; kit.sync();};
    changeRole('Master');
    kit.ctx.window.applicationDecisionConfirmed = {id, decision, comment:'Test'};
    await kit.ctx.decideMgmtApplication(id, decision);
    assert.equal(kit.state().mgmtApplications[0].status, decision);
    assert.equal(kit.state().rewardLedger.length, 0);
    if (decision === 'rejected') {
      kit.sync();
      await kit.ctx.decideMgmtApplication(id, 'approved');
      assert.equal(kit.state().mgmt.regeln.length, 1);
      continue;
    }
    changeRole('Daisy');
    kit.form('revision');
    kit.ctx.submitApplicationDialog();
    assert.equal(kit.state().mgmtApplications[0].status, 'pending');
    assert.equal(kit.state().mgmtApplications[0].item.title, 'Nachgebessert');
    assert.equal(kit.state().mgmtApplications[0].item.createdBy, 'Daisy');
    assert.equal(kit.state().rewardLedger.length, 0);
    changeRole('Master');
    await Promise.all([kit.ctx.decideMgmtApplication(id,'approved'),kit.ctx.decideMgmtApplication(id,'approved')]);
    kit.sync();
    await kit.ctx.decideMgmtApplication(id,'approved');
    const room = kit.state();
    assert.equal(room.mgmtApplications[0].status, 'approved');
    assert.equal(room.mgmt.regeln.length, 2);
    assert.equal(room.mgmt.regeln[1].createdBy, 'Daisy');
    assert.deepEqual(room.mgmtApplications[0].history.map(x => x.action), ['submitted','revision','resubmitted','approved']);
    assert.deepEqual(room.rewardLedger.map(x => [x.id,x.amount]), [['item:mgmt-1',3]]);
    assert.equal(room.ruleHistory.length, 1);
    assert.equal(room.activityFeed.length, 0);
  }
});

test('a concurrent approval already committed on another client cannot book twice', async () => {
  const kit = fixture();
  kit.state().permissions.regeln.reviewRequired = true;
  kit.sync();
  kit.ctx.addRuleChild(null);
  await kit.dialog().submit(draft);
  kit.ctx.currentRole = kit.ctx.testAuthRole = 'Master';
  kit.sync();
  const id = kit.state().mgmtApplications[0].id;
  kit.intervene(() => {
    const room = kit.state();
    const [request] = room.mgmtApplications;
    request.status = 'approved';
    room.mgmt.regeln.push({...request.item});
    room.rewardLedger.push({id:'item:' + request.item.id, amount:3});
  });
  await kit.ctx.decideMgmtApplication(id, 'approved');
  assert.match(kit.toasts.at(-1), /Serverstand hat sich geändert/);
  assert.equal(kit.state().mgmt.regeln.length, 2);
  assert.equal(kit.state().rewardLedger.length, 1);
  assert.equal(kit.attempts.at(-1), false);
});
