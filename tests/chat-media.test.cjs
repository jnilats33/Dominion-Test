const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const section = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
const functions = section('    let chatImageView =', '    function renderChat()') +
  section('    let chatCapturePending =', '    const CHAT_EMOJI_CATEGORIES');
const click = {isTrusted: true};

function fixture({native = true, role = 'Master', grant = 'granted'} = {}) {
  const state = {requests: 0, armed: 0, cleared: 0, reads: 0, stopped: 0, now: 100,
    sends: [], toasts: [], back: [], urls: [], timers: new Map()};
  const windowListeners = {};
  const documentListeners = {};
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      style: {}, classList: {toggle() {}, remove() {}}, listeners: {}, scrollTop: 83,
      naturalWidth: 1000, naturalHeight: 500, clientWidth: 300, clientHeight: 200,
      addEventListener(name, fn) { this.listeners[name] = fn; },
      setAttribute() {}, removeAttribute(attr) { delete this[attr]; },
      showModal() { this.open = true; }, close() { this.open = false; }, scrollTo() {}
    });
    return nodes.get(id);
  }
  const track = {stop() { state.stopped++; }, addEventListener(_, fn) { this.ended = fn; }};
  const stream = {getTracks: () => [track]};
  const bridge = {
    async requestMicrophone() { state.requests++; return {state: grant}; },
    async armMicrophone() { state.armed++; },
    async clearMicrophone() { state.cleared++; },
    async setImageOpen({open}) { state.back.push(open); }
  };
  class Recorder {
    static isTypeSupported(type) { return type.startsWith('audio/webm'); }
    constructor(_, options) { state.recorder = this; this.mimeType = options.mimeType; this.state = 'inactive'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  }
  class Reader {
    static LOADING = 1;
    constructor() { state.reader = this; }
    readAsDataURL() { this.readyState = Reader.LOADING; }
    abort() { state.aborted = true; }
    complete() {
      this.readyState = 2;
      this.result = 'data:audio/webm;base64,fixture';
      this.onload?.();
    }
  }
  class Probe {
    constructor() { state.probe = this; this.duration = Infinity; }
    removeAttribute() {}
    load() {}
  }
  const appState = {chat: []};
  const ctx = vm.createContext({
    window: {
      Capacitor: native ? {isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {DominionChatMedia: bridge}} : undefined,
      addEventListener(name, fn) { windowListeners[name] = fn; }
    },
    document: {hidden: false, getElementById: node, addEventListener(name, fn) { documentListeners[name] = fn; }},
    history: {
      state: null, pushState(value) { this.state = value; },
      back() { this.state = null; windowListeners.popstate(); }
    },
    navigator: {mediaDevices: {async getUserMedia() { state.reads++; return stream; }}},
    currentRole: role, discretionSessionEpoch: 0, activeTab: 'chat', chatRecording: null,
    performance: {now: () => state.now}, setTimeout(fn) { const id = state.timers.size + 1; state.timers.set(id, fn); return id; },
    clearTimeout(id) { state.timers.delete(id); },
    MediaRecorder: Recorder, Blob, FileReader: Reader, Audio: Probe, appState,
    URL: {createObjectURL: () => 'blob:fixture', revokeObjectURL: url => state.urls.push(url)},
    submitChatMessage(message) { if (state.blocked) return false; state.sends.push(message); return true; },
    renderChat() {}, scrollChatToBottom() {},
    correctedAudioDataUrl: value => value, showToast: message => state.toasts.push(message)
  });
  vm.runInContext(functions, ctx);
  return {state, ctx, node, track, stream, documentListeners};
}

test('both roles can open and zoom a chat image and restore scroll on close or Back', () => {
  for (const [role, back] of [['Master', false], ['Daisy', true]]) {
    const {ctx, node, state} = fixture({role});
    const img = 'data:image/jpeg;base64,fixture';
    const trigger = {isConnected: true, querySelector: () => ({getAttribute: () => img}),
      focus(options) { assert.equal(options.preventScroll, true); }};
    const chat = node('chat-messages');
    const large = node('chat-image-large');
    ctx.openChatImage(trigger);
    assert.equal(node('chat-image-dialog').open, true);
    assert.equal(large.src, img);
    ctx.changeChatImageZoom(1);
    assert.equal(large.style.width, '450px');
    chat.scrollTop = 170;
    if (back) ctx.history.back();
    else assert.equal(ctx.closeChatImage(), true);
    assert.equal(node('chat-image-dialog').open, false);
    assert.equal(large.src, undefined);
    assert.equal(chat.scrollTop, 83);
    assert.deepEqual(state.back, [true, false]);
    assert.equal(state.sends.length, 0);
  }
  const render = section('    function renderChat()', '    function scrollChatToBottom()');
  assert.match(render, /onclick="openChatImage\(this\)"[\s\S]*?escapeHtml\(msg.image\)/);
});

test('microphone is requested only after a trusted foreground chat action', async () => {
  const {ctx, state} = fixture();
  await ctx.toggleVoiceRecording({isTrusted: false});
  ctx.document.hidden = true;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 0);
  ctx.document.hidden = false;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 1);
  assert.equal(state.armed, 1);
  assert.equal(state.reads, 1);
  ctx.cancelChatRecording();
  assert.equal(state.stopped, 1);
  assert.equal(state.sends.length, 0);
});

test('denied and permanently denied microphone permissions never start WebView capture', async () => {
  for (const [grant, feedback] of [['prompt-with-rationale', /verweigert/], ['denied', /Android-App-Einstellungen/]]) {
    const {ctx, state} = fixture({grant});
    await ctx.toggleVoiceRecording(click);
    assert.equal(state.requests, 1);
    assert.equal(state.armed, 0);
    assert.equal(state.reads, 0);
    assert.match(state.toasts.at(-1), feedback);
  }
});

