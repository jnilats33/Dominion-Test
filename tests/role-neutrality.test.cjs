const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const identity = require('../role-identity.js');

const source = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

function loadFunctions(context, first, next) {
  const start = source.indexOf('function ' + first + '(');
  const end = source.indexOf('function ' + next + '(', start + 1);
  assert.ok(start >= 0 && end > start, first);
  vm.runInContext(source.slice(start, end), context);
}

test('calendar navigation normalizes aliases and jumps only to the matching date, role and kind', () => {
  const opened = [];
  const entries = [
    ['wrong kind', 'Daisy', 'event', '2027-01-01'],
    ['wrong role', 'Master', 'task', '2027-01-01'],
    ['wrong date', 'Daisy', 'task', '2027-01-02'],
    ['match', 'Daisy', 'task', '2027-01-01']
  ].map(([label, calRole, calEntry, date]) => {
    const details = {};
    return {
      label, details, dataset: {calRole, calEntry, calStart: date, calEnd: date},
      closest: () => details,
      scrollIntoView: () => opened.push(label)
    };
  });
  let renders = 0, syncs = 0;
  const date = {};
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity},
    calViewMonth: 11, calViewYear: 2026, calFilterRole: 'all', planningView: 'day',
    renderKalender: () => renders++, syncPlanningUI: () => syncs++,
    document: {getElementById: id => id === 'cal-date' ? date : {querySelectorAll: () => entries}}
  });
  loadFunctions(ctx, 'sameKnownRole', 'calendarClassificationIcon');
  ctx.changeCalendarMonth(1);
  assert.deepEqual([ctx.calViewMonth, ctx.calViewYear], [0, 2027]);
  ctx.changeCalendarMonth(-1);
  assert.deepEqual([ctx.calViewMonth, ctx.calViewYear], [11, 2026]);
  ctx.setCalendarFilter('Master');
  assert.equal(ctx.calFilterRole, 'role1');
  ctx.setCalendarFilter('both');
  assert.equal(ctx.calFilterRole, 'role1');
  ctx.selectCalendarDate('2027-01-01');
  assert.equal(date.value, ctx.calSelectedDate);
  ctx.jumpCalendarList(date.value, 'unknown', 'task');
  assert.equal(ctx.planningView, 'day');
  ctx.jumpCalendarList(date.value, 'role2', 'task');
  assert.equal(ctx.calFilterRole, 'role2');
  assert.equal(ctx.calSelectedDate, null);
  assert.equal(ctx.planningView, 'overview');
  assert.deepEqual(opened, ['match']);
  assert.equal(entries[3].details.open, true);
  ctx.setCalendarFilter('all');
  ctx.jumpCalendarList(date.value, 'Daisy', 'task');
  assert.equal(ctx.calFilterRole, 'all');
  assert.deepEqual(opened, ['match', 'match']);
  assert.equal(renders, 7);
  assert.equal(syncs, 2);
});

test('calendar day headings show configured names as escaped text in both modes', () => {
  let discreet = false;
  const element = {querySelectorAll: () => []};
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity},
    calSelectedDate: '2027-01-01', calFilterRole: 'all',
    appState: {basics: {
      masterName: 'Alpha & Beta', daisyName: '<b>Custom</b>',
      neutralMasterName: '"Neutral 1"', neutralDaisyName: '<i>Neutral 2</i>'
    }},
    document: {getElementById: () => element}, discretionEnabled: () => discreet
  });
  const namesStart = source.indexOf('function getDisplayName(');
  const namesEnd = source.indexOf('\n    // Quick role toggles', namesStart);
  assert.ok(namesStart >= 0 && namesEnd > namesStart);
  vm.runInContext(source.slice(namesStart, namesEnd), ctx);
  loadFunctions(ctx, 'sameKnownRole', 'getTaskAssigneeRole');
  loadFunctions(ctx, 'escapeHtml', 'formatDateDE');
  loadFunctions(ctx, 'renderPlanningDay', 'taskVisibleForDirectAccess');
  ctx.renderPlanningDay([], [], '2027-01-01');
  assert.match(element.innerHTML, /Alpha &amp; Beta/);
  assert.match(element.innerHTML, /&lt;b&gt;Custom&lt;\/b&gt;/);
  assert.doesNotMatch(element.innerHTML, /<b>Custom<\/b>/);
  discreet = true;
  ctx.renderPlanningDay([], [], '2027-01-01');
  assert.match(element.innerHTML, /&quot;Neutral 1&quot;/);
  assert.match(element.innerHTML, /&lt;i&gt;Neutral 2&lt;\/i&gt;/);
  assert.doesNotMatch(element.innerHTML, /Alpha|Custom|<i>Neutral/);
});

