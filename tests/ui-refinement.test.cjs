const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const ctx=vm.createContext({window:{DominionRoleIdentity:require('../role-identity.js')},getDisplayName:r=>r});
vm.runInContext(html.slice(html.indexOf('    function taskCreationDate('),html.indexOf('    function renderTasks()')),ctx);
const now=new Date(2026,11,1,12);
const group=rows=>ctx.groupTasksForDisplay(rows,now,t=>t.status||'open');
const ids=rows=>Array.from(rows,t=>t.id);
test('creation date from original task id',()=>{const stamp=new Date(2026,11,1,8).getTime();assert.equal(ctx.taskCreationLabel({id:'task-'+stamp+'-abc',createdBy:'Daisy'},now),'Daisy · Heute');});
test('yesterday and missing metadata',()=>{assert.equal(ctx.taskCreationLabel({createdAt:new Date(2026,10,30,8).toISOString(),createdBy:'Master'},now),'Master · Gestern');assert.equal(ctx.taskCreationLabel({id:'legacy',createdBy:'Master'},now),'Master');assert.equal(ctx.taskCreationLabel({id:'legacy'},now),'');});
test('older dates omit time',()=>assert.equal(ctx.taskCreationLabel({createdAt:'2026-11-25T12:00:00',createdBy:'Daisy'},now),'Daisy · 25.11.2026'));
test('task authors accept neutral roles and ignore unknown identifiers',()=>{
  assert.equal(ctx.taskCreationLabel({createdBy:'role2'},now),'role2');
  assert.equal(ctx.taskCreationLabel({createdBy:'both'},now),'');
});
test('urgency groups sort without mutating input',()=>{const rows=[{id:'later',deadline:'2026-12-03T10:00'},{id:'today2',deadline:'2026-12-01T20:00'},{id:'today1',deadline:'2026-12-01T13:00'},{id:'soon',deadline:'2026-12-02T10:00'},{id:'old',status:'overdue'},{id:'review',status:'review'},{id:'none',deadline:'invalid'}];const before=JSON.stringify(rows);const g=group(rows);assert.deepEqual(ids(g.today),['today1','today2']);assert.deepEqual(ids(g.upcoming),['soon','later']);assert.deepEqual(ids(g.overdue),['old']);assert.deepEqual(ids(g.review),['review']);assert.deepEqual(ids(g.undated),['none']);assert.equal(Object.values(g).flat().length,rows.length);assert.equal(JSON.stringify(rows),before);});
test('closed tasks newest first',()=>{const g=group([{id:'a',status:'done',closedAt:100},{id:'b',status:'done',closedAt:200},{id:'c',status:'rejected'}]);assert.deepEqual(ids(g.done),['b','a']);assert.deepEqual(ids(g.rejected),['c']);});
test('navigation opens collapsed groups',()=>{assert.match(html,/tabId==='aufgaben'\?'task-card-':'item-'/);assert.equal((html.match(/closest\('details\[data-task-group\]'\)/g)||[]).length,2);});
test('layout and collapsed defaults',()=>{assert.match(html,/--dominion-app-width: 1200px/);assert.match(html,/task-card-lock/);assert.match(html,/taskGroupOpen\[key\] \?\? !\['done','rejected'\]/);});

test('login and PIN DOM identifiers are neutral and unique',()=>{
  const pairs=[["login-master-label","login-role1-label"],["login-daisy-label","login-role2-label"],["master-pin-box","role1-pin-box"],["master-pin-input","role1-pin-input"],["daisy-pin-box","role2-pin-box"],["daisy-pin-input","role2-pin-input"],["daisy-pin-prompt-label","role2-pin-prompt-label"]];
  for(const [legacy,id] of pairs){
    assert.ok(!html.includes(legacy),legacy+' must not return');
    assert.equal(html.split('id="'+id+'"').length-1,1,id+' must be unique');
    assert.ok(html.includes("getElementById('"+id+"')"),id+' must be referenced');
  }
});

test('header avatar DOM identifiers use normalized roles',()=>{
  const identity=require('../role-identity.js');
  for(const [legacy,role] of [['Master','role1'],['Daisy','role2']]){
    assert.equal(identity.normalizeRole(legacy),role);
    for(const prefix of ['header-person-','header-avatar-','header-name-']){
      assert.ok(!html.includes(prefix+legacy));
      assert.equal(html.split('id="'+prefix+role+'"').length-1,1);
    }
  }
  const render=html.slice(html.indexOf('    function renderHeaderAvatars(){'),html.indexOf('    function refreshProfileAvatar()'));
  assert.ok(render.includes('const domRole=window.DominionRoleIdentity.normalizeRole(role)'));
  for(const prefix of ['header-person-','header-avatar-','header-name-']){
    assert.ok(render.includes("getElementById('"+prefix+"'+domRole)"));
  }
});

