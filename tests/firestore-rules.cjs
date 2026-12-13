// Run only inside the Firestore Emulator; never against production.
const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const dep=process.env.RULE_TEST_DEPENDENCIES?createRequire(path.join(process.env.RULE_TEST_DEPENDENCIES,'package.json')):require;
const {initializeTestEnvironment,assertSucceeds,assertFails}=dep('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,getDocs,collection,query,where,Timestamp,writeBatch,runTransaction}=dep('firebase/firestore');
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Run with firebase emulators:exec --project demo-emojin-v4');
const root=path.join(__dirname,'..'),ctx={};vm.createContext(ctx);
const source=fs.readFileSync(path.join(root,'app.js'),'utf8');vm.runInContext(source.slice(0,source.indexOf('/* MOJI SPIN:')),ctx);
const E=ctx.EmojinEngine,plain=v=>JSON.parse(JSON.stringify(v));
vm.runInContext(source.slice(source.indexOf('/* Daily Moji Draw:'),source.indexOf('/* Firebase configuration is public.')),ctx);
const resident=(id,uid)=>({id,ownerUid:uid,ownerName:uid,isNpc:false,name:id,emoji:'🐸',maxHp:8,currentHp:8,
 slots:Array(6).fill('attack1'),poisoned:false,cursedSlots:[],stars:0,defeats:0,rulesVersion:4,recordVersion:0,status:'active',createdAt:1,endedAt:null});
let env;
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-emojin-v4',firestore:{rules:fs.readFileSync(path.join(root,'firestore.rules'),'utf8')}});});
after(async()=>{if(env)await env.cleanup();});
beforeEach(async()=>{
 await env.clearFirestore();await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();await Promise.all([
   setDoc(doc(db,'config/battle'),{rulesVersion:4,defeatLimit:5,maintenance:false}),
   setDoc(doc(db,'meta/game'),{battleSeq:0,legendSeq:0}),
   setDoc(doc(db,'owners/u1'),{uid:'u1',name:'Owner',unreadBattleIds:[]}),
   setDoc(doc(db,'wallets/u1'),{uid:'u1',wallet:{balance:1000,updatedAt:1},draft:{id:'e-new'},hatch:0,revision:1}),
   setDoc(doc(db,'emojins/a'),resident('a','u1')),setDoc(doc(db,'emojins/b'),resident('b','u2')),
   setDoc(doc(db,'emojins/history'),{...resident('history','u1'),status:'dead',rulesVersion:3,maxHp:10,currentHp:0})]);
 });
});
test('published announcements are readable by players, drafts are private and all client writes are denied',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();await setDoc(doc(db,'announcements/live'),{body:'公開本文',publishedAt:Timestamp.fromMillis(1000),published:true});
  await setDoc(doc(db,'announcements/draft'),{body:'下書き',publishedAt:Timestamp.fromMillis(2000),published:false});
 });
 const db=env.authenticatedContext('u1').firestore(),anon=env.unauthenticatedContext().firestore();
 await assertSucceeds(getDoc(doc(db,'announcements/live')));await assertFails(getDoc(doc(db,'announcements/draft')));
 await assertFails(getDoc(doc(anon,'announcements/live')));
 const snap=await assertSucceeds(getDocs(query(collection(db,'announcements'),where('published','==',true))));assert.equal(snap.size,1);
 await assertFails(getDocs(collection(db,'announcements')));
 await assertFails(setDoc(doc(db,'announcements/new'),{body:'不正追加',publishedAt:Timestamp.now(),published:true}));
 await assertFails(setDoc(doc(db,'announcements/live'),{body:'不正編集',publishedAt:Timestamp.now(),published:true}));
});
function dailyClient(db){
 const c={E,uid:'u1',db,auth:{currentUser:{uid:'u1'}},local:{},ensureWallet:async()=>{},applyAccount:()=>{},persist:()=>{},
  F:{runTransaction:(db,callback)=>runTransaction(db,tx=>callback({get:ref=>tx.get(ref),set:(ref,value)=>tx.set(ref,plain(value))}))},
  ref:(name,id)=>doc(db,name,id),walletRef:()=>doc(db,'wallets/u1'),receiptRef:id=>doc(db,'wallets/u1/operations/'+id),
  window:{DailyMojiDraw:ctx.DailyMojiDraw,dispatchEvent:()=>{}},Event:class{}};
 vm.createContext(c);
 for(const [start,end] of [['  async function requireMatchRules(','  // One live subscription'],['  function nextAccount(','  function ensureWallet('],['  writeOperation=async op=>{','  // Pending operations keep their IDs']])vm.runInContext(source.slice(source.indexOf(start),source.indexOf(end)),c);
 return (choice,day='2026-10-27')=>c.writeOperation({id:'daily-'+day,action:'dailyDraw',data:{uid:'u1',choice,
  round:{version:1,day,rewards:[{kind:'moji',amount:100,rare:false},{kind:'hatch',amount:1,rare:false},{kind:'moji',amount:500,rare:true}]}}});
}
test('daily draw uses existing private wallet rules; competing real transactions award only one chosen prize',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const ref=doc(c.firestore(),'wallets/u1'),old=(await getDoc(ref)).data();
  await setDoc(ref,{...old,wallet:{balance:1000,updatedAt:Date.now()}});
 });
 const db=env.authenticatedContext('u1').firestore(),other=env.authenticatedContext('u1').firestore();
 const [a,b]=await Promise.all([dailyClient(db)(0),dailyClient(other)(2)]);
 assert.deepEqual(plain(a.record),plain(b.record));
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000+a.record.moji);
 assert.equal((await getDoc(doc(db,'wallets/u1/operations/daily-2026-10-27'))).data().kind,'dailyDraw');
 const again=await dailyClient(db)(1);assert.deepEqual(plain(again.record),plain(a.record));
});
test('daily draw leaves a full hatch gauge unchanged and never clips moji above 3000',async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'wallets/u1'),{uid:'u1',wallet:{balance:4000,updatedAt:Date.now()},hatch:20,revision:1}));
 const db=env.authenticatedContext('u1').firestore(),claim=dailyClient(db);
 const first=await claim(1);assert.equal(first.record.hatch,0);assert.equal(first.record.moji,0);
 const second=await claim(2,'2026-10-28');assert.equal(second.record.moji,500);
 const wallet=(await getDoc(doc(db,'wallets/u1'))).data();assert.equal(wallet.wallet.balance,4500);assert.equal(wallet.hatch,20);
});
function batchMatch(db,{legacy=false,badHp=false,id='b-test',prior=0,aPrior=0,tie=false,mutate=null,limit=5}={}){
 const a={...resident('a','u1'),slots:Array(6).fill(tie?'blank':'strong'),defeats:aPrior},b={...resident('b','u2'),slots:Array(6).fill('blank'),defeats:prior},log=E.battle(a,b,E.seeded(1),10000,id);
 log.defeatLimit=limit;
 if(mutate)mutate(log);
 const owners={u1:{uid:'u1',name:'Owner',unreadBattleIds:[]},u2:{uid:'u2',name:'Other',unreadBattleIds:[]}};
 const plan=E.planBattle([a,b],owners,{battleSeq:0,legendSeq:0},log,E.seeded(3));
 if(badHp)plan.emojins[0].currentHp=1;
 const batch=writeBatch(db);
 plan.emojins.forEach(e=>batch.set(doc(db,'emojins/'+e.id),plain(e)));
 batch.set(doc(db,'battles/'+id),legacy?{seq:1,json:JSON.stringify(plan.log)}:plain(E.battleDocument(plan.log)));
 batch.set(doc(db,'wallets/u1'),{uid:'u1',wallet:{balance:900,updatedAt:10000},hatch:1,revision:2});
 return batch;
}
test('valid complete match with reset HP, skulls, NPC refill and own wallet is allowed',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(batchMatch(db).commit());
 assert.equal((await getDoc(doc(db,'battles/b-test'))).data().rulesVersion,4);
});
test('old client batch cannot update records or spend moji',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{legacy:true}).commit());
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
});
test('old three-defeat client is rejected even though its rulesVersion is still four',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{limit:3}).commit());
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
});
for(const prior of [2,3,4,5,6,7,8,9])test(`loss ${prior+1}: new rules accept the matching active/dead result`,async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/b'),{...resident('b','u2'),defeats:prior}));
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(batchMatch(db,{prior}).commit());
 const loser=(await getDoc(doc(db,'emojins/b'))).data();
 assert.equal(loser.defeats,prior+1);assert.equal(loser.status,prior>=4?'dead':'active');
});
test('non-reset HP and orphan NPC writes are denied',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{badHp:true}).commit());
 await assertFails(setDoc(doc(db,'emojins/npc'),{...resident('npc','npc'),isNpc:true,lastBattleId:'missing'}));
});
test('new owner creation is private and requires the reserved draft',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(setDoc(doc(db,'emojins/e-new'),resident('e-new','u1')));
 await assertFails(setDoc(doc(db,'emojins/not-reserved'),resident('not-reserved','u1')));
 await assertFails(setDoc(doc(db,'emojins/other'),resident('other','u2')));
});
test('authentication, wallet privacy and owner identity restrictions remain',async()=>{
 const anon=env.unauthenticatedContext().firestore(),other=env.authenticatedContext('u2').firestore(),own=env.authenticatedContext('u1').firestore();
 await assertFails(getDoc(doc(anon,'emojins/a')));await assertFails(getDoc(doc(other,'wallets/u1')));
 await assertFails(setDoc(doc(own,'owners/u1'),{uid:'u1',name:'Changed',unreadBattleIds:[]}));
});
test('gates and backups are admin-only; archived history remains readable and immutable',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertFails(setDoc(doc(db,'config/battle'),{rulesVersion:4,defeatLimit:5,maintenance:false}));
 await assertFails(getDoc(doc(db,'migrationBackups/anything')));
 await assertSucceeds(getDoc(doc(db,'emojins/history')));
 await assertFails(setDoc(doc(db,'emojins/history'),resident('history','u1')));
});
test('maintenance prevents new financial/game mutations, while reads and acknowledgements work',async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'config/battle'),{rulesVersion:4,defeatLimit:5,maintenance:true}));
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db).commit());
 await assertSucceeds(getDoc(doc(db,'wallets/u1')));
 await assertSucceeds(setDoc(doc(db,'owners/u1'),{uid:'u1',name:'Owner',unreadBattleIds:['b-test']}));
});
test('saved match cannot be committed a second time',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(batchMatch(db).commit());await assertFails(batchMatch(db).commit());
});
test('competing clients with the same old inputs cannot both commit',async()=>{
 const one=env.authenticatedContext('u1').firestore(),two=env.authenticatedContext('u1').firestore();
 const results=await Promise.allSettled([batchMatch(one,{id:'b-one'}).commit(),batchMatch(two,{id:'b-two'}).commit()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await getDoc(doc(one,'emojins/a'))).data().recordVersion,1);
 assert.equal((await getDoc(doc(one,'wallets/u1'))).data().wallet.balance,900);
});

