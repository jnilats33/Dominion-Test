'use strict';
const assert = require('node:assert/strict');
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== '127.0.0.1:9000') {
  throw new Error('Emulator safety check failed');
}
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const core = require('../lovense.js');
const { randomUUID } = require('node:crypto');

async function main() {
  const options = {
    projectId: 'demo-dominion-lovense',
    databaseURL: 'https://demo-dominion-lovense-default-rtdb.firebaseio.com'
  };
  const app = initializeApp(options, 'integration-a');
  const app2 = initializeApp(options, 'integration-b');
  const path = 'integrationTests/' + randomUUID();
  const root = getDatabase(app).ref(path);
  const ref = root.child('pairing');
  const ref2 = getDatabase(app2).ref(path + '/pairing');
  async function complete(target, callback) {
    await target.get();
    const result = await target.transaction(current => {
      if (current === null) return null;
      return core.completePairing(current, callback);
    });
    return result.committed && result.snapshot.val()?.status === 'consumed';
  }
  try {
    const connectivity = root.child('connectivity');
    await connectivity.set({ connected: true });
    console.log('E01: Write - PASS');
    assert.equal((await connectivity.get()).val().connected, true);
    console.log('E02: Read - PASS');
    await connectivity.remove();
    assert.equal((await connectivity.get()).exists(), false);
    console.log('E03: Delete - PASS');
    const { token, record } = core.createPairing();
    const callback = { token, devices: [{ model: 'lush', reportedConnected: true }] };
    await ref.set(record);
    const results = await Promise.all([complete(ref, callback), complete(ref2, callback)]);
    assert.equal(results.filter(Boolean).length, 1);
    console.log('E04: Concurrent callbacks - PASS');
    const stored = (await ref.get()).val();
    assert.equal(stored.status, 'consumed');
    assert.equal('tokenHash' in stored, false);
    console.log('E05: Atomic token removal - PASS');
    assert.equal(await complete(ref2, callback), false);
    console.log('E06: Replay protection - PASS');
    const next = core.createPairing();
    await ref.set(next.record);
    await ref2.transaction(current => core.revokePairing(current));
    assert.equal(await complete(ref, { token: next.token, devices: [] }), false);
    console.log('E07: Callback after revocation - PASS');
    assert.equal((await ref.get()).val().status, 'revoked');
    console.log('E08: Revocation remains effective - PASS');
    console.log('8/8 emulator checks passed');
  } finally {
    try { await root.remove(); }
    finally { await Promise.all([deleteApp(app), deleteApp(app2)]); }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
