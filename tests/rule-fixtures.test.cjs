const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const t=require('../rule-tree.js');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const start=html.indexOf('    async function importDevelopmentRuleCatalog(){'),end=html.indexOf('    let developmentBalancePending',start);
assert.ok(start>=0&&end>start);
async function run(room,allowed=true){
 let writes=0;
 const ref={once:async()=>{},transaction:async fn=>{const next=fn(structuredClone(room));if(next){Object.assign(room,next);writes++;}return {committed:!!next};}};
 const ctx=vm.createContext({DominionRuleTree:t,developmentToolsAllowed:()=>allowed,ruleWriteBlocked:()=>false,developmentImportPending:false,developmentBalancePending:false,ruleMovePending:false,pendingCollectionWrites:new Set(),isApplyingRemoteUpdate:false,confirm:()=>true,firebaseDbRef:ref,renderDevelopmentPanel:()=>{},renderVerwaltung:()=>{},showToast:()=>{}});
 vm.runInContext(html.slice(start,end),ctx);
 await ctx.importDevelopmentRuleCatalog();return writes;
}
test('imports twelve valid hierarchical rules',async()=>{const room={};assert.equal(await run(room),1);assert.equal(t.tree(room.mgmt.regeln).length,12);assert.equal(Math.max(...t.tree(room.mgmt.regeln).map(x=>x.depth)),2);});
test('repeat import is idempotent',async()=>{const room={};await run(room);const before=JSON.stringify(room);assert.equal(await run(room),0);assert.equal(JSON.stringify(room),before);});
test('preserves existing rules and allocates fresh numbers',async()=>{const room={mgmt:{regeln:[{id:'existing',itemNumber:'R-0042'}]},mgmtCounters:{regeln:40}};await run(room);assert.equal(room.mgmt.regeln[0].id,'existing');assert.equal(room.mgmt.regeln[1].itemNumber,'R-0043');assert.equal(room.mgmtCounters.regeln,54);});
test('preserves ledger and deleted reward keys',async()=>{const room={rewardLedger:[{id:'x',amount:10}],deletedRewardKeys:['y']};const before=JSON.stringify([room.rewardLedger,room.deletedRewardKeys]);await run(room);assert.equal(JSON.stringify([room.rewardLedger,room.deletedRewardKeys]),before);});
test('denied environment performs no write',async()=>{const room={};assert.equal(await run(room,false),0);assert.deepEqual(room,{});});
test('fixture contains both roles and both lock types',async()=>{const room={};await run(room);const r=room.mgmt.regeln;assert.ok(r.some(x=>x.createdBy==='Daisy'));assert.ok(r.some(x=>x.createdBy==='Master'));assert.ok(r.some(x=>x.masterLocked));assert.ok(r.some(x=>x.branchLocked));});
