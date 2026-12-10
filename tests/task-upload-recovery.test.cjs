const test=require('node:test');
const assert=require('node:assert/strict');
const create=require('../mobile/private-files.js');
const {randomUUID}=require('node:crypto');
function fixture(){
 let user={uid:'test-user',role:'Master'};
 const data=new Map(), objects=new Map();
 const policy={validate:()=>({type:'text/plain'}),path:(c,k,id)=>c+'/'+k+'/'+id};
 const storage={ref:path=>({put:async(file,meta)=>objects.set(path,meta),getMetadata:async()=>{if(!objects.has(path))throw Object.assign(Error('missing'),{code:'storage/object-not-found'});return objects.get(path);}})};
 const persistence={get:async k=>data.get(k),set:async(k,v)=>data.set(k,v)};
 const api=create({storage,policy,channel:'test',session:()=>user});
 return {api,persistence,objects,change:()=>{user={uid:'other',role:'Daisy'};}};
}
test('parallel journal records preserve both entries',async()=>{
 const {api,persistence}=fixture(),a=api.recoveryJournal(persistence),b=api.recoveryJournal(persistence);
 await Promise.all([a.record({id:'a',kind:'attachment',state:'pending'}),b.record({id:'b',kind:'attachment',state:'confirmed'})]);
 assert.equal((await a.read()).length,2);
});
test('role change invalidates existing journal',async()=>{
 const f=fixture(),j=f.api.recoveryJournal(f.persistence);f.change();
 await assert.rejects(j.read(),/Anmeldung/);
});
test('only confirmed linked entries are removed',async()=>{
 const {api,persistence}=fixture(),j=api.recoveryJournal(persistence);
 await j.record({id:'a',kind:'attachment',state:'confirmed'});
 await j.record({id:'b',kind:'attachment',state:'uncertain'});
 assert.equal(await j.removeLinked(['a','b'].map(id=>({id,disposition:'linked',storageStatus:'present'}))),1);
 assert.equal((await j.read())[0].id,'b');
});
test('reconciliation distinguishes duplicate and missing links',()=>{
 const {api}=fixture(),ref={id:'a',kind:'attachment'},entry={...ref,storageStatus:'present'};
 const task={id:'1',attachments:{a:ref}};
 assert.equal(api.reconcileTaskRecovery([entry],{mgmt:{aufgaben:[task]}})[0].disposition,'linked');
 assert.equal(api.reconcileTaskRecovery([entry],{mgmt:{aufgaben:[task,{...task,id:'2'}]}})[0].disposition,'conflict');
 assert.equal(api.reconcileTaskRecovery([entry],{mgmt:{aufgaben:[]}})[0].disposition,'unlinked');
});
test('storage absence is distinguished from presence',async()=>{
 const {api,objects}=fixture();
 assert.equal(await api.inspectUpload('a','attachment'),'absent');
 objects.set('test/attachment/a',{customMetadata:{ownerUid:'test-user'}});
 assert.equal(await api.inspectUpload('a','attachment'),'present');
 objects.set('test/attachment/a',{customMetadata:{ownerUid:'other'}});
 assert.equal(await api.inspectUpload('a','attachment'),'unverified');
});

test('journal failure prevents storage upload',async()=>{
 const {api,objects}=fixture();
 const upload=api.prepareUpload({},'attachment');
 await assert.rejects(upload.transfer({record:async()=>{throw Error('journal failure');}}),/journal failure/);
 assert.equal(objects.size,0);
});
test('successful upload records states in order',async()=>{
 const {api,objects}=fixture(),states=[];
 const upload=api.prepareUpload({},'attachment');
 await upload.transfer({record:async e=>{states.push(e.state);}});
 assert.deepEqual(states,['pending','uncertain','confirmed']);
 assert.equal(objects.size,1);
 await assert.rejects(upload.transfer(),/bereits gestartet/);
});
test('failed confirmation retains uncertain state',async()=>{
 const {api,persistence,objects}=fixture(),journal=api.recoveryJournal(persistence);
 const upload=api.prepareUpload({},'attachment');
 await assert.rejects(upload.transfer({record:async e=>{
  if(e.state==='confirmed')throw Error('confirmation failure');
  await journal.record(e);
 }}),/confirmation failure/);
 assert.equal(objects.size,1);
 assert.equal((await journal.read())[0].state,'uncertain');
});

const discretion=require('../mobile/discretion.js');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('function taskAttachmentSaveValues(');
const end=source.indexOf('// E.2.4: guarded Firebase transaction',start);
assert.ok(start>=0&&end>start);
const context={window:{DominionDiscretion:discretion},sameRemoteValue:(a,b)=>JSON.stringify(a)===JSON.stringify(b),sanitizeForFirebase:v=>JSON.parse(JSON.stringify(v))};
vm.createContext(context);
vm.runInContext(source.slice(start,end),context);
const hidden={id:'hidden-attachment-001',kind:'attachment',discreet:true};
const added={id:'new-attachment-00001',kind:'attachment',discreet:true};
function editFixture(){
 const task={id:'task-1',status:'open',title:'old',attachments:{[hidden.id]:hidden}};
 return {task,room:{mgmt:{aufgaben:[task]},activityFeed:[],mgmtCounters:{aufgaben:1},rewardLedger:[{id:'ledger'}]}};
}
test('atomic edit preserves hidden attachments, counters and ledger',()=>{
 const {task,room}=editFixture();
 const next=context.buildGuardedTaskAttachmentEdit(room,task,{title:'new'},[added],{id:'activity-1'});
 assert.equal(next.mgmt.aufgaben[0].title,'new');
 assert.equal(next.mgmt.aufgaben[0].attachments[hidden.id].id,hidden.id);
 assert.equal(next.mgmt.aufgaben[0].attachments[added.id].id,added.id);
 assert.equal(next.mgmtCounters.aufgaben,1);
 assert.equal(next.rewardLedger[0].id,'ledger');
 assert.equal(next.activityFeed[0].id,'activity-1');
 assert.equal(room.mgmt.aufgaben[0].title,'old');
});
test('atomic edit rejects changed task and duplicate activity',()=>{
 const {task,room}=editFixture();
 assert.equal(context.buildGuardedTaskAttachmentEdit(room,{...task,title:'stale'},{},[added],{id:'a'}),undefined);
 room.activityFeed.push({id:'a'});
 assert.equal(context.buildGuardedTaskAttachmentEdit(room,task,{},[added],{id:'a'}),undefined);
});
test('duplicate attachment reference cannot overwrite existing attachment',()=>{
 const {task,room}=editFixture();
 assert.throws(()=>context.buildGuardedTaskAttachmentEdit(room,task,{},[hidden],{id:'a'}),/doppelte/);
});

const creationStart=source.indexOf('function buildAtomicTaskCreation(');
const creationEnd=source.indexOf('function isTaskCreationTestEnvironment(',creationStart);
assert.ok(creationStart>=0&&creationEnd>creationStart);
vm.runInContext(source.slice(creationStart,creationEnd),context);
function creationFixture(){
 const room={mgmt:{aufgaben:[{id:'old',itemNumber:'A-0001'}]},mgmtCounters:{aufgaben:1},activityFeed:[],rewardLedger:[{id:'ledger'}]};
 return {room,baseline:JSON.parse(JSON.stringify(room)),task:{id:'new',itemNumber:'A-0002',attachments:{[added.id]:added}},activity:{id:'new-activity'}};
}
test('atomic creation commits task attachments number counter and activity together',()=>{
 const {room,baseline,task,activity}=creationFixture();
 const next=context.buildAtomicTaskCreation(room,baseline,task,activity,1);
 assert.equal(next.mgmt.aufgaben[0].attachments[added.id].id,added.id);
 assert.equal(next.mgmt.aufgaben[0].itemNumber,'A-0002');
 assert.equal(next.mgmtCounters.aufgaben,2);
 assert.equal(next.activityFeed[0].id,activity.id);
 assert.equal(room.mgmt.aufgaben.length,1);
});
test('atomic creation rejects concurrent counter change',()=>{
 const {room,baseline,task,activity}=creationFixture();
 room.mgmtCounters.aufgaben=2;
 assert.equal(context.buildAtomicTaskCreation(room,baseline,task,activity,1),undefined);
});
test('atomic creation rejects duplicate task id or number',()=>{
 for(const patch of [{id:'old'},{itemNumber:'A-0001'}]){
  const {room,baseline,task,activity}=creationFixture();
  assert.equal(context.buildAtomicTaskCreation(room,baseline,{...task,...patch},activity,1),undefined);
 }
});
test('atomic creation rejects changed reward ledger',()=>{
 const {room,baseline,task,activity}=creationFixture();
 room.rewardLedger.push({id:'new-ledger'});
 assert.equal(context.buildAtomicTaskCreation(room,baseline,task,activity,1),undefined);
});
test('aborted creation leaves input unchanged',()=>{
 const {room,baseline,task,activity}=creationFixture();
 room.activityFeed.push(activity);
 const before=JSON.stringify(room);
 assert.equal(context.buildAtomicTaskCreation(room,baseline,task,activity,1),undefined);
 assert.equal(JSON.stringify(room),before);
});

test('attachment edit rejects changed context on transaction retry',async()=>{
 const {task,room}=editFixture();
 const user={uid:'master'};
 let valid=true, attempts=0;
 const ref={transaction(update,done){
  assert.ok(update(room)); attempts++;
  valid=false;
  assert.equal(update(room),undefined); attempts++;
  done(null,false);
 }};
 const ctx={...context,currentRole:'Master',testAuthRole:'Master',testAuthUser:user,
  firebaseDbRef:ref,productionRoomLoaded:true,productionSyncConflict:false,
  appState:{mgmt:{aufgaben:[task]}},canChangeEntry:()=>true,
  buildGuardedTaskAttachmentEdit:context.buildGuardedTaskAttachmentEdit};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 const a=source.indexOf('async function commitTaskAttachmentEdit(');
 const b=source.indexOf('// Only call after a successful server transaction',a);
 assert.ok(a>=0&&b>a);
 vm.runInContext(source.slice(a,b),ctx);
 await assert.rejects(ctx.commitTaskAttachmentEdit(ref,task,{title:'new'},[added],{id:'a'},()=>valid),/nicht bestätigt/);
 assert.equal(attempts,2);
 assert.equal(room.mgmt.aufgaben[0].title,'old');
});

test('multiple uploads share one journal operation identity',async()=>{
 const {api,persistence}=fixture(),journal=api.recoveryJournal(persistence),operationId=randomUUID();
 const a=api.prepareUpload({},'attachment'),b=api.prepareUpload({},'attachment');
 await a.transfer(journal,operationId); await b.transfer(journal,operationId);
 const entries=await journal.read();
 assert.equal(entries.length,2);
 assert.ok(entries.every(e=>e.operationId===operationId&&e.state==='confirmed'));
});
test('journal preserves operation identity on state transition',async()=>{
 const {api,persistence}=fixture(),journal=api.recoveryJournal(persistence),id=randomUUID(),operationId=randomUUID();
 await journal.record({id,kind:'attachment',state:'pending',operationId});
 await journal.record({id,kind:'attachment',state:'confirmed'});
 assert.equal((await journal.read())[0].operationId,operationId);
});
test('journal rejects conflicting operation identity',async()=>{
 const {api,persistence}=fixture(),journal=api.recoveryJournal(persistence),id=randomUUID(),operationId=randomUUID();
 await journal.record({id,kind:'attachment',state:'pending',operationId});
 await assert.rejects(journal.record({id,kind:'attachment',state:'confirmed',operationId:randomUUID()}),/Vorgangs-ID/);
 assert.equal((await journal.read())[0].operationId,operationId);
});
test('fresh journal instance reads persisted operation identity',async()=>{
 const {api,persistence}=fixture(),id=randomUUID(),operationId=randomUUID();
 await api.recoveryJournal(persistence).record({id,kind:'attachment',state:'uncertain',operationId});
 assert.equal((await api.recoveryJournal(persistence).read())[0].operationId,operationId);
});
test('legacy journal entries without operation identity remain readable',async()=>{
 const {api,persistence}=fixture(),journal=api.recoveryJournal(persistence);
 const entry={id:randomUUID(),kind:'attachment',state:'confirmed'};
 await journal.record(entry);
 assert.deepEqual(await journal.read(),[entry]);
});

