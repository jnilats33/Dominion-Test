'use strict';

// Dominion-Test: backend scaffold. No deployment before secure client authentication
// and restricted RTDB rules are configured.
const { onValueCreated, onValueWritten } = require('firebase-functions/v2/database');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { getApp, initializeApp } = require('firebase-admin/app');
const { getDatabase, getDatabaseWithUrl } = require('firebase-admin/database');
const { profilePatch, readProfile, saveProfile } = require('./test-profiles');
const { getMessaging } = require('firebase-admin/messaging');
const logger = require('firebase-functions/logger');

initializeApp();

const ROOM = 'dominion-test-20261114-isolated';
const REGION = 'europe-west1';
// Historical wire identifiers: keep exact claims and database keys until coordinated migration.
const ROLE_ONE = 'Master';
const ROLE_TWO = 'Daisy';
const ROLES = new Set([ROLE_ONE, ROLE_TWO]);
const ROLE_UIDS = Object.freeze({
  [ROLE_ONE]: 'ctgxl53FnFfeG75Z3tCiDnijbG43',
  [ROLE_TWO]: 'WH2QtbiWtdcIPgo2VuXu1xPyhD13',
});

function verifiedRole(request) {
  // Match the same UID + custom-claim pair required by the live RTDB rules.
  const role = request.auth?.token?.dominionTestRole;
  const uid = request.auth?.uid;
  if (!ROLES.has(role) || ROLE_UIDS[role] !== uid)
    throw new HttpsError('permission-denied', 'Verified test role and account required.');
  return role;
}

exports.registerTestPushDevice = onCall({
  region: REGION,
  maxInstances: 2,
  enforceAppCheck: true,
}, async (request) => {
  const role = verifiedRole(request);
  const { token, deviceId } = request.data || {};
  if (typeof token !== 'string' || token.length < 50 || token.length > 4096 ||
      typeof deviceId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(deviceId)) {
    throw new HttpsError('invalid-argument', 'Invalid device registration.');
  }
  // Token paths are server-owned and must be denied to RTDB clients.
  const updatedAt = Date.now();
  const result = await getDatabase().ref(`pushDevices/${ROOM}`).transaction(current => {
    const devices = current || {};
    const previous = devices[role]?.[deviceId];
    const discretion = previous?.token === token && previous.discretion === true;
    for (const existingRole of ROLES) {
      const entries = devices[existingRole] || {};
      for (const [id, entry] of Object.entries(entries)) {
        if (id === deviceId || entry?.token === token) delete entries[id];
      }
      devices[existingRole] = entries;
    }
    devices[role][deviceId] = { token, updatedAt, discretion };
    return devices;
  });
  if (!result.committed) throw new HttpsError('aborted', 'Device registration not committed.');
  logger.info('test_push_device_registered', { role });
  return { registered: true };
});

exports.setTestPushDeviceDiscretion = onCall({region:REGION,maxInstances:2,enforceAppCheck:true},async request=>{
  const role=verifiedRole(request);
  const {token,deviceId,enabled}=request.data||{};
  if(typeof token!=='string'||token.length<50||token.length>4096||typeof deviceId!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(deviceId)||typeof enabled!=='boolean')
    throw new HttpsError('invalid-argument','Invalid device preference.');
  const result=await getDatabase().ref(`pushDevices/${ROOM}/${role}/${deviceId}`).transaction(entry=>entry?.token===token?{...entry,discretion:enabled}:undefined);
  if(!result.committed)throw new HttpsError('failed-precondition','Device registration required.');
  return {saved:true};
});

exports.unregisterTestPushDevice = onCall({
  region: REGION, maxInstances: 2, enforceAppCheck: true,
}, async request => {
  const role = verifiedRole(request);
  const { token, deviceId } = request.data || {};
  if (typeof token !== 'string' || token.length < 50 || token.length > 4096 ||
      typeof deviceId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(deviceId))
    throw new HttpsError('invalid-argument', 'Invalid device registration.');
  const result = await getDatabase().ref(`pushDevices/${ROOM}/${role}/${deviceId}`).transaction(entry =>
    entry?.token === token ? null : undefined);
  const removed = result.committed;
  const absent = !result.snapshot.exists();
  logger.info('test_push_device_unregistered', {role, removed, absent});
  return { unregistered: removed || absent };
});

