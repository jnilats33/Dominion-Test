'use strict';

// Run against a fresh local RTDB emulator with the demo namespace below.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../database.test-profiles.fragment.json');
const { saveProfile, profilePatch, readProfile } = require('../../functions/test-profiles');
const endpoint = process.env.DOMINION_PROFILE_EMULATOR;
const namespace = 'demo-dominion-profiles';
const profilePath = '/profilesPrivate/synthetic-room/synthetic-1';

function localClient(base, token) {
  return (path, method, value, headers = {}) => fetch(base + (path || '/') + '.json?ns=' + namespace +
    (token && token !== 'owner' ? '&auth=' + encodeURIComponent(token) : ''), {
    method, redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { ...(token === 'owner' ? { Authorization: 'Bearer owner' } : {}), ...headers },
    body: value === undefined ? undefined : JSON.stringify(value)
  });
}

function emulatorIdentity(uid) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now()/1000);
  return part({ alg: 'none', typ: 'JWT' }) + '.' + part({
    sub: uid, user_id: uid, aud: namespace, iss: 'https://securetoken.google.com/' + namespace,
    iat: now, exp: now + 900, firebase: { sign_in_provider: 'custom' }
  }) + '.';
}

test('direct access is denied and the Admin-backed profile transaction is atomic', { skip: !endpoint }, async () => {
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
  const admin = localClient(endpoint,'owner');
  const init = await admin('/.settings/rules','PUT',{ rules: {
    '.read': false, '.write': false, rooms: { '.read': 'auth != null' }, ...rules
  }});
  assert.equal(init.status, 200);
  assert.equal((await admin('/rooms/synthetic-room','PUT',{ baseline:true })).status,200);

  const snap = value => ({ val:()=>value, exists:()=>value!=null });
  const ref = {
    async get() {
      const result = await admin(profilePath,'GET');
      assert.equal(result.status,200);
      return snap(await result.json());
    },
    async transaction(update) {
      for (let attempt=0;attempt<8;attempt++) {
        const get=await admin(profilePath,'GET',undefined,{'X-Firebase-ETag':'true'});
        assert.equal(get.status,200);
        const current=await get.json(), next=update(current);
        if(next===undefined) return {snapshot:snap(current)};
        const put=await admin(profilePath,'PUT',next,{'If-Match':get.headers.get('etag')});
        if(put.status===412) continue;
        assert.equal(put.status,200);
        return {snapshot:snap(await put.json())};
      }
      assert.fail('RTDB conflicts');
    }
  };
  const make = i => profilePatch({
    revision:0, operation:'00000000-0000-4000-8000-00000000000'+i, fields:{
      bio:{value:'synthetic private',visibility:'private'},
      motto:{value:'synthetic shared',visibility:'partner'}
    }
  },'2026-12-10');
  const results = await Promise.all([saveProfile(ref,make(1)),saveProfile(ref,make(2))]);
  assert.equal(results.filter(Boolean).length,1);
  const shared = readProfile((await ref.get()).val(),false);
  assert.deepEqual(Object.keys(shared.fields),['motto']);

  for (const token of [null,emulatorIdentity('synthetic-1'),emulatorIdentity('synthetic-2')]) {
    const client=localClient(endpoint,token);
    assert.equal((await client('/rooms/synthetic-room','GET')).status,token?200:401);
    for (const path of ['','/profilesPrivate',profilePath,profilePath+'/fields/bio']) {
      assert.equal((await client(path,'GET')).status,401,'GET '+path+' '+(token?'signed in':'anonymous'));
      assert.equal((await client(path,'PUT',{bad:true})).status,401,'PUT '+path+' '+(token?'signed in':'anonymous'));
    }
  }
});