test('permission result arriving in the background does not start capture', async () => {
  const {ctx, state, documentListeners} = fixture();
  const media = ctx.window.Capacitor.Plugins.DominionChatMedia;
  let grant;
  media.requestMicrophone = () => new Promise(resolve => { grant = resolve; });
  const pending = ctx.toggleVoiceRecording(click);
  ctx.document.hidden = true;
  documentListeners.visibilitychange();
  grant({state: 'granted'});
  await pending;
  assert.equal(state.armed, 0);
  assert.equal(state.reads, 0);
});

test('cancelling a pending permission request cannot overlap a new role microphone request', async () => {
  const {ctx, state} = fixture();
  const media = ctx.window.Capacitor.Plugins.DominionChatMedia;
  const request = media.requestMicrophone;
  let grant;
  media.requestMicrophone = () => {
    state.requests++;
    return new Promise(resolve => { grant = resolve; });
  };
  const pending = ctx.toggleVoiceRecording(click);
  ctx.cancelChatRecording();
  ctx.currentRole = 'Daisy';
  ctx.discretionSessionEpoch++;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 1);
  assert.equal(state.armed, 0);
  grant({state: 'granted'});
  await pending;
  assert.equal(state.reads, 0);
  media.requestMicrophone = request;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 2);
  assert.equal(state.reads, 1);
  ctx.cancelChatRecording();
});

test('foreground native recording releases tracks and sends audio with media duration', async () => {
  const {ctx, state} = fixture({role: 'Daisy'});
  await ctx.toggleVoiceRecording(click);
  state.recorder.ondataavailable({data: new Blob(['fixture'], {type: 'audio/webm'})});
  state.now = 2390;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.stopped, 1);
  state.recorder.onstop();
  state.reader.complete();
  state.probe.duration = 2.25;
  state.probe.onloadedmetadata();
  assert.equal(state.sends.length, 1);
  assert.equal(state.sends[0].sender, 'Daisy');
  assert.equal(state.sends[0].duration, 2.25);
  assert.deepEqual(state.urls, ['blob:fixture']);
});

test('a blocked audio draft releases the microphone and needs an explicit send or discard', async () => {
  const {ctx, node, state} = fixture();
  state.blocked = true;
  await ctx.toggleVoiceRecording(click);
  state.recorder.ondataavailable({data: new Blob(['sample'], {type: 'audio/webm'})});
  await ctx.toggleVoiceRecording(click);
  state.recorder.onstop();
  state.probe.onloadedmetadata();
  state.reader.complete();
  assert.equal(state.stopped, 1);
  assert.equal(state.sends.length, 0);
  assert.equal(node('chat-audio-draft').hidden, false);
  state.blocked = false;
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 1);
  assert.equal(state.sends.length, 0);
  ctx.sendChatAudioDraft();
  ctx.sendChatAudioDraft();
  assert.equal(state.sends.length, 1);
  assert.equal(node('chat-audio-draft').hidden, true);
});

test('web capture retains format and uses stop time when duration metadata is unavailable', async () => {
  const {ctx, state} = fixture({native: false});
  await ctx.toggleVoiceRecording(click);
  assert.equal(state.requests, 0);
  state.recorder.ondataavailable({data: new Blob(['fixture'], {type: 'audio/webm'})});
  state.now = 3280;
  await ctx.toggleVoiceRecording(click);
  state.now = 9000;
  state.recorder.onstop();
  state.reader.complete();
  [...state.timers.values()][0]();
  assert.equal(state.sends[0].duration, 3);
  assert.equal(state.sends[0].audioMimeType, 'audio/webm');
});

test('cancellation, visibility loss and permission revocation stop capture without sending', async () => {
  const exits = [
    ({ctx}) => ctx.cancelChatRecording(),
    ({ctx, documentListeners}) => { ctx.document.hidden = true; documentListeners.visibilitychange(); },
    ({track}) => track.ended(),
    ({ctx}) => ctx.cancelChatRecording(true)
  ];
  for (const exit of exits) {
    const kit = fixture();
    await kit.ctx.toggleVoiceRecording(click);
    exit(kit);
    kit.state.recorder.onstop();
    assert.equal(kit.state.stopped, 1);
    assert.equal(kit.state.sends.length, 0);
  }
});

test('role switch during capture setup or processing cannot send to the new role', async () => {
  const early = fixture();
  early.ctx.navigator.mediaDevices.getUserMedia = async () => {
    early.ctx.currentRole = 'Daisy';
    early.ctx.discretionSessionEpoch++;
    return early.stream;
  };
  await early.ctx.toggleVoiceRecording(click);
  assert.equal(early.state.stopped, 1);
  assert.equal(early.state.recorder, undefined);

  const late = fixture();
  await late.ctx.toggleVoiceRecording(click);
  late.state.recorder.ondataavailable({data: new Blob(['fixture'], {type: 'audio/webm'})});
  await late.ctx.toggleVoiceRecording(click);
  late.state.recorder.onstop();
  late.ctx.cancelChatRecording(); // Same hook called before the actual role transition.
  late.ctx.currentRole = 'Daisy';
  late.state.reader.complete();
  assert.equal(late.state.aborted, true);
  assert.deepEqual(late.state.urls, ['blob:fixture']);
  assert.equal(late.state.sends.length, 0);
  assert.match(section('    function enterApp(', '    function logoutRole()'), /cancelChatRecording\(\)/);
});