test('recovery groups preserve conflict priority and isolate legacy entries',()=>{
 const {api}=fixture(),operationId=randomUUID();
 const entry=(disposition,op)=>({id:randomUUID(),kind:'attachment',disposition,...(op?{operationId:op}:{})});
 const groups=api.groupTaskRecovery([entry('linked',operationId),entry('conflict',operationId),entry('linked'),entry('unlinked')]);
 assert.equal(groups.length,3);
 assert.equal(groups[0].status,'conflict');
 assert.equal(groups[0].entries.length,2);
 assert.equal(groups[1].status,'all-observed-linked');
 assert.equal(groups[2].status,'review-required');
});
test('recovery grouping does not claim unobserved files were committed',()=>{
 const {api}=fixture(),operationId=randomUUID();
 const groups=api.groupTaskRecovery([{id:randomUUID(),operationId,disposition:'linked'}]);
 assert.equal(groups[0].status,'all-observed-linked');
 assert.ok(Object.isFrozen(groups[0].entries));
 assert.deepEqual(api.groupTaskRecovery([]),[]);
});

function recoveryPanelFixture(){
 const panel={textContent:'',classList:{hidden:true,add(){this.hidden=true;},remove(){this.hidden=false;}}};
 const user={uid:'test'},app={auth:()=>({currentUser:user})};
 const ctx={discretionEnabled:()=>false,document:{getElementById:()=>panel},window:{Capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'android'}},
 testAuthUser:user,currentRole:'Master',activeAuthApp:app,firebaseRoomPathPending:'test',DEVELOPMENT_TEST_ROOM:'test',
 taskRecoveryScanSession:{user,role:'Master',app,groups:[{status:'conflict',entries:[{id:'secret-id',name:'secret.pdf'}]}]}};
 vm.createContext(ctx);
 const a=source.indexOf('function renderTaskRecoverySummary()'),b=source.indexOf('async function scanTaskRecoveryAfterAuth()',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 return {ctx,panel};
}
test('recovery panel hides empty journal',()=>{const {ctx,panel}=recoveryPanelFixture();ctx.taskRecoveryScanSession.groups=[];ctx.renderTaskRecoverySummary();assert.ok(panel.classList.hidden);assert.equal(panel.textContent,'');});
test('recovery panel shows valid native session without file details',()=>{const {ctx,panel}=recoveryPanelFixture();ctx.renderTaskRecoverySummary();assert.equal(panel.classList.hidden,false);assert.match(panel.textContent,/1 Konflikte/);assert.doesNotMatch(panel.textContent,/secret/);});
test('recovery panel clears stale role, logout and browser results',()=>{for(const change of [c=>c.currentRole='Daisy',c=>c.testAuthUser=null,c=>c.window.Capacitor.isNativePlatform=()=>false,c=>c.activeAuthApp={}]){const {ctx,panel}=recoveryPanelFixture();ctx.renderTaskRecoverySummary();change(ctx);ctx.renderTaskRecoverySummary();assert.ok(panel.classList.hidden);assert.equal(panel.textContent,'');}});