// Execute the unchanged synchronous GAS REST adapter against the local emulator.
// Admin auth here represents GAS IAM; client-rule permissions are tested separately above.
function gasRuntime() {
 const {spawnSync}=require('node:child_process');
 const host=process.env.FIRESTORE_EMULATOR_HOST;
 assert.match(host,/^(127\.0\.0\.1|localhost):\d+$/);
 const productionPrefix='https://firestore.googleapis.com/v1/projects/demo-emojin-v4/databases/(default)/documents';
 const c={console,PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'demo-emojin-v4'})},
  ScriptApp:{getOAuthToken:()=> 'owner'},Utilities:{sleep:()=>{},getUuid:()=>require('node:crypto').randomUUID()},UrlFetchApp:{fetch:(url,options)=>{
   assert.ok(url.startsWith(productionPrefix),'Only the demo project is allowed');
   const local='http://'+host+'/v1/projects/demo-emojin-v4/databases/(default)/documents'+url.slice(productionPrefix.length);
   const args=['--silent','--show-error','--noproxy','127.0.0.1,localhost','--max-time','10',
    '--request',(options.method||'get').toUpperCase(),'--header','Authorization: Bearer owner',
    '--header','Content-Type: application/json','--write-out','\n%{http_code}'];
   if(options.payload)args.push('--data-binary',options.payload);
   args.push(local);
   const result=spawnSync('curl',args,{encoding:'utf8',maxBuffer:20*1024*1024});
   assert.equal(result.status,0,result.stderr+' '+local);
   const split=result.stdout.lastIndexOf('\n'),body=result.stdout.slice(0,split),status=Number(result.stdout.slice(split+1));
   return {getResponseCode:()=>status,getContentText:()=>body};
  }}};
 vm.createContext(c);
 for(const file of ['Engine.gs','Code.gs','Migration.gs','Announcements.gs'])vm.runInContext(fs.readFileSync(path.join(root,'gas',file),'utf8'),c);
 return c;
}
test('GAS REST scheduler commits a complete match with real Firestore transactions and resumes idempotently',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();await setDoc(doc(db,'meta/game'),{battleSeq:0,legendSeq:0,hour:99});
  await setDoc(doc(db,'owners/u2'),{uid:'u2',name:'Other',unreadBattleIds:[]});
 });
 const gas=gasRuntime(),store=gas.firestore_();let result;
 for(let i=0;i<10;i++){result=gas.scheduledStep_(store,100);if(result.done)break;}
 assert.equal(result.done,true);assert.equal(store.get('meta/game').battleSeq,1);
 const saved=store.query('battles');assert.equal(saved.length,1);
 const log=JSON.parse(saved[0].data.json);assert.equal(log.rulesVersion,4);assert.ok(log.turns.length<=10);
 assert.equal(store.query('emojins',null,true).length,10);
 for(const e of log.after){const value=store.get('emojins/'+e.id);assert.equal(value.currentHp,value.maxHp);assert.equal(value.recordVersion,1);}
 for(const uid of log.ownerUids)assert.deepEqual(plain(store.get('owners/'+uid).unreadBattleIds),[log.battleId]);
 gas.scheduledStep_(store,100);assert.equal(store.query('battles').length,1);
});
test('GAS REST migration previews, backs up, migrates drafts and preserves post-migration skulls on rerun',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();await setDoc(doc(db,'config/battle'),{rulesVersion:4,defeatLimit:5,maintenance:true});
  await setDoc(doc(db,'emojins/a'),{...resident('a','u1'),rulesVersion:3,maxHp:9,currentHp:1,stars:12,poisoned:true,cursedSlots:[0]});
  await setDoc(doc(db,'wallets/u1'),{uid:'u1',wallet:{balance:1000,updatedAt:1},hatch:7,revision:1,draft:{id:'draft',maxHp:10,paid:true,cost:1200}});
 });
 const gas=gasRuntime(),store=gas.firestore_();assert.equal(gas.previewV4Migration().emojinCount,1);
 assert.equal(store.get('emojins/a').maxHp,9);assert.equal(store.query('migrationBackups').length,0);
 const result=gas.migrateToV4();assert.equal(result.changed,1);assert.equal(result.drafts,1);
 assert.equal(store.get('emojins/a').maxHp,8);assert.equal(store.get('emojins/a').stars,12);
 assert.equal(store.get('emojins/a').currentHp,8);assert.equal(store.get('emojins/a').poisoned,false);
 assert.equal(store.get('wallets/u1').draft.maxHp,8);assert.equal(store.get('wallets/u1').wallet.balance,1000);
 assert.equal(store.get('wallets/u1').hatch,7);assert.equal(store.query('migrationBackups').length,2);
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/a'),plain({...store.get('emojins/a'),defeats:2})));
 assert.equal(gas.migrateToV4().changed,0);assert.equal(store.get('emojins/a').defeats,2);
 assert.equal(store.get('emojins/history').maxHp,10);
 gas.finishV4Migration();assert.equal(store.get('config/battle').maintenance,false);
});

