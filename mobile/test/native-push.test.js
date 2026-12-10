const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../native-push.js'),'utf8');
const B='dominion-native-push-binding-v1',P='dominion-native-push-pending-v1';
const old={role:'Master',token:'old-token',deviceId:'same-device'};
async function harness({saved, pending, fail=false, failDiscretion=false, deviceId='same-device', oldSession=false, duringRegister=null}={}){
 const store=new Map();
 if(saved)store.set(B,JSON.stringify(saved));
 if(pending)store.set(P,JSON.stringify(pending));
 const calls=[], requests=[];
 const state={runtime:true,session:true,appCheck:true};
 let api;
 const user={getIdToken:async()=> 'auth'};
 const app={auth:()=>({currentUser:user})};
 const plugin={deactivate:async()=>calls.push('deactivate'),enable:async()=>({token:'new-token'}),setDiscretion:async({enabled})=>{calls.push('discretion:'+enabled);if(failDiscretion)throw Error('discretion failed');},confirmRegistration:async()=>calls.push('confirm')};
 const window={Capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'android',Plugins:{DominionPush:plugin,DominionAppCheck:{getToken:async()=>({token:state.appCheck?'check':null})},CapacitorHttp:{post:async req=>{
 requests.push(req);
 const name=req.url.split('/').pop();calls.push(name);
 if(name==='registerTestPushDevice'&&duringRegister) duringRegister(api);
 if(name==='registerTestPushDevice'&&fail)throw Error('network');
 return {status:200,data:{result:name==='registerTestPushDevice'?{registered:true}:{unregistered:true}}};
 }}}}};
 const getNativeTestAppCheckToken=()=>window.Capacitor.Plugins.DominionAppCheck.getToken();
 vm.runInNewContext(source,{window,localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},roleApps:new Map(oldSession?[['Master',app],['Daisy',app]]:[['Daisy',app]]),getNativeTestAppCheckToken,nativeTestRuntime:{isVerified:()=>state.runtime},nativeTestSessionApp:()=>state.runtime&&state.session?app:null,currentRole:'Daisy',getDevicePrefs:()=>({nativePushDeviceId:deviceId}),saveDevicePrefs:()=>{},setPushPermissionStatus:()=>{},document:{addEventListener:()=>{}},console:{warn:()=>{}}});
 api=window.DominionNativePush;
 await new Promise(resolve=>setImmediate(resolve));
 return {store,calls,requests,app,state,api:window.DominionNativePush};
}
test('confirmed registration clears journal',async()=>{const h=await harness();await h.api.register(true);assert.equal(JSON.parse(h.store.get(B)).role,'Daisy');assert.equal(h.store.has(P),false);assert.ok(h.calls.includes('confirm'));});
test('network failure retains journal without native confirmation',async()=>{const h=await harness({fail:true});await h.api.register(true);assert.equal(JSON.parse(h.store.get(P)).role,'Daisy');assert.ok(!h.calls.includes('confirm'));});
test('same device recovers without old session',async()=>{const h=await harness({saved:old});await h.api.register(true);assert.equal(JSON.parse(h.store.get(B)).role,'Daisy');assert.ok(h.calls.includes('confirm'));});
test('different device blocks unresolved replacement',async()=>{const h=await harness({saved:old,deviceId:'different'});await h.api.register(true);assert.equal(JSON.parse(h.store.get(B)).role,'Master');assert.ok(!h.calls.includes('registerTestPushDevice'));});
test('restart cleans pending registration with available session',async()=>{const h=await harness({pending:old,oldSession:true});assert.equal(h.store.has(P),false);assert.ok(h.calls.includes('unregisterTestPushDevice'));});
test('invalidate removes confirmed binding',async()=>{const h=await harness();await h.api.register(true);await h.api.invalidate();assert.equal(h.store.has(B),false);assert.ok(h.calls.includes('unregisterTestPushDevice'));});

test('invalidation during server registration prevents native confirmation',async()=>{let cleanup;const h=await harness({duringRegister:api=>{cleanup=api.invalidate();}});await h.api.register(true);await cleanup;assert.ok(!h.calls.includes('confirm'));assert.equal(h.store.has(B),false);assert.equal(h.store.has(P),false);});


test('native discretion protection precedes registration confirmation',async()=>{
 const h=await harness();
 await h.api.register(true);
 const registered=h.calls.indexOf('registerTestPushDevice');
 const protectedAt=h.calls.indexOf('discretion:true');
 const confirmed=h.calls.indexOf('confirm');
 assert.ok(registered>=0);
 assert.ok(protectedAt>registered);
 assert.ok(confirmed>protectedAt);
});

test('failed native discretion protection prevents registration confirmation',async()=>{
 const h=await harness({failDiscretion:true});
 await h.api.register(true);
 assert.ok(h.calls.includes('discretion:true'));
 assert.ok(!h.calls.includes('confirm'));
 assert.equal(h.calls.at(-1),'deactivate');
 assert.notEqual(h.store.get('dominion-native-push-enabled'),'yes');
});

test('failed server registration never reaches native discretion or confirmation',async()=>{
 const h=await harness({fail:true});
 await h.api.register(true);
 assert.ok(!h.calls.some(call=>call.startsWith('discretion:')));
 assert.ok(!h.calls.includes('confirm'));
 assert.equal(h.store.has(P),true);
});

test('native TEST Callable allowlist forwards protected operations and blocks other names', async () => {
 const h=await harness();
 const callable=h.api.prepareCallable(h.app);
 const approved=['registerTestPushDevice','unregisterTestPushDevice','getTestPushPreferences',
   'setTestPushPreference','setTestReminderDefaults','setTestPushDeviceDiscretion',
   'getTestProfile','saveTestProfile',
   'lovenseTestGetStatus','lovenseTestCreatePairing','lovenseTestDisconnect'];
 for(const name of approved){
  await callable.httpsCallable(name)({consent:true});
  const request=h.requests.at(-1);
  assert.equal(new URL(request.url).pathname,'/'+name);
  assert.equal(request.headers.Authorization,'Bearer auth');
  assert.equal(request.headers['X-Firebase-AppCheck'],'check');
  assert.equal(request.disableRedirects,true);
  assert.equal(request.data.data.consent,true);
 }
 for(const name of ['lovenseTestCallback','lovenseTestUnknown','constructor','../setTestReminderDefaults']){
  await assert.rejects(callable.httpsCallable(name)(),/Unsupported callable/);
 }
 assert.equal(h.requests.length,approved.length);
});

test('native TEST Callable rejects absent App Check and stale role or runtime', async () => {
 const h=await harness();
 assert.throws(()=>h.api.prepareCallable({...h.app}),/Session changed/);
 const call=h.api.prepareCallable(h.app).httpsCallable('lovenseTestGetStatus');
 h.state.appCheck=false;
 await assert.rejects(call(),/AppCheck unavailable/);
 h.state.appCheck=true;
 h.state.session=false;
 await assert.rejects(call(),/Session changed/);
 h.state.session=true;
 h.state.runtime=false;
 await assert.rejects(call(),/Session changed/);
 assert.equal(h.requests.length,0);
});