// New function name deliberately leaves the deployed legacy trigger untouched.
// Deploy only notifyTestChatV2 after checking the Firebase project and region.
exports.notifyTestChatV2 = onValueCreated({
  ref: `/rooms/${ROOM}/chatV2/{messageId}`,
  instance: 'dominionapp-45bfa-default-rtdb',
  region: REGION,
  maxInstances: 2,
  retry: false,
}, async (event) => {
  const message = event.data.val();
  if (!message || !ROLES.has(message.sender) ||
      typeof message.id !== 'string' || message.id !== event.params.messageId) {
    logger.warn('test_push_skipped_invalid_message', {
      hasMessage: !!message,
      senderRoleValid: ROLES.has(message?.sender),
      messageIdValid: typeof message?.id === 'string' && message.id === event.params.messageId,
    });
    return;
  }

  const recipient = otherRole(message.sender);
  const chatPreference = await getDatabase().ref('pushPreferences/'+ROOM+'/'+recipient+'/chat').get();
  if (chatPreference.val() === false) return;
  logger.info('test_push_message_received', { sender: message.sender, recipient });

  const devicesSnapshot = await getDatabase().ref(`pushDevices/${ROOM}/${recipient}`).get();
  const devices = devicesSnapshot.val() || {};
  const entries = Object.entries(devices).filter(([, v]) => typeof v?.token === 'string' && v.discretion !== true);
  logger.info('test_push_recipient_devices', { recipient, registeredDevices: entries.length });
  if (!entries.length) return;

  const selected = entries.slice(0, 500); // FCM multicast limit.
  const tokens = selected.map(([, v]) => v.token);
  try {
    const response = await getMessaging().sendEachForMulticast({
      tokens,
      data: {
        recipient,
        title: 'Dominion-Test',
        body: message.audio ? 'Neue Sprachnachricht' : message.image ? 'Neue Bildnachricht' : 'Neue Chatnachricht',
        url: 'https://jnilats33.github.io/Dominion-Test/',
      },
      android: { priority: 'high' },
      webpush: { fcmOptions: { link: 'https://jnilats33.github.io/Dominion-Test/' } },
    });
    const invalid = [];
    const errorCounts = {};
    response.responses.forEach((result, i) => {
      if (!result.success) {
        const code = result.error?.code || 'unknown';
        errorCounts[code] = (errorCounts[code] || 0) + 1;
        if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(code)) {
          invalid.push(selected[i][0]);
        }
      }
    });
    logger.info('test_push_fcm_result', {
      recipient,
      successCount: response.successCount,
      failureCount: response.failureCount,
      errorCounts,
    });
    await Promise.all(invalid.map(id => getDatabase().ref(`pushDevices/${ROOM}/${recipient}/${id}`).remove()));
  } catch (error) {
    logger.error('test_push_send_exception', { recipient, code: error.code || 'unknown' });
    throw error;
  }
});



const PUSH_EVENTS = new Set(['chat','task','taskReview','taskDone','taskRejected','taskWithdrawn','taskCorrected','calendar','shopping','rewards','penalty','taskReminder','calendarReminder','rules']);
const PUSH_PREF_PATH = 'pushPreferences/' + ROOM;
exports.getTestPushPreferences = onCall({region:REGION,maxInstances:2,enforceAppCheck:true},async request => {
  const role=verifiedRole(request);
  const snapshot=await getDatabase().ref(PUSH_PREF_PATH+'/'+role).get();
  const saved=snapshot.val() || {};
  return {preferences:Object.fromEntries([...PUSH_EVENTS].map(key=>[key,saved[key]!==false])),reminderDefaults:saved.reminderDefaults||null};
});
exports.setTestPushPreference = onCall({region:REGION,maxInstances:2,enforceAppCheck:true},async request => {
  const role=verifiedRole(request);
  const {event,enabled}=request.data || {};
  if(!PUSH_EVENTS.has(event)||typeof enabled!=='boolean')
    throw new HttpsError('invalid-argument','Invalid push preference.');
  await getDatabase().ref(PUSH_PREF_PATH+'/'+role+'/'+event).set(enabled);
  return {saved:true};
});

const REMINDER_OFFSETS = new Set([0,5,15,30,60,120,240,1440,2880,4320,10080,20160]);
exports.setTestReminderDefaults = onCall({region:REGION,maxInstances:2,enforceAppCheck:true},async request=>{
  const role=verifiedRole(request), data=request.data||{}, result={};
  for(const kind of ['task','cal']){
    const d=data[kind];
    if(!d||typeof d.enabled!=='boolean'||!Array.isArray(d.offsets)||d.offsets.length>12||!d.offsets.every(n=>REMINDER_OFFSETS.has(n)))throw new HttpsError('invalid-argument','Invalid reminder defaults.');
    result[kind]={enabled:d.enabled,offsets:[...new Set(d.offsets)],recipient:'assignee'};
  }
  await getDatabase().ref(PUSH_PREF_PATH+'/'+role+'/reminderDefaults').set(result);
  return {saved:true,defaults:result};
});

