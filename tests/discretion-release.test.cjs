'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const policy=require('../mobile/discretion');
const createController=require('../mobile/discretion-controller');
const createPin=require('../mobile/discretion-pin');
function harness(){
 const rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
 const events=[];
 const controller=(role,authorizeRecovery=async()=>false)=>createController({
  storage,role,policy,pinFactory:createPin,authorizeRecovery,onChange:enabled=>events.push([role,enabled])
 });
 return {rows,storage,controller,events};
}
test('first activation needs a configured PIN and both historical role stores survive a cold restart',async()=>{
 const h=harness();
 for(const role of ['Master','Daisy']){
  const c=h.controller(role);
  assert.equal(c.enabled(),true);
  assert.equal(await c.enter(),false);
  await assert.rejects(c.setup('123456','123457'));
  await c.setup('123456','123456');
  assert.equal(await c.exit('123456'),true);
  assert.equal(h.controller(role).enabled(),false);
  assert.equal(await c.enter(),true);
  assert.equal(h.controller(role).enabled(),true);
 }
 assert.equal(h.rows.get('dominion.discretion.pin.v1.Master').includes('123456'),false);
});
test('failed attempts and a cold restart retain cooldown; authorized recovery stays locked',async()=>{
 const h=harness(), c=h.controller('Daisy',async password=>password==='synthetic');
 await c.setup('123456','123456');
 for(let i=0;i<5;i++)assert.equal(await c.exit('wrong'),false);
 assert.ok(h.controller('Daisy').remaining()>0);
 assert.equal(await c.exit('123456'),false);
 assert.equal(await c.recover('wrong','654321','654321',()=>true),false);
 assert.equal(await c.recover('synthetic','654321','654321',()=>true),true);
 assert.equal(c.enabled(),true);
 assert.equal(c.remaining(),0);
 assert.equal(await c.exit('123456'),false);
 assert.equal(await c.exit('654321'),true);
});
test('an authorization or PIN check completed after leaving the foreground cannot change the prior role',async()=>{
 const h=harness();
 let release;
 const first=h.controller('Master',()=>new Promise(resolve=>{release=resolve;}));
 await first.setup('123456','123456');
 let valid=true;
 const pending=first.recover('synthetic','654321','654321',()=>valid);
 valid=false;release(true);
 assert.equal(await pending,false);
 valid=true;
 const exit=first.exit('123456',()=>valid);
 valid=false;
 assert.equal(await exit,false);
 assert.equal(first.enabled(),true);
 assert.equal(h.controller('Daisy').configured(),false);
});

const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
test('the release gate stays locked and an unverified session forces the private view',()=>{
 const a=source.indexOf('function discretionEnabled(){'),b=source.indexOf('function scrubDiscretionViews()',a);
 const ctx={DISCRETION_UI_READY:false,validDiscretionSession:()=>null,discretionController:()=>({enabled:()=>false})};
 assert.match(source,/const DISCRETION_UI_READY = false/);
 vm.runInNewContext(source.slice(a,b),ctx);
 assert.equal(ctx.discretionEnabled(),false);
 ctx.DISCRETION_UI_READY=true;
 assert.equal(ctx.discretionEnabled(),true);
 ctx.validDiscretionSession=()=>({});
 assert.equal(ctx.discretionEnabled(),false);
 assert.equal(policy.visibleArea('profil',true),false);
 for(const area of ['chat','verwaltung','rewards','strafbuch'])assert.equal(policy.visibleArea(area,true),false);
});
test('Android preview protection has a legacy fallback and notifications carry no private payload into the intent',()=>{
 const dir=path.join(root,'mobile/android/app/src/main/java/app/dominion/mobile/test');
 const app=fs.readFileSync(path.join(dir,'MainActivity.java'),'utf8');
 const push=fs.readFileSync(path.join(dir,'DominionMessagingService.java'),'utf8');
 assert.match(app,/SDK_INT >= 33\) setRecentsScreenshotEnabled\(false\)/);
 assert.match(app,/!foreground && Build.VERSION.SDK_INT < 33/);
 assert.match(app,/addFlags\(WindowManager.LayoutParams.FLAG_SECURE\)/);
 assert.match(push,/FLAG_IMMUTABLE/);
 assert.match(push,/discretion \? NotificationCompat.VISIBILITY_SECRET/);
 assert.match(push,/discretion \? "Neue Aktivität"/);
 assert.doesNotMatch(push,/putExtra\(|getData\(\).get\("(title|body)"\)/);
});

