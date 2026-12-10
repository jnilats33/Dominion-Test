const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8').replace(/\r\n/g, '\n');
function section(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return html.slice(from, to);
}
const room = 'isolated-test-fixture';

function fixture(cached = []) {
  const writes = [], toasts = [], statusNodes = new Map();
  const input = {value: ''};
  const appState = {chat: cached};
  const verifiedSessions = new Map();
  let saved;
  const ctx = vm.createContext({appState, verifiedSessions, activeAuthApp: null, testAuthUser: null,
    currentRole: null, testAuthRole: null, firebaseDbRef: null, firebaseRoomPathPending: room,
    DEVELOPMENT_TEST_ROOM: room, STORAGE_KEY: 'fixture', pendingChatImage: null, authBusy: false,
    productionRoomLoaded: true, isApplyingRemoteUpdate: false, productionSyncConflict: false,
    localStorage: {setItem(_, json) { saved = JSON.parse(json).chat; }},
    document: {
      getElementById(id) { return id === 'chat-input' ? input : statusNodes.get(id); },
      querySelectorAll() { return [...statusNodes.values()]; }
    },
    escapeHtml: String, isRegularTestWriteEnvironment: () => ctx.allowed, allowed: true,
    showToast: (...args) => toasts.push(args), toggleChatEmojiPicker() {},
    clearChatAttachment() { ctx.pendingChatImage = null; }, renderChat() {}, scrollChatToBottom() {}
  });
  vm.runInContext('const chatMessageWrites = new WeakMap();\n' +
    section('    function saveStateLocalOnly()', '    // Keep a separate local recovery copy.') +
    section('    const chatSendStates', '    /**\n     * Firebase Realtime Database') +
    section('    function renderChatSendStatus', '    function scrollChatToBottom()') +
    section('    function sendChatMessage()', '    // Resolve task recipients'), ctx);

  function makeRole(role) {
    const user = {uid: role};
    const app = {auth: () => ({currentUser: user})};
    verifiedSessions.set(app, user);
    let callback;
    const connection = {
      on(event, handler) { assert.equal(event, 'value'); callback = handler; },
      off(event, handler) { assert.equal(event, 'value'); assert.equal(handler, callback); callback = null; }
    };
    const db = {ref(path) { assert.equal(path, '.info/connected'); return connection; }};
    const ref = {child(collection) {
      assert.equal(collection, 'chatV2');
      return {child: id => ({set(payload) {
        return new Promise((resolve, reject) => writes.push({id, payload, role, resolve, reject}));
      }})};
    }};
    return {user, app, role, ref, db, connected(value) { callback?.({val: () => value}); }};
  }

  function attach(session) {
    ctx.stopChatConnection();
    statusNodes.clear();
    Object.assign(ctx, {activeAuthApp: session.app, testAuthUser: session.user,
      currentRole: session.role, testAuthRole: session.role, firebaseDbRef: session.ref});
    ctx.observeChatConnection(session.ref, session.db, room);
  }

  function statusNode(id) {
    const node = {dataset: {chatSendId: id, state: ctx.chatSendStatus(id)},
      firstElementChild: {}, lastElementChild: {}};
    statusNodes.set('chat-send-' + id, node);
    return node;
  }

  return {ctx, writes, toasts, input, appState, makeRole, attach, statusNode,
    savedChat: () => saved, echo(message) {
      ctx.mergeChatEcho({...message});
      ctx.saveStateLocalOnly();
    }};
}

for (const [type, role] of [['text', 'Master'], ['image', 'Daisy'], ['audio', 'Master']]) {
  test(`${type}: local echo stays pending until the exact write resolves`, async () => {
    const f = fixture();
    const sender = f.makeRole(role);
    f.attach(sender);
    sender.connected(true);
    if (type === 'audio') {
      f.ctx.submitChatMessage({id: 'audio-id', sender: role, audio: 'synthetic', duration: 2});
    } else {
      if (type === 'text') f.input.value = 'synthetic';
      else f.ctx.pendingChatImage = 'data:image/jpeg;base64,fixture';
      f.ctx.sendChatMessage();
      assert.equal(f.input.value, '');
      assert.equal(f.ctx.pendingChatImage, null);
    }
    const [write] = f.writes;
    assert.equal(write.payload[type] != null, true);
    assert.equal(write.id, write.payload.id);
    assert.equal(write.payload.sender, role);
    assert.equal(Object.hasOwn(write.payload, 'status'), false);
    const node = f.statusNode(write.id);
    f.echo(write.payload);
    f.echo(write.payload);
    assert.equal(f.appState.chat.length, 1);
    assert.equal(f.savedChat().length, 0);
    assert.equal(f.ctx.chatSendStatus(write.id), 'sending');
    assert.match(f.ctx.renderChatSendStatus(write.id, 'sending'), /Wird gesendet/);
    assert.equal(f.ctx.submitChatMessage(write.payload), false);
    assert.equal(f.writes.length, 1);
    write.resolve();
    await Promise.resolve();
    assert.equal(node.lastElementChild.textContent, 'Gesendet');
    assert.equal(f.savedChat().length, 1);
  });
}

