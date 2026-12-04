const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const start=html.indexOf('    let deviceView = null;');
const end=html.indexOf('    function renderEinstellungen() {',start);
assert.ok(start>=0&&end>start);
function setup(){
 let resolve;
 const panel={replaceChildren(){},appendChild(){}};
 const ctx=vm.createContext({currentRole:'Daisy',activeTab:'einstellungen',activeSettingsSubTab:'devices',testAuthUser:{},activeAuthApp:{},document:{getElementById:()=>panel,createElement:()=>({})},setInterval:()=>1,clearInterval:()=>{},URL,Date,confirm:()=>true,roleFirebaseApp:()=>ctx.activeAuthApp,prepareRoleCallable:async()=>({httpsCallable:()=>()=>new Promise(r=>{resolve=r;})})});
 vm.runInContext(html.slice(start,end),ctx);
 const run=s=>vm.runInContext(s,ctx);
 run("deviceView={user:testAuthUser,app:activeAuthApp,status:'unpaired',busy:false}");
 return {ctx,run,reply:data=>resolve({data})};
}
test('device panel accepts only current owner session',()=>{const {run}=setup();assert.equal(run('deviceViewValid(deviceView)'),true);run("currentRole='Master'");assert.equal(run('deviceViewValid(deviceView)'),false);});
test('navigation invalidates pending view',()=>{const {run}=setup();run("activeTab='dashboard'");assert.equal(run('deviceViewValid(deviceView)'),false);});
test('auth replacement invalidates pending view',()=>{const {run}=setup();run('testAuthUser={}');assert.equal(run('deviceViewValid(deviceView)'),false);});
test('clear removes view',()=>{const {run}=setup();run('clearDevicePanel()');assert.equal(run('deviceView'),null);});
test('late response after clear is ignored',async()=>{const {run,reply}=setup();const pending=run("deviceCall(deviceView,'GetStatus')");await Promise.resolve();await Promise.resolve();reply({status:'paired'});run('clearDevicePanel()');await pending;assert.equal(run('deviceView'),null);});
test('status updates and clears old QR',async()=>{const {run,reply}=setup();run("deviceView.qr='old'");const pending=run("deviceCall(deviceView,'GetStatus')");await Promise.resolve();await Promise.resolve();reply({status:'paired',devices:[]});await pending;assert.equal(run('deviceView.status'),'paired');assert.equal(run('deviceView.qr'),null);});
test('invalid QR origin rejected',async()=>{const {run,reply}=setup();const pending=run("deviceCall(deviceView,'CreatePairing',{consent:true})");await Promise.resolve();await Promise.resolve();reply({qr:'https://example.org/qr',expiresAt:Date.now()+60000});await pending;assert.equal(run('deviceView.error'),true);assert.equal(run('deviceView.qr'),undefined);});