test('activity stream role filter DOM identifiers are neutral',()=>{
  for(const [legacy,role] of [['master','role1'],['daisy','role2']]){
    assert.ok(!html.includes('activity-role-'+legacy));
    assert.equal(html.split('id="activity-role-'+role+'"').length-1,1);
    assert.ok(html.includes("toggleActivityStreamRole('"+role+"')"));
  }
  assert.ok(html.includes("getElementById('activity-role-' + window.DominionRoleIdentity.normalizeRole(role))"));
});

test('activity stream header can reflow with all controls present and keeps their actions', () => {
  const header = html.slice(html.indexOf('class="activity-feed-header'), html.indexOf('<div id="dashboard-feed-content">'));
  assert.match(html, /\.activity-feed-header\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(html, /\.activity-feed-heading\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/);
  assert.match(html, /\.activity-feed-controls\s*\{[^}]*flex-wrap:\s*wrap[^}]*max-width:\s*100%/);
  assert.match(header, /id="dashboard-feed-toggle"[^>]*onclick="toggleDashboardSection\('feed'\)"[^>]*aria-controls="dashboard-feed-content"/);
  assert.match(header, /id="feed-count-badge"/);
  assert.match(header, /role="group"[^>]*aria-label="[^"]+"[\s\S]*onclick="toggleActivityStreamRole\('role1'\)"[\s\S]*onclick="toggleActivityStreamRole\('role2'\)"/);
  assert.match(header, /onclick="openActivityStreamSettings\(\)"/);
  assert.match(header, /id="dashboard-feed-pin"[^>]*onclick="toggleDashboardSectionPin\('feed'\)"[^>]*aria-pressed=/);
});

test('activity stream wraps long configured actor labels and retains HTML escaping', () => {
  assert.match(html, /\.activity-feed-actor\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/);
  assert.match(html, /const liveActorName = getDisplayName\(item\.actorRole\) \|\| item\.actorName/);
  assert.match(html, /<span class="activity-feed-actor [^"]*">\s*\$\{escapeHtml\(liveActorName\)\}/);
});

test('calendar filter and legend DOM identifiers are neutral',()=>{
  const pairs=[['cal-filter-Master','cal-filter-role1'],['cal-filter-Daisy','cal-filter-role2'],['cal-filter-master-name','cal-filter-role1-name'],['cal-filter-daisy-name','cal-filter-role2-name'],['cal-legend-master','cal-legend-role1'],['cal-legend-daisy','cal-legend-role2']];
  for(const [legacy,id] of pairs){
    assert.ok(!html.includes(legacy));
    assert.equal(html.split('id="'+id+'"').length-1,1);
  }
  assert.equal(html.split('id="cal-filter-all"').length-1,1);
  assert.ok(html.includes("['all', window.DominionRoleIdentity.ROLE_ONE, window.DominionRoleIdentity.ROLE_TWO].forEach(key =>"));
  assert.ok(html.includes("getElementById('cal-filter-' + key)"));
  for(const key of ['all','role1','role2'])assert.ok(html.includes("setCalendarFilter('"+key+"')"));
});

test('profile person selector uses neutral DOM identifiers',()=>{
  for(const [legacy,role] of [['Master','role1'],['Daisy','role2']]){
    assert.ok(!html.includes('profile-person-'+legacy));
    assert.equal(html.split('id="profile-person-'+role+'"').length-1,1);
    assert.ok(html.includes("selectProfilePerson('"+role+"')"));
  }
  assert.ok(html.includes("getElementById('profile-person-'+window.DominionRoleIdentity.normalizeRole(role))"));
});

test('security settings DOM identifiers are neutral',()=>{
  for(const legacy of ["settings-panel-daisy-security","daisy-security-pin-label","daisy-pin-status","daisy-old-pin","daisy-new-pin","daisy-confirm-pin","daisy-username-perm-badge"]){
    const id=legacy.replace('daisy','role2');
    assert.ok(!html.includes(legacy));
    assert.equal(html.split('id="'+id+'"').length-1,1);
    assert.ok(html.includes("getElementById('"+id+"')"));
  }
  assert.ok(html.includes("['role2-old-pin', 'role2-new-pin', 'role2-confirm-pin'].forEach(id => document.getElementById(id).value = '')"));
});