const profileOptions = { region: REGION, maxInstances: 2, enforceAppCheck: true };
function verifiedProfileRole(request) {
  const role = verifiedRole(request);
  if (!request.app) throw new HttpsError('unauthenticated', 'App Check required.');
  const project = getApp().options.projectId || process.env.GCLOUD_PROJECT;
  if (project !== TEST_PROJECT || (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== project))
    throw new HttpsError('failed-precondition', 'TEST project required.');
  return role;
}

function testProfileRef(role) {
  return getDatabaseWithUrl(TEST_DATABASE_URL).ref('profilesPrivate/' + ROOM + '/' + ROLE_UIDS[role]);
}

exports.getTestProfile = onCall(profileOptions, async request => {
  const role = verifiedProfileRole(request);
  const requested = request.data?.role;
  const target = requested === 'role1' || requested === ROLE_ONE ? ROLE_ONE
    : requested === 'role2' || requested === ROLE_TWO ? ROLE_TWO : null;
  if (!ROLES.has(target)) throw new HttpsError('invalid-argument', 'Invalid profile role.');
  try {
    return readProfile((await testProfileRef(target).get()).val(), target === role);
  } catch {
    throw new HttpsError('unavailable', 'Profile could not be loaded.');
  }
});

exports.saveTestProfile = onCall(profileOptions, async request => {
  const role = verifiedProfileRole(request);
  const patch = profilePatch(request.data, new Date().toISOString().slice(0, 10));
  if (!patch) throw new HttpsError('invalid-argument', 'Invalid profile update.');
  let saved;
  try {
    saved = await saveProfile(testProfileRef(role), patch);
  } catch {
    throw new HttpsError('unavailable', 'Profile could not be saved.');
  }
  if (!saved) throw new HttpsError('aborted', 'Profile changed; reload before saving.');
  return saved;
});

// Reuse the existing test FCM device registry and delivery mechanism.
// These listeners do not modify app data and are scoped to the isolated test room.
async function notifyOtherRole(sender, recipient, title, body, kind, preferenceKey = kind, neutral = false) {
  if (!ROLES.has(sender) || !ROLES.has(recipient) || sender === recipient) return;
  return notifyRole(recipient,title,body,kind,preferenceKey,neutral);
}
async function notifyRole(recipient,title,body,kind,preferenceKey=kind,neutral=false) {
  if (!ROLES.has(recipient)) return {status:'invalid_recipient'};
  if (!PUSH_EVENTS.has(preferenceKey)) return {status:'invalid_preference'};
  const preference=await getDatabase().ref(PUSH_PREF_PATH+'/'+recipient+'/'+preferenceKey).get();
  if (preference.val() === false) { logger.info('test_push_preference_disabled',{recipient,preferenceKey}); return {status:'disabled'}; }
  const snapshot = await getDatabase().ref(`pushDevices/${ROOM}/${recipient}`).get();
  const devices = Object.entries(snapshot.val() || {}).filter(([, value]) => typeof value?.token === 'string' && (value.discretion !== true || neutral === true));
  logger.info('test_push_device_count',{kind,recipient,count:devices.length});
  if (!devices.length) { logger.info('test_push_no_devices',{kind,recipient}); return {status:'no_devices'}; }
  const selected = devices.slice(0, 500);
  const response = await getMessaging().sendEachForMulticast({
    tokens: selected.map(([, value]) => value.token),
    data: {
      recipient,
      title: neutral === true ? 'Dominion TEST' : String(title).slice(0, 100),
      body: neutral === true ? 'Neue Aktivität' : String(body).slice(0, 220),
      kind,
      neutral: neutral === true ? 'true' : 'false',
      issuedAt: String(Date.now()),
      url: 'https://jnilats33.github.io/Dominion-Test/',
    },
    android: { priority: 'high', ...(neutral === true ? {ttl:60000} : {}) },
      webpush: { ...(neutral === true ? {headers:{TTL:'60'}} : {}), fcmOptions: { link: 'https://jnilats33.github.io/Dominion-Test/' } },
  });
  const invalid = [];
  response.responses.forEach((result, index) => {
    if (!result.success && ['messaging/registration-token-not-registered',
      'messaging/invalid-registration-token'].includes(result.error?.code)) {
      invalid.push(selected[index][0]);
    }
  });
  await Promise.all(invalid.map(id => getDatabase().ref(`pushDevices/${ROOM}/${recipient}/${id}`).remove()));
  logger.info('test_push_domain_result', {kind, recipient, successCount: response.successCount,
    failureCount: response.failureCount});
  return {status:response.failureCount===0?'accepted':response.successCount>0?'partial':'failed',successCount:response.successCount,failureCount:response.failureCount};
}