test('delayed recovery response cannot publish results after role switch',async()=>{
 const {ctx,panel}=recoveryPanelFixture();
 ctx.taskRecoveryScanSession=null;
 ctx.testAuthRole='Master';
 let resolveSnapshot,signalRead;
 const reading=new Promise(resolve=>{signalRead=resolve;});
 ctx.firebaseDbRef={once(){signalRead();return new Promise(resolve=>{resolveSnapshot=resolve;});}};
 let reconciliations=0;
 ctx.privateFileSession=async()=>({scanNativeRecovery:async()=>[],reconcileTaskRecovery(){reconciliations++;return [];},groupTaskRecovery(){return [];}});
 ctx.console={warn(){}};
 const a=source.indexOf('async function scanTaskRecoveryAfterAuth()'),b=source.indexOf('function activateRoleSession()',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const pending=ctx.scanTaskRecoveryAfterAuth();
 await reading;
 const user={uid:'daisy'},app={auth:()=>({currentUser:user})};
 const next={user,role:'Daisy',app,groups:[{status:'review-required'}]};
 Object.assign(ctx,{currentRole:'Daisy',testAuthRole:'Daisy',testAuthUser:user,activeAuthApp:app,taskRecoveryScanSession:next});
 ctx.renderTaskRecoverySummary();
 const before=panel.textContent;
 resolveSnapshot({val:()=>({})});
 await pending;
 assert.equal(reconciliations,0);
 assert.equal(ctx.taskRecoveryScanSession,next);
 assert.equal(panel.textContent,before);
 assert.equal(panel.classList.hidden,false);
});

test('discretion classification defaults to protected and rejects invalid choices',()=>{
 const policy=require('../mobile/discretion.js');
 for(const task of [{},{discreet:true},{discreet:null},{discreet:'false'}])assert.equal(policy.taskClassification(task),'discreet');
 assert.equal(policy.taskClassification({discreet:false}),'neutral');
 assert.deepEqual(policy.taskClassificationValues('neutral'),{discreet:false});
 assert.deepEqual(policy.taskClassificationValues('discreet'),{discreet:true});
 assert.throws(()=>policy.taskClassificationValues('invalid'));
});
test('task and attachment projections preserve source and hide legacy items',()=>{
 const policy=require('../mobile/discretion.js');
 const tasks=[{id:'a',discreet:false,attachments:{a:{discreet:false},b:{discreet:true},c:{}}},{id:'b',discreet:true},{id:'c'}];
 const before=JSON.stringify(tasks);
 assert.deepEqual(policy.visibleTasks(tasks,true).map(t=>t.id),['a']);
 assert.equal(policy.visibleTasks(tasks,false).length,3);
 assert.equal(policy.visibleAttachments(tasks[0],true).length,1);
 assert.equal(policy.visibleAttachments({...tasks[0],discreet:true},true).length,0);
 assert.equal(JSON.stringify(tasks),before);
});
test('recovery panel hides previously rendered results in discretion mode',()=>{
 const {ctx,panel}=recoveryPanelFixture();
 ctx.renderTaskRecoverySummary();assert.equal(panel.classList.hidden,false);
 ctx.discretionEnabled=()=>true;ctx.renderTaskRecoverySummary();
 assert.equal(panel.classList.hidden,true);assert.equal(panel.textContent,'');
});

test('ordinary task edit preserves visible, discreet and legacy attachment references',()=>{
 const task={id:'task-1',status:'open',discreet:false,title:'old',attachments:{
  visible:{id:'visible',discreet:false},hidden:{id:'hidden',discreet:true},legacy:{id:'legacy'}
 }};
 const before=JSON.stringify(task.attachments);
 assert.equal(discretion.visibleAttachments(task,true).length,1);
 const changes=context.taskAttachmentSaveValues(task,[]);
 assert.equal(Object.keys(changes).length,0);
 Object.assign(task,{title:'new',desc:'changed',deadline:'2027-01-01'},changes);
 assert.equal(JSON.stringify(task.attachments),before);
 assert.equal(discretion.visibleAttachments(task,false).length,3);
});
test('guarded edit without new attachments preserves complete attachment map',()=>{
 const {task,room}=editFixture();
 const before=JSON.stringify(task.attachments);
 const next=context.buildGuardedTaskAttachmentEdit(room,task,{title:'new'},[],{id:'a'});
 assert.equal(next.mgmt.aufgaben[0].title,'new');
 assert.equal(JSON.stringify(next.mgmt.aufgaben[0].attachments),before);
 assert.equal(JSON.stringify(task.attachments),before);
});

test('dialog close and discretion change discard drafts without modifying saved attachments',()=>{
 for(const method of ['closeTaskDialog','closeTaskDialogsForDiscretionChange']){
  const {task,room}=editFixture(),before=JSON.stringify(room);
  const fields=new Map();
  const document={getElementById(id){if(!fields.has(id))fields.set(id,{value:'secret',textContent:'secret',classList:{add(){}},remove(){}});return fields.get(id);}};
  const ctx={document,appState:room,taskAttachmentDraft:[{metadata:{name:'draft.pdf'}}],editingTaskId:task.id,
   taskClassificationDraft:'neutral',currentRole:'Master',renderTaskAttachmentDraft(){},renderTaskClassificationDraft(){},renderReminderEditor(){},updateTaskForm(){}};
  ctx.window={DominionRoleIdentity:require('../role-identity.js')};
  vm.createContext(ctx);
  {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
  const a=source.indexOf('function resetTaskAttachmentDraft()'),b=source.indexOf('function renderTaskAttachmentDraft()',a);
  const c=source.indexOf('function closeTaskDialogsForDiscretionChange()'),d=source.indexOf('// New tasks must be committed',c);
  assert.ok(a>=0&&b>a&&c>=0&&d>c);
  vm.runInContext(source.slice(a,b)+source.slice(c,d),ctx);
  ctx[method]();
  assert.equal(ctx.taskAttachmentDraft.length,0);
  assert.equal(ctx.editingTaskId,null);
  assert.equal(ctx.taskClassificationDraft,'discreet');
  assert.equal(document.getElementById('task-title').value,'');
  assert.equal(JSON.stringify(room),before);
 }
});

test('calendar conflict details redact hidden and legacy events in discretion mode',()=>{
 const ctx={window:{DominionDiscretion:discretion},discretionEnabled:()=>true};
 vm.createContext(ctx);
 const a=source.indexOf('function calendarConflictDetails('),b=source.indexOf('function calendarCheckConflict(',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const visible={title:'public',discreet:false},hidden={title:'secret',discreet:true},legacy={title:'legacy'};
 const format=e=>e.title;
 assert.equal(ctx.calendarConflictDetails([visible],format),'public');
 for(const events of [[hidden],[legacy],[visible,hidden]]){
  assert.equal(ctx.calendarConflictDetails(events,()=>{throw Error('must not format hidden conflicts');}),'Der gewählte Zeitraum ist bereits belegt.');
 }
 assert.equal(ctx.calendarConflictDetails([visible,hidden],format,false),'public\nsecret');
});

test('calendar classification editor preserves existing classification and defaults safely',()=>{
 const fields=new Map();
 const ctx={window:{DominionDiscretion:discretion},DISCRETION_UI_READY:true,discretionEnabled:()=>false,calendarWritePending:false,calendarEditingId:null,hasPermission:()=>true,taskClassificationIcon:d=>d?'closed':'open',document:{getElementById:id=>{if(!fields.has(id))fields.set(id,{setAttribute(k,v){this[k]=v;}});return fields.get(id);}}};
 vm.createContext(ctx);
 const a=source.indexOf("let calendarClassificationDraft="),b=source.indexOf('function calendarFormData(',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.renderCalendarClassificationDraft();
 assert.equal(vm.runInContext('calendarClassificationDraft',ctx),'discreet');
 ctx.renderCalendarClassificationDraft({discreet:false});
 assert.equal(fields.get('cal-classification-label').textContent,'Neutraler Termin');
 assert.equal(vm.runInContext('calendarClassificationChanged',ctx),false);
 ctx.toggleCalendarClassificationDraft();
 assert.equal(vm.runInContext('calendarClassificationDraft',ctx),'discreet');
 assert.equal(vm.runInContext('calendarClassificationChanged',ctx),true);
 ctx.discretionEnabled=()=>true;
 ctx.renderCalendarClassificationDraft({discreet:false});
 assert.equal(fields.get('cal-classification-toggle').disabled,true);
 ctx.toggleCalendarClassificationDraft();
 assert.equal(vm.runInContext('calendarClassificationDraft',ctx),'neutral');
});

test('calendar transaction preserves classification unless explicitly supplied',()=>{
 const start=source.indexOf('async function commitCalendar('),end=source.indexOf('async function addCalendarEvent(',start);
 assert.ok(start>=0&&end>start);
 const body=source.slice(start,end);
 const edit=body.match(/Object\.assign\(x,(\{[^\n]+?\})\);if\(sameKnownRole\(x\.owner,/);
 const create=body.match(/targets=owners\.map\(\(owner,i\)=>\((\{[^\n]+\})\)\);/);
 assert.ok(edit);assert.ok(create);
 const data={title:'Updated',date:'2026-12-09',owner:'both'};
 const ctx={data,role:'Master',original:{id:'a'},ids:['a','b'],groupId:'g',owners:['Master','Daisy']};
 ctx.window={DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 const targets=[{id:'a',discreet:false},{id:'b',discreet:true},{id:'c'}];
 for(const x of targets){ctx.x=x;vm.runInContext('Object.assign(x,'+edit[1]+')',ctx);}
 assert.equal(targets[0].discreet,false);assert.equal(targets[1].discreet,true);assert.equal('discreet' in targets[2],false);
 data.discreet=false;
 for(const x of targets){ctx.x=x;vm.runInContext('Object.assign(x,'+edit[1]+')',ctx);}
 assert.ok(targets.every(x=>x.discreet===false));
 for(const choice of [true,false]){
  data.discreet=choice;
  const created=vm.runInContext('owners.map((owner,i)=>('+create[1]+'))',ctx);
  assert.equal(created.length,2);assert.ok(created.every(x=>x.discreet===choice));
 }
});

test('calendar direct access respects discretion and legacy defaults',()=>{
 const ctx={discretionEnabled:()=>true};vm.createContext(ctx);
 const a=source.indexOf('function calendarVisibleForDirectAccess('),b=source.indexOf('function editCalendarEvent(',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 assert.equal(ctx.calendarVisibleForDirectAccess({discreet:false}),true);
 for(const e of [null,{},{discreet:true}])assert.equal(ctx.calendarVisibleForDirectAccess(e),false);
 ctx.discretionEnabled=()=>false;
 assert.equal(ctx.calendarVisibleForDirectAccess({}),true);
});
test('calendar mode change clears dialog without mutating stored events',()=>{
 const fields=new Map(),events=[{id:'a',title:'private',discreet:true}],before=JSON.stringify(events);
 const ctx={calendarEditingId:'a',appState:{kalender:events},calendarConflictMessage:v=>{ctx.conflict=v;},renderReminderEditor:()=>{ctx.remindersReset=true;},renderCalendarClassificationDraft:()=>{ctx.classificationReset=true;},document:{getElementById:id=>{if(!fields.has(id))fields.set(id,{value:'private',checked:true,classList:{add(v){ctx.hidden=v;}}});return fields.get(id);}}};
 vm.createContext(ctx);
 const a=source.indexOf('function closeCalendarDialogForDiscretionChange('),b=source.indexOf('function closeCalendarDialog()',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.closeCalendarDialogForDiscretionChange();
 assert.equal(ctx.calendarEditingId,null);assert.equal(ctx.hidden,'hidden');assert.equal(ctx.conflict,'');
 for(const id of ['cal-title','cal-location','cal-notes','cal-date','cal-time','cal-end-date','cal-end-time','cal-points-plus','cal-points-minus'])assert.equal(fields.get(id).value,'');
 assert.equal(fields.get('cal-edit-pair').checked,false);
 assert.equal(ctx.remindersReset,true);assert.equal(ctx.classificationReset,true);assert.equal(JSON.stringify(events),before);
});

test('calendar render projections exclude hidden events and task deadlines before counting',()=>{
 const entries=[{id:'neutral',discreet:false,owner:'Master',assignee:'Master'},{id:'private',discreet:true,owner:'Master',assignee:'Master'},{id:'legacy',owner:'Daisy',assignee:'Daisy'}].map(e=>({...e,deadline:'2026-12-09T12:00:00Z'}));
 const appState={kalender:entries,mgmt:{aufgaben:entries}},before=JSON.stringify(appState);
 const ctx={appState,calFilterRole:'all',currentRole:'Master',discretionEnabled:()=>true,getEventOwnerRole:e=>e.owner,taskStatus:()=> 'open',hasPermission:()=>true};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const start=source.indexOf('function sameKnownRole(left,right)'),end=source.indexOf('function getEventOwnerRole(ev)',start);assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);}
 const a=source.indexOf('const roleFilteredEvents ='),b=source.indexOf('// Render Visual Month Grid',a);
 assert.ok(a>=0&&b>a);
 const project=()=>vm.runInContext('(()=>{'+source.slice(a,b)+';return [roleFilteredEvents.map(e=>e.id),calendarTasks.map(e=>e.id)];})()',ctx);
 assert.equal(JSON.stringify(project()),JSON.stringify([['neutral'],['neutral']]));
 ctx.calFilterRole='Daisy';assert.equal(JSON.stringify(project()),'[[],[]]');
 ctx.discretionEnabled=()=>false;assert.equal(JSON.stringify(project()),'[["legacy"],["legacy"]]');
 ctx.calFilterRole='all';assert.equal(JSON.stringify(project()),'[["neutral","private","legacy"],["neutral","private","legacy"]]');
 for(const viewer of ['Master','role1','Daisy','role2']){
   ctx.currentRole=viewer;
   for(const [legacy,neutral,expected] of [['Master','role1',['neutral','private']],['Daisy','role2',['legacy']]]){
     for(const filter of [legacy,neutral]){
       ctx.calFilterRole=filter;
       ctx.discretionEnabled=()=>false;
       assert.equal(JSON.stringify(project()),JSON.stringify([expected,expected]));
       ctx.discretionEnabled=()=>true;
       const visible=expected.filter(id=>id==='neutral');
       assert.equal(JSON.stringify(project()),JSON.stringify([visible,visible]));
     }
   }
 }
 ctx.calFilterRole='unknown';assert.equal(JSON.stringify(project()),'[[],[]]');

 assert.equal(JSON.stringify(appState),before);
});

test('shopping reclassification preserves article data and respects permission and mode',()=>{
 const item={id:'shop-1',name:'Milk',note:'2',done:true,createdBy:'Daisy'},original={...item};
 let allowed=true,enabled=false,saves=0;
 const ctx={DISCRETION_UI_READY:true,window:{DominionDiscretion:{taskClassificationValues:c=>({discreet:c==='discreet'})}},appState:{einkauf:[item]},currentRole:'Master',discretionEnabled:()=>enabled,canChangeEntry:()=>allowed,persistState:()=>saves++,refreshAllUI:()=>{}};
 vm.createContext(ctx);
 const a=source.indexOf('function toggleShoppingItemClassification('),b=source.indexOf('function renderEinkauf()',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.toggleShoppingItemClassification(item.id);assert.equal(item.discreet,false);assert.equal(saves,1);
 allowed=false;ctx.toggleShoppingItemClassification(item.id);assert.equal(item.discreet,false);assert.equal(saves,1);
 allowed=true;enabled=true;ctx.toggleShoppingItemClassification(item.id);assert.equal(item.discreet,false);assert.equal(saves,1);
 enabled=false;ctx.toggleShoppingItemClassification(item.id);assert.equal(item.discreet,true);assert.equal(saves,2);
 for(const key of Object.keys(original))assert.equal(item[key],original[key]);
});

test('shopping creation persists selected classification and resets draft',()=>{
 const fields={'shop-name':{value:'Milk'},'shop-note':{value:'2'}};
 let enabled=false,allowed=true,saves=0;
 const ctx={DISCRETION_UI_READY:true,window:{DominionDiscretion:{taskClassificationValues:c=>({discreet:c==='discreet'})}},shoppingClassificationDraft:'discreet',appState:{einkauf:[]},currentRole:'Master',discretionEnabled:()=>enabled,hasPermission:()=>allowed,document:{getElementById:id=>fields[id]},logActivity:()=>{},persistState:()=>saves++,refreshAllUI:()=>{}};
 vm.createContext(ctx);
 const a=source.indexOf('function addShoppingItem()'),b=source.indexOf('function toggleShoppingItem(id)',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const add=(choice,mode)=>{ctx.shoppingClassificationDraft=choice;enabled=mode;fields['shop-name'].value='Milk';fields['shop-note'].value='2';ctx.addShoppingItem();};
 add('discreet',false);assert.equal(ctx.appState.einkauf[0].discreet,true);
 add('neutral',false);assert.equal(ctx.appState.einkauf[0].discreet,false);
 add('discreet',true);assert.equal(ctx.appState.einkauf[0].discreet,false);
 assert.equal(ctx.shoppingClassificationDraft,'discreet');assert.equal(fields['shop-name'].value,'');assert.equal(fields['shop-note'].value,'');
 assert.equal(ctx.appState.einkauf[0].note,'2');assert.equal(ctx.appState.einkauf[0].done,false);
 allowed=false;add('neutral',false);assert.equal(saves,3);assert.equal(ctx.appState.einkauf.length,3);
});

test('shopping cleanup and direct actions preserve hidden articles in discretion mode',()=>{
 const entries=[{id:'n',discreet:false,done:true},{id:'o',discreet:false,done:false},{id:'d',discreet:true,done:true,note:'private'},{id:'l',done:true,note:'legacy'}];
 const hidden=JSON.stringify(entries.slice(2));let enabled=true,saves=0,logs=0,allowed=true;
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},appState:{einkauf:entries.slice()},currentRole:'Master',discretionEnabled:()=>enabled,canChangeEntry:()=>allowed,persistState:()=>saves++,refreshAllUI:()=>{},logActivity:()=>logs++,showToast:()=>{}};
 vm.createContext(ctx);
 {const start=source.indexOf('function sameKnownRole('),end=source.indexOf('function getTaskAssigneeRole(',start);assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);}
 const a=source.indexOf('function shoppingItemVisible('),b=source.indexOf('function renderEinkauf()',a),c=source.indexOf('function toggleShoppingItem(id)'),d=source.indexOf('function renderStrafbuch()',c);
 assert.ok(a>=0&&b>a&&c>=0&&d>c);
 vm.runInContext(source.slice(a,b)+source.slice(c,d),ctx);
 assert.equal(JSON.stringify(entries.filter(ctx.shoppingItemVisible).map(i=>i.id)),'["n","o"]');
 for(const id of ['d','l','missing']){ctx.toggleShoppingItem(id);ctx.deleteShoppingItem(id);}
 assert.equal(saves,0);assert.equal(logs,0);
 allowed=false;ctx.clearCompletedShopping();assert.equal(saves,0);assert.equal(ctx.appState.einkauf.length,4);
 allowed=true;ctx.clearCompletedShopping();assert.equal(saves,1);assert.equal(logs,1);
 assert.equal(JSON.stringify(ctx.appState.einkauf.map(i=>i.id)),'["o","d","l"]');
 assert.equal(JSON.stringify(ctx.appState.einkauf.slice(1)),hidden);
 ctx.clearCompletedShopping();assert.equal(saves,1);assert.equal(logs,1);
 enabled=false;ctx.clearCompletedShopping();assert.equal(saves,2);assert.equal(JSON.stringify(ctx.appState.einkauf.map(i=>i.id)),'["o"]');
});

test('dashboard metric visibility combines discretion, permissions and preferences',()=>{
 const categories=['kalender','aufgaben','einkauf','strafbuch','toys','kleidung','regeln','belohnungen','strafen'];
 const tiles=categories.map(category=>({category,hidden:false,getAttribute:k=>k==='data-dashboard-permission'?category:null,classList:{toggle(k,v){tiles.find(t=>t.category===category).hidden=v;}}}));
 const prefs={einkauf:false};let enabled=true;
 const ctx={currentRole:'Master',discretionEnabled:()=>enabled,hasPermission:c=>c!=='aufgaben',getDashboardMetricVisibility:()=>prefs,document:{querySelectorAll:()=>tiles}};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 const a=source.indexOf('function updateDashboardMetricPermissions()'),b=source.indexOf('// TEST-only local read receipts',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const visible=()=>{ctx.updateDashboardMetricPermissions();return tiles.filter(t=>!t.hidden).map(t=>t.category);};
 assert.deepEqual(visible(),['kalender','aufgaben']);
 ctx.currentRole='Daisy';assert.deepEqual(visible(),['kalender']);
 enabled=false;assert.deepEqual(visible(),categories.filter(c=>!['einkauf','aufgaben'].includes(c)));
 ctx.currentRole='Master';assert.deepEqual(visible(),categories.filter(c=>c!=='einkauf'));
 assert.deepEqual(prefs,{einkauf:false});
});

test('dashboard counters exclude discreet and legacy entries without changing data',()=>{
 const entries=[{discreet:false,done:false,status:'open'},{discreet:true,done:false,status:'open'},{done:false,status:'open'},{discreet:false,done:true,status:'done'}];
 const appState={kalender:entries,einkauf:entries,mgmt:{aufgaben:entries}},before=JSON.stringify(appState);
 let enabled=true;const fields={};
 const ctx={appState,discretionEnabled:()=>enabled,document:{getElementById:id=>fields[id]||(fields[id]={})}};
 vm.createContext(ctx);
 for(const name of ['calendarVisibleForDirectAccess','shoppingItemVisible']){
 const start=source.indexOf('function '+name+'('),end=source.indexOf('\n    }',start);
 assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end+6),ctx);
 }
 const lines=source.split('\n').filter(l=>/getElementById\('stat-(kalender|einkauf|aufgaben)'\)\.textContent =/.test(l));
 assert.equal(lines.length,3);
 const counts=()=>{vm.runInContext(lines.join('\n'),ctx);return ['kalender','einkauf','aufgaben'].map(k=>fields['stat-'+k].textContent);};
 assert.deepEqual(counts(),[2,1,1]);enabled=false;assert.deepEqual(counts(),[4,3,3]);
 assert.equal(JSON.stringify(appState),before);
});

test('dashboard today renders only visible titles times and counts',()=>{
 const now=new Date(),date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 const events=[{title:'NeutralEvent',time:'08:15',discreet:false},{title:'PrivateEvent',time:'21:37',discreet:true}];
 const tasks=[{title:'NeutralTask',deadline:date+'T09:15',discreet:false},{title:'LegacyTask',deadline:date+'T22:43'}];
 const appState={kalender:events,mgmt:{aufgaben:tasks}},before=JSON.stringify(appState),fields={};
 let enabled=true;
 const ctx={appState,currentRole:'Master',discretionEnabled:()=>enabled,calendarVisibleForDirectAccess:e=>!enabled||e.discreet===false,calendarCoversDate:()=>true,getEventOwnerRole:()=> 'Master',taskStatus:()=> 'open',escapeHtml:String,getDisplayName:String,document:{getElementById:id=>fields[id]||(fields[id]={})}};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 {const start=source.indexOf('function getTaskAssigneeRole(task)'),end=source.indexOf('function getEventOwnerRole(ev)',start);assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);}
 const a=source.indexOf('function renderDashboardToday()'),b=source.indexOf('function formatAudioDuration(',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const render=()=>{ctx.renderDashboardToday();return fields['dash-today-items'].innerHTML;};
 let html=render();assert.match(html,/NeutralEvent/);assert.match(html,/NeutralTask/);assert.doesNotMatch(html,/PrivateEvent|LegacyTask|21:37|22:43/);assert.equal(fields['dash-today-count'].textContent,'2 Einträge');
 enabled=false;html=render();assert.match(html,/PrivateEvent/);assert.match(html,/LegacyTask/);assert.equal(fields['dash-today-count'].textContent,'4 Einträge');assert.equal(JSON.stringify(appState),before);
 enabled=true;appState.kalender=[events[1]];appState.mgmt.aufgaben=[tasks[1]];html=render();assert.match(html,/keine Termine/);assert.doesNotMatch(html,/PrivateEvent|LegacyTask/);assert.equal(fields['dash-today-count'].textContent,'0 Einträge');
});

test('dashboard rewards clear sensitive content and restore normal preferences',()=>{
 const fields={},prefs={rewards:true,today:true};let enabled=true,allowed=true,reads=0;
 const ctx={currentRole:'Daisy',discretionEnabled:()=>enabled,hasPermission:()=>allowed,getDashboardVisibility:()=>prefs,DASHBOARD_VISIBLE_SECTIONS:[{id:'rewards'},{id:'today'}],rewardBalance:()=>{reads++;return 10;},rewardAmount:Number,escapeHtml:String,appState:{mgmt:{belohnungen:[{title:'PrivateReward',rewardPoints:5}]}},document:{getElementById:id=>fields[id]||(fields[id]={textContent:'',innerHTML:'',hidden:false,classList:{add(){fields[id].hidden=true;},toggle(k,v){fields[id].hidden=v;}}})}};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 for(const [name,end] of [['updateDashboardVisibilityUI','const DASHBOARD_ORDER_KEY'],['renderDashboardRewards','setInterval(() =>']]){
 const a=source.indexOf('function '+name+'('),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 }
 ctx.updateDashboardVisibilityUI();ctx.renderDashboardRewards();
 assert.equal(reads,0);assert.equal(fields['dashboard-section-rewards'].hidden,true);assert.equal(fields['dashboard-reward-balance'].textContent,'');assert.equal(fields['dashboard-reward-hint'].textContent,'');
 enabled=false;ctx.updateDashboardVisibilityUI();ctx.renderDashboardRewards();assert.equal(fields['dashboard-section-rewards'].hidden,false);assert.equal(fields['dashboard-reward-balance'].textContent,'+10');assert.match(fields['dashboard-reward-hint'].innerHTML,/PrivateReward/);
 enabled=true;ctx.updateDashboardVisibilityUI();ctx.renderDashboardRewards();assert.equal(fields['dashboard-reward-balance'].textContent,'');assert.equal(fields['dashboard-reward-hint'].textContent,'');assert.equal(fields['dashboard-section-rewards'].hidden,true);
 enabled=false;allowed=false;ctx.updateDashboardVisibilityUI();assert.equal(fields['dashboard-section-rewards'].hidden,true);assert.equal(fields['dashboard-section-today'].hidden,false);assert.deepEqual(prefs,{rewards:true,today:true});
});

test('upcoming dashboard filters before limiting and restores normal entries',()=>{
 const date='2099-01-01',events=Array.from({length:6},(_,i)=>({title:'PrivateEvent'+i,date,time:'08:0'+i,discreet:true}));events.push({title:'NeutralEvent',date,time:'10:00',discreet:false});
 const tasks=[{title:'LegacyTask',deadline:date+'T07:00'},{title:'NeutralTask',deadline:date+'T11:00',discreet:false}];
 const appState={kalender:events,mgmt:{aufgaben:tasks}},before=JSON.stringify(appState);let enabled=true,filter='both';
 const fields={'dash-role-filter':{options:[{},{},{}]},'dash-upcoming-events':{}};
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},appState,currentRole:'Master',UPCOMING_FILTER_KEY:'test',localStorage:{getItem:()=>filter},document:{getElementById:id=>fields[id]},getDisplayName:String,escapeHtml:String,getEventOwnerRole:()=> 'Master',calendarVisibleForDirectAccess:e=>!enabled||e.discreet===false,discretionEnabled:()=>enabled,calendarHasEnded:()=>false,taskStatus:()=> 'open'};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 {const start=source.indexOf('function getTaskAssigneeRole(task)'),end=source.indexOf('function getEventOwnerRole(ev)',start);assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);}const a=source.indexOf('function renderUpcomingDashboard()'),b=source.indexOf('function renderDashboardToday()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const render=()=>{ctx.renderUpcomingDashboard();return fields['dash-upcoming-events'].innerHTML;};
 let html=render();assert.match(html,/NeutralEvent/);assert.match(html,/NeutralTask/);assert.doesNotMatch(html,/PrivateEvent|LegacyTask/);
 enabled=false;html=render();assert.match(html,/LegacyTask/);assert.match(html,/PrivateEvent0/);assert.doesNotMatch(html,/NeutralEvent|NeutralTask/);assert.equal((html.match(/<button /g)||[]).length,5);
 enabled=true;filter='Daisy';assert.match(render(),/Keine bevorstehenden/);assert.equal(fields['dash-role-filter'].value,'role2');filter='Master';render();assert.equal(fields['dash-role-filter'].value,'role1');filter='both';render();assert.equal(fields['dash-role-filter'].value,'both');assert.equal(JSON.stringify(appState),before);
});

test('confidential dashboard metrics and action badges clear and restore',()=>{
 const cats=['kleidung','toys','strafen','belohnungen','regeln'];
 const appState={strafbuch:[{resolved:false}],mgmt:Object.fromEntries(cats.map(c=>[c,[{}]])),mgmtApplications:cats.map(category=>({category,item:{},status:'pending'})),rewardLedger:[{redemption:{mode:'belohnungen',status:'completed'}},{redemption:{mode:'strafen',status:'pending'}}]};
 const before=JSON.stringify(appState),fields={};let enabled=false;
 const ctx={appState,currentRole:'Master',discretionEnabled:()=>enabled,isMgmtDecisionUnread:()=>true,updateMgmtNavigationBadges:()=>{},document:{getElementById:id=>fields[id]||(fields[id]={classList:{toggle(k,v){fields[id].hidden=v;}}})}};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}
 const a=source.indexOf('function renderDashboard()'),b=source.indexOf('const limit = parseInt',a);
 const part=source.slice(a,b);
 const lines=part.split('\n').filter(l=>/getElementById\('stat-(strafbuch|toys|kleidung|regeln|belohnungen|strafen)'\)\.textContent/.test(l));
 const start=part.indexOf('// Role-specific action counts:');assert.ok(a>=0&&b>a&&start>=0);assert.equal(lines.length,6);
 const run=()=>vm.runInContext('{'+lines.join('\n')+'\n'+part.slice(start)+'}',ctx);
 const ids=['strafbuch',...cats,'eingeloeste-belohnungen','erwartete-bestrafungen'];
 run();for(const id of ids)assert.equal(fields['stat-'+id].textContent,1);
 enabled=true;run();for(const id of ids)assert.equal(fields['stat-'+id].textContent,'');
 for(const cat of cats)for(const kind of ['action','decision']){const f=fields['stat-'+cat+'-'+kind];assert.equal(f.hidden,true);assert.equal(f.textContent,'');}
 enabled=false;run();for(const id of ids)assert.equal(fields['stat-'+id].textContent,1);
 for(const cat of cats)for(const kind of ['action','decision']){const f=fields['stat-'+cat+'-'+kind];assert.equal(f.hidden,false);assert.match(f.textContent,/1/);}
 assert.equal(JSON.stringify(appState),before);
});

test('activity discretion requires explicit historical and current neutrality',()=>{
 const appState={mgmt:{aufgaben:[{id:'a',discreet:false},{id:'b',discreet:true},{id:'c'}]},kalender:[{id:'k',discreet:false}],einkauf:[{id:'e',discreet:false}]};
 let enabled=true;const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},appState,discretionEnabled:()=>enabled};vm.createContext(ctx);
 const a=source.indexOf('function activityVisibleInDiscretion('),b=source.indexOf('function isActivityVisibleForRole2(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const event=(targetTab,targetItemId,extra={})=>({targetTab,targetItemId,actorRole:'Master',discreet:false,...extra});
 const check=ctx.activityVisibleInDiscretion,before=JSON.stringify(appState);
 for(const actorRole of ['Master','Daisy','role1','role2'])assert.equal(check(event('aufgaben','a',{actorRole})),true);
 for(const [tab,id] of [['aufgaben','a'],['kalender','k'],['einkauf','e']])assert.equal(check(event(tab,id)),true);
 const denied=[event('aufgaben','b'),event('aufgaben','c'),event('aufgaben','missing'),event('aufgaben',null),event('verwaltung','a'),event('chat','a'),event('aufgaben','a',{discreet:true}),event('aufgaben','a',{discreet:undefined}),event('aufgaben','a',{actorRole:'unknown'})];
 for(const item of denied)assert.equal(check(item),false);
 assert.equal(JSON.stringify(appState),before);
 appState.mgmt.aufgaben.push({id:'a',discreet:false});assert.equal(check(event('aufgaben','a')),false);
 appState.mgmt.aufgaben.pop();appState.mgmt.aufgaben[0].discreet=true;assert.equal(check(event('aufgaben','a')),false);
 enabled=false;for(const item of denied)assert.equal(check(item),true);
});

test('neutral navigation rechecks target and session before delayed scroll',()=>{
 let enabled=true,allowed=true,scrolls=0,switched=0;const queue=[];
 const ctx={discretionEnabled:()=>enabled,window:{DominionDiscretion:{visibleArea:t=>t==='aufgaben'}},activityVisibleInDiscretion:()=>allowed,currentRole:'Master',discretionSessionEpoch:0,activeTab:'dashboard',switchTab:t=>{ctx.activeTab=t;switched++;},setTimeout:f=>queue.push(f),document:{getElementById:()=>({closest:()=>null,scrollIntoView:()=>scrolls++,classList:{add(){},remove(){}}})}};
 createRoleContext(ctx);const a=source.indexOf('function jumpToTarget('),b=source.indexOf('function formatRelativeTime(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.jumpToTarget('verwaltung',null,'x');assert.equal(switched,0);
 allowed=false;ctx.jumpToTarget('aufgaben',null,'x');assert.equal(switched,0);
 allowed=true;ctx.jumpToTarget('aufgaben',null,'x');assert.equal(switched,1);allowed=false;queue.shift()();assert.equal(scrolls,0);
 allowed=true;ctx.jumpToTarget('aufgaben',null,'x');ctx.discretionSessionEpoch++;queue.shift()();assert.equal(scrolls,0);
 ctx.jumpToTarget('aufgaben',null,'x');queue.shift()();assert.equal(scrolls,1);
 const c=source.indexOf('async function restoreWithdrawnTask(');assert.ok(c>=0);assert.match(source.slice(c,c+150),/if\(discretionEnabled\(\)\)return;/);
});

test('activity dashboard applies discretion before limiting and counting',()=>{
 const a=source.indexOf('const visibleFeed = rawFeed.filter'),b=source.indexOf('const feedContainer',a);assert.ok(a>=0&&b>a);
 const rawFeed=[{actorRole:'Master',discreet:true},{actorRole:'Master',discreet:true},{actorRole:'Daisy',discreet:false},{actorRole:'Master',discreet:false}];
 const before=JSON.stringify(rawFeed),badge={};let enabled=true;
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},rawFeed,currentRole:'Master',limit:2,selectedActors:{Master:true,Daisy:true},activityVisibleInDiscretion:i=>!enabled||i.discreet===false,isActivityVisibleForRole2:()=>true,isActivityStreamEventEnabled:()=>true,document:{getElementById:()=>badge}};
 vm.createContext(ctx);
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 assert.ok(c>=0&&d>c);vm.runInContext(source.slice(c,d),ctx);
 const run=()=>vm.runInContext('{'+source.slice(a,b)+';feedItems.map(i=>i.discreet)}',ctx);
 assert.equal(JSON.stringify(run()),'[false,false]');assert.equal(badge.textContent,'2 Einträge');
 ctx.selectedActors.Daisy=false;assert.equal(JSON.stringify(run()),'[false]');assert.equal(badge.textContent,'1 Einträge');
 enabled=false;assert.equal(JSON.stringify(run()),'[true,true]');assert.equal(JSON.stringify(rawFeed),before);
});