test('shopping cleanup enforces ownership, locks, known roles and discretion together', () => {
  const entries = [
    {id: 'own', createdBy: 'Daisy', discreet: false, done: true},
    {id: 'other', createdBy: 'role1', discreet: false, done: true},
    {id: 'locked', createdBy: 'role2', discreet: false, done: true, masterLocked: true},
    {id: 'private', createdBy: 'role2', discreet: true, done: true}
  ];
  let saves = 0;
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity}, discretionEnabled: () => true,
    currentRole: 'role2',
    appState: {einkauf: entries.slice(), permissions: {einkauf: {visible: true, deleteOwn: true, deleteOthers: false}}},
    persistState: () => saves++, refreshAllUI() {}, logActivity() {}, showToast() {}
  });
  loadFunctions(ctx, 'sameKnownRole', 'getTaskAssigneeRole');
  loadFunctions(ctx, 'canChangeEntry', 'hasPermission');
  loadFunctions(ctx, 'shoppingItemVisible', 'renderEinkauf');
  loadFunctions(ctx, 'clearCompletedShopping', 'renderStrafbuch');
  for (const role of ['role2', 'Daisy', 'unknown', 'all', 'both']) {
    ctx.currentRole = role;
    ctx.clearCompletedShopping();
    assert.equal(saves, 0);
    assert.equal(ctx.appState.einkauf.length, 4);
  }
  ctx.currentRole = 'role1';
  ctx.clearCompletedShopping();
  assert.equal(saves, 0);
  ctx.appState.einkauf = [entries[0], entries[3]];
  ctx.currentRole = 'role2';
  ctx.clearCompletedShopping();
  assert.equal(saves, 1);
  assert.equal(ctx.appState.einkauf.length, 1);
  assert.equal(ctx.appState.einkauf[0], entries[3]);
});

test('redemption eligibility preserves signed balances and role boundaries', () => {
  let visible = true, balance = 10;
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity},
    hasPermission: () => visible,
    rewardBalance: () => balance
  });
  loadFunctions(ctx, 'sameKnownRole', 'getTaskAssigneeRole');
  loadFunctions(ctx, 'redemptionMode', 'redemptionCatalog');
  for (const role of ['Daisy', 'role2', 'Master', 'role1', 'all', 'both', 'unknown']) {
    ctx.currentRole = role;
    for (balance of [10, 0, -10]) {
      visible = true;
      assert.equal(ctx.redemptionMode(), balance > 0 && ['Daisy', 'role2'].includes(role) ? 'belohnungen'
        : balance < 0 && ['Master', 'role1'].includes(role) ? 'strafen' : null);
      visible = false;
      if (['Daisy', 'role2'].includes(role)) assert.equal(ctx.redemptionMode(), null);
    }
  }
});

test('catalog creation routes role 2 through review and credits points only for direct acceptance', () => {
  for (const role of ['Daisy', 'role2', 'Master', 'role1', 'unknown', 'both']) {
    for (const reviewRequired of [false, true]) {
      const fields = {'mgmt-title': {value: 'Test'}, 'mgmt-desc': {value: 'Description'}, 'mgmt-points': {value: '0'}};
      const points = [];
      const ctx = vm.createContext({
        window: {DominionRoleIdentity: identity}, discretionEnabled: () => false,
        currentRole: role, activeMgmtCategory: 'kleidung', mgmtEditingItemId: null,
        mgmtDraftImage: null, REWARD_GALLERY: {}, MGMT_CATEGORIES: [{id: 'kleidung'}],
        MGMT_NUMBER_PREFIXES: {kleidung: 'KL'},
        appState: {mgmt: {kleidung: []}, mgmtCounters: {}, mgmtApplications: [],
          permissions: {kleidung: {add: true, reviewRequired}}, rewardRules: {kleidung: 3}},
        document: {getElementById: id => fields[id]}, numberMgmtItems() {},
        bookReward: (id, amount) => points.push(amount), rewardAmount: Number,
        persistState() {}, refreshAllUI() {}, logActivity() {}, showToast() {}, clearMgmtDraftImage() {}
      });
      loadFunctions(ctx, 'sameKnownRole', 'getTaskAssigneeRole');
      loadFunctions(ctx, 'hasPermission', 'badgeItems');
      loadFunctions(ctx, 'addMgmtItem', 'toggleMgmtDone');
      ctx.addMgmtItem();
      const normalized = identity.normalizeRole(role);
      const needsReview = normalized === 'role2' && reviewRequired;
      assert.equal(ctx.appState.mgmtApplications.length, needsReview ? 1 : 0);
      assert.equal(ctx.appState.mgmt.kleidung.length, normalized && !needsReview ? 1 : 0);
      assert.deepEqual(points, normalized === 'role2' && !needsReview ? [3] : []);
      if (needsReview) assert.equal(ctx.appState.mgmtApplications[0].history[0].role, role);
    }
  }
});

test('settings navigation restricts privileged panels and rejects unknown roles', () => {
  let renders = 0;
  const ctx = vm.createContext({
    window: {DominionRoleIdentity: identity},
    renderEinstellungen: () => renders++
  });
  loadFunctions(ctx, 'sameKnownRole', 'getTaskAssigneeRole');
  loadFunctions(ctx, 'selectSettingsSubTab', 'saveBasicsSettings');
  for (const role of ['Master', 'role1', 'Daisy', 'role2', 'unknown', 'all', 'both']) {
    ctx.currentRole = role;
    ctx.activeSettingsSubTab = 'basics';
    ctx.selectSettingsSubTab('role2-security');
    assert.equal(ctx.activeSettingsSubTab, identity.normalizeRole(role) ? 'role2-security' : 'basics');
    ctx.activeSettingsSubTab = 'basics';
    ctx.selectSettingsSubTab('berechtigungen');
    assert.equal(ctx.activeSettingsSubTab, identity.normalizeRole(role) === 'role1' ? 'berechtigungen' : 'basics');
  }
  assert.equal(renders, 6);
});