function otherRole(sender) {
  return sender === ROLE_ONE ? ROLE_TWO : sender === ROLE_TWO ? ROLE_ONE : null;
}

function newEntries(before, after) {
  const previousIds = new Set((Array.isArray(before) ? before : []).filter(Boolean).map(item => item.id));
  return (Array.isArray(after) ? after : []).filter(item =>
    item && typeof item.id === 'string' && !previousIds.has(item.id));
}

exports.notifyTestTaskCreated = onValueWritten({
  ref: `/rooms/${ROOM}/mgmt/aufgaben`,
  instance: 'dominionapp-45bfa-default-rtdb',
  region: REGION, maxInstances: 2, retry: false,
}, async (event) => {
  const before=event.data.before.val(), after=event.data.after.val();
  const created = newEntries(before, after);
  logger.info('test_task_created_scan',{beforeArray:Array.isArray(before),afterArray:Array.isArray(after),beforeCount:Object.keys(before||{}).length,afterCount:Object.keys(after||{}).length,createdCount:created.length});
  for (const task of created.slice(0, 20)) {
    const sender = task.createdBy;
    logger.info('test_task_created_candidate',{id:task.id,sender:ROLES.has(sender)?sender:'invalid',recipient:ROLES.has(task.assignee)?task.assignee:'invalid'});
    if (!ROLES.has(sender) || task.assignee !== otherRole(sender)) { logger.info('test_task_created_skipped',{id:task.id,reason:'role_mismatch'}); continue; }
    await notifyOtherRole(sender, task.assignee, 'Neue Aufgabe für dich',
      `${sender} hat dir eine Aufgabe zugewiesen: ${task.title || 'Ohne Titel'}`, 'task', 'task', task.discreet===false);
  }
});

exports.notifyTestCalendarChanged = onValueWritten({
  ref: `/rooms/${ROOM}/kalender`,
  instance: 'dominionapp-45bfa-default-rtdb',
  region: REGION, maxInstances: 2, retry: false,
}, async (event) => {
  const before = Array.isArray(event.data.before.val()) ? event.data.before.val() : [];
  const after = Array.isArray(event.data.after.val()) ? event.data.after.val() : [];
  const oldById = new Map(before.filter(item => item?.id).map(item => [item.id, item]));
  const notifiedGroups = new Set();
  for (const entry of after) {
    if (!entry?.id) continue;
    const previous = oldById.get(entry.id);
    const sender = previous ? entry.lastEditedBy : entry.createdBy;
    // For edits, the editor must be recorded by the client; never guess who changed it.
    if (!ROLES.has(sender) || entry.owner !== otherRole(sender)) continue;
    if (previous && ['title','date','time','endDate','endTime','owner'].every(key =>
      (previous[key] || '') === (entry[key] || ''))) continue;
    const dedupeKey = `${entry.groupId || entry.id}:${sender}:${previous ? 'edit' : 'new'}`;
    if (notifiedGroups.has(dedupeKey)) continue;
    notifiedGroups.add(dedupeKey);
    await notifyOtherRole(sender, entry.owner,
      previous ? 'Termin geändert' : 'Neuer Termin für dich',
      `${sender} hat ${previous ? 'deinen Termin geändert' : 'einen Termin eingetragen'}: ${entry.title || 'Ohne Titel'} (${entry.date || ''} ${entry.time || ''})`,
      previous ? 'calendar-updated' : 'calendar-created', 'calendar', entry.discreet===false && after.filter(x=>x && (x.groupId||x.id)===(entry.groupId||entry.id)).every(x=>x.discreet===false));
  }
});