test('planning badge read state preserves hidden unread and previously seen entries',()=>{
 let enabled=false,storage='{}';const items=[{id:'old',discreet:true},{id:'neutral',discreet:false},{id:'private',discreet:true},{id:'legacy'}].map(x=>({...x,assignee:'Master',createdBy:'Daisy'}));
 const ctx={appState:{mgmt:{aufgaben:items},kalender:[],chat:[]},currentRole:'Master',discretionEnabled:()=>enabled,MENU_BADGE_KEY:'test',localStorage:{getItem:()=>storage,setItem:(k,v)=>storage=v},menuNewHighlights:{aufgaben:new Set(),chat:new Set(),kalender:new Set()},console};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getEventOwnerRole(ev)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}const a=source.indexOf('function badgeItems('),b=source.indexOf('function applicationAuthor(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.badgeSave('aufgaben',['old']);enabled=true;
 assert.equal(JSON.stringify(ctx.badgeNewIds('aufgaben')),'["neutral"]');
 ctx.badgeSave('aufgaben',['neutral','private','legacy']);assert.equal(JSON.stringify(ctx.badgeSeen('aufgaben')),'["old","neutral"]');
 const before=storage;ctx.badgeEnter('chat');ctx.badgeSave('ruleHistory',['secret']);assert.equal(storage,before);
 enabled=false;assert.equal(JSON.stringify(ctx.badgeNewIds('aufgaben')),'["private","legacy"]');
 ctx.badgeEnter('aufgaben');assert.equal(ctx.badgeNewIds('aufgaben').length,0);
});