test('dashboard update news scrub immediately while retaining version history and existing preferences', () => {
  const visible = {replaceChildren(value) { this.value = value; }};
  const templates = {
    regular: {content: {cloneNode: () => 'regular history'}},
    neutral: {content: {cloneNode: () => 'neutral history'}}
  };
  const entry = {
    dataset: {},
    querySelector(selector) {
      if (selector === '[data-update-news-visible]') return visible;
      return templates[selector.match(/update-news-(regular|neutral)/)?.[1]];
    }
  };
  let session = null;
  let discreet = false;
  const events = [];
  const ctx = vm.createContext({
    discretionToggleBusy: false,
    validDiscretionSession: () => session,
    discretionEnabled: () => discreet,
    document: {hidden: false, querySelectorAll: () => [entry]},
    window: {dispatchEvent: event => events.push(event.detail.forceNeutral)},
    CustomEvent: class { constructor(type, options) { this.detail = options.detail; } }
  });
  const a = source.indexOf('function updateNewsAllowsRegularText()');
  const b = source.indexOf('function refreshAllUI()', a);
  vm.runInContext(source.slice(a, b), ctx);
  ctx.renderUpdateNews();
  assert.equal(visible.value, 'neutral history');
  session = {};
  ctx.renderUpdateNews();
  assert.equal(visible.value, 'regular history');
  ctx.discretionToggleBusy = true;
  ctx.renderUpdateNews();
  assert.equal(visible.value, 'neutral history');
  ctx.discretionToggleBusy = false;
  ctx.renderUpdateNews();
  ctx.renderUpdateNews(true);
  assert.equal(visible.value, 'neutral history');
  assert.equal(events.at(-1), true);
  ctx.renderUpdateNews();
  ctx.document.hidden = true;
  ctx.renderUpdateNews();
  assert.equal(visible.value, 'neutral history');
  ctx.document.hidden = false;
  discreet = true;
  delete templates.neutral;
  entry.dataset.updateNewsMode = 'regular';
  ctx.renderUpdateNews();
  assert.equal(visible.value, 'Versionshinweis vorhanden.');

  const dashboard = source.slice(source.indexOf('id="dashboard-section-news"'), source.indexOf('<!-- Quick Overview Metrics -->'));
  const publishedHeadings = [...dashboard.matchAll(/<th scope="row"[^>]*>([^<]+)/g)].map(match => match[1]);
  assert.deepEqual(publishedHeadings, ['v2.22.4 TEST · früherer Stand', 'v2.22.3 PROD', 'v2.20 TEST',
    'v2.19 TEST', 'v2.18 TEST', 'v2.17 TEST', 'v2.15 TEST', 'v2.10', 'v2.9', 'v2.8', 'v2.7', 'v2.6',
    'v2.5', 'Produktivänderungen', 'v2.3']);
  assert.doesNotMatch(dashboard.replace(/<template[\s\S]*?<\/template>/g, ''), /Geräteverbindungen|Punktebuchung|Audioaufnahme/);
  assert.match(source, /DASHBOARD_NEWS_PREF_KEY = 'dominion-test-dashboard-news-v1'/);
  assert.match(source, /function clearDiscretionSession\(\)[\s\S]*?discretionVerified=null;[\s\S]*?renderUpdateNews\(true\)/);
});