test('configurable role name input DOM identifiers are neutral',()=>{
  const pairs=[
    ['basic-master-name','basic-role1-name'],
    ['basic-daisy-name','basic-role2-name']
  ];
  for(const [legacy,id] of pairs){
    assert.ok(!html.includes(legacy));
    assert.equal(html.split('id="'+id+'"').length-1,1);
    assert.ok(html.includes("getElementById('"+id+"')"));
  }
});

test('push and reminder DOM identifiers are neutral and unique',()=>{
  const pairs=[
    ['daisy-reminder-defaults','role2-reminder-defaults'],
    ['daisy-push-status-pill','role2-push-status-pill'],
    ['master-push-preferences-list','role1-push-preferences-list'],
    ['master-push-preferences-status','role1-push-preferences-status'],
    ['master-reminder-defaults','role1-reminder-defaults']
  ];
  for(const [legacy,id] of pairs){
    assert.ok(!html.includes(legacy),legacy+' must not return');
    assert.equal(html.split('id="'+id+'"').length-1,1);
  }
  assert.ok(html.includes("['push-status-pill', 'role2-push-status-pill']"));
  assert.ok(html.includes("master ? 'role1-push-preferences-list' : 'push-preferences-list'"));
  assert.ok(html.includes("master ? 'role1-push-preferences-status' : 'push-preferences-status'"));
  assert.ok(html.includes("sameKnownRole(currentRole,window.DominionRoleIdentity.ROLE_ONE)?'role1-reminder-defaults':'role2-reminder-defaults'"));
});

test('HTML element identifiers contain no legacy personal role names',()=>{
  const ids=Array.from(html.matchAll(/\bid=["']([^"']+)["']/gi),m=>m[1]);
  assert.ok(ids.length>0);
  assert.deepEqual(ids.filter(id=>/master|daisy/i.test(id)),[]);
});


function activityFilterHarness(role,allowed={},prefs={}){
  const identity=require('../role-identity.js');
  const context=vm.createContext({
    window:{DominionRoleIdentity:identity},currentRole:role,
    appState:{activityStreamAllowed:allowed},
    localStorage:{getItem:()=>JSON.stringify(prefs)},
    sameKnownRole:(a,b)=>identity.normalizeRole(a)!==null&&identity.normalizeRole(a)===identity.normalizeRole(b),
    activityEventCategory:item=>item.targetTab,activityEventType:()=> 'created',
    ACTIVITY_FILTER_KEY:'dominion-test-activity-filter-v1'
  });
  const start=html.indexOf('    function activityFilterKey(');
  const end=html.indexOf('    function renderActivityStreamFilterSettings(',start);
  assert.ok(start>=0&&end>start);
  vm.runInContext(html.slice(start,end),context);
  return context;
}

test('activity filter aliases preserve historical storage keys',()=>{
  const h=activityFilterHarness('role2');
  for(const [legacy,neutral] of [['Master','role1'],['Daisy','role2']]){
    assert.equal(h.activityFilterKey('chat','created',neutral),'chat:created:'+legacy);
  }
});

test('activity permission denial applies to both viewer and actor aliases',()=>{
  for(const viewer of ['Daisy','role2']){
    for(const [legacy,neutral] of [['Master','role1'],['Daisy','role2']]){
      const h=activityFilterHarness(viewer,{['chat:created:'+legacy]:false});
      for(const actorRole of [legacy,neutral]){
        assert.equal(h.isActivityStreamEventEnabled({targetTab:'chat',actorRole}),false);
      }
    }
  }
});

test('activity local preferences apply to both actor aliases for either role',()=>{
  for(const viewer of ['Master','role1','Daisy','role2']){
    const h=activityFilterHarness(viewer,{}, {'chat:created:Master':false});
    for(const actorRole of ['Master','role1'])assert.equal(h.isActivityStreamEventEnabled({targetTab:'chat',actorRole}),false);
    for(const actorRole of ['Daisy','role2'])assert.equal(h.isActivityStreamEventEnabled({targetTab:'chat',actorRole}),true);
  }
});

test('activity filter labels use escaped configured display names',()=>{
  assert.ok(html.includes('von ${escapeHtml(getDisplayName(row.actor))}'));
  assert.ok(!html.includes('von ${row.actor}'));
});
