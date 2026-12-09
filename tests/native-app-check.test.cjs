const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const identity = require('../role-identity.js');

const source = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

function load(ctx, first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  assert.ok(start >= 0 && end > start, first);
  vm.runInContext(source.slice(start, end), ctx);
}

function harness({native = true, web = false} = {}) {
  const state = {native, web, expires: 2000, now: 1000, token: 'test.header.signature'};
  const events = [];
  const timers = new Map();
  const apps = [];
  const listeners = new Map();
  let nextTimer = 0;
  const firebase = {
    apps,
    initializeApp(options, name = '[DEFAULT]') {
      let provider;
      const auth = {
        currentUser: null,
        onAuthStateChanged(resolve) {
          events.push(['restore',name]);
          queueMicrotask(() => resolve(null));
          return () => {};
        },
        async setPersistence() {
          assert.ok(provider, 'App Check must be initialized before Auth on ' + name);
          events.push(['persist',name]);
        },
        onIdTokenChanged(listener) { listeners.set(name,listener); }
      };
      const appCheck = {
        activate(value, refresh) { provider=value;events.push(['activate', name, typeof value.getToken === 'function', refresh]); },
        async getToken(force) {
          assert.equal(force,true);
          events.push(['prime', name]);
          return provider.getToken();
        }
      };
      const app = {name,options,auth:()=>auth,appCheck:()=>appCheck};
      apps.push(app);
      return app;
    },
    app:()=>apps[0],
    appCheck:{ReCaptchaEnterpriseProvider: class { constructor(key){ this.key=key; } }},
    auth:{Auth:{Persistence:{LOCAL:'LOCAL'}}}
  };
  const ctx=vm.createContext({
    firebase, APP_CHECK_SITE_KEY:'test-site-key',
    DEFAULT_FB_URL:'test-db', DEFAULT_ROOM_CODE:'isolated-test',
    FIREBASE_WEB_CONFIG:{projectId:'test-project',appId:'test-web-app'},
    window:{DominionRoleIdentity:identity,Capacitor:{Plugins:{DominionAppCheck:{
      async getToken(){
        events.push(['bridge']);
        if(state.reject) throw Error('rejected');
        return {token:state.token,expireTimeMillis:state.expires};
      }
    }}}},
    nativeTestRuntime:{isVerified:()=>state.native}, isTestWebOrigin:()=>state.web,
    Date:{now:()=>state.now}, setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},
    clearTimeout:id=>timers.delete(id),
    authReady:false, roleApps:new Map(), verifiedSessions:new Map(), currentRole:null, authBusy:false,
    firebaseRoomPathPending:null, firebaseDbRef:null, activeAuthApp:null,
    localStorage:{getItem:()=>null,setItem(){}},
    console:{warn:()=>events.push(['warn'])}, initFCM:()=>events.push(['fcm']),
    activateRoleSession:()=>events.push(['session']),
    updateAuthenticatedFirebaseSync:()=>events.push(['reconnect']),
    detachRoleSync:()=>{events.push(['detach']);ctx.firebaseDbRef=null;}
  });
  load(ctx,'let firebaseInitialization =','function initFCM(');
  load(ctx,'async function initTestAuth(','function updateTestAuthPanel(');
  load(ctx,'function sameKnownRole(','function getTaskAssigneeRole(');
  return {state,events,timers,apps,listeners,ctx};
}

test('native TEST initializes and primes all three Firebase apps before their Auth paths',async()=>{
  const {ctx,events,listeners}=harness();
  await Promise.all([ctx.initFirebaseSync(),ctx.initFirebaseSync()]);
  assert.equal(ctx.authReady,true);
  assert.equal(ctx.firebaseRoomPathPending,'isolated-test');
  assert.deepEqual(events.filter(e=>e[0]==='activate'),[
    ['activate','[DEFAULT]',true,true],
    ['activate','dominion-test-auth-Master',true,true],
    ['activate','dominion-test-auth-Daisy',true,true]
  ]);
  for(const [event,name] of events.filter(e=>e[0]==='restore'||e[0]==='persist')){
    const prime = events.findIndex(e=>e[0]==='prime'&&e[1]===name);
    assert.ok(prime >= 0 && prime < events.findIndex(e=>e[0]===event&&e[1]===name));
  }
  assert.equal(listeners.size,2);
  assert.equal(ctx.nativeAppCheckIsCurrent(),true);
  assert.equal(events.some(e=>e[0]==='fcm'),false);
});