test('old ten-defeat client cannot commit after the five-defeat cutover',async()=>{
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{limit:10}).commit());
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
});
for(const aPrior of [5,6,7,8,9])test(`grandfathered ${aPrior} skull winner remains active with unchanged counter`,async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/a'),{...resident('a','u1'),defeats:aPrior}));
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(batchMatch(db,{aPrior}).commit());
 const winner=(await getDoc(doc(db,'emojins/a'))).data();assert.equal(winner.status,'active');assert.equal(winner.defeats,aPrior);
});
test('grandfathered nine-skull draw stays active without rewriting or truncating skulls',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  for(const [id,uid] of [['a','u1'],['b','u2']])await setDoc(doc(c.firestore(),'emojins/'+id),{...resident(id,uid),defeats:9});
 });
 const db=env.authenticatedContext('u1').firestore();await assertSucceeds(batchMatch(db,{aPrior:9,prior:9,tie:true}).commit());
 for(const id of ['a','b']){const e=(await getDoc(doc(db,'emojins/'+id))).data();assert.equal(e.status,'active');assert.equal(e.defeats,9);}
});
test('cannot retire a grandfathered winner without a new skull',async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/a'),{...resident('a','u1'),defeats:9}));
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{aPrior:9,mutate:log=>{
  log.after[0].status='dead';log.after[0].endedAt=10000;
 }}).commit());
});
test('cannot keep a fifth-skull loser active or truncate inherited skulls',async()=>{
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/b'),{...resident('b','u2'),defeats:4}));
 const db=env.authenticatedContext('u1').firestore();await assertFails(batchMatch(db,{prior:4,mutate:log=>{
  log.after[1].status='active';log.after[1].endedAt=null;
 }}).commit());
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'emojins/a'),{...resident('a','u1'),defeats:9}));
 await assertFails(batchMatch(db,{aPrior:9,prior:4,mutate:log=>{log.after[0].defeats=5;}}).commit());
});

