'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== '127.0.0.1:9000') {
  throw new Error('Emulator safety check failed');
}
const config = JSON.parse(process.env.FIREBASE_CONFIG || '{}');
assert.equal(config.projectId, 'demo-dominion-lovense');
assert.equal(config.databaseURL, 'https://demo-dominion-lovense-default-rtdb.firebaseio.com');
const backend = require('../index.js');
const core = require('../lovense.js');
const { getApp, deleteApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const app = getApp();
assert.equal(app.options.projectId, config.projectId);
assert.equal(app.options.databaseURL, config.databaseURL);
const source = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
const roles = source.match(/const\s+ROLE_UIDS\s*=\s*Object\.freeze\(\s*\{([\s\S]*?)\}\s*\)/);
assert.ok(roles, 'Role configuration not found');
function request(role, data = {}) {
  const match = roles[1].match(new RegExp(role + "\\s*:\\s*['\"]([^'\"]+)['\"]"));
  assert.ok(match, 'Role UID not found');
  return { auth: { uid: match[1], token: { dominionTestRole: role } }, data };
}
async function main() {
  let count = 0;
  async function denied(name, req, code = 'permission-denied') {
    await assert.rejects(async () => backend[name].run(req), e => e.code === code);
    console.log('B' + (++count) + ': ' + name + ' / ' + code + ' - PASS');
  }
  for (const name of ['lovenseTestCreatePairing', 'lovenseTestGetStatus', 'lovenseTestDisconnect']) {
    await denied(name, {});
    for (const role of ['Unknown', 'Daisy', 'Master']) {
      await denied(name, { auth: { uid: 'invalid-user', token: { dominionTestRole: role } } });
    }
  }
  const ref = getDatabase(app).ref('lovenseTestPrivate/pairings/dominion-test-daisy');
  const original = (await ref.get()).val();
  try {
    await denied('lovenseTestCreatePairing', request('Master', { consent: true }));
    await denied('lovenseTestGetStatus', request('Master'));
    await denied('lovenseTestDisconnect', request('Master'));
    await denied('lovenseTestCreatePairing', request('Daisy', { consent: false }), 'failed-precondition');
    const { token, record } = core.createPairing();
    await ref.set(core.completePairing(record, { token, devices: [{ model: 'Lush 3', reportedConnected: true }] }));
    const status = await backend.lovenseTestGetStatus.run(request('Daisy'));
    assert.equal(status.status, 'paired');
    assert.equal(status.devices[0].model, 'Lush 3');
    console.log('B' + (++count) + ': Owner status - PASS');
    const result = await backend.lovenseTestDisconnect.run(request('Daisy'));
    assert.equal(result.status, 'unpaired');
    assert.equal((await ref.get()).val().status, 'revoked');
    console.log('B' + (++count) + ': Owner revocation - PASS');
    assert.equal((await backend.lovenseTestGetStatus.run(request('Daisy'))).status, 'unpaired');
    console.log('B' + (++count) + ': Status after revocation - PASS');
    assert.equal(count, 19);
    console.log('19/19 permission checks passed');
  } finally { await ref.set(original); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => deleteApp(app));
