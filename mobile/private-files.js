(function(root){
'use strict';
function createPrivateFiles({storage,policy,channel,session,readBlob}){
 if(!['test','production'].includes(channel))throw Error('Ungültiger Kanal.');
 function current(){
  const s=session();
  if(!s?.uid||!['Master','Daisy'].includes(s.role))throw Error('Anmeldung erforderlich.');
  return s;
 }
 function check(s){const next=current();if(next.uid!==s.uid||next.role!==s.role)throw Error('Anmeldung geändert.');}
 function prepareUpload(file,kind,discreet=true){
  const s=current(),meta=policy.validate(file,kind),id=crypto.randomUUID();
  const path=policy.path(channel,kind,id);
  const reference=Object.freeze({...meta,id,kind,createdBy:s.role,createdAt:Date.now(),discreet:discreet!==false});
  let started=false;
  async function transfer(){
   check(s);
   if(started)throw Error('Upload bereits gestartet.');
   started=true;
   await storage.ref(path).put(file,{contentType:meta.type,customMetadata:{ownerUid:s.uid}});
   check(s);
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
 return Object.freeze({upload,download,prepareUpload,inspectUpload});
}
if(typeof module!=='undefined'&&module.exports)module.exports=createPrivateFiles;
else root.createDominionPrivateFiles=createPrivateFiles;
})(typeof globalThis!=='undefined'?globalThis:this);