test('old clients cannot save same-owner battles or bypass the check with an after-state NPC flag',async()=>{
 for(const fakeNpc of [false,true]){
  const a=resident('a','u1'),b=resident('b','u1');
  await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'emojins/b'),b);});
  // Build an old-client payload directly; the new planner already rejects this pair.
  const log=E.battle(a,b,E.seeded(1),10000,'b-friendly');
  if(fakeNpc)log.after[0].isNpc=true;
  const db=env.authenticatedContext('u1').firestore(),batch=writeBatch(db);
  log.after.forEach(e=>batch.set(doc(db,'emojins/'+e.id),plain(e)));
  batch.set(doc(db,'battles/b-friendly'),plain(E.battleDocument(log)));
  batch.set(doc(db,'wallets/u1'),{uid:'u1',wallet:{balance:900,updatedAt:10000},hatch:1,revision:2});
  await assertFails(batch.commit());
  assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
  assert.equal((await getDoc(doc(db,'emojins/a'))).data().recordVersion,0);
  assert.equal((await getDoc(doc(db,'battles/b-friendly'))).exists(),false);
 }
});
test('NPC versus NPC battles remain writable under the owner restriction',async()=>{
 const a={...resident('a','npc'),isNpc:true},b={...resident('b','npc'),isNpc:true};
 await env.withSecurityRulesDisabled(async c=>{await Promise.all([setDoc(doc(c.firestore(),'emojins/a'),a),setDoc(doc(c.firestore(),'emojins/b'),b)]);});
 const log=E.battle(a,b,E.seeded(1),10000,'b-npcs'),db=env.authenticatedContext('u1').firestore(),batch=writeBatch(db);
 log.after.forEach(e=>batch.set(doc(db,'emojins/'+e.id),plain(e)));
 batch.set(doc(db,'battles/b-npcs'),plain(E.battleDocument(log)));await assertSucceeds(batch.commit());
});