function changedRows(before,after) {
  const prev=new Map((Array.isArray(before)?before:[]).filter(x=>x?.id).map(x=>[x.id,x]));
  return (Array.isArray(after)?after:[]).filter(x=>x?.id && JSON.stringify(prev.get(x.id))!==JSON.stringify(x))
    .map(x=>({old:prev.get(x.id),item:x}));
}
function changedFields(old,item,keys) {
  return keys.some(key => JSON.stringify(old?.[key] ?? null) !== JSON.stringify(item?.[key] ?? null));
}
exports.notifyTestShopping = onValueWritten({
  ref:`/rooms/${ROOM}/einkauf`,instance:'dominionapp-45bfa-default-rtdb',
  region:REGION,maxInstances:2,retry:false
},async event=>{
  for(const {old,item} of changedRows(event.data.before.val(),event.data.after.val()).slice(0,20)){
    if(old && !changedFields(old,item,['name','note','done']))continue;
    const actor=old?item.lastEditedBy:item.createdBy;
    if(!ROLES.has(actor))continue;
    await notifyOtherRole(actor,otherRole(actor),'Einkaufsliste',
      old?'Einkaufsartikel geändert':'Neuer Einkaufsartikel','shopping','shopping',item.discreet===false);
  }
});
exports.notifyTestPenalty = onValueWritten({
  ref:`/rooms/${ROOM}/strafbuch`,instance:'dominionapp-45bfa-default-rtdb',
  region:REGION,maxInstances:2,retry:false
},async event=>{
  for(const {old,item} of changedRows(event.data.before.val(),event.data.after.val()).slice(0,20)){
    if(old && !changedFields(old,item,['reason','measure','resolved']))continue;
    const actor=old?item.lastEditedBy:item.createdBy;
    if(!ROLES.has(actor))continue;
    await notifyOtherRole(actor,otherRole(actor),'Strafbuch',
      old?'Strafbucheintrag geändert':'Neuer Strafbucheintrag','penalty');
  }
});
exports.notifyTestTaskReview = onValueWritten({
  ref:`/rooms/${ROOM}/mgmt/aufgaben`,instance:'dominionapp-45bfa-default-rtdb',
  region:REGION,maxInstances:2,retry:false
},async event=>{
  const before=event.data.before.val(), after=event.data.after.val();
  const remaining=new Set((Array.isArray(after)?after:[]).filter(Boolean).map(t=>t.id));
  const removed=(Array.isArray(before)?before:[]).filter(t=>t?.id && t.assignee===ROLE_TWO && !remaining.has(t.id));
  if(removed.length){
    const feed=(await getDatabase().ref(`rooms/${ROOM}/activityFeed`).get()).val();
    const entries=Array.isArray(feed)?feed:[];
    for(const task of removed){
      const match=entries.find(e=>e?.eventType==='taskWithdrawn' && e.withdrawnTaskId===task.id &&
        e.actorRole===ROLE_ONE && e.recipientRole===ROLE_TWO &&
        typeof e.timestamp==='number' && Math.abs(Date.parse(event.time)-e.timestamp)<300000);
      if(!match)continue;
      logger.info('test_task_push_classified',{preferenceKey:'taskWithdrawn'});
      await notifyOtherRole(ROLE_ONE,ROLE_TWO,'Aufgabenabschluss','Eine Aufgabe wurde zurückgezogen.','task-review','taskWithdrawn');
    }
  }
  for(const {old,item} of changedRows(before,after)){
    if(!old)continue;
    const actor=item.lastEditedBy;
    const closed=['done','rejected'].includes(item.status);
    if(closed){
      if(actor!==ROLE_ONE || item.assignee!==ROLE_TWO)continue;
      if(old.status===item.status && old.closedAt===item.closedAt)continue;
      const corrected=['done','rejected'].includes(old.status);
      const key=corrected?'taskCorrected':item.status==='done'?'taskDone':'taskRejected';
      logger.info('test_task_push_classified',{preferenceKey:key});
      await notifyOtherRole(ROLE_ONE,ROLE_TWO,'Aufgabenabschluss',
        corrected?'Ein Aufgabenabschluss wurde korrigiert.':item.status==='done'?'Eine Aufgabe wurde als erledigt abgeschlossen.':'Eine Aufgabe wurde als nicht erledigt abgeschlossen.',
        'task-review',key,item.discreet===false);
      continue;
    }
    if(old.status===item.status || actor!==ROLE_TWO || item.status!=='review')continue;
    logger.info('test_task_push_classified',{preferenceKey:'taskReview'});
    await notifyOtherRole(ROLE_TWO,ROLE_ONE,'Aufgaben zur Prüfung','Eine Aufgabe wurde zur Prüfung gemeldet.','task-review','taskReview',item.discreet===false);
  }
});
exports.notifyTestRewards = onValueWritten({
  ref:`/rooms/${ROOM}/rewardLedger`,instance:'dominionapp-45bfa-default-rtdb',
  region:REGION,maxInstances:2,retry:false
},async event=>{
  for(const {old,item} of changedRows(event.data.before.val(),event.data.after.val()).slice(0,20)){
    if(old && (old.redemption?.status === item.redemption?.status ||
        item.redemption?.status !== 'completed'))continue;
    if(!old && !item.redemption)continue;
    const actor=old?item.redemption?.completedBy:item.actorRole;
    if(!ROLES.has(actor))continue;
    await notifyOtherRole(actor,otherRole(actor),'Belohnungen und Einlösungen',
      old?'Einlösung abgeschlossen':'Neue Einlösung','rewards');
  }
});

 
// TEST only. Local calendar and datetime-local fields use Europe/Berlin.
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { createHash } = require('node:crypto');
const { TEST_PROJECT, TEST_DATABASE_URL, runTestTaskDeadlines } = require('./task-deadlines');
const reminderZone = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function reminderTime(value) {
  if(typeof value!=='string')return NaN;
  if(/(?:Z|[+-]\d\d:\d\d)$/.test(value))return Date.parse(value);
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if(!m)return NaN;
  const target=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+(m[6]||0));
  // Validate both possible offsets, reject nonexistent spring-forward times,
  // choose the earlier occurrence in the autumn overlap.
  for(const offset of [120,60]){
    const candidate=target-offset*60000;
    const p=Object.fromEntries(reminderZone.formatToParts(candidate).map(x=>[x.type,x.value]));
    if(Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)===target)return candidate;
  }
  return NaN;
}
function reminderCandidates(room,now,diagnose=false){
  const result=new Map();
  for(const [kind,items] of [['taskReminder',room.mgmt?.aufgaben],['calendarReminder',room.kalender]]){
    for(const item of Object.values(items||{})){
      if(!item||typeof item.id!=='string')continue;
      const task=kind==='taskReminder';
      if(task&&!['open','overdue'].includes(item.status))continue;
      // Old single-value reminders were never active server-side: only explicit new configurations.
      const d=item.reminders;if(!d?.enabled)continue;
      const at=reminderTime(task?item.deadline:item.date+'T'+(item.time||'00:00'));
      if(!Number.isFinite(at))continue;
      const recipients=d.recipient==='both'?[...ROLES]:d.recipient==='assignee'?[task?item.assignee:item.owner]:[d.recipient];
      for(const offset of new Set(Object.values(d.offsets||{}))){
        if(![0,5,15,30,60,120,240,1440,2880,4320,10080,20160].includes(offset))continue;
        // An overdue task may still receive its deadline reminder, never a late advance reminder.
        if(task&&item.status==='overdue'&&offset!==0)continue;
        const due=at-offset*60000;
        if(diagnose && Math.abs(due-now)<=180000) logger.info('test_reminder_evaluation',{id:item.id,kind,offset,due,now,configuredAt:d.configuredAt||null,eligible:!(due>now||due<=now-120000||(Number.isFinite(d.configuredAt)&&due<d.configuredAt))});
        if(due>now||due<=now-120000||(Number.isFinite(d.configuredAt)&&due<d.configuredAt))continue;
        for(const recipient of recipients.filter(r=>ROLES.has(r))){
          const identity=task?item.id:(item.groupId||item.id);
          const key=createHash('sha256').update(JSON.stringify([kind,identity,at,offset,recipient])).digest('hex');
          const previous=result.get(key);
          result.set(key,{key,kind,recipient,at,due,title:String(item.title||''),id:item.id,neutral:item.discreet===false&&(!previous||previous.neutral===true)});
        }
      }
    }
  }
  return [...result.values()];
}
// Invoked by the TEST Cloud Scheduler identity, with no user callable.
exports.processTestTaskDeadlines = onSchedule({
  schedule: 'every 1 minutes', timeZone: 'Europe/Berlin', region: REGION,
  maxInstances: 1, retryCount: 0
}, async () => {
  const project = getApp().options.projectId || process.env.GCLOUD_PROJECT;
  if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== project) return;
  try {
    await runTestTaskDeadlines({
      project, configuredStart: process.env.DOMINION_TEST_TASK_DEADLINES_START_UTC,
      openRoom: url => getDatabaseWithUrl(url).ref('rooms/' + ROOM),
      now: Date.now(), deadlineTime: reminderTime,
      isRoleTwo: role => typeof role === 'string' && ['daisy', 'role2'].includes(role.trim().toLowerCase()),
      actorRole: ROLE_ONE
    });
  } catch {
    // Omit task and ledger data from scheduler diagnostics.
    logger.error('test_task_deadline_transaction_failed');
    throw new Error('TEST task deadline transaction failed.');
  }
});

