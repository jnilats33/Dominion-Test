'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const identity = require('../role-identity.js');
const source = readFileSync(join(__dirname,'../index.html'),'utf8');
const field = value => ({ value, visibility:'private' });
function harness(role) {
  const user = {};
  const app = { options:{projectId:'test',databaseURL:'test-db'}, auth:()=>({currentUser:user}) };
  const ctx = vm.createContext({
    activeAuthApp:app, testAuthUser:user, testAuthRole:role, currentRole:role, activeTab:'profil',
    FIREBASE_WEB_CONFIG:{projectId:'test'}, DEFAULT_FB_URL:'test-db',
    DEVELOPMENT_TEST_ROOM:'test-room', firebaseRoomPathPending:'test-room',
    verifiedSessions:new Map([[app,user]]), discretionSessionEpoch:0,
    isRegularTestWriteEnvironment:()=>true, discretionEnabled:()=>false, confirm:()=>true,
    sameKnownRole:(a,b)=>identity.normalizeRole(a)!==null&&identity.normalizeRole(a)===identity.normalizeRole(b),
    window:{DominionRoleIdentity:identity,addEventListener(){}},
    document:{getElementById:()=>({replaceChildren(){}, querySelectorAll:()=>[],classList:{add(){}}}),addEventListener(){}},
    crypto:{randomUUID:()=>require('node:crypto').randomUUID()},
    renderProfileStructure:()=>{}, showToast:()=>{}
  });
  const a=source.indexOf('const PROFILE_FIELDS');
  const b=source.indexOf('const PROFILE_OPTIONS',a);
  const c=source.indexOf('function profileSession()');
  const d=source.indexOf('function renderProfileStructure()',c);
  assert.ok(a>=0&&b>a&&c>=0&&d>c);
  vm.runInContext(source.slice(a,b)+source.slice(c,d),ctx);
  const run = script => vm.runInContext(script,ctx);
  ctx.requests=[];
  ctx.respond=(name,data)=>name==='getTestProfile'?{fields:{},revision:0}:{fields:data.fields,revision:1};
  ctx.prepareRoleCallable=async () => ({ httpsCallable:name=>async data=>{
    ctx.requests.push({name,data});
    return {data:await ctx.respond(name,data)};
  } });
  run('profilePerson=currentRole; profileViewer=currentRole');
  return {ctx,run};
}

for (const role of ['Master','role2']) test('load and save only the authenticated profile for '+role, async () => {
  const {ctx,run}=harness(role);
  await ctx.loadProfileFields();
  assert.equal(ctx.requests[0].data.role,identity.normalizeRole(role));
  ctx.startProfileEdit();
  ctx.field=field('synthetic');
  run("profileDraft.bio=field; profileDraft.avatar={value:'synthetic-avatar'}");
  await ctx.finishProfileEdit(true);
  assert.equal(ctx.requests[1].name,'saveTestProfile');
  assert.deepEqual(Object.keys(ctx.requests[1].data.fields),['bio']);
  assert.equal(run('profilePreview.avatar.value'),'synthetic-avatar');
  assert.equal(run('profileRecord.fields.bio.value'),'synthetic');
  assert.equal(run('profileDraft'),null);
});

test('unconfirmed and conflicting saves retain the draft and preserve the original retry operation', async () => {
  const {ctx,run}=harness('Daisy');
  await ctx.loadProfileFields();
  ctx.startProfileEdit();
  run("profileDraft.bio={value:'synthetic',visibility:'partner'}");
  ctx.respond=()=>{throw Error('offline');};
  await ctx.finishProfileEdit(true);
  assert.match(run('profileStatus'),/unbestätigt/);
  assert.equal(run('profileDraft.bio.value'),'synthetic');
  assert.equal(run('profileRecord.revision'),0);
  ctx.respond=()=>{throw Object.assign(Error(),{code:'functions/aborted'});};
  await ctx.finishProfileEdit(true);
  assert.match(run('profileStatus'),/Speicherkonflikt/);
  assert.equal(ctx.requests[1].data.operation,ctx.requests[2].data.operation);
  assert.equal(run('profileDraft.bio.value'),'synthetic');
});

test('late profile loads and saves are ignored after role change or auth loss', async () => {
  const {ctx,run}=harness('Master');
  let finish;
  ctx.respond=()=>new Promise(resolve=>{finish=resolve;});
  const old=ctx.loadProfileFields();
  await new Promise(resolve=>setImmediate(resolve));
  run("discretionSessionEpoch++; clearProfilePreview(); currentRole='Daisy'; profilePerson=currentRole");
  finish({revision:2,fields:{bio:field('synthetic private')}});
  await old;
  assert.equal(run('profileRecord'),null);
  await ctx.loadProfileFields();
  assert.equal(ctx.requests.length,1);

  const other=harness('Daisy');
  await other.ctx.loadProfileFields();
  other.ctx.startProfileEdit();
  other.run("profileDraft.city={value:'synthetic',visibility:'private'}");
  other.ctx.respond=()=>new Promise(resolve=>{finish=resolve;});
  const saving=other.ctx.finishProfileEdit(true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(other.ctx.profileCanLeave(),false);
  other.run('testAuthUser=null; clearProfilePreview()');
  finish({revision:1,fields:{city:field('synthetic')}});
  await saving;
  assert.equal(other.run('profileRecord'),null);
  assert.equal(other.run('profileDraft'),null);
  assert.equal(other.run('profileStatus'),'');
});

test('fresh session reloads persisted data while the other profile remains read only', async () => {
  const {ctx,run}=harness('Master');
  ctx.respond=(name,data)=>data.role==='role1'
    ?{revision:3,fields:{bio:field('synthetic persisted')}}
    :{fields:{motto:{value:'synthetic shared',visibility:'partner'}}};
  await ctx.loadProfileFields();
  assert.equal(run('profileRecord.fields.bio.value'),'synthetic persisted');
  ctx.selectProfilePerson('Daisy');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(run('profileRecord.fields.motto.value'),'synthetic shared');
  assert.equal(run('profileRecord.fields.bio'),undefined);
  ctx.startProfileEdit();
  assert.equal(run('profileDraft'),null);
});