test('manual GAS post creates one readable announcement with real Timestamp even after a lost commit response',async()=>{
 const gas=gasRuntime(),fetch=gas.UrlFetchApp.fetch;let loseCommit=true;
 gas.UrlFetchApp.fetch=(url,options)=>{
  const response=fetch(url,options);
  if(url.endsWith(':commit')&&loseCommit&&response.getResponseCode()===200){
   loseCommit=false;return {getResponseCode:()=>503,getContentText:()=>JSON.stringify({error:{message:'Simulated lost response',status:'UNAVAILABLE'}})};
  }
  return response;
 };
 const started=Date.now(),result=gas.publishAnnouncement_(' \nお知らせの本文です。\n二行目も表示できます。\n ');
 assert.equal(loseCommit,false);
 const db=env.authenticatedContext('u1').firestore(),rows=await getDocs(query(collection(db,'announcements'),where('published','==',true)));
 assert.equal(rows.size,1);assert.equal(rows.docs[0].id,result.id);
 const value=rows.docs[0].data();assert.deepEqual(Object.keys(value).sort(),['body','published','publishedAt']);
 assert.equal(value.body,'お知らせの本文です。\n二行目も表示できます。');assert.equal(value.published,true);
 assert.ok(value.publishedAt instanceof Timestamp);assert.ok(value.publishedAt.toMillis()>=started&&value.publishedAt.toMillis()<=Date.now());
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
});

test('retired daily battles reject archived reads, voting, naming and unclaimed prize receipts',async()=>{
 const db=env.authenticatedContext('u1').firestore(),day='2026-11-02';
 const paths=['dailyBattles/'+day,'dailyBattleSecrets/'+day,'dailyBattleNames/'+day+'/fighters/0','dailyBattlePlayers/u1','meta/dailyBattle'];
 await env.withSecurityRulesDisabled(async c=>{
  for(const key of paths)await setDoc(doc(c.firestore(),key),{day,status:'finished',outcome:0,uid:'u1',choice:0,settled:false});
  await setDoc(doc(c.firestore(),'wallets/u1/operations/daily-battle-old'),{kind:'dailyBattle',amount:300});
 });
 for(const key of paths){await assertFails(getDoc(doc(db,key)));await assertFails(setDoc(doc(db,key),{day,uid:'u1'}));}
 for(const id of ['daily-battle-'+day,'daily-rename-'+day+'-0']){
  const batch=writeBatch(db);
  batch.set(doc(db,'wallets/u1/operations/'+id),{kind:'dailyBattle',day,amount:300});
  batch.set(doc(db,'wallets/u1'),{uid:'u1',wallet:{balance:1300,updatedAt:Date.now()},hatch:0,revision:2});
  await assertFails(batch.commit());
 }
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1000);
 // Existing immutable receipts stay readable for safe acknowledgement of old retries.
 await assertSucceeds(getDoc(doc(db,'wallets/u1/operations/daily-battle-old')));
 await assertFails(setDoc(doc(db,'wallets/u1/operations/daily-battle-old'),{amount:600}));
});

test('daily bingo pays all completed lines once using the existing private wallet receipt rules',async()=>{
 const B=ctx.DailyBingo,db=env.authenticatedContext('u1').firestore(),other=env.authenticatedContext('u1').firestore();
 await env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'wallets/u1'),{uid:'u1',wallet:{balance:4321,updatedAt:Date.now()},hatch:18,revision:1,recentOperations:[]}));
 const card=B.createCard(()=>.4,'bingo-emulator');card.prizes=['moji-5000','hatch-10','moji-50','moji-100','moji-3000','hatch-3','moji-500','moji-1000','moji-2000','miss'];
 function client(db){
  const c={E,uid:'u1',auth:{currentUser:{uid:'u1'}},db,window:{DailyBingo:B},local:{},ensureWallet:async()=>{},applyAccount:()=>{},persist:()=>{},
   F:{runTransaction:(db,fn)=>runTransaction(db,tx=>fn({get:ref=>tx.get(ref),set:(ref,value)=>tx.set(ref,plain(value))})),getDocFromServer:dep('firebase/firestore').getDocFromServer},
   ref:(name,id)=>doc(db,name,id),walletRef:()=>doc(db,'wallets/u1'),receiptRef:id=>doc(db,'wallets/u1/operations/'+id)};
  vm.createContext(c);
  for(const [a,b]of [['  async function requireMatchRules(','  // One live subscription'],['  function nextAccount(','  function ensureWallet('],['  writeOperation=async op=>{','  // Pending operations keep their IDs']])vm.runInContext(source.slice(source.indexOf(a),source.indexOf(b)),c);
  return marks=>c.writeOperation({id:card.id,action:'dailyBingo',data:{uid:'u1',card,marks,day:'2026-11-10'}});
 }
 const first=client(db),second=client(other),marks=[0,1,2,3,4,8,12];
 const [a,b]=await Promise.all([first(marks),second(marks)]);assert.deepEqual(plain(a.record),plain(b.record));
 const wallet=(await getDoc(doc(db,'wallets/u1'))).data();assert.equal(wallet.wallet.balance,12321);assert.equal(wallet.hatch,18);assert.equal(wallet.revision,2);
 await first(marks);assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,12321);
 await assertFails(getDoc(doc(env.authenticatedContext('u2').firestore(),'wallets/u1/operations/'+card.id)));
});

