const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..'),source=fs.readFileSync(path.join(root,'app.js'),'utf8');
function client({pending=[],prior=null,prepareError=null,queueError=null,commitBeforeError=false}={}){
 const prepared=[],queued=[],record=prior||{mode:'legendSelect',cost:1200,player:{id:'chosen'}};
 let committed=false;const c={uid:'me',walletRef:()=> 'wallet',applyAccount:()=>{},local:{pending},transient:e=>e.code==='timeout',retry:fn=>fn(),receiptRef:id=>id,
  F:{getDocFromServer:async()=>({exists:()=>!!prior||committed,data:()=>prior||record})},
  adventureStore:()=>({prepareStart:async options=>{prepared.push(options);if(prepareError)throw prepareError;return {...options,playerId:'chosen',legendId:'boss'};},roster:async()=>({mine:[],legend:[]})}),
  enqueue:async(action,data,id)=>{queued.push({action,data,id});if(queueError){committed=commitBeforeError;throw queueError;}return {results:{[id]:{record}}};},
  writeOperation:()=>{throw Error('Unexpected duplicate write');}};
 vm.createContext(c);const a=source.indexOf('    async startAdventure(id,'),b=source.indexOf('    async saveAdventureResult',a);c.api=vm.runInContext('({'+source.slice(a,b)+'})',c);return {c,prepared,queued,record};
}
test('adventure start queue keeps original mode and hero on retry, irrespective of new UI options',async()=>{
 const data={uid:'me',mode:'legendSelect',playerId:'first',legendId:'firstBoss'},id='adventure-retry';
 const x=client({pending:[{id,action:'adventureStart',data}]});const r=await x.c.api.startAdventure(id,{mode:'mineRandom'});
 assert.equal(r,x.record);assert.equal(x.prepared.length,0);assert.equal(x.queued[0].data,data);
});
test('paid receipt recovery skips roster re-selection after a lost acknowledgement',async()=>{
 const x=client({prior:{cost:500,mode:'mineSelect',player:{id:'old-owned-now-dead'}}});
 assert.equal(await x.c.api.startAdventure('adventure-paid',{mode:'mineRandom'}),x.record);assert.equal(x.prepared.length,0);assert.equal(x.queued[0].data.uid,'me');
});
test('new start passes only explicit intent to preparation and queues the prepared selection',async()=>{
 const x=client();await x.c.api.startAdventure('adventure-new',{mode:'legendSelect',playerId:'chosen'});
 assert.deepEqual(x.prepared[0],{mode:'legendSelect',playerId:'chosen'});assert.equal(x.queued[0].data.mode,'legendSelect');assert.equal(x.queued[0].data.playerId,'chosen');
});
test('unpaid validation failures can release an intent; uncertain network/queued outcomes retain it',async()=>{
 const denied=client({prepareError:Error('No eligible hero')});await assert.rejects(denied.c.api.startAdventure('adventure-none'),e=>e.retryStart===false);assert.equal(denied.queued.length,0);
 const timeout=client({queueError:Object.assign(Error('Timed out'),{code:'timeout'})});await assert.rejects(timeout.c.api.startAdventure('adventure-timeout'),e=>e.retryStart===true);
 const pending=client({pending:[{id:'adventure-transition',action:'adventureStart',data:{}}],queueError:Error('rules-transition')});await assert.rejects(pending.c.api.startAdventure('adventure-transition'),e=>e.retryStart===true);
});

test('a later queue failure cannot lose an already paid run',async()=>{
 const x=client({queueError:Error('Another operation failed'),commitBeforeError:true});
 assert.equal(await x.c.api.startAdventure('adventure-committed'),x.record);assert.equal(x.queued.length,1);
});
