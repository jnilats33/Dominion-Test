'use strict';
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { createPairing, revokePairing } = require('../lovense');
const projectId = 'demo-dominion-lovense';
const base = 'http://127.0.0.1:5001/' + projectId + '/europe-west1/';
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== '127.0.0.1:9000') {
  throw new Error('Local database emulator required');
}
const app = initializeApp({projectId, databaseURL: 'https://' + projectId + '-default-rtdb.firebaseio.com'}, 'lovense-http');
const ref = getDatabase(app).ref('lovenseTestPrivate/pairings/dominion-test-daisy');
let passed = 0;
async function check(id, fn) {
  await fn();
  passed++;
  console.log(id + ' PASS');
}
async function request(name, status, options = {}) {
  const res = await fetch(base + name, {...options, redirect:'error', signal:AbortSignal.timeout(30000)});
  assert.equal(res.status, status, name);
  return res;
}
const callback = (status, body) => request('lovenseTestCallback', status, {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
});
const names = ['lovenseTestCreatePairing','lovenseTestGetStatus','lovenseTestDisconnect'];
async function main() {
  let owned = false;
  try {
    await check('H01', async () => {
      const res = await request('lovenseTestCallback',200);
      assert.equal(res.headers.get('cache-control'),'no-store');
      assert.deepEqual(await res.json(),{service:'Dominion Lovense TEST',status:'ready',pairingEnabled:true});
    });
    await check('H02', () => request('lovenseTestCallback',405,{method:'PUT'}));
    await check('H03', () => request('lovenseTestCallback',415,{method:'POST',headers:{'Content-Type':'text/plain'},body:'test'}));
    await check('H04', () => callback(400,{}));
    for (const invalid of [false,true]) {
      for (const [i,name] of names.entries()) {
        await check('H'+String((invalid?8:5)+i).padStart(2,'0'), async () => {
          const headers = {'Content-Type':'application/json'};
          if (invalid) headers.Authorization = 'Bearer invalid-test-token';
          const res = await request(name,401,{method:'POST',headers,body:JSON.stringify({data:{}})});
          assert.equal((await res.json()).error.status,'UNAUTHENTICATED');
        });
      }
    }
    assert.equal((await ref.get()).exists(),false,'Existing emulator pairing: refusing to overwrite');
    const {token,record} = createPairing();
    const body = {uid:'dominion-test-daisy',utoken:token,toys:{synthetic:{name:'Lush 3',status:1}}};
    await check('H11', () => callback(403,body));
    const claim = await ref.transaction(current => current === null ? record : undefined);
    assert.equal(claim.committed,true,'Could not reserve empty emulator record');
    owned = true;
    await check('H12', async () => {
      await callback(403,{...body,utoken:createPairing().token});
      assert.deepEqual((await ref.get()).val(),record);
    });
    await check('H13', async () => {
      const res = await callback(200,body);
      assert.deepEqual(await res.json(),{success:true});
    });
    await check('H14', async () => {
      const value = (await ref.get()).val();
      assert.deepEqual(value.devices,[{model:'Lush 3',reportedConnected:true}]);
      assert.ok(Number.isFinite(value.reportedAt));
    });
    await check('H15', async () => {
      const value = (await ref.get()).val();
      assert.equal(value.status,'consumed');
      assert.equal(Object.hasOwn(value,'tokenHash'),false);
      assert.ok(Number.isFinite(value.consumedAt));
    });
    await check('H16', async () => {
      const before = (await ref.get()).val();
      await callback(403,body);
      assert.deepEqual((await ref.get()).val(),before);
    });
    const revoked = revokePairing((await ref.get()).val());
    await ref.set(revoked);
    await check('H17', () => callback(403,body));
    await check('H18', async () => assert.deepEqual((await ref.get()).val(),revoked));
  } finally {
    try { if (owned) await ref.remove(); }
    finally { await deleteApp(app); }
  }
  console.log('HTTP tests: '+passed+'/18 PASS');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
