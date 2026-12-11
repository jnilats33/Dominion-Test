const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('mobile/native-version.js', 'utf8');
const bucket = 'dominionapp-45bfa.firebasestorage.app';
const pkg = 'app.dominion.mobile.test';
const hash = 'a'.repeat(64);
const manifest = {schemaVersion: 1, channel: 'test', packageName: pkg, versionCode: 22204,
  versionName: '2.22.4', available: true, sha256: hash};

async function fixture() {
  const element = () => ({
    children: [], events: {},
    append(...children) { this.children.push(...children); },
    prepend(child) { this.children.unshift(child); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(name, handler) { this.events[name] = handler; }
  });
  const state = {getIdToken: async () => 'firebase.auth.token', attest: async () => ({token: 'native.app.check'}),
    get: async () => ({status: 200, data: manifest}), install: async () => ({installerOpened: true})};
  const user = {getIdToken: () => state.getIdToken()};
  const app = {
    options: {projectId: 'dominionapp-45bfa', storageBucket: bucket},
    auth: () => ({currentUser: user}),
    appCheck: () => ({getToken: force => state.attest(force)})
  };
  const requests = [];
  const installs = [];
  const panel = element();
  const listeners = new Map();
  const window = {addEventListener: (name, handler) => listeners.set(name, handler), Capacitor: {
    isNativePlatform: () => true, getPlatform: () => 'android',
    Plugins: {
      CapacitorHttp: {get: options => { requests.push(options); return state.get(); }},
      DominionUpdate: {
        getVersion: async () => ({packageName: pkg, versionName: '2.22.3', versionCode: 22203}),
        installUpdate: options => { installs.push(options); return state.install(options); }
      }
    }
  }};
  const ctx = vm.createContext({
    window, updateNewsAllowsRegularText: () => state.regularNews === true, nativeTestSessionApp: () => state.session, discretionSessionEpoch: 0,
    nativeAppCheckExpiresAt: Date.now() + 120000, appCheckProviders: new WeakMap([[app, true]]),
    crypto: {randomUUID: () => '45fb6164-981e-40be-bed0-1255d51f3300'},
    document: {getElementById: id => id === 'settings-panel-basics' ? panel : null, createElement: element}
  });
  state.session = app;
  vm.runInContext(source, ctx);
  await new Promise(resolve => setImmediate(resolve));
  const [, , check, status, notes, install] = panel.children[0].children;
  return {state, ctx, window, check, status, notes, install, requests, installs,
    refreshNotes: forceNeutral => listeners.get('dominion-update-news-change')({detail: {forceNeutral}})};
}

test('manifest uses both credentials at the exact TEST URL and blocks redirects', async () => {
  const kit = await fixture();
  kit.state.attest = async force => { assert.equal(force, true); return {token: 'native.app.check'}; };
  await kit.check.events.click();
  assert.equal(kit.requests.length, 1);
  const req = kit.requests[0];
  assert.equal(req.url, 'https://firebasestorage.googleapis.com/v0/b/' + bucket + '/o/updates%2Ftest%2Fmanifest.json?alt=media');
  assert.equal(req.headers.Authorization, 'Firebase firebase.auth.token');
  assert.equal(req.headers['X-Firebase-AppCheck'], 'native.app.check');
  assert.equal(req.disableRedirects, true);
  assert.equal(kit.install.hidden, false);
});

test('invalid, missing or expired attestation never reaches Storage', async () => {
  for (const [token, expiry] of [[undefined, 120000], ['broken', 120000], ['native.app.check', -1]]) {
    const kit = await fixture();
    kit.state.attest = async () => ({token});
    kit.ctx.nativeAppCheckExpiresAt = Date.now() + expiry;
    await kit.check.events.click();
    assert.equal(kit.requests.length, 0);
    assert.match(kit.status.textContent, /App Check/);
    assert.equal(kit.install.hidden, true);
  }
});

test('a different project, different bucket or absent verified auth stops the manifest', async () => {
  for (const change of [
    ({state}) => { state.session.options.projectId = 'other'; },
    ({state}) => { state.session.options.storageBucket = 'other'; },
    ({state, ctx}) => { ctx.appCheckProviders.set(state.session, false); },
    ({state}) => { state.session = null; },
    ({state}) => { state.getIdToken = async () => { throw Error('expired'); }; }
  ]) {
    const kit = await fixture();
    change(kit);
    await kit.check.events.click();
    assert.equal(kit.requests.length, 0);
    assert.equal(kit.install.hidden, true);
  }
});

test('role changes during attestation or download invalidate the manifest result', async () => {
  for (const step of ['attest', 'get']) {
    const kit = await fixture();
    const original = kit.state[step];
    kit.state[step] = async () => { kit.ctx.discretionSessionEpoch++; return original(); };
    await kit.check.events.click();
    assert.equal(kit.requests.length, step === 'get' ? 1 : 0);
    assert.equal(kit.install.hidden, true);
    assert.match(kit.status.textContent, /Sitzung geändert/);
  }
});

test('redirect, wrong manifest channel or package and network errors do not enable installation', async () => {
  for (const get of [
    async () => ({status: 302}),
    async () => ({status: 200, data: {...manifest, channel: 'production'}}),
    async () => ({status: 200, data: {...manifest, packageName: 'wrong.package'}}),
    async () => { throw Error('network interrupted'); }
  ]) {
    const kit = await fixture();
    kit.state.get = get;
    await kit.check.events.click();
    assert.equal(kit.install.hidden, true);
    assert.match(kit.status.textContent, /fehlgeschlagen/);
  }
});

test('native transfer is bound to the current session until it finishes', async () => {
  const kit = await fixture();
  await kit.check.events.click();
  kit.state.install = async options => {
    assert.equal(options.token, 'firebase.auth.token');
    assert.equal(options.sha256, hash);
    assert.equal(options.versionCode, 22204);
    assert.equal(options.versionName, '2.22.4');
    assert.equal(options.appCheck, undefined);
    assert.equal(kit.window.dominionUpdateSessionCurrent(options.sessionId), true);
    kit.ctx.discretionSessionEpoch++;
    assert.equal(kit.window.dominionUpdateSessionCurrent(options.sessionId), false);
    throw Error('session changed');
  };
  await kit.install.events.click();
  assert.equal(kit.installs.length, 1);
  assert.equal(kit.window.dominionUpdateSessionCurrent(kit.installs[0].sessionId), false);
  assert.match(kit.status.textContent, /nicht vorbereitet/);
});

test('native attestation failure produces a dedicated message and clears the transfer session', async () => {
  const kit = await fixture();
  await kit.check.events.click();
  kit.state.install = async () => { throw Object.assign(Error('attestation'), {code: 'UPDATE_APP_CHECK'}); };
  await kit.install.events.click();
  assert.match(kit.status.textContent, /TEST-App konnte für den Download nicht bestätigt/);
  assert.equal(kit.window.dominionUpdateSessionCurrent(kit.installs[0].sessionId), false);
});

test('a compatible TEST manifest forwards the version name and opens the installer', async () => {
  const kit = await fixture();
  kit.state.get = async () => ({status: 200, data: {...manifest, versionName: '2.23'}});
  await kit.check.events.click();
  await kit.install.events.click();
  assert.equal(kit.installs[0].versionName, '2.23');
  assert.match(kit.status.textContent, /APK geprüft/);
});

test('an APK version-name mismatch is reported and the install action is cleared', async () => {
  const kit = await fixture();
  await kit.check.events.click();
  kit.state.install = async () => { throw Object.assign(Error('version mismatch'), {code: 'UPDATE_VERSION_NAME'}); };
  await kit.install.events.click();
  assert.match(kit.status.textContent, /Versionsname der APK weicht/);
  assert.equal(kit.install.hidden, true);
  assert.equal(kit.window.dominionUpdateSessionCurrent(kit.installs[0].sessionId), false);
});

test('the installed build code takes precedence over the displayed version name', async () => {
  const kit = await fixture();
  kit.state.get = async () => ({status: 200, data: {...manifest, versionName: '9.99', versionCode: 22203}});
  await kit.check.events.click();
  assert.match(kit.status.textContent, /Kein freigegebenes neueres Update/);
  assert.equal(kit.install.hidden, true);
});

test('update notes choose neutral text until the session confirms normal view and scrub synchronously', async () => {
  const kit = await fixture();
  kit.state.get = async () => ({status: 200, data: {...manifest,
    releaseNotes: ['Legacy neutral'], regularReleaseNotes: ['Regular only'], neutralReleaseNotes: ['Neutral only']}});
  await kit.check.events.click();
  const visible = () => JSON.stringify(kit.notes.children);
  assert.match(visible(), /Neutral only/);
  assert.doesNotMatch(visible(), /Regular only/);
  kit.state.regularNews = true;
  kit.refreshNotes(false);
  assert.match(visible(), /Regular only/);
  kit.refreshNotes(true);
  assert.doesNotMatch(visible(), /Regular only/);
  kit.ctx.discretionSessionEpoch++;
  kit.refreshNotes(false);
  assert.equal(kit.notes.hidden, true);
  assert.deepEqual(kit.notes.children, []);
});

test('a late manifest without neutral notes never exposes regular text after the privacy mode changes', async () => {
  const kit = await fixture();
  kit.state.regularNews = true;
  kit.state.get = async () => {
    kit.state.regularNews = false;
    return {status: 200, data: {...manifest, releaseNotes: ['Regular only'], neutralReleaseNotes: [' ', false]}};
  };
  await kit.check.events.click();
  assert.match(JSON.stringify(kit.notes.children), /Versionshinweis zu 2\.22\.4/);
  assert.doesNotMatch(JSON.stringify(kit.notes.children), /Regular only/);
  assert.equal(kit.install.hidden, false);
});
