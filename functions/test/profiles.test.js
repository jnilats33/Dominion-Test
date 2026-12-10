'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../test-profiles');
const today = '2026-12-10';
const operation = suffix => '00000000-0000-4000-8000-0000000000' + suffix;
const make = (revision, fields, suffix = '01') => ({ revision, operation: operation(suffix), fields });
const field = (value, visibility = 'private') => ({ value, visibility });
const snapshot = value => ({ val: () => value, exists: () => value != null });

function repository(initial = null) {
  let state = initial;
  let version = 0;
  let fail = false;
  return {
    value: () => state,
    failNext: () => { fail = true; },
    get: async () => snapshot(state),
    async transaction(update, complete, local) {
      assert.equal(local, false);
      for (;;) {
        const previous = version;
        const next = update(state);
        await Promise.resolve();
        if (previous !== version) continue;
        if (next !== undefined) { state = next; version++; }
        if (fail) { fail = false; throw Error('Replay after lost callback'); }
        return { snapshot: snapshot(state) };
      }
    }
  };
}

test('first write, cold reload, private defaults and preservation of old fields', async () => {
  const prior = { fields: { city: 'synthetic legacy', opaque: { untouched: true } }, metadata: 'keep' };
  const ref = repository(prior);
  assert.deepEqual(core.readProfile(ref.value(), true), { revision: 0, fields: { city: field('synthetic legacy') } });
  assert.deepEqual(core.readProfile(ref.value(), false), { fields: {} });
  const result = await core.saveProfile(ref, core.profilePatch(make(0, { motto: field('synthetic', 'partner') }), today));
  assert.equal(result.revision, 1);
  assert.deepEqual(result, core.readProfile(ref.value(), true));
  assert.deepEqual(core.readProfile(ref.value(), false), { fields: { motto: field('synthetic', 'partner') } });
  assert.equal(ref.value().fields.city, prior.fields.city);
  assert.equal(ref.value().fields.opaque, prior.fields.opaque);
  assert.equal(ref.value().metadata, prior.metadata);
});

test('same save retries safely after a lost response, conflicting changes cannot overwrite revisions', async () => {
  const ref = repository();
  const first = core.profilePatch(make(0, { bio: field('synthetic', 'partner') }), today);
  ref.failNext();
  await assert.rejects(core.saveProfile(ref, first), /lost callback/);
  assert.equal((await core.saveProfile(ref, first)).revision, 1);
  const sameIdChanged = core.profilePatch(make(0, { bio: field('changed') }), today);
  assert.equal(await core.saveProfile(ref, sameIdChanged), null);
  const a = core.profilePatch(make(1, { bio: field('') }, '02'), today);
  const b = core.profilePatch(make(1, { city: field('other') }, '03'), today);
  const results = await Promise.all([core.saveProfile(ref, a), core.saveProfile(ref, b)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(core.readProfile(ref.value(), false), { fields: {} });
  assert.equal(ref.value().revision, 2);
});

test('unknown, image, invalid typed and ownership fields are rejected', () => {
  for (const fields of [{ avatar: field('photo') }, { displayName: field('name') }, { role: field('role1') },
    { bio: field('bad', 'public') }, { birthDate: field('2026-02-31') }, { birthDate: field('2099-01-01') },
    { height: field('301') }, { hairColor: field('invalid') }, { motto: field('x'.repeat(251)) }])
    assert.equal(core.profilePatch(make(0, fields), today), null);
  assert.equal(core.profilePatch({ ...make(0, { bio: field('synthetic') }), role:'role2' }, today), null);
  assert.ok(core.profilePatch(make(0, { height: field('175'), birthDate: field('2000-02-29') }), today));
});

test('uncached transaction on missing data cannot recreate an older revision', async () => {
  const patch = core.profilePatch(make(2, { bio: field('synthetic') }), today);
  assert.equal(await core.saveProfile(repository(), patch), null);
});

test('callables bind the TEST project, App Check and verified UID to both roles', async () => {
  const roleUids = { Master: 'synthetic-1', Daisy: 'synthetic-2' };
  const roles = new Set(Object.keys(roleUids));
  const refs = {
    'profilesPrivate/synthetic-room/synthetic-1': repository(),
    'profilesPrivate/synthetic-room/synthetic-2': repository()
  };
  let opens = 0;
  let projectId = 'synthetic-test';
  const ctx = {
    ...core, exports: {}, ROLE_UIDS: roleUids, ROLES: roles, ROLE_ONE: 'Master', ROLE_TWO: 'Daisy',
    REGION: 'test-region', ROOM: 'synthetic-room', TEST_PROJECT: projectId, TEST_DATABASE_URL: 'synthetic-url',
    getApp: () => ({ options: { projectId } }), process: { env: {} },
    getDatabaseWithUrl: url => {
      assert.equal(url, 'synthetic-url');
      return { ref: name => { opens++; assert.ok(refs[name]); return refs[name]; } };
    },
    HttpsError: class extends Error { constructor(code, message) { super(message); this.code=code; } },
    onCall: (options, handler) => { assert.equal(options.enforceAppCheck, true); return handler; }
  };
  const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
  vm.createContext(ctx);
  vm.runInContext(src.slice(src.indexOf('function verifiedRole('), src.indexOf('exports.registerTestPushDevice')), ctx);
  vm.runInContext(src.slice(src.indexOf('const profileOptions'), src.indexOf('// Reuse the existing test FCM device registry')), ctx);
  const { getTestProfile, saveTestProfile } = ctx.exports;
  const auth = role => ({ app: { appId: 'test' }, auth: { uid: roleUids[role], token: { dominionTestRole: role } } });
  for (const bad of [{}, { ...auth('Master'), app: null }, { ...auth('Master'), auth: {
    ...auth('Master').auth, uid: roleUids.Daisy } }]) {
    await assert.rejects(getTestProfile({ ...bad, data: { role:'role1' } }));
    await assert.rejects(saveTestProfile({ ...bad, data: make(0, { city: field('synthetic') }) }));
  }
  projectId = 'other';
  await assert.rejects(getTestProfile({ ...auth('Master'), data:{role:'role1'} }), { code:'failed-precondition' });
  assert.equal(opens, 0);
  projectId = 'synthetic-test';
  for (const role of roles) {
    const reply = await saveTestProfile({ ...auth(role), data: make(0, {
      city:field(role+' synthetic'), motto:field('shared '+role,'partner')
    }) });
    assert.equal(reply.revision,1);
    const peer = role === 'Master' ? 'Daisy' : 'Master';
    const own = await getTestProfile({ ...auth(role), data:{role} });
    const shared = await getTestProfile({ ...auth(peer), data:{role:role === 'Master' ? 'role1' : 'role2'} });
    assert.equal(own.fields.city.value,role+' synthetic');
    assert.equal(shared.fields.motto.value,'shared '+role);
    assert.equal(shared.fields.city,undefined);
    assert.equal(shared.revision,undefined);
    await assert.rejects(saveTestProfile({ ...auth(peer), data:{
      ...make(0, { city:field('overwrite') }), owner:role
    } }), { code:'invalid-argument' });
  }
});