test('offline and interrupted sends follow RTDB connection state without another set', async () => {
  const f = fixture();
  const sender = f.makeRole('Daisy');
  f.attach(sender);
  f.input.value = 'synthetic';
  f.ctx.sendChatMessage();
  const [write] = f.writes;
  const node = f.statusNode(write.id);
  assert.equal(node.dataset.state, 'waiting');
  sender.connected(true);
  assert.equal(node.dataset.state, 'sending');
  sender.connected(false);
  assert.equal(node.lastElementChild.textContent, 'Wartet auf Verbindung');
  sender.connected(true);
  assert.equal(node.lastElementChild.textContent, 'Wird gesendet');
  assert.equal(f.writes.length, 1);
  write.reject(new Error('permission denied'));
  await Promise.resolve();
  assert.equal(node.lastElementChild.textContent, 'Versand fehlgeschlagen');
  assert.equal(f.savedChat().length, 0);
});

test('a blocked send retains text and image, leaves no local chat bubble and never calls set', () => {
  const f = fixture();
  f.attach(f.makeRole('Master'));
  f.input.value = 'synthetic';
  f.ctx.pendingChatImage = 'image-fixture';
  for (const [guard, blockedValue] of [['allowed', false], ['productionRoomLoaded', false],
    ['isApplyingRemoteUpdate', true], ['authBusy', true], ['firebaseRoomPathPending', 'other-room']]) {
    const previous = f.ctx[guard];
    f.ctx[guard] = blockedValue;
    f.ctx.sendChatMessage();
    f.ctx[guard] = previous;
    assert.equal(f.input.value, 'synthetic');
    assert.equal(f.ctx.pendingChatImage, 'image-fixture');
    assert.match(f.toasts.at(-1)[0], /Entwurf bleibt erhalten/);
  }
  assert.equal(f.writes.length, 0);
  assert.equal(f.appState.chat.length, 0);
});

test('a late acknowledgement stays with its original authenticated owner across role switches', async () => {
  const f = fixture();
  const first = f.makeRole('Master'), second = f.makeRole('Daisy');
  f.attach(first);
  f.input.value = 'synthetic';
  f.ctx.sendChatMessage();
  const [write] = f.writes;
  f.attach(second);
  const unrelatedNode = f.statusNode(write.id);
  write.resolve();
  await Promise.resolve();
  assert.equal(unrelatedNode.dataset.state, null);
  assert.equal(f.ctx.chatSendStatus(write.id), null);
  f.attach(f.makeRole('Master'));
  assert.equal(f.ctx.chatSendStatus(write.id), null);
  f.attach(first);
  assert.equal(f.ctx.chatSendStatus(write.id), 'sent');
  assert.equal(f.writes.length, 1);
});

test('cold start never restores or retries a locally unconfirmed message', () => {
  const f = fixture();
  f.attach(f.makeRole('Master'));
  f.input.value = 'synthetic';
  f.ctx.sendChatMessage();
  const [write] = f.writes;
  f.echo(write.payload);
  const restarted = fixture(f.savedChat());
  restarted.attach(restarted.makeRole('Master'));
  assert.equal(restarted.appState.chat.length, 0);
  assert.equal(restarted.ctx.chatSendStatus(write.id), null);
  assert.equal(restarted.writes.length, 0);
  restarted.echo(write.payload);
  assert.equal(restarted.appState.chat.length, 1);
  assert.equal(restarted.ctx.chatSendStatus(write.id), null);
  assert.equal(restarted.writes.length, 0);
});

test('a failed attempt is released when leaving its session or after a detached rejection', async () => {
  for (const rejectBeforeDetach of [true, false]) {
    const f = fixture();
    const sender = f.makeRole('Master');
    f.attach(sender);
    f.input.value = 'synthetic';
    f.ctx.sendChatMessage();
    const [write] = f.writes;
    f.echo(write.payload);
    if (!rejectBeforeDetach) f.ctx.stopChatConnection();
    write.reject(new Error('permission denied'));
    await Promise.resolve();
    if (rejectBeforeDetach) {
      assert.equal(f.ctx.chatSendStatus(write.id), 'failed');
      f.ctx.stopChatConnection();
    }
    f.ctx.saveStateLocalOnly();
    assert.equal(f.savedChat().length, 0);
    f.attach(sender);
    assert.equal(f.ctx.chatSendStatus(write.id), null);
    assert.equal(f.writes.length, 1);
  }
});

test('send feedback stays local and incoming badge and server push paths stay independent', () => {
  const submission = section('    function submitChatMessage', '    function mergeChatMessages');
  const rendering = section('    function renderChat()', '    function scrollChatToBottom()');
  const functions = fs.readFileSync('functions/index.js', 'utf8');
  assert.match(rendering, /isMine && chatSendStatus\(msg.id\)/);
  assert.match(html, /if \(tab === 'chat'\) return \(appState.chat \|\| \[\]\).+x.sender !== currentRole/);
  assert.match(functions, /notifyTestChatV2 = onValueCreated\(\{/);
  assert.match(functions, /chatV2\/\{messageId\}/);
  assert.doesNotMatch(submission, /badge|markRead|activityFeed|logActivity|push\(/i);
});