exports.sendTestReminders = onSchedule({schedule:'every 1 minutes',timeZone:'Europe/Berlin',region:REGION,maxInstances:1,retryCount:0},async()=>{
  const db=getDatabase(),now=Date.now();
  const roomRef=db.ref('rooms/'+ROOM), ledger=db.ref('reminderDispatch/'+ROOM);
  const room=(await roomRef.get()).val()||{};
  for(const candidate of reminderCandidates(room,now,true)){
    logger.info('test_reminder_candidate',{id:candidate.id,kind:candidate.kind,recipient:candidate.recipient,due:candidate.due});
    // Recheck current item and recipient before claiming a delivery.
    const current=(await roomRef.get()).val()||{};
    const fresh=reminderCandidates(current,Date.now()).find(x=>x.key===candidate.key);
    if(!fresh){logger.info('test_reminder_skipped',{id:candidate.id,reason:'recheck',due:candidate.due});continue;}
    const claim=await ledger.child(candidate.key).transaction(v=>v==null?{claimedAt:now}:undefined);
    if(!claim.committed){logger.info('test_reminder_skipped',{id:candidate.id,reason:'already_claimed',due:candidate.due});continue;}
    try{
      const outcome=await notifyRole(candidate.recipient,candidate.kind==='taskReminder'?'Aufgabenerinnerung':'Terminerinnerung',fresh.title,fresh.kind,fresh.kind,fresh.neutral===true);
      await ledger.child(candidate.key).update({outcome,finishedAt:Date.now()});
      logger.info('test_reminder_outcome',{key:candidate.key,...outcome});
    }catch(error){
      logger.error('test_reminder_delivery_failed',{key:candidate.key,error:String(error)});
      await ledger.child(candidate.key).update({outcome:{status:'uncertain'},finishedAt:Date.now()});
    }
  }
  const old=await ledger.orderByChild('claimedAt').endAt(now-30*86400000).limitToFirst(100).get();
  if(old.exists()){const updates={};old.forEach(x=>{updates[x.key]=null;});await ledger.update(updates);}
});

