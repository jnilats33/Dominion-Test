const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');

const cli = process.env.FIREBASE_TOOLS_LIB;
assert.ok(cli, 'Set FIREBASE_TOOLS_LIB to the installed firebase-tools/lib directory.');
const {StorageRulesRuntime} = require(path.resolve(cli, 'emulator/storage/rules/runtime.js'));
const rules = fs.readFileSync(path.join(__dirname, '../storage.test.draft.rules'), 'utf8');
const bucket = 'dominionapp-45bfa.firebasestorage.app';
const demoProject = 'demo-dominion-c025';

function localIdentity(uid, role) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return encode({alg: 'none', typ: 'JWT'}) + '.' + encode({user_id: uid, dominionTestRole: role}) + '.';
}

test('TEST Storage rule draft in the local emulator runtime', {timeout: 30000}, async t => {
  const runtime = new StorageRulesRuntime();
  await runtime.start(false);
  try {
    const {ruleset, issues} = await runtime.loadRuleset({files: [{name: 'storage.rules', content: rules}]});
    assert.ok(ruleset, issues.all.join('\n'));
    const role1 = localIdentity('C025_REPLACE_WITH_TEST_UID_ROLE1', 'Master');
    const role2 = localIdentity('C025_REPLACE_WITH_TEST_UID_ROLE2', 'Daisy');
    const cases = [
      ['role1 manifest', 'get', 'updates/test/manifest.json', role1, true],
      ['role2 manifest', 'get', 'updates/test/manifest.json', role2, true],
      ['role1 APK', 'get', 'updates/test/Dominion-TEST-22204.apk', role1, true],
      ['role2 APK', 'get', 'updates/test/Dominion-TEST-22204.apk', role2, true],
      ['anonymous', 'get', 'updates/test/manifest.json', undefined, false],
      ['foreign UID', 'get', 'updates/test/manifest.json', localIdentity('foreign', 'Master'), false],
      ['wrong role', 'get', 'updates/test/manifest.json', localIdentity('C025_REPLACE_WITH_TEST_UID_ROLE1', 'Daisy'), false],
      ['production prefix in TEST bucket', 'get', 'updates/production/manifest.json', role1, false],
      ['different bucket', 'get', 'updates/test/manifest.json', role2, false, 'demo-elsewhere.appspot.com'],
      ['unrelated TEST file', 'get', 'updates/test/other.json', role1, false],
      ['private attachment', 'get', 'private/test/attachment/fixture', role1, false],
      ['private profile', 'get', 'private/test/profile/fixture', role2, false],
      ['list', 'list', 'updates/test', role1, false],
      ['create', 'create', 'updates/test/manifest.json', role1, false],
      ['update', 'update', 'updates/test/manifest.json', role2, false],
      ['delete', 'delete', 'updates/test/manifest.json', role1, false]
    ];
    for (const [label, method, file, token, want, target = bucket] of cases) {
      await t.test(label, async () => {
        const fixture = {name: file, bucket: target, size: 5, contentType: 'application/octet-stream'};
        const verdict = await ruleset.verify({
          projectId: demoProject, path: '/b/' + target + '/o/' + file, method, token,
          file: {before: method === 'create' ? null : fixture, after: ['create', 'update'].includes(method) ? fixture : null},
          delimiter: method === 'list' ? '/' : undefined
        });
        assert.deepEqual(verdict.issues.errors, []);
        assert.equal(verdict.permitted, want);
      });
    }
  } finally {
    await runtime.stop();
  }
});