test('GitHub Pages keeps reCAPTCHA and Web FCM while a restart selects the native provider only on Android',async()=>{
  const web=harness({native:false,web:true});
  await web.ctx.initFirebaseSync();
  assert.equal(web.ctx.authReady,true);
  assert.equal(web.events.filter(e=>e[0]==='activate'&&!e[2]).length,3);
  assert.equal(web.events.filter(e=>e[0]==='bridge'||e[0]==='prime').length,0);
  assert.equal(web.events.filter(e=>e[0]==='fcm').length,1);
  const restart=harness();
  await restart.ctx.initFirebaseSync();
  assert.equal(restart.events.filter(e=>e[0]==='activate'&&e[2]).length,3);
});

test('unverified runtime, missing bridge, rejected and expired tokens block startup',async()=>{
  for(const makeInvalid of [
    ({state})=>{state.native=false;},
    ({ctx})=>{delete ctx.window.Capacitor.Plugins.DominionAppCheck;},
    ({state})=>{state.reject=true;},
    ({state})=>{state.expires=state.now;},
    ({state})=>{state.token='invalid';}
  ]){
    const h=harness();
    makeInvalid(h);
    await h.ctx.initFirebaseSync();
    assert.equal(h.ctx.authReady,false);
    assert.equal(h.ctx.firebaseRoomPathPending,null);
    assert.equal(h.ctx.nativeAppCheckIsCurrent(),false);
    assert.equal(h.events.some(e=>['restore','persist','session','fcm'].includes(e[0])),false);
    assert.equal(h.events.some(e=>e[0]==='activate'&&!e[2]),false);
  }
});

test('native token requests coalesce and expiry or rejection disconnects the session',async()=>{
  const {ctx,events,state,timers}=harness();
  await ctx.initFirebaseSync();
  ctx.activeAuthApp=ctx.roleApps.get('Master');
  ctx.firebaseDbRef={};
  const before=events.filter(e=>e[0]==='bridge').length;
  const [first,second]=await Promise.all([ctx.getNativeTestAppCheckToken(),ctx.getNativeTestAppCheckToken()]);
  assert.equal(first,second);
  assert.equal(events.filter(e=>e[0]==='bridge').length,before+1);
  state.now=state.expires;
  [...timers.values()].at(-1)();
  assert.equal(ctx.nativeAppCheckIsCurrent(),false);
  assert.equal(ctx.firebaseDbRef,null);
  state.expires+=1000;
  await ctx.getNativeTestAppCheckToken();
  assert.equal(ctx.nativeAppCheckIsCurrent(),true);
  assert.equal(events.filter(e=>e[0]==='reconnect').length,1);
  ctx.firebaseDbRef={};
  state.reject=true;
  await assert.rejects(ctx.getNativeTestAppCheckToken(),/Native TEST App Check unavailable/);
  assert.equal(ctx.nativeAppCheckIsCurrent(),false);
  assert.equal(ctx.firebaseDbRef,null);
});

test('a provider failure can be retried without duplicate initialization or changing role bindings',async()=>{
  const {ctx,state,events,listeners}=harness();
  state.reject=true;
  await ctx.initFirebaseSync();
  state.reject=false;
  await ctx.initFirebaseSync();
  assert.equal(ctx.authReady,true);
  assert.equal(events.filter(e=>e[0]==='activate').length,3);
  const role1=ctx.roleApps.get('Master'),role2=ctx.roleApps.get('Daisy');
  assert.notEqual(role1,role2);
  for(const [app,role,claim,verified] of [[role1,'Master','Master',true],[role2,'Daisy','Master',false]]){
    const user={getIdTokenResult:async()=>({claims:{dominionTestRole:claim}})};
    app.auth().currentUser=user;
    ctx.currentRole=role;
    await listeners.get(app.name)(user);
    assert.equal(ctx.verifiedSessions.get(app)===user,verified);
  }
});