exports.notifyTestRuleApplications = onValueWritten({ref:`/rooms/${ROOM}/mgmtApplications`,instance:'dominionapp-45bfa-default-rtdb',region:REGION,maxInstances:2,retry:false},async event=>{
  const before=new Map(Object.values(event.data.before.val()||{}).filter(Boolean).map(a=>[a.id,a]));
  for(const a of Object.values(event.data.after.val()||{}).filter(Boolean)){
    if(a.category!=='regeln'||typeof a.id!=='string')continue;
    const author=a.submittedBy||a.history?.[0]?.role||a.item?.createdBy;
    if(author!==ROLE_TWO)continue;
    const old=before.get(a.id);
    if(old?.status===a.status)continue;
    const title=String(a.item?.title||'Regel');
    if(a.status==='pending')await notifyRole(ROLE_ONE,'Regelvorschlag zur Prüfung',title,'rules');
    else if(['approved','rejected','revision'].includes(a.status)&&old?.status==='pending')
      await notifyRole(ROLE_TWO,({approved:'Regelvorschlag freigegeben',rejected:'Regelvorschlag abgelehnt',revision:'Regelvorschlag: Nachbesserung'})[a.status],title,'rules');
  }
});

// Catalog applications are distinct from penalty ledger and reward redemption events.
exports.notifyTestCatalogApplications = onValueWritten({ref:`/rooms/${ROOM}/mgmtApplications`,instance:'dominionapp-45bfa-default-rtdb',region:REGION,maxInstances:2,retry:false},async event=>{
  const before=new Map(Object.values(event.data.before.val()||{}).filter(Boolean).map(a=>[a.id,a]));
  for(const a of Object.values(event.data.after.val()||{}).filter(Boolean)){
    const kind=a.category==='strafen'?'penalty':a.category==='belohnungen'?'rewards':null;
    if(!kind||typeof a.id!=='string')continue;
    const author=a.submittedBy||a.history?.[0]?.role||a.item?.createdBy;
    if(author!==ROLE_TWO)continue;
    const old=before.get(a.id);
    if(old?.status===a.status)continue;
    const label=kind==='penalty'?'Strafantrag':'Belohnungsantrag';
    if(a.status==='pending')await notifyRole(ROLE_ONE,label,'Neuer Antrag zur Prüfung',kind);
    else if(['approved','rejected','revision'].includes(a.status)&&old?.status==='pending')
      await notifyRole(ROLE_TWO,label,({approved:'Antrag freigegeben',rejected:'Antrag abgelehnt',revision:'Nachbesserung erforderlich'})[a.status],kind);
  }
});

exports.notifyTestRuleChanges = onValueWritten({ref:`/rooms/${ROOM}/ruleHistory`,instance:'dominionapp-45bfa-default-rtdb',region:REGION,maxInstances:2,retry:false},async event=>{
  const before=new Set(Object.values(event.data.before.val()||{}).filter(Boolean).map(a=>a.id));
  for(const entry of Object.values(event.data.after.val()||{}).filter(Boolean)){
    if(!entry.id||before.has(entry.id)||entry.action==='Antrag freigegeben')continue;
    if(!ROLES.has(entry.role))continue;
    const recipient=otherRole(entry.role);
    const changes=Object.values(entry.changes||{}).filter(Boolean);
    const title=changes.find(x=>entry.id.startsWith('rule-history-'+x.id+'-'))?.title||'Regelwerk';
    await notifyRole(recipient,'Regelwerk: '+String(entry.action||'Geändert'),String(title),'rules');
  }
});