// Adventure integration: real Firestore transactions using the production adapter.
vm.runInContext(fs.readFileSync(path.join(root,'adventure-store.js'),'utf8'),ctx);
function adventureClient(db,uid='u1'){
 const F={doc,collection,query,where,orderBy:require('node:module').createRequire(path.join(process.env.RULE_TEST_DEPENDENCIES||root,'package.json'))('firebase/firestore').orderBy,limit:require('node:module').createRequire(path.join(process.env.RULE_TEST_DEPENDENCIES||root,'package.json'))('firebase/firestore').limit,getDocsFromServer:getDocs};
 const service=ctx.AdventureStore.createStore({E,F,db,ref:(c,id)=>doc(db,c,id),receiptRef:id=>doc(db,'wallets',uid,'operations',id),getUid:()=>uid,
  nextAccount:(account,patch,id)=>({...account,...patch,revision:account.revision+1,recentOperations:[...(account.recentOperations||[]),id].slice(-64)}),
  requireMatchRules:async tx=>{const gate=(await tx.get(doc(db,'config/battle'))).data();if(gate.maintenance)throw Error('maintenance');}});
 return {service,write:(action,id,data)=>runTransaction(db,async tx=>{const wallet=doc(db,'wallets',uid);const snap=await tx.get(wallet);return service.write({get:r=>tx.get(r),set:(r,v)=>tx.set(r,plain(v))},wallet,snap.data(),{action,id,data});}).catch(async error=>{const saved=await getDoc(doc(db,'wallets',uid,'operations',id));if(!saved.exists())throw error;return {ok:true,record:saved.data(),account:(await getDoc(doc(db,'wallets',uid))).data()};})};
}
test('adventure pays once, copies owned living resident and all-player legend, returns same receipt on retry',async()=>{
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 await env.withSecurityRulesDisabled(async context=>{const d=context.firestore();await setDoc(doc(d,'emojins/legend'),{...resident('legend','u2'),status:'legend',stars:50});});
 const start={playerId:'a',legendId:'legend'};
 const before=(await getDoc(doc(db,'wallets/u1'))).data().wallet.balance;
 const [one,two]=await Promise.all([c.write('adventureStart','adventure-paid',start),c.write('adventureStart','adventure-paid',start)]);
 assert.deepEqual(plain(one.record),plain(two.record));assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,E.accrueMoji({balance:before,updatedAt:1},one.record.at).balance-100);
 assert.equal(one.record.player.currentHp,one.record.player.maxHp);assert.equal(one.record.player.baseMaxHp,one.record.player.maxHp);assert.equal(one.record.legend.maxHp,40);
 assert.equal((await getDoc(doc(db,'emojins/a'))).data().status,'active');
 await assert.rejects(c.write('adventureStart','adventure-other-owner',{playerId:'b',legendId:null}));
});
test('adventure refuses insufficient funds and independently checks the latest resident status',async()=>{
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 await env.withSecurityRulesDisabled(async context=>{const d=context.firestore(),w=doc(d,'wallets/u1');await setDoc(w,{...(await getDoc(w)).data(),wallet:{balance:99,updatedAt:Date.now()}});});
 await assert.rejects(c.write('adventureStart','adventure-poor',{playerId:'a',legendId:null}));assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,99);
 assert.equal((await getDoc(doc(db,'wallets/u1/operations/adventure-poor'))).exists(),false);
 await env.withSecurityRulesDisabled(async context=>{const d=context.firestore();await setDoc(doc(d,'emojins/a'),{...resident('a','u1'),status:'dead'});});
 await assert.rejects(c.write('adventureStart','adventure-dead',{playerId:'a',legendId:null}));
});
test('adventure saves personal top ten and one public best atomically; retries are idempotent and equal scores do not update best',async()=>{
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 await env.withSecurityRulesDisabled(async context=>{const d=context.firestore(),w=doc(d,'wallets/u1');await setDoc(w,{...(await getDoc(w)).data(),wallet:{balance:5000,updatedAt:Date.now()}});});
 for(let i=0;i<12;i++){
  const id='adventure-run-'+i;await c.write('adventureStart',id,{playerId:'a',legendId:null});
  const result={id,version:3,score:i*100,floor:i===11?31:1,level:1,clear:false,events:{heart:i}};
  const saved=await c.write('adventureResult',id+'-result',{result});assert.equal(saved.record.best,true);
  const again=await c.write('adventureResult',id+'-result',{result});assert.deepEqual(plain(saved.record),plain(again.record));
 }
 const wallet=(await getDoc(doc(db,'wallets/u1'))).data();assert.equal(wallet.adventureScoresV3.length,10);assert.equal(wallet.adventureScoresV3[0].score,1100);
 const board=(await getDoc(doc(db,'adventureScoresV3/u1'))).data();assert.equal(board.name,'Owner');assert.equal(board.score,1100);
 assert.equal(board.entries.length,10);assert.equal(board.entries[0].floor,31);assert.equal(wallet.adventureScoresV3[0].floor,31);const ranking=await c.service.rankings();assert.equal(ranking.length,10);assert.equal(ranking[0].score,1100);assert.equal(ranking[1].score,1000);assert(ranking.every(r=>r.uid==='u1'));
 await env.withSecurityRulesDisabled(async context=>{await setDoc(doc(context.firestore(),'adventureScoresV3/u2'),{uid:'u2',name:'Other',version:3,score:5000,runId:'adventure-legacy',finishedAt:1});});
 const mixed=await c.service.rankings();assert.equal(mixed.length,10);assert.equal(mixed[0].name,'Other');assert.equal(mixed.filter(r=>r.uid==='u1').length,9);

 assert.equal((await getDoc(doc(env.authenticatedContext('u2').firestore(),'adventureScoresV3/u1'))).exists(),true);
 await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'adventureScoresV3/u1')));
 await assertFails(setDoc(doc(env.authenticatedContext('u2').firestore(),'adventureScoresV3/u1'),board));
 const id='adventure-equal';await c.write('adventureStart',id,{playerId:'a',legendId:null});const saved=await c.write('adventureResult',id+'-result',{result:{id,version:3,score:1100,floor:1,level:1,clear:false,events:{heart:11}}});assert.equal(saved.record.best,false);
 const forged={...board,score:999999,runId:'adventure-unpaid'};await assertFails(setDoc(doc(db,'adventureScoresV3/u1'),forged));
});
test('adventure rejects forged score totals and unpaid results without changing the wallet',async()=>{
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 const result={id:'adventure-unpaid',version:3,score:100,floor:1,level:1,clear:false,events:{heart:1}};
 await assert.rejects(c.write('adventureResult',result.id+'-result',{result}));
 await c.write('adventureStart','adventure-checked',{playerId:'a',legendId:null});
 await assert.rejects(c.write('adventureResult','adventure-checked-result',{result:{...result,id:'adventure-checked',score:999}}));
 await assertFails(setDoc(doc(db,'wallets/u1/operations/adventure-fake'),{kind:'adventureStart',runId:'adventure-fake',uid:'u1',version:3,cost:100,player:{id:'a'}}));
});
test('adventure draw includes legends beyond 200 and excludes dead, NPC and foreign player starts',async()=>{
 await env.withSecurityRulesDisabled(async context=>{const db=context.firestore(),batch=writeBatch(db);for(let i=0;i<230;i++){const id='legend-'+String(i).padStart(3,'0');batch.set(doc(db,'emojins',id),{...resident(id,'u2'),status:'legend',stars:50});}batch.set(doc(db,'emojins/npc'),{...resident('npc','u1'),isNpc:true});await batch.commit();});
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);vm.runInContext('Math.random=()=>0.999999',ctx);
 try{const draw=await c.service.prepareStart();assert.equal(draw.playerId,'a');assert.equal(draw.legendId,'legend-229');const next=await c.service.prepareLegend();assert.equal(next.name,'legend-229');assert.equal(next.maxHp,40);}finally{vm.runInContext('Math.random=()=>0.5',ctx);}
});