test('calendar badges retain hidden unread entries and exclude other owners',()=>{
 let enabled=false,storage='{}';const events=[{id:'seen',discreet:true},{id:'neutral',discreet:false},{id:'private',discreet:true},{id:'legacy'}].map(x=>({...x,owner:'Master',createdBy:'Daisy'}));events.push({id:'other',owner:'Daisy',createdBy:'Master',discreet:false});
 const ctx={appState:{kalender:events,mgmt:{aufgaben:[]}},currentRole:'Master',getEventOwnerRole:x=>x.owner,discretionEnabled:()=>enabled,MENU_BADGE_KEY:'test',localStorage:{getItem:()=>storage,setItem:(k,v)=>storage=v},menuNewHighlights:{kalender:new Set()},console};
 ctx.window={...(ctx.window||{}),DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 {const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getEventOwnerRole(ev)',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);}const a=source.indexOf('function badgeItems('),b=source.indexOf('function applicationAuthor(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.badgeSave('kalender',['seen']);enabled=true;assert.equal(JSON.stringify(ctx.badgeNewIds('kalender')),'["neutral"]');ctx.badgeEnter('kalender');assert.equal(JSON.stringify(ctx.badgeSeen('kalender')),'["seen","neutral"]');enabled=false;assert.equal(JSON.stringify(ctx.badgeNewIds('kalender')),'["private","legacy"]');
});

test('management badges clear without computing confidential attention counts',()=>{
 let enabled=true,calls=0;const badge={textContent:'7',classList:{add(k){this.hidden=k==='hidden';},toggle(k,v){this.hidden=v;}}};
 const button={classList:{add(){}},querySelector:()=>badge};
 const ctx={discretionEnabled:()=>enabled,MGMT_CATEGORIES:[{id:'regeln'}],currentRole:'Master',mgmtAttentionCount:()=>{calls++;return 7;},document:{querySelectorAll:()=>[badge],querySelector:()=>button}};
 createRoleContext(ctx);const a=source.indexOf('function updateMgmtNavigationBadges('),b=source.indexOf('function badgeRefresh(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.updateMgmtNavigationBadges();assert.equal(badge.textContent,'');assert.equal(badge.classList.hidden,true);assert.equal(calls,0);
 enabled=false;ctx.updateMgmtNavigationBadges();assert.equal(badge.textContent,'7');assert.equal(badge.classList.hidden,false);assert.equal(calls,1);
});

test('confidential management receipt exits before accessing data in discretion mode',async()=>{
 const a=source.indexOf('async function acknowledgeMgmtDecision('),b=source.indexOf('function renderDashboard()',a);assert.ok(a>=0&&b>a);
 const ctx={discretionEnabled:()=>true};vm.createContext(ctx);vm.runInContext(source.slice(a,b),ctx);
 await ctx.acknowledgeMgmtDecision('secret');
 assert.match(source.slice(a,b),/transaction\(current => \{\s*if \(discretionEnabled\(\) \|\| !Array.isArray\(current\)\) return;/);
});


function createRoleContext(ctx) {
 ctx.window={...ctx.window,DominionRoleIdentity:require('../role-identity.js')};
 vm.createContext(ctx);
 const start=source.indexOf('function sameKnownRole('),end=source.indexOf('function getTaskAssigneeRole(',start);
 assert.ok(start>=0&&end>start);
 vm.runInContext(source.slice(start,end),ctx);
}

test('profile avatar picker and mutations are blocked during discretion',async()=>{
 let enabled=true,choices=0;const fields={};const field=id=>fields[id]||(fields[id]={classList:{add(){this.hidden=true;},remove(){this.hidden=false;},toggle(k,v){this.hidden=v;}}});
 const draft={avatar:{value:'original'}};
 const ctx={profileDraft:draft,profilePreview:{},profilePerson:'Master',currentRole:'Master',discretionEnabled:()=>enabled,profileAvatarSrc:()=>enabled?'neutral':'original',avatarGroup:()=> 'a',document:{getElementById:field},URL:{createObjectURL(){throw Error('unexpected upload');}}};
 createRoleContext(ctx);const a=source.indexOf('function refreshProfileAvatar()'),b=source.indexOf('function profileCanLeave()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);ctx.renderAvatarChoices=()=>choices++;
 ctx.refreshProfileAvatar();assert.equal(field('profile-avatar-edit').classList.hidden,true);assert.equal(field('profile-avatar-picker').classList.hidden,true);
 ctx.openAvatarPicker();ctx.chooseProfileAvatar('changed');ctx.chooseProfileAvatar(null);
 const input={files:[{type:'image/png',size:10}],value:'selected'};await ctx.uploadProfileAvatar(input);assert.equal(input.value,'');assert.equal(choices,0);assert.equal(draft.avatar.value,'original');
 enabled=false;ctx.refreshProfileAvatar();assert.equal(field('profile-avatar-edit').classList.hidden,false);ctx.openAvatarPicker();assert.equal(choices,1);ctx.chooseProfileAvatar('changed');assert.equal(draft.avatar.value,'changed');
});
test('profile avatar upload discards decoded image after discretion activation',async()=>{
 let enabled=false,revoked=0;const draft={avatar:{value:'original'}};
 const ctx={profileDraft:draft,profilePerson:'Master',currentRole:'Master',discretionEnabled:()=>enabled,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL:()=>revoked++},Image:class{async decode(){enabled=true;}},showToast:()=>{throw Error('unexpected toast');}};
 createRoleContext(ctx);const a=source.indexOf('async function uploadProfileAvatar('),b=source.indexOf('function profileCanLeave()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 await ctx.uploadProfileAvatar({files:[{type:'image/png',size:10}],value:'selected'});assert.equal(draft.avatar.value,'original');assert.equal(revoked,1);
});


test('saving other profile fields preserves original avatar in session preview',()=>{
 const original={value:'original-avatar'},preview={avatar:original,note:'before'};
 const ctx={profilePreview:preview,profileDraft:null,profilePerson:'Master',currentRole:'role1',profileRenderKey:'',discretionEnabled:()=>true,renderProfileStructure:()=>{},showToast:()=>{},document:{getElementById:()=>({querySelectorAll:()=>[{reportValidity:()=>true}]})}};
 createRoleContext(ctx);const a=source.indexOf('function startProfileEdit()'),b=source.indexOf("window.addEventListener('beforeunload'",a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.startProfileEdit();assert.notEqual(ctx.profileDraft,preview);ctx.profileDraft.note='after';ctx.finishProfileEdit(true);
 assert.equal(ctx.profilePreview.avatar.value,'original-avatar');assert.equal(ctx.profilePreview.note,'after');assert.equal(ctx.profileDraft,null);assert.equal(preview.note,'before');
});


test('profile avatar source masks custom images and restores original without mutation',()=>{
 let enabled=false;const custom={avatar:{value:'data:image/jpeg;base64,example'}},preset={avatar:{value:'a2'}},empty={};
 const before=JSON.stringify([custom,preset,empty]);
 const ctx={discretionEnabled:()=>enabled,avatarGraphic:v=>'graphic:'+v,avatarGroup:()=> 'a'};
 vm.createContext(ctx);const a=source.indexOf('function profileAvatarSrc('),b=source.indexOf('function openHeaderProfile(',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const render=()=>[custom,preset,empty].map(x=>ctx.profileAvatarSrc(x));
 assert.deepEqual(render(),['data:image/jpeg;base64,example','graphic:a2','graphic:a0']);
 enabled=true;assert.deepEqual(render(),['graphic:n0','graphic:n0','graphic:n0']);
 enabled=false;assert.deepEqual(render(),['data:image/jpeg;base64,example','graphic:a2','graphic:a0']);assert.equal(JSON.stringify([custom,preset,empty]),before);
});


test('discretion entry waits for native protection and rejects failed or stale entry',async()=>{
 let enters=0,refreshes=0,errors=0,resolve,reject;
 const controller={enabled:()=>false,enter:async()=>{enters++;}};
 const ctx={currentRole:'Master',discretionSessionEpoch:0,discretionController:()=>controller,syncNativeDiscretion:()=>new Promise((a,b)=>{resolve=a;reject=b;}),refreshDiscretionButton:()=>refreshes++,showToast:()=>errors++};
 vm.createContext(ctx);const a=source.indexOf('let discretionToggleBusy=false;'),b=source.indexOf('function refreshDiscretionButton()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 let pending=ctx.toggleDiscretion();assert.equal(enters,0);await ctx.toggleDiscretion();reject(Error('native failure'));await pending;assert.equal(enters,0);assert.equal(errors,1);
 pending=ctx.toggleDiscretion();ctx.discretionSessionEpoch++;resolve();await pending;assert.equal(enters,0);
 pending=ctx.toggleDiscretion();resolve();await pending;assert.equal(enters,1);assert.equal(refreshes,3);
});


test('server discretion sync rejects stale session and retries current failures',async()=>{
 let calls=0,fail=false;const timers=[];
 const ctx={serverDiscretionRetry:null,serverDiscretionRevision:0,serverDiscretionQueue:Promise.resolve(),currentRole:'Master',testAuthRole:'Master',testAuthUser:{},discretionSessionEpoch:0,getDevicePrefs:()=>({fcmToken:'token',pushDeviceId:'device'}),discretionEnabled:()=>true,window:{DominionNativePush:{syncDiscretion:async()=>{calls++;if(fail)throw Error('offline');}}},clearTimeout:()=>{},setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length;}};
 vm.createContext(ctx);const a=source.indexOf('function syncServerDiscretion('),b=source.indexOf("window.addEventListener('online'",a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 let pending=ctx.syncServerDiscretion(true);ctx.discretionSessionEpoch++;await pending;assert.equal(calls,0);
 await ctx.syncServerDiscretion(true);assert.equal(calls,1);
 fail=true;await assert.rejects(ctx.syncServerDiscretion(true),/offline/);assert.equal(timers.length,1);assert.equal(timers[0].delay,2000);
 ctx.discretionSessionEpoch++;timers[0].fn();await ctx.serverDiscretionQueue.catch(()=>{});assert.equal(calls,2);
});


test('native discretion queue serializes changes and permits retry after failure',async()=>{
 const calls=[];let fail=false;
 const ctx={discretionSessionEpoch:0,window:{Capacitor:{Plugins:{DominionPush:{setDiscretion:async({enabled})=>{calls.push(enabled);if(fail)throw Error('native failure');}}}}},console:{warn(){}}};
 vm.createContext(ctx);const a=source.indexOf('let nativeDiscretionQueue='),b=source.indexOf('function discretionController()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const first=ctx.syncNativeDiscretion(true);assert.equal(ctx.syncNativeDiscretion(true),first);
 const second=ctx.syncNativeDiscretion(false);await Promise.all([first,second]);assert.deepEqual(calls,[true,false]);
 fail=true;await assert.rejects(ctx.syncNativeDiscretion(true),/native failure/);
 fail=false;await ctx.syncNativeDiscretion(true);assert.deepEqual(calls,[true,false,true,true]);
 const stale=ctx.syncNativeDiscretion(false);ctx.discretionSessionEpoch++;await stale;assert.deepEqual(calls,[true,false,true,true]);
});


test('discretion exit respects cancelled PIN, cooldown and rejected PIN',async()=>{
 let enabled=true,remaining=0,pin=null,attempts=0,errors=0;
 const controller={enabled:()=>enabled,configured:()=>true,remaining:()=>remaining,exit:async p=>{attempts++;if(p!=='123456')return false;enabled=false;return true;}};
 const ctx={currentRole:'Master',discretionSessionEpoch:0,discretionController:()=>controller,prompt:()=>pin,showToast:()=>errors++,refreshDiscretionButton:()=>{}};
 vm.createContext(ctx);const a=source.indexOf('let discretionToggleBusy=false;'),b=source.indexOf('function refreshDiscretionButton()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 await ctx.toggleDiscretion();assert.equal(attempts,0);assert.equal(enabled,true);
 remaining=2000;pin='123456';await ctx.toggleDiscretion();assert.equal(attempts,0);assert.equal(enabled,true);
 remaining=0;pin='wrong';await ctx.toggleDiscretion();assert.equal(attempts,1);assert.equal(enabled,true);assert.equal(errors,2);
 pin='123456';await ctx.toggleDiscretion();assert.equal(attempts,2);assert.equal(enabled,false);
});

test('neutral role identity accepts only known identifiers and preserves legacy round trips',()=>{
 const roles=require('../role-identity.js');
 for(const [oldRole,newRole] of [['Master','role1'],['Daisy','role2']]){
   assert.equal(roles.normalizeRole(oldRole),newRole);
   assert.equal(roles.normalizeRole(newRole),newRole);
   assert.equal(roles.legacyRole(newRole),oldRole);
   assert.equal(roles.otherRole(roles.otherRole(oldRole)),newRole);
 }
 for(const invalid of [null,undefined,'','admin','constructor','__proto__','ROLE1',{},1]){
   assert.equal(roles.normalizeRole(invalid),null);
   assert.equal(roles.legacyRole(invalid),null);
   assert.equal(roles.otherRole(invalid),null);
 }
 assert.equal(roles.otherRole('role1'),'role2');
 assert.equal(roles.otherRole('role2'),'role1');
});

test('display names resolve legacy and neutral role identifiers consistently',()=>{
 let discreet=false;
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},discretionEnabled:()=>discreet,appState:{basics:{masterName:'Custom A',daisyName:'Custom B',neutralMasterName:'Neutral A',neutralDaisyName:'Neutral B'}}};
 vm.createContext(ctx);
 const a=source.indexOf('function getDisplayName(roleKey)'),b=source.indexOf('// Quick role toggles',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 for(const [oldRole,newRole,normal,neutral] of [['Master','role1','Custom A','Neutral A'],['Daisy','role2','Custom B','Neutral B']]){
   discreet=false;assert.equal(ctx.getDisplayName(oldRole),normal);assert.equal(ctx.getDisplayName(newRole),normal);
   discreet=true;assert.equal(ctx.getDisplayName(oldRole),neutral);assert.equal(ctx.getDisplayName(newRole),neutral);
 }
 ctx.appState.basics={};
 for(const mode of [false,true]){discreet=mode;assert.equal(ctx.getDisplayName('role1'),'Person 1');assert.equal(ctx.getDisplayName('role2'),'Person 2');}
 assert.equal(ctx.neutralRoleName('unknown'),'');
});

test('Android build copies every local script referenced by the application',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.resolve(__dirname,'..');
 const build=fs.readFileSync(path.join(root,'mobile','build-android.ps1'),'utf8');
 const inventory=[...build.matchAll(/\$(?:rootScripts|nativeScripts) = @\(([^)]*)\)/g)]
   .flatMap(([,list])=>[...list.matchAll(/'([^']+\.js)'/g)].map(match=>match[1]));
 const scripts=new Set([...inventory,...[...source.matchAll(/<script\b[^>]*\bsrc="(?:\.\/)?([^":/]+\.js)"/g)].map(m=>m[1])]);
 assert.ok(scripts.has('role-identity.js'));
 for(const name of scripts){
   assert.ok(fs.existsSync(path.join(root,name))||fs.existsSync(path.join(root,'mobile',name)),name+' missing from repository');
   assert.ok(inventory.includes(name),name+' missing from Android copy configuration');
 }
});

test('session entry validates role before mutating session and accepts both neutral roles',()=>{
 const calls=[],ctx={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:null,discretionSessionEpoch:0,nativeDiscretionRequested:'pending',masterToDaisyBypass:true,document:{getElementById:()=>({classList:{add(){},remove(){}}})},getDevicePrefs:()=>({}),refreshAllUI:()=>calls.push('refresh'),switchTab:t=>calls.push(t),activateRoleSession:()=>calls.push('activate'),cancelChatRecording:()=>calls.push('cancel audio'),closeChatImage:()=>calls.push('close image'),activeSettingsSubTab:null};
 ctx.clearChatAudioDraft=()=>calls.push('clear audio draft');
 vm.createContext(ctx);
 const a=source.indexOf('function enterApp(role)'),b=source.indexOf('function logoutRole()',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 ctx.enterApp('invalid');assert.equal(ctx.currentRole,null);assert.equal(ctx.discretionSessionEpoch,0);assert.equal(ctx.nativeDiscretionRequested,'pending');assert.equal(calls.length,0);
 for(const [input,expected] of [['role1','Master'],['role2','Daisy'],['Master','Master'],['Daisy','Daisy']]){
   ctx.enterApp(input);assert.equal(ctx.currentRole,expected);assert.equal(ctx.nativeDiscretionRequested,null);assert.equal(ctx.masterToDaisyBypass,false);
 }
 assert.equal(ctx.discretionSessionEpoch,4);assert.equal(calls.filter(x=>x==='activate').length,4);
 assert.deepEqual(calls.slice(0,4),['cancel audio','clear audio draft','close image','refresh']);
});

test('central permission check accepts neutral and legacy roles and denies unknown roles',()=>{
 let enabled=false;
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:null,discretionEnabled:()=>enabled,appState:{permissions:{username:true,aufgaben:{visible:true,delete:false},regeln:{visible:true}}}};
 vm.createContext(ctx);
 const a=source.indexOf('function hasPermission(category, action)'),b=source.indexOf('// Local, role-specific read receipts',a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 for(const role of ['role1','Master','role2','Daisy',null,'unknown']){
   ctx.currentRole=role;const first=['role1','Master'].includes(role),valid=first||['role2','Daisy'].includes(role);
   enabled=false;assert.equal(ctx.hasPermission('aufgaben','visible'),valid);assert.equal(ctx.hasPermission('aufgaben','delete'),first);assert.equal(ctx.hasPermission('username','visible'),valid);
   enabled=true;assert.equal(ctx.hasPermission('regeln','visible'),false);assert.equal(ctx.hasPermission('aufgaben','visible'),valid);
 }
});

test('calendar owner resolution supports mixed role identifiers without mutating records',()=>{
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')}};
 vm.createContext(ctx);
 const a=source.indexOf('function getEventOwnerRole(ev)'),b=source.indexOf('function setCalendarFilter(role)',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 for(const [record,expected] of [
  [{owner:'role1',createdBy:'Daisy'},'Master'],
  [{owner:'role2',createdBy:'Master'},'Daisy'],
  [{owner:'Daisy',createdBy:'role1'},'Daisy'],
  [{owner:'Master',createdBy:'role2'},'Master'],
  [{createdBy:'role2'},'Daisy'],
  [{owner:'unknown',createdBy:'role1'},'Master'],
  [{owner:'unknown',createdBy:'Daisy'},'Daisy'],
  [{},'Master']
 ]){
  const before=JSON.stringify(record);Object.freeze(record);
  assert.equal(ctx.getEventOwnerRole(record),expected);
  assert.equal(JSON.stringify(record),before);
 }
});

test('task recipient and deadline status support both identifier generations',()=>{
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},Date};
 vm.createContext(ctx);
 for(const [start,end] of [['function getTaskAssigneeRole(task)','function getEventOwnerRole(ev)'],['function taskStatus(task)','function migrateLegacyTasks()']]){
  const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 }
 for(const [assignee,expected] of [['role1','Master'],['role2','Daisy'],['Master','Master'],['Daisy','Daisy'],['invalid',null],[undefined,null]]){
  const task=Object.freeze({assignee,deadline:'2000-01-01T00:00:00Z',status:'open'});
  assert.equal(ctx.getTaskAssigneeRole(task),expected);
  assert.equal(ctx.taskStatus(task),expected?'overdue':'open');
  for(const status of ['done','rejected','review'])assert.equal(ctx.taskStatus({...task,status}),status);
  assert.equal(ctx.taskStatus({...task,deadline:'2999-01-01T00:00:00Z'}),'open');
 }
});

test('deadline penalty candidate selection accepts neutral second role only and excludes personal tasks',()=>{
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},Date};
 vm.createContext(ctx);
 const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getEventOwnerRole(ev)',a);
 assert.ok(a>=0&&b>a);vm.runInContext(source.slice(a,b),ctx);
 const p=source.indexOf('function processTaskDeadlines()'),q=source.indexOf('const task = appState.mgmt.aufgaben.find(',p),z=source.indexOf('if (!task) return false;',q);
 assert.ok(p>=0&&q>p&&z>q);
 vm.runInContext('function candidate(tasks,now){const appState={mgmt:{aufgaben:tasks}};'+source.slice(q,z)+'return task;}',ctx);
 for(const assignee of ['role1','role2','Master','Daisy','invalid',undefined]){
  for(const taskKind of ['personal','reward']){
   for(const status of ['open','overdue','done','review']){
    const task=Object.freeze({assignee,taskKind,status,deadline:'2000-01-01T00:00:00Z'});
    const eligible=['role2','Daisy'].includes(assignee)&&taskKind==='reward'&&status==='open';
    assert.equal(ctx.candidate([task],Date.now()),eligible?task:undefined);
    assert.equal(ctx.candidate([task],0),undefined);
   }
  }
 }
});

test('deadline transaction atomically changes status and ledger and rejects duplicate keys',()=>{
 const p=source.indexOf('function processTaskDeadlines()'),a=source.indexOf('roomRef.transaction(current => {',p),b=source.indexOf('},(error,committed,snapshot)=>',a);
 assert.ok(p>=0&&a>p&&b>a);
 const body=source.slice(a+'roomRef.transaction(current => {'.length,b);
 for(const assignee of ['Daisy','role2']){
  const task={id:'a',assignee,status:'open',deadline:'2000-01-01T00:00:00Z',cycle:1,minusPoints:5};
  const baseline={mgmt:{aufgaben:[task]},rewardLedger:[],mgmtCounters:{aufgaben:1},chat:{keep:true}};
  const ctx={baseline,task,id:'a',cycle:1,key:'task:a:late:1',amount:-5,eventTime:123,actorRole:'Master',changed:false,sameRemoteValue:(a,b)=>JSON.stringify(a)===JSON.stringify(b),sanitizeForFirebase:x=>JSON.parse(JSON.stringify(x))};
  vm.createContext(ctx);vm.runInContext('function transaction(current){'+body+'}',ctx);
  const before=JSON.stringify(baseline),next=ctx.transaction(baseline);
  assert.equal(next.mgmt.aufgaben[0].status,'overdue');assert.equal(next.rewardLedger.length,1);assert.equal(next.rewardLedger[0].amount,-5);assert.equal(next.rewardLedger[0].id,ctx.key);assert.equal(next.chat.keep,true);assert.equal(JSON.stringify(baseline),before);
  assert.equal(ctx.transaction(next),undefined);
  for(const field of ['rewardLedger','deletedRewardKeys']){
   const duplicate=JSON.parse(before);if(field==='rewardLedger')duplicate.rewardLedger.push({id:ctx.key});else duplicate.deletedRewardKeys=[ctx.key];
   ctx.baseline=duplicate;assert.equal(ctx.transaction(duplicate),undefined);
  }
 }
});

test('creator equality accepts only matching known role aliases',()=>{
 const a=source.indexOf('function sameKnownRole(left,right)'),b=source.indexOf('function getTaskAssigneeRole(task)',a);
 assert.ok(a>=0&&b>a);
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')}};
 vm.createContext(ctx);vm.runInContext(source.slice(a,b),ctx);
 const variants=[['Master',1],['role1',1],['Daisy',2],['role2',2],['unknown',0],['',0],[null,0],[undefined,0]];
 for(const [left,l] of variants)for(const [right,r] of variants)assert.equal(ctx.sameKnownRole(left,right),l!==0&&l===r);
});

test('application author preserves source precedence and normalizes known aliases',()=>{
 const a=source.indexOf('function applicationAuthor(a)'),b=source.indexOf('function canReviseApplication(a)',a);
 assert.ok(a>=0&&b>a);
 const ctx={window:{DominionRoleIdentity:require('../role-identity.js')}};
 vm.createContext(ctx);vm.runInContext(source.slice(a,b),ctx);
 for(const [input,expected] of [['Master','Master'],['role1','Master'],['Daisy','Daisy'],['role2','Daisy'],['unknown',null]]){
  assert.equal(ctx.applicationAuthor({submittedBy:input,history:[{role:'role1'}],item:{createdBy:'role2'}}),expected);
  assert.equal(ctx.applicationAuthor({history:[{role:input}],item:{createdBy:'role2'}}),expected);
  assert.equal(ctx.applicationAuthor({item:{createdBy:input}}),expected);
 }
 assert.equal(ctx.applicationAuthor({}),null);
 assert.equal(ctx.applicationAuthor(null),null);
 assert.equal(ctx.applicationAuthor({submittedBy:'',history:[{role:'role2'},{role:'role1'}]}),'Daisy');
});


test('presence diagnostic uses neutral identities while retaining legacy database paths and strict session checks',async()=>{
 const a=source.indexOf('async function runPresenceSecurityTest()'),b=source.indexOf('\n    }',a);
 assert.ok(a>=0&&b>a);
 for(const [role,ownRole,otherRole,neutral] of [['Master','Master','Daisy','role1'],['role1','Master','Daisy','role1'],['Daisy','Daisy','Master','role2'],['role2','Daisy','Master','role2'],['unknown',null,null,null]]){
  const paths=[],out={},btn={},user={uid:'test'},room='dominion-test-20261114-isolated';
  const node=path=>({child:key=>node(path+'/'+key),push:()=>{paths.push(path);return node(path+'/session');},once:async()=>{if(path.includes('D+W Connection'))throw Object.assign(Error('permission denied'),{code:'permission-denied'});},onDisconnect:()=>({remove:async()=>{},cancel:async()=>{}}),set:async()=>{},remove:async()=>{}});
  const ctx={window:{DominionRoleIdentity:require('../role-identity.js')},document:{getElementById:id=>id==='presence-security-result'?out:btn},currentRole:role,testAuthRole:role,testAuthUser:user,location:{hostname:'jnilats33.github.io',pathname:'/Dominion-Test/'},firebaseRoomPathPending:room,DEFAULT_ROOM_CODE:room,presenceContext:{connected:true},roleFirebaseApp:()=>({database:()=>({ref:node})}),firebase:{database:{ServerValue:{TIMESTAMP:123}}}};
  vm.createContext(ctx);vm.runInContext(source.slice(a,b+6),ctx);
  await ctx.runPresenceSecurityTest();
  if(neutral){assert.deepEqual(paths,['presence/'+room+'/'+ownRole,'presence/'+room+'/'+otherRole]);assert.ok(out.textContent.startsWith('Rolle: '+neutral));}
  else {assert.deepEqual(paths,[]);assert.match(out.textContent,/TEST-Anmeldung/);}
  paths.length=0;ctx.testAuthRole='unknown';ctx.currentRole='role1';await ctx.runPresenceSecurityTest();assert.deepEqual(paths,[]);
  ctx.testAuthRole='role1';ctx.location.pathname='/Dominion/';await ctx.runPresenceSecurityTest();assert.deepEqual(paths,[]);
 }
});


test('development tools require authenticated role one and isolated TEST context',()=>{
 const a=source.indexOf('function developmentToolsAllowed()'),b=source.indexOf('function renderDevelopmentPanel()',a);
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 assert.ok(a>=0&&b>a&&c>=0&&d>c);
 const room='dominion-test-20261114-isolated';
 const baseline={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:'role1',testAuthRole:'role1',testAuthUser:{uid:'test'},location:{hostname:'jnilats33.github.io',pathname:'/Dominion-Test/'},firebaseRoomPathPending:room,DEVELOPMENT_TEST_ROOM:room,firebaseDbRef:{},productionRoomLoaded:true,productionSyncConflict:false};
 const ctx={...baseline};vm.createContext(ctx);vm.runInContext(source.slice(c,d)+source.slice(a,b),ctx);
 for(const currentRole of ['Master','role1','Daisy','role2','unknown',null])for(const testAuthRole of ['Master','role1','Daisy','role2','unknown',null]){
  Object.assign(ctx,baseline,{currentRole,testAuthRole});
  assert.equal(ctx.developmentToolsAllowed(),['Master','role1'].includes(currentRole)&&['Master','role1'].includes(testAuthRole));
 }
 for(const change of [{testAuthUser:null},{firebaseDbRef:null},{productionRoomLoaded:false},{productionSyncConflict:true},{firebaseRoomPathPending:'other'},{location:{hostname:'example.org',pathname:'/Dominion-Test/'}},{location:{hostname:'jnilats33.github.io',pathname:'/Dominion/'}}]){
  Object.assign(ctx,baseline,change);assert.equal(ctx.developmentToolsAllowed(),false);
 }
});


test('TEST recovery guards retain role, isolation and conflict requirements',()=>{
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 assert.ok(c>=0&&d>c);
 const room='dominion-test-20261114-isolated';
 for(const [name,conflict,write,deadline] of [['repairSeventhCounterTest',true,true,true],['recoverOverdueTaskTest',true,true,false],['inspectFreshConflictTest',true,false,false],['inspectTaskCounterTest',false,false,false],['repairTaskCounterTest',false,true,false]]){
  const a=source.indexOf('async function '+name+'()'),b=source.indexOf('if (location.hostname',a),e=source.indexOf('throw new Error(',b);
  assert.ok(a>=0&&b>a&&e>b);
  const guard=source.slice(b,e);
  const baseline={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:'role1',testAuthRole:'role1',testAuthUser:{uid:'test'},location:{hostname:'jnilats33.github.io',pathname:'/Dominion-Test/'},firebaseRoomPathPending:room,DEVELOPMENT_TEST_ROOM:room,firebaseDbRef:{},productionSyncConflict:conflict,pendingCollectionWrites:new Set(),recoveryPending:false,deadlineTransactionPending:false};
  const ctx={...baseline};vm.createContext(ctx);vm.runInContext(source.slice(c,d)+'function allowed(){'+guard+'return false;return true;}',ctx);
  for(const currentRole of ['Master','role1','Daisy','role2','unknown',null])for(const testAuthRole of ['Master','role1','Daisy','role2','unknown',null]){
   Object.assign(ctx,baseline,{currentRole,testAuthRole});assert.equal(ctx.allowed(),['Master','role1'].includes(currentRole)&&['Master','role1'].includes(testAuthRole),name);
  }
  for(const change of [{testAuthUser:null},{firebaseDbRef:null},{productionSyncConflict:!conflict},{firebaseRoomPathPending:'other'},{location:{hostname:'example.org',pathname:'/Dominion-Test/'}},{location:{hostname:'jnilats33.github.io',pathname:'/Dominion/'}}]){
   Object.assign(ctx,baseline,change);assert.equal(ctx.allowed(),false,name);
  }
  for(const change of [{pendingCollectionWrites:new Set(['pending'])},{recoveryPending:true}]){
   Object.assign(ctx,baseline,change);assert.equal(ctx.allowed(),!write,name);
  }
  Object.assign(ctx,baseline,{deadlineTransactionPending:true});assert.equal(ctx.allowed(),!deadline,name);
 }
});


test('task operation guards reject unauthorized roles and preserve synchronization locks',()=>{
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 assert.ok(c>=0&&d>c);
 const room='dominion-test-20261114-isolated';
 for(const name of ['closeTaskAtomically','restoreWithdrawnTask','toggleTaskMasterLock']){
  const a=source.indexOf('function '+name+'('),b=source.indexOf('if (!sameKnownRole(currentRole',a),e=source.indexOf(name==='closeTaskAtomically'?' {\n        showToast':' return showToast',b);
  assert.ok(a>=0&&b>a&&e>b);
  const baseline={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:'role1',testAuthRole:'role1',testAuthUser:{uid:'test'},decision:'done',location:{hostname:'jnilats33.github.io',pathname:'/Dominion-Test/'},firebaseRoomPathPending:room,DEVELOPMENT_TEST_ROOM:room,firebaseDbRef:{},productionRoomLoaded:true,productionSyncConflict:false,isApplyingRemoteUpdate:false,recoveryPending:false,deadlineTransactionPending:false,taskClosurePending:false,taskCreationPending:false,mgmtDecisionPending:false,calendarWritePending:false,pendingCollectionWrites:new Set(),lastRemoteState:{},lastRemoteRawState:{},appState:{},sameRemoteValue:(a,b)=>a===b,roleWriteBusy:()=>false};
  const ctx={...baseline,isRegularTestWriteEnvironment:()=>true};vm.createContext(ctx);vm.runInContext(source.slice(c,d)+'function allowed(){'+source.slice(b,e)+' return false;return true;}',ctx);
  for(const currentRole of ['Master','role1','Daisy','role2','unknown',null])for(const testAuthRole of ['Master','role1','Daisy','role2','unknown',null]){
   Object.assign(ctx,baseline,{currentRole,testAuthRole});assert.equal(ctx.allowed(),['Master','role1'].includes(currentRole)&&['Master','role1'].includes(testAuthRole),name);
  }
  for(const change of [{testAuthUser:null},{productionRoomLoaded:false},{productionSyncConflict:true},{isApplyingRemoteUpdate:true},{recoveryPending:true},{taskClosurePending:true}]){
   Object.assign(ctx,baseline,change);assert.equal(ctx.allowed(),false,name);
  }
 }
});


test('redemption completion preserves role guards and archive compatibility',()=>{
 const a=source.indexOf('async function closeRedemption(id)'),b=source.indexOf('if (!sameKnownRole(currentRole',a),e=source.indexOf(' {\n        showToast',b);
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 const t=source.indexOf('firebaseDbRef.transaction(current => {',a),u=source.indexOf('},undefined,false)',t);
 assert.ok(a>=0&&b>a&&e>b&&c>=0&&d>c&&t>e&&u>t);
 const baseline={window:{DominionRoleIdentity:require('../role-identity.js')},currentRole:'role1',testAuthRole:'role1',testAuthUser:{uid:'test'},firebaseDbRef:{},productionRoomLoaded:true,productionSyncConflict:false,lastRemoteState:{},appState:{},redemptionClosing:false,pendingCollectionWrites:new Set(),sameRemoteValue:(a,b)=>a===b,id:'r',isReward:true};
 const ctx={...baseline,isRegularTestWriteEnvironment:()=>true};vm.createContext(ctx);
 vm.runInContext(source.slice(c,d)+'function allowed(){'+source.slice(b,e)+' return false;return true;} function transaction(current){'+source.slice(t+'firebaseDbRef.transaction(current => {'.length,u)+'}',ctx);
 for(const currentRole of ['Master','role1','Daisy','role2','unknown',null])for(const testAuthRole of ['Master','role1','Daisy','role2','unknown',null]){
  Object.assign(ctx,baseline,{currentRole,testAuthRole});assert.equal(ctx.allowed(),['Master','role1'].includes(currentRole)&&['Master','role1'].includes(testAuthRole));
 }
 for(const change of [{testAuthUser:null},{firebaseDbRef:null},{productionRoomLoaded:false},{productionSyncConflict:true},{lastRemoteState:null},{redemptionClosing:true},{pendingCollectionWrites:new Set(['rewardLedger'])},{pendingCollectionWrites:new Set(['strafbuch'])},{appState:{rewardLedger:[]}},{appState:{strafbuch:[]}}]){
  Object.assign(ctx,baseline,change);assert.equal(ctx.allowed(),false);
 }
 for(const mode of ['belohnungen','strafen']){
  ctx.isReward=mode==='belohnungen';
  const original={rewardLedger:[{id:'r',amount:5,timestamp:123,redemption:{mode,status:'pending',items:[]}}],strafbuch:[],keep:true};
  const before=JSON.stringify(original),next=ctx.transaction(original);
  assert.equal(next.rewardLedger[0].redemption.completedBy,'Master');assert.equal(next.strafbuch[0].completedBy,'Master');assert.equal(next.rewardLedger[0].amount,5);assert.equal(next.strafbuch[0].redemptionMode,mode);assert.equal(next.keep,true);assert.equal(JSON.stringify(original),before);
  assert.equal(ctx.transaction(next),undefined);
  assert.equal(ctx.transaction({...original,strafbuch:[{id:'redemption-archive:r'}]}),undefined);
 }
});


test('remaining authenticated role checks accept only the intended known role',()=>{
 const c=source.indexOf('function sameKnownRole(left,right)'),d=source.indexOf('function getTaskAssigneeRole(task)',c);
 assert.ok(c>=0&&d>c);
 const roles=['Master','role1','Daisy','role2','unknown',null];
 for(const [name,role,count] of [['acknowledgeMgmtDecision','ROLE_TWO',2],['decideMgmtApplication','ROLE_ONE',2],['restorePushTest4Safely','ROLE_ONE',2],['recoveryCandidate','ROLE_ONE',2],['penaltyNumberRepairAllowed','ROLE_ONE',2],['openSyncConflictReview','ROLE_ONE',10]]){
  const a=source.indexOf('function '+name+'('),b=source.indexOf('\n    }',a);
  assert.ok(a>=0&&b>a,name);
  const checks=[...source.slice(a,b).matchAll(/(!?)sameKnownRole\((currentRole|testAuthRole),window\.DominionRoleIdentity\.(ROLE_ONE|ROLE_TWO)\)/g)];
  assert.equal(checks.length,count,name);
  const ctx={window:{DominionRoleIdentity:require('../role-identity.js')}};vm.createContext(ctx);vm.runInContext(source.slice(c,d),ctx);
  for(const check of checks){
   assert.equal(check[3],role,name);
   for(const value of roles){
    ctx[check[2]]=value;
    const allowed=(role==='ROLE_ONE'?['Master','role1']:['Daisy','role2']).includes(value);
    assert.equal(vm.runInContext(check[0],ctx),check[1]?!allowed:allowed,name);
   }
  }
 }
 assert.equal(/testAuthRole\s*[!=]==?\s*['"](?:Master|Daisy)/.test(source),false);
});


test('local preference namespaces remain stable across role aliases',()=>{
 const identity=require('../role-identity.js');
 const expressions=[...new Set([...source.matchAll(/(?:ACTIVITY_ROLE_FILTER_KEY \+ |ACTIVITY_FILTER_KEY \+ ':' \+ |UPCOMING_FILTER_KEY \+ |'dominion_test_reminder_defaults_'\+)window\.DominionRoleIdentity\.legacyRole\(currentRole\)(?:\+'_'\+kind)?/g)].map(m=>m[0]))];
 assert.equal(expressions.length,4);
 const ctx={window:{DominionRoleIdentity:identity},ACTIVITY_ROLE_FILTER_KEY:'roles:',ACTIVITY_FILTER_KEY:'events',UPCOMING_FILTER_KEY:'upcoming:',kind:'cal'};
 vm.createContext(ctx);
 for(const expression of expressions){
  const key=role=>{ctx.currentRole=role;return vm.runInContext(expression,ctx);};
  assert.equal(key('Master'),key('role1'));
  assert.equal(key('Daisy'),key('role2'));
  assert.notEqual(key('role1'),key('role2'));
 }
});
test('discretion controller reuses the same instance for aliases and rejects unknown roles',()=>{
 const a=source.indexOf('function discretionController()'),b=source.indexOf('\n    }',a);
 assert.ok(a>=0&&b>a);
 const created=[];
 const ctx={DISCRETION_UI_READY:true,currentRole:'Master',localStorage:{},discretionControllers:new Map(),window:{DominionRoleIdentity:require('../role-identity.js'),createDominionDiscretionController:opts=>{const controller={role:opts.role};created.push(controller);return controller;}}};
 vm.createContext(ctx);vm.runInContext(source.slice(a,b+6),ctx);
 const get=role=>{ctx.currentRole=role;return vm.runInContext('discretionController()',ctx);};
 assert.equal(get('Master'),get('role1'));
 assert.equal(get('Daisy'),get('role2'));
 assert.notEqual(get('role1'),get('role2'));
 assert.equal(get('unknown'),null);
 assert.equal(get(null),null);
 assert.equal(created.length,2);
});


test('backend role identity preserves strict claim and account boundaries',()=>{
 const backendSource=require('node:fs').readFileSync(require('node:path').join(__dirname,'../functions/index.js'),'utf8');
 const start=backendSource.indexOf('const ROLE_ONE =');
 const end=backendSource.indexOf('exports.registerTestPushDevice',start);
 const otherStart=backendSource.indexOf('function otherRole(sender)');
 const otherEnd=backendSource.indexOf('function newEntries',otherStart);
 assert.ok(start>=0 && end>start && otherStart>=0 && otherEnd>otherStart);
 const context=require('node:vm').createContext({HttpsError:class extends Error{constructor(code,message){super(message);this.code=code;}}});
 require('node:vm').runInContext(backendSource.slice(start,end)+backendSource.slice(otherStart,otherEnd)+';globalThis.identity={ROLE_ONE,ROLE_TWO,ROLE_UIDS,verifiedRole,otherRole};',context);
 const {ROLE_ONE,ROLE_TWO,ROLE_UIDS,verifiedRole,otherRole}=context.identity;
 assert.notEqual(ROLE_UIDS[ROLE_ONE],ROLE_UIDS[ROLE_TWO]);
 const roles=[ROLE_ONE,ROLE_TWO,'role1','role2','unknown','',null,undefined,'__proto__'];
 const uids=[ROLE_UIDS[ROLE_ONE],ROLE_UIDS[ROLE_TWO],'wrong-account','',null,undefined];
 for(const role of roles){
  for(const uid of uids){
   const request={auth:{uid,token:{dominionTestRole:role}}};
   if((role===ROLE_ONE||role===ROLE_TWO)&&uid===ROLE_UIDS[role])assert.equal(verifiedRole(request),role);
   else assert.throws(()=>verifiedRole(request),{code:'permission-denied'});
  }
  assert.equal(otherRole(role),role===ROLE_ONE?ROLE_TWO:role===ROLE_TWO?ROLE_ONE:null);
 }
 for(const request of [{},{auth:null},{auth:{}},{auth:{token:{}}}])assert.throws(()=>verifiedRole(request),{code:'permission-denied'});
});


test('backend notification guards preserve historical role routing',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../functions/index.js'),'utf8');
 const vm=require('node:vm');
 const start=source.indexOf('const ROLE_ONE =');
 const end=source.indexOf('const ROLE_UIDS',start);
 const a=source.indexOf('function otherRole(sender)');
 const b=source.indexOf('function newEntries',a);
 const ctx=vm.createContext({});
 vm.runInContext(source.slice(start,end)+source.slice(a,b),ctx);
 const expressions=[
 ['actor!==ROLE_ONE || item.assignee!==ROLE_TWO',(actor,assignee,role1,role2)=>actor!==role1||assignee!==role2],
 ["old.status===item.status || actor!==ROLE_TWO || item.status!=='review'",(actor,assignee,role1,role2)=>actor!==role2],
 ['author!==ROLE_TWO',(actor,assignee,role1,role2)=>actor!==role2],
 ['!ROLES.has(entry.role)',(actor,assignee,role1,role2)=>actor!==role1&&actor!==role2],
 ['otherRole(entry.role)',(actor,assignee,role1,role2)=>actor===role1?role2:actor===role2?role1:null]
 ];
 const role1=vm.runInContext('ROLE_ONE',ctx),role2=vm.runInContext('ROLE_TWO',ctx);
 const roles=[role1,role2,'role1','role2','unknown',null,undefined];
 for(const [expr,expected] of expressions){
  assert.ok(source.includes(expr),expr);
  for(const actor of roles)for(const assignee of roles){
   Object.assign(ctx,{actor,author:actor,entry:{role:actor},old:{status:'open'},item:{assignee,status:'review'}});
   assert.equal(vm.runInContext(expr,ctx),expected(actor,assignee,role1,role2),expr);
  }
 }
});

test('mobile legacy role boundaries reject invalid roles including null', async()=>{
 const files=require('../mobile/private-files.js');
 const discretion=require('../mobile/discretion.js');
 const profiles=require('../mobile/profile-image-store.js');
 const roles=['Master','Daisy',null,undefined,'','role1','role2','unknown','master','Daisy ','__proto__',0,false,{}];
 for(const role of roles){
  const valid=role==='Master'||role==='Daisy';
  const session=()=>({uid:'test-user',role});
  const api=files({channel:'test',session});
  const storage={getItem:()=>null,setItem:()=>{}};
  const paths=[];
  const database={ref:key=>{paths.push(key);return {child(key){paths.push(key);return this;},async once(){return {val:()=>null};}};}};
  const store=profiles({database,channel:'test',session,model:{normalize:v=>v}});
  const target=profiles({database,channel:'test',session:()=>({uid:'test-user',role:'Master'}),model:{normalize:v=>v}});
  if(valid){
   assert.doesNotThrow(()=>api.recoveryJournal({}));
   assert.doesNotThrow(()=>discretion.createState(storage,role));
   await store.read('Master');
   await target.read(role);
   assert.deepEqual(paths,['privateProfileImages','test','Master','privateProfileImages','test',role]);
  }else{
   assert.throws(()=>api.recoveryJournal({}),/Anmeldung erforderlich/);
   assert.throws(()=>discretion.createState(storage,role),/Ungültige Rolle/);
   await assert.rejects(store.read('Master'),/Anmeldung erforderlich/);
   await assert.rejects(target.read(role),/Ungültige Rolle/);
   assert.deepEqual(paths,[]);
  }
 }
});


test('display names resolve legacy and neutral roles without mixing discretion modes',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const vm=require('node:vm');
 const a=source.indexOf('function getDisplayName(roleKey)');
 const b=source.indexOf('// Quick role toggles',a);
 assert.ok(a>=0&&b>a);
 const ctx=vm.createContext({window:{DominionRoleIdentity:require('../role-identity.js')},appState:{basics:{}},enabled:false});
 vm.runInContext('function discretionEnabled(){return enabled;}\n'+source.slice(a,b),ctx);
 for(const basics of [{},{masterName:'',daisyName:'',neutralMasterName:'',neutralDaisyName:''},{masterName:'Alpha',daisyName:'Beta',neutralMasterName:'Gamma',neutralDaisyName:'Delta'},{masterName:'Alpha',neutralDaisyName:'Delta'}]){
  ctx.appState.basics=basics;
  for(const enabled of [false,true]){
   ctx.enabled=enabled;
   for(const role of ['Master','Daisy','role1','role2','unknown',null,undefined]){
    ctx.role=role;
    const one=role==='Master'||role==='role1',two=role==='Daisy'||role==='role2';
    const stored=one?(basics.masterName||'Person 1'):two?(basics.daisyName||'Person 2'):role;
    const neutral=one?(basics.neutralMasterName||'Person 1'):two?(basics.neutralDaisyName||'Person 2'):'';
    assert.equal(vm.runInContext('storedRoleName(role)',ctx),stored);
    assert.equal(vm.runInContext('neutralRoleName(role)',ctx),neutral);
    assert.equal(vm.runInContext('getDisplayName(role)',ctx),enabled?(one||two?neutral:'Unbekannte Person'):stored);
   }
  }
 }
});
