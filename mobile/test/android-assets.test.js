const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');

const mobile = path.resolve(__dirname, '..');
const repo = path.dirname(mobile);
const www = path.join(mobile, 'www');
const rootScripts = ['rule-tree.js', 'role-identity.js', 'firebase-messaging-sw.js'];
const nativeScripts = [
  'file-policy.js', 'private-files.js', 'profile-images.js', 'profile-image-store.js',
  'discretion.js', 'discretion-pin.js', 'discretion-controller.js', 'native-version.js', 'native-push.js'
];

function prepareAssets() {
  const windows = process.platform === 'win32';
  const shell = windows ? 'powershell.exe' : 'pwsh';
  const result = spawnSync(shell, [
    '-NoProfile', ...(windows ? ['-ExecutionPolicy', 'RemoteSigned'] : []),
    '-File', path.join(mobile, 'build-android.ps1'), '-PrepareAssetsOnly'
  ], {encoding: 'utf8'});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

test('Android assets are regenerated from the current sources and contain all native hooks', () => {
  const sourceIndex = path.join(repo, 'index.html');
  const originalIndex = fs.readFileSync(sourceIndex, 'utf8');
  prepareAssets();
  const generatedIndex = path.join(www, 'index.html');
  const firstBuild = fs.readFileSync(generatedIndex, 'utf8');

  const staleDirectory = path.join(www, 'stale-test-assets');
  fs.mkdirSync(staleDirectory);
  fs.writeFileSync(path.join(staleDirectory, 'obsolete.js'), '// obsolete asset');
  prepareAssets();
  assert.deepEqual(fs.readdirSync(www).sort(), ['index.html', ...rootScripts, ...nativeScripts].sort());
  for (const [directory, scripts] of [[repo, rootScripts], [mobile, nativeScripts]]) {
    for (const file of scripts) {
      assert.deepEqual(fs.readFileSync(path.join(www, file)), fs.readFileSync(path.join(directory, file)), file);
    }
  }

  const html = fs.readFileSync(generatedIndex, 'utf8');
  assert.equal(html, firstBuild);
  assert.equal(fs.readFileSync(sourceIndex, 'utf8'), originalIndex);
  const gradle = fs.readFileSync(path.join(mobile, 'android', 'app', 'build.gradle'), 'utf8');
  const version = /^\s*versionName "([\d.]+)"\s*$/m.exec(gradle)[1];
  assert.ok(html.includes(`<title>Dominion TEST - v${version}</title>`));
  assert.ok(html.includes(`const APP_VERSION = '${version}';`));
  const scriptTags = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
  assert.deepEqual(scriptTags.slice(-nativeScripts.length), nativeScripts);
  for (const hook of [
    'function activateRoleSession() { window.DominionNativePush?.invalidate();',
    'function registerTestPushToken() { if (window.DominionNativePush) return window.DominionNativePush.register(false);',
    'async function requestPushPermissions() { if (window.DominionNativePush) return window.DominionNativePush.register(true);',
    'async function prepareRoleCallable(app) { if (window.DominionNativePush) return window.DominionNativePush.prepareCallable(app);',
    'if (window.DominionNativePush) await window.DominionNativePush.invalidate();\n        await app.auth().signOut();'
  ]) {
    assert.equal(html.split(hook).length - 1, 1, hook);
  }
  assert.match(html, /const DISCRETION_UI_READY = false;/);
  assert.match(html, /const attachmentReleaseEnabled = false;/);
  assert.match(html, /await nativeTestRuntime\.initialize\(\);/);
  assert.match(html, /\? \{getToken: getNativeTestAppCheckToken\}/);
  assert.match(html, /if \(isTestWebOrigin\(\)\) initFCM\(fbUrl\);/);
  assert.match(html, /return window\.DominionNativePush\.prepareCallable\(app\);\s+if \(!isTestWebOrigin\(\)\) throw/);
  assert.match(html, /return window\.DominionNativePush\.register\(false\);\s+if \(!isTestWebOrigin\(\)\) return Promise\.resolve\(\);/);
  const config = JSON.parse(fs.readFileSync(path.join(mobile, 'capacitor.config.json'), 'utf8'));
  assert.equal(config.android.loggingBehavior, 'none');
  assert.match(html, /firebaseRoomPathPending!==DEFAULT_ROOM_CODE\|\|!isRegularTestWriteEnvironment\(\)\)return;/);
  assert.doesNotMatch(html, /!window\.DominionNativePush&&\(location\.hostname/);
  for (const [, body] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (body.trim()) new vm.Script(body, {filename: generatedIndex});
  }
});
