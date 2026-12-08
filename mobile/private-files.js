(function(root){
'use strict';
const journalQueues=new Map();
const identity=typeof module==='object'&&module.exports?require('../role-identity.js'):root.DominionRoleIdentity;
function createPrivateFiles({storage,policy,channel,session,readBlob}){
 if(!['test','production'].includes(channel))throw Error('Ungültiger Kanal.');
 function current(){
  const s=session();
  if(!s?.uid||(!identity || s.role==null || identity.legacyRole(s.role)!==s.role))throw Error('Anmeldung erforderlich.');
  return s;
 }
 function check(s){const next=current();if(next.uid!==s.uid||next.role!==s.role)throw Error('Anmeldung geändert.');}
 function prepareUpload(file,kind,discreet=true){
  const s=current(),meta=policy.validate(file,kind),id=crypto.randomUUID();
  const path=policy.path(channel,kind,id);
  const reference=Object.freeze({...meta,id,kind,createdBy:s.role,createdAt:Date.now(),discreet:discreet!==false});
  let started=false;
  async function transfer(journal,operationId){
   check(s);
   if(started)throw Error('Upload bereits gestartet.');
   started=true;
   async function record(state){
    if(!journal)return;
    await journal.record({id,kind,state,...(operationId==null?{}:{operationId})});
   }
   await record('pending');
   check(s);
   await record('uncertain');
   check(s);
   await storage.ref(path).put(file,{contentType:meta.type,customMetadata:{ownerUid:s.uid}});
   check(s);
   await record('confirmed');
   return reference;
  }
  return Object.freeze({reference,transfer});
 }
 async function upload(file,kind,discreet=true){
  return prepareUpload(file,kind,discreet).transfer();
 }
 async function download(meta){
  const s=current(),path=policy.path(channel,meta.kind,meta.id);
  if(typeof readBlob!=='function')throw Error('Authentifizierter Download nicht verfügbar.');
  const blob=await readBlob(path,policy.MAX_BYTES);
  if(!blob||blob.size>policy.MAX_BYTES)throw Error('Dateigröße unzulässig.');
  check(s);
  return blob;
 }
 // Read-only reconciliation; absence is distinct from network or permission failure.
 async function inspectUpload(id,kind){
  const s=current(),path=policy.path(channel,kind,id);
  try{
   const metadata=await storage.ref(path).getMetadata();
   check(s);
   if(metadata?.customMetadata?.ownerUid!==s.uid)return 'unverified';
   return 'present';
  }catch(error){
   check(s);
   if(error?.code==='storage/object-not-found')return 'absent';
   throw error;
  }
 }
 // Minimal recovery journal. Caller supplies an app-private persistence adapter.
 function recoveryJournal(persistence){
  const s=current();
  const key='dominion-upload-recovery:'+channel+':'+s.uid+':'+s.role;
  function validate(entries){
   if(!Array.isArray(entries)||entries.length>500)throw Error('Ungültiges Wiederherstellungsjournal.');
   const seen=new Set();
   return entries.map(entry=>{
    if(!entry||!['pending','confirmed','uncertain'].includes(entry.state)||seen.has(entry.id))throw Error('Ungültiger Journaleintrag.');
    policy.path(channel,entry.kind,entry.id);
    seen.add(entry.id);
    const operationId=entry.operationId;
    if(operationId!=null&&(typeof operationId!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(operationId)))throw Error('Ungültige Vorgangs-ID.');
    return {id:entry.id,kind:entry.kind,state:entry.state,...(operationId==null?{}:{operationId})};
   });
  }
  function serialize(operation){
   const previous=journalQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(operation);
   journalQueues.set(key,next);
   const release=()=>{if(journalQueues.get(key)===next)journalQueues.delete(key);};
   next.then(release,release);
   return next;
  }
  return Object.freeze({
   async record(entry){
    return serialize(async()=>{
     check(s);
     const raw=await persistence.get(key);
     check(s);
     const entries=raw==null?[]:validate(JSON.parse(raw));
     const prior=entries.find(item=>item.id===entry.id);
     if(prior?.operationId && entry.operationId && prior.operationId!==entry.operationId)throw Error('Widersprüchliche Vorgangs-ID.');
     const merged={...entry,...(prior?.operationId?{operationId:prior.operationId}:{})};
     const payload=JSON.stringify(validate([...entries.filter(item=>item.id!==entry.id),merged]));
     await persistence.set(key,payload);
     check(s);
    });
   },
   async removeLinked(entries){
    const ids=new Set(entries.filter(e=>e.disposition==='linked'&&e.storageStatus==='present').map(e=>e.id));
    return serialize(async()=>{
     check(s);
     const raw=await persistence.get(key);
     check(s);
     const existing=raw==null?[]:validate(JSON.parse(raw));
     const remaining=existing.filter(e=>!ids.has(e.id)||e.state!=='confirmed');
     await persistence.set(key,JSON.stringify(remaining));
     check(s);
     return existing.length-remaining.length;
    });
   },
   async read(){
    check(s);
    const raw=await persistence.get(key);
    check(s);
    return raw==null?[]:validate(JSON.parse(raw));
   },
   async write(entries){
    check(s);
    const payload=JSON.stringify(validate(entries));
    await persistence.set(key,payload);
    check(s);
   }
  });
 }
 // Android WebView persistence only; no browser fallback.
 function nativeRecoveryJournal(){
  if(root.Capacitor?.isNativePlatform?.()!==true || root.Capacitor?.getPlatform?.()!=='android')
   throw Error('Android-Wiederherstellungsspeicher nicht verfügbar.');
  const storage=root.localStorage;
  if(!storage)throw Error('Wiederherstellungsspeicher nicht verfügbar.');
  return recoveryJournal({
   get:key=>storage.getItem(key),
   set:(key,value)=>storage.setItem(key,value)
  });
 }
 // Read-only recovery scan after authenticated Android startup.
 async function scanNativeRecovery(){
  const s=current(),journal=nativeRecoveryJournal(),entries=await journal.read(),results=[];
  for(const entry of entries){
   check(s);
   let status;
   try{status=await inspectUpload(entry.id,entry.kind);}
   catch(error){check(s);status='unknown';}
   check(s);
   results.push(Object.freeze({...entry,storageStatus:status}));
  }
  return Object.freeze(results);
 }
 // Only an authoritative room snapshot may be used for reconciliation.
 function reconcileTaskRecovery(results,room){
  current();
  if(!Array.isArray(results)||!Array.isArray(room?.mgmt?.aufgaben))throw Error('Aufgabenbestand nicht bestätigt.');
  const tasks=room.mgmt.aufgaben;
  return Object.freeze(results.map(entry=>{
   const matches=[];
   for(const task of tasks){
    const attachments=task?.attachments;
    if(attachments==null)continue;
    if(typeof attachments!=='object'||Array.isArray(attachments))throw Error('Ungültiger Anhangsbestand.');
    if(Object.prototype.hasOwnProperty.call(attachments,entry.id)){
     const ref=attachments[entry.id];
     if(ref?.id!==entry.id||ref?.kind!==entry.kind)throw Error('Widersprüchliche Dateireferenz.');
     matches.push(task.id);
    }
   }
   const disposition=matches.length>1?'conflict':matches.length===1?
    (entry.storageStatus==='present'?'linked':'linked-unverified'):
    (entry.storageStatus==='present'?'unlinked':entry.storageStatus==='absent'?'missing':'unknown');
   return Object.freeze({...entry,disposition});
  }));
 }
 // Group observed entries only; missing journal entries cannot be inferred.
 function groupTaskRecovery(results){
  current();
  if(!Array.isArray(results))throw Error('Ungültige Wiederherstellungsergebnisse.');
  const groups=new Map();
  for(const entry of results){
   if(!entry?.id||!entry.disposition)throw Error('Ungültiges Wiederherstellungsergebnis.');
   const key=entry.operationId?'operation:'+entry.operationId:'legacy:'+entry.id;
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(Object.freeze({...entry}));
  }
  return Object.freeze(Array.from(groups.values(),entries=>Object.freeze({
   operationId:entries[0].operationId||null,
   entries:Object.freeze(entries),
   status:entries.every(e=>e.disposition==='linked')?'all-observed-linked':
    entries.some(e=>e.disposition==='conflict')?'conflict':'review-required'
  })));
 }
 return Object.freeze({upload,download,prepareUpload,inspectUpload,recoveryJournal,nativeRecoveryJournal,scanNativeRecovery,reconcileTaskRecovery,groupTaskRecovery});
}
if(typeof module!=='undefined'&&module.exports)module.exports=createPrivateFiles;
else root.createDominionPrivateFiles=createPrivateFiles;
})(typeof globalThis!=='undefined'?globalThis:this);