// Lovense TEST: isolated connectivity endpoint.
exports.lovenseTestCallback = require(
  'firebase-functions/v2/https'
).onRequest({
  region: REGION,
  maxInstances: 2,
  timeoutSeconds: 30,
  memory: '256MiB'
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    return res.status(200).json({
      service: 'Dominion Lovense TEST',
      status: 'ready',
      pairingEnabled: true
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).end();
  }

  if (!req.is('application/json')) {
    return res.status(415).end();
  }

  if (req.rawBody?.length > 32768) {
    return res.status(413).end();
  }

  const callback = lovenseCore.parsePairingCallback(req.body);

  if (!callback) {
    return res.status(400).end();
  }

  const ref = getDatabase().ref(
    'lovenseTestPrivate/pairings/dominion-test-daisy'
  );

  try {
    const snapshot = await ref.get();

    if (!snapshot.exists()) {
      return res.status(403).end();
    }

    const result = await ref.transaction(current => {
      if (current === null) return null;

      return lovenseCore.completePairing(
        current, callback, Date.now()
      );
    });

    if (!result.committed ||
        result.snapshot.val()?.status !== 'consumed') {
      return res.status(403).end();
    }

    return res.status(200).json({ success: true });

  } catch {
    return res.status(503).end();
  }
});


// Lovense TEST: authenticated pairing initiation.
const lovenseCore = require('./lovense');
const lovenseDeveloperToken = require(
  'firebase-functions/params'
).defineSecret('LOVENSE_TEST_TOKEN');

exports.lovenseTestCreatePairing = onCall({
  region: REGION,
  maxInstances: 2,
  enforceAppCheck: true,
  timeoutSeconds: 30,
  secrets: [lovenseDeveloperToken]
}, async request => {
  const role = verifiedRole(request);

  if (role !== ROLE_TWO) {
    throw new HttpsError(
      'permission-denied',
      'Only the device owner may initiate pairing.'
    );
  }

  if (request.data?.consent !== true) {
    throw new HttpsError(
      'failed-precondition',
      'Explicit consent required.'
    );
  }

  const uid = 'dominion-test-daisy';
  const ref = getDatabase().ref(
    'lovenseTestPrivate/pairings/' + uid
  );

  const { token, record } = lovenseCore.createPairing();

  const reservation = await ref.transaction(current => {
    if (current?.status === 'consumed') {
      return undefined;
    }

    if (current?.status === 'pending' &&
        current.expiresAt > Date.now()) {
      return undefined;
    }

    return record;
  });

  if (!reservation.committed) {
    throw new HttpsError(
      'failed-precondition',
      'An existing pairing must expire or be revoked first.'
    );
  }

  try {
    const result = await lovenseCore.requestQrCode({
      developerToken: lovenseDeveloperToken.value(),
      uid,
      uname: 'Dominion TEST',
      token
    });

    const latestPairing = (await ref.get()).val();

    if (!lovenseCore.verifyPairing(latestPairing, token)) {
      throw new HttpsError(
        'aborted',
        'Pairing expired or revoked.'
      );
    }

    return {
      qr: result.qr,
      expiresAt: record.expiresAt
    };

  } catch {
    await ref.transaction(current => {
      if (current?.status === 'pending' &&
          current.tokenHash === record.tokenHash) {
        return null;
      }

      return undefined;
    });

    throw new HttpsError(
      'unavailable',
      'Lovense pairing request failed.'
    );
  }
});



// Lovense TEST: owner-only status.
exports.lovenseTestGetStatus = onCall({
  region: REGION,
  maxInstances: 2,
  enforceAppCheck: true
}, async request => {
  if (verifiedRole(request) !== ROLE_TWO) {
    throw new HttpsError(
      'permission-denied',
      'Device owner access required.'
    );
  }

  const snapshot = await getDatabase().ref(
    'lovenseTestPrivate/pairings/dominion-test-daisy'
  ).get();

  return lovenseCore.publicPairingStatus(
    snapshot.val()
  );
});

// Lovense TEST: owner-controlled revocation.
exports.lovenseTestDisconnect = onCall({
  region: REGION,
  maxInstances: 2,
  enforceAppCheck: true
}, async request => {
  if (verifiedRole(request) !== ROLE_TWO) {
    throw new HttpsError(
      'permission-denied',
      'Device owner access required.'
    );
  }

  const ref = getDatabase().ref(
    'lovenseTestPrivate/pairings/dominion-test-daisy'
  );

  const result = await ref.transaction(current =>
    lovenseCore.revokePairing(current, Date.now())
  );

  if (!result.committed) {
    throw new HttpsError(
      'aborted',
      'Revocation failed. Please retry.'
    );
  }

  return { status: 'unpaired' };
});
