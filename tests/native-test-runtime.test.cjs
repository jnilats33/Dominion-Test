const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const identity = require('../role-identity.js');

const source = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const room = 'isolated-test-room';

function load(ctx, first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  assert.ok(start >= 0 && end > start, first);
  vm.runInContext(source.slice(start, end), ctx);
}

function harness(url = 'https://localhost/') {
  const user = {};
  const ref = {room: 'rooms/' + room};
  const auth = {currentUser: user};
  const app = {
    options: {projectId: 'test-project', databaseURL: 'test-database'},
    auth: () => auth,
    database: () => ({ref: roomPath => ({isEqual: other => roomPath === ref.room && other === ref})})
  };
  const packageInfo = {packageName: 'app.dominion.mobile.test', versionCode: 22203};
  const bridge = {
    isNativePlatform: () => true, getPlatform: () => 'android',
    isPluginAvailable: name => name === 'DominionUpdate',
    Plugins: {DominionUpdate: {getVersion: async () => packageInfo}}
  };
  const ctx = vm.createContext({
    window: {Capacitor: bridge, DominionRoleIdentity: identity},
    nativeAppCheckIsCurrent: () => vm.runInContext('nativeTestRuntime.isVerified()', ctx),
    location: new URL(url),
    currentRole: 'role1', testAuthRole: 'Master', testAuthUser: user,
    activeAuthApp: app, roleApps: new Map([['Master', app]]), verifiedSessions: new Map([[app, user]]),
    DEVELOPMENT_TEST_ROOM: room, DEFAULT_FB_URL: 'test-database', FIREBASE_WEB_CONFIG: {projectId: 'test-project'},
    firebaseRoomPathPending: room, firebaseDbRef: ref
  });
  load(ctx, 'const nativeTestRuntime = ', 'function roleWriteBusy(');
  load(ctx, 'function sameKnownRole(', 'function getTaskAssigneeRole(');
  return {ctx, app, auth, bridge, packageInfo, ref, init: () => vm.runInContext('nativeTestRuntime.initialize()', ctx)};
}

test('native TEST origin requires the Android bridge and verified TEST package', async () => {
  const accepted = harness('https://localhost/index.html');
  assert.equal(accepted.ctx.isRegularTestWriteEnvironment(), false);
  await accepted.init();
  assert.equal(accepted.ctx.isRegularTestWriteEnvironment(), true);
  for (const url of [
    'http://localhost/', 'capacitor://localhost/', 'https://localhost:9000/',
    'https://localhost/alternate.html', 'https://localhost.example/', 'https://jnilats33.github.io/PROD/'
  ]) {
    const h = harness(url);
    await h.init();
    assert.equal(h.ctx.isRegularTestWriteEnvironment(), false, url);
  }
  for (const mutate of [
    h => {h.packageInfo.packageName = 'app.dominion.mobile';},
    h => {h.packageInfo.versionCode = 0;},
    h => {h.bridge.getPlatform = () => 'ios';},
    h => {h.bridge.isPluginAvailable = () => false;},
    h => {h.bridge.Plugins.DominionUpdate.getVersion = async () => {throw Error('Bridge unavailable');};},
    h => {h.ctx.window.Capacitor = undefined; h.ctx.window.DominionNativePush = {};}
  ]) {
    const h = harness();
    mutate(h);
    await h.init();
    assert.equal(h.ctx.isRegularTestWriteEnvironment(), false);
  }
  accepted.ctx.location = new URL('https://localhost:9000/');
  assert.equal(accepted.ctx.isRegularTestWriteEnvironment(), false);
});

test('native TEST writes require the authenticated role app, user and database reference', async () => {
  for (const mutate of [
    ({ctx}) => {ctx.testAuthUser = null;},
    ({ctx}) => {ctx.testAuthRole = 'role2';},
    ({ctx}) => {ctx.currentRole = ctx.testAuthRole = 'both';},
    ({ctx}) => {ctx.verifiedSessions.clear();},
    ({ctx}) => {ctx.activeAuthApp = {...ctx.activeAuthApp};},
    ({ctx}) => {ctx.roleApps.clear();},
    ({auth}) => {auth.currentUser = {};},
    ({app}) => {app.options.projectId = 'other-project';},
    ({app}) => {app.options.databaseURL = 'other-database';},
    ({ctx}) => {ctx.firebaseRoomPathPending = 'other-room';},
    ({ctx, ref}) => {ctx.firebaseDbRef = {...ref};},
    ({ctx}) => {ctx.firebaseDbRef = null;}
  ]) {
    const h = harness();
    await h.init();
    assert.equal(h.ctx.isRegularTestWriteEnvironment(), true);
    mutate(h);
    assert.equal(h.ctx.isRegularTestWriteEnvironment(), false);
  }
});