test('four adventure modes charge exact prices once and snapshot the owned original full HP; every mode can save scores',async()=>{
 await env.withSecurityRulesDisabled(async context=>{
  const db=context.firestore();await setDoc(doc(db,'emojins/my-legend'),{...resident('my-legend','u1'),status:'legend',maxHp:7,currentHp:0});
  const w=doc(db,'wallets/u1');await setDoc(w,{...(await getDoc(w)).data(),wallet:{balance:10000,updatedAt:Date.now()}});
 });
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 for(const [mode,cost] of [['mineRandom',100],['mineSelect',500],['legendRandom',800],['legendSelect',1200]]){
  const playerId=mode.startsWith('legend')?'my-legend':'a',id='adventure-'+mode;
  const prepared=await c.service.prepareStart({mode,playerId});assert.equal(prepared.playerId,playerId);
  const before=(await getDoc(doc(db,'wallets/u1'))).data().wallet.balance;
  // Competing retries cannot change a previously committed selection or price.
  const [a,b]=await Promise.all([c.write('adventureStart',id,prepared),c.write('adventureStart',id,prepared)]);
  assert.deepEqual(plain(a.record),plain(b.record));assert.equal(a.record.cost,cost);assert.equal(a.record.mode,mode);
  assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,before-cost);
  const hp=mode.startsWith('legend')?7:8;assert.equal(a.record.player.maxHp,hp);assert.equal(a.record.player.baseMaxHp,hp);assert.equal(a.record.player.currentHp,hp);
  const retry=await c.write('adventureStart',id,{mode:'legendSelect',playerId:'missing'});assert.deepEqual(plain(retry.record),plain(a.record));
  const result={id,version:3,score:100,floor:1,level:1,clear:false,events:{heart:1}};await c.write('adventureResult',id+'-result',{result});
 }
 assert.equal((await c.service.rankings()).length,4);
 assert.equal((await getDoc(doc(db,'emojins/my-legend'))).data().currentHp,0);
});
test('adventure rosters are read only and private to own eligible targets; legends work without any living my emojin',async()=>{
 await env.withSecurityRulesDisabled(async context=>{
  const db=context.firestore();await setDoc(doc(db,'emojins/a'),{...resident('a','u1'),status:'dead'});
  await setDoc(doc(db,'emojins/mine'),{...resident('mine','u1'),status:'legend',maxHp:6});
  await setDoc(doc(db,'emojins/foreign'),{...resident('foreign','u2'),status:'legend'});
  await setDoc(doc(db,'emojins/npc'),{...resident('npc','u1'),isNpc:true});
  await setDoc(doc(db,'emojins/npcLegend'),{...resident('npcLegend','u1'),status:'legend',isNpc:true});
 });
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db),wallet=(await getDoc(doc(db,'wallets/u1'))).data();
 const roster=plain(await c.service.roster());assert.deepEqual(roster.mine,[]);assert.deepEqual(roster.legend.map(e=>e.id),['mine']);assert.equal(roster.legend[0].maxHp,6);
 assert.deepEqual((await getDoc(doc(db,'wallets/u1'))).data(),wallet);
 const draw=await c.service.prepareStart({mode:'legendRandom'});assert.equal(draw.playerId,'mine');
 await c.write('adventureStart','adventure-onlyLegend',draw);
 for(const options of [{mode:'mineRandom'},{mode:'legendSelect',playerId:'foreign'},{mode:'legendSelect',playerId:'npcLegend'},{mode:'legendSelect',playerId:'history'},{mode:'legendSelect'},{mode:'invalid'}])await assert.rejects(c.service.prepareStart(options));
});
test('adventure latest status and funds checks reject stale paid choices without a receipt',async()=>{
 const db=env.authenticatedContext('u1').firestore(),c=adventureClient(db);
 await env.withSecurityRulesDisabled(async context=>{const d=context.firestore();await setDoc(doc(d,'emojins/l'),{...resident('l','u1'),status:'legend'});const w=doc(d,'wallets/u1');await setDoc(w,{...(await getDoc(w)).data(),wallet:{balance:1199,updatedAt:Date.now()}});});
 for(const [id,data] of [
  ['poor',{mode:'legendSelect',playerId:'l'}],['wrong-active',{mode:'mineRandom',playerId:'l'}],
  ['wrong-legend',{mode:'legendRandom',playerId:'a'}],['foreign',{mode:'mineSelect',playerId:'b'}],['invalid',{mode:'invalid',playerId:'a'}]
 ]){await assert.rejects(c.write('adventureStart','adventure-'+id,data));assert.equal((await getDoc(doc(db,'wallets/u1/operations/adventure-'+id))).exists(),false);}
 assert.equal((await getDoc(doc(db,'wallets/u1'))).data().wallet.balance,1199);
});
test('Firestore itself rejects mode/price/status/owner/NPC forgeries and accepts a legacy paid receipt result',async()=>{
 await env.withSecurityRulesDisabled(async context=>{const db=context.firestore();await setDoc(doc(db,'emojins/l'),{...resident('l','u1'),status:'legend'});await setDoc(doc(db,'emojins/n'),{...resident('n','u1'),isNpc:true});const w=doc(db,'wallets/u1');await setDoc(w,{...(await getDoc(w)).data(),wallet:{balance:5000,updatedAt:Date.now()}});});
 const db=env.authenticatedContext('u1').firestore();let i=0;
 for(const [mode,cost,hero] of [['legendSelect',100,'l'],['mineSelect',100,'a'],['unknown',100,'a'],['legendRandom',800,'a'],['mineRandom',100,'l'],['mineRandom',100,'b'],['mineRandom',100,'n']]){
  const w=doc(db,'wallets/u1'),old=(await getDoc(w)).data(),id='adventure-forged'+i++,p=(await getDoc(doc(db,'emojins/'+hero))).data(),batch=writeBatch(db);
  batch.set(w,{...old,wallet:{balance:old.wallet.balance-cost,updatedAt:Date.now()},revision:old.revision+1});
  batch.set(doc(db,'wallets/u1/operations/'+id),{kind:'adventureStart',runId:id,uid:'u1',version:3,mode,cost,player:plain(ctx.AdventureStore.snapshot(p)),legend:null,at:Date.now()});
  await assertFails(batch.commit());
 }
 const id='adventure-oldClient',w=doc(db,'wallets/u1'),old=(await getDoc(w)).data(),p=(await getDoc(doc(db,'emojins/a'))).data(),batch=writeBatch(db);
 batch.set(w,{...old,wallet:{balance:4900,updatedAt:Date.now()},revision:old.revision+1});
 batch.set(doc(db,'wallets/u1/operations/'+id),{kind:'adventureStart',runId:id,uid:'u1',version:3,cost:100,player:plain(ctx.AdventureStore.snapshot(p)),legend:null,at:Date.now()});await assertSucceeds(batch.commit());
 await adventureClient(db).write('adventureResult',id+'-result',{result:{id,version:3,score:100,floor:1,level:1,clear:false,events:{heart:1}}});
});