test('GitHub Pages TEST remains available without the native bridge', async () => {
  const h = harness('https://jnilats33.github.io/Dominion-Test/');
  delete h.ctx.window.Capacitor;
  await h.init();
  assert.equal(h.ctx.isTestWebOrigin(), true);
  assert.equal(h.ctx.nativeTestSessionApp(), null);
  assert.equal(h.ctx.isRegularTestWriteEnvironment(), true);
});

test('room listeners only attach to the isolated TEST room after runtime and role verification', async () => {
  for (const url of ['https://localhost/', 'https://jnilats33.github.io/Dominion-Test/']) {
    const h = harness(url);
    const attached = [];
    let detached = 0;
    const {ctx} = h;
    Object.assign(ctx, {
      testAuthRole: ctx.currentRole, firebaseDbRef: null,
      detachRoleSync: () => detached++, attachFirebaseListener: path => attached.push(path), startPresence() {}
    });
    load(ctx, 'function updateAuthenticatedFirebaseSync(', 'function attachFirebaseListener(');
    await h.init();
    ctx.updateAuthenticatedFirebaseSync();
    assert.deepEqual(attached, [room]);
    ctx.firebaseRoomPathPending = 'wrong-room';
    ctx.updateAuthenticatedFirebaseSync();
    ctx.firebaseRoomPathPending = room;
    ctx.testAuthRole = 'role2';
    ctx.updateAuthenticatedFirebaseSync();
    assert.deepEqual(attached, [room]);
    assert.equal(detached, 2);
  }
});

test('calendar write preflight accepts native TEST and preserves sync locks', async () => {
  const h = harness();
  await h.init();
  const {ctx} = h;
  let allowed = 0;
  Object.assign(ctx, {
    testAuthRole: ctx.currentRole,
    ruleMovePending: false, calendarWritePending: false, productionRoomLoaded: true,
    productionSyncConflict: false, isApplyingRemoteUpdate: false, recoveryPending: false,
    taskClosurePending: false, taskCreationPending: false, deadlineTransactionPending: false,
    mgmtDecisionPending: false, pendingCollectionWrites: new Set(), calendarConflictMessage() {},
    storedRoleName() { allowed++; throw Error('Stop before transaction'); }
  });
  load(ctx, 'async function commitCalendar(', 'async function addCalendarEvent(');
  await assert.rejects(ctx.commitCalendar({}, null, false), /Stop before transaction/);
  for (const lock of ['productionSyncConflict','recoveryPending','taskClosurePending','isApplyingRemoteUpdate']) {
    ctx[lock] = true;
    assert.equal(await ctx.commitCalendar({}, null, false), false);
    ctx[lock] = false;
  }
  assert.equal(allowed, 1);
});

test('native TEST does not open development or repair guards', async () => {
  const h = harness();
  await h.init();
  const {ctx} = h;
  Object.assign(ctx, {productionRoomLoaded: true, productionSyncConflict: false,
    taskClosurePending: false, discretionEnabled: () => false, showToast() {}, roleWriteBusy: () => false});
  load(ctx, 'function developmentToolsAllowed(', 'function renderDevelopmentPanel(');
  load(ctx, 'function penaltyNumberRepairAllowed(', 'async function inspectPenaltyNumbers(');
  load(ctx, 'async function restoreWithdrawnTask(', 'function toggleTaskMasterLock(');
  assert.equal(ctx.isRegularTestWriteEnvironment(), true);
  assert.equal(ctx.developmentToolsAllowed(), false);
  assert.equal(ctx.penaltyNumberRepairAllowed(), false);
  await ctx.restoreWithdrawnTask('test');
  assert.equal(ctx.taskClosurePending, false);
});
