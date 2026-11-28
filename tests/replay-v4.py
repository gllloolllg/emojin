"""Local, mocked-cloud Chromium replay regression; requires Python Playwright + Chromium.
Runs no Firebase writes. Only response copies get shorter animation waits and audit hooks.
"""
import asyncio, functools, http.server, json, os, subprocess, threading
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
SOURCE=(ROOT/'app.js').read_text()
WIDTH=int(os.environ.get('EMOJIN_TEST_WIDTH','390'))
HEIGHT=int(os.environ.get('EMOJIN_TEST_HEIGHT','844'))
PRIOR=int(os.environ.get('EMOJIN_TEST_PRIOR','4'))
FIXTURES=r'''
const fs=require('fs'),vm=require('vm'),old=require('./tests/fixtures/rules-v3-engine.cjs');
const source=fs.readFileSync('app.js','utf8'),c={};vm.createContext(c);vm.runInContext(source.slice(0,source.indexOf('/* MOJI SPIN:')),c);const E=c.EmojinEngine;
const e=(id,face='blank',extra={})=>({id,name:id,emoji:'🐸',ownerUid:id,ownerName:id,isNpc:false,maxHp:8,currentHp:8,stars:0,defeats:0,rulesVersion:4,recordVersion:0,status:'active',poisoned:false,cursedSlots:[],slots:Array(6).fill(face),createdAt:1,endedAt:null,...extra});
// Historical same-owner logs must remain replayable after new pair selection changes.
const a=E.battle(e('skip-a','strong',{ownerUid:'historical-owner'}),e('skip-b','blank',{ownerUid:'historical-owner'}),E.seeded(1),1000,'skip');
const legacy=old.battle(e('old-a','drain'),e('old-b','counter'),old.seeded(1),1001);legacy.battleId='old';
const draw=E.battle(e('draw-a'),e('draw-b'),E.seeded(1),1002,'draw');
const award=E.battle(e('award-a','strong',{stars:49,defeats:9}),e('award-b','blank',{defeats:Number(process.env.EMOJIN_TEST_PRIOR||4)}),E.seeded(1),1003,'award');
const logs=[a,legacy,draw,award].map((l,i)=>({...l,seq:i+1}));
console.log(JSON.stringify({logs,residents:logs.flatMap(l=>l.after),legends:[{seq:1,battleSeq:4,at:1003,emojin:award.after[0]}]}));
'''
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass

async def main():
 fixtures=json.loads(subprocess.check_output(['node','-e',FIXTURES],cwd=ROOT,text=True))
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  async with async_playwright() as p:
   browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
   ctx=await browser.new_context(viewport={'width':WIDTH,'height':HEIGHT},is_mobile=True,has_touch=True,service_workers='block')
   mock='window.fixture='+json.dumps(fixtures)+r''';
   if(!localStorage.getItem('emojin.battleSpeed'))localStorage.setItem('emojin.battleSpeed','4');
   window.audit={paint:[],seen:[],saved:0};
   const player={uid:'me',name:'me',tutorialSeen:true,seenBattleSeq:0,seenLegendSeq:0,unreadBattleIds:fixture.logs.map(l=>l.battleId)};
   window.mockCloud={uid:'me',player,wallet:{balance:2000,updatedAt:Date.now()},hatch:0,hatchPending:0,canReload:true,
    getState:async()=>({player,wallet:mockCloud.wallet,draft:null,emojins:fixture.residents,battles:fixture.logs,legends:fixture.legends,
     nextSeq:5,nextLegendSeq:2,suspendedOwnerUids:[],dormantOwnerUids:[]}),
    markSeen:async({battleIds=[]})=>{audit.seen.push(...battleIds);player.unreadBattleIds=player.unreadBattleIds.filter(id=>!battleIds.includes(id));},
    saveDraft:()=>{},saveBattle:()=>{audit.saved++;throw Error('Replay must never save a match');}};
   '''
   await ctx.add_init_script(mock)
   await ctx.route('https://**/*',lambda r:r.abort())
   served=SOURCE.replace('createCloud().then(cloud=>{','Promise.resolve(window.mockCloud).then(cloud=>{')
   served=served.replace('function setCaption(text) {','window.testCaption=text=>setCaption(text);window.testCaptionRich=lines=>setCaptionRich(lines);\nfunction setCaption(text) {')
   # Keep the award animation long enough for a real tap after Playwright's stability check.
   served=served.replace('const wait = ms / replaySpeed;','const wait = Math.min(ms / replaySpeed, ms === 700 ? 200 : 12);')
   served=served.replace('function paintBattle(states) {',r'''function paintBattle(states) {
    window.audit.paint.push({id:currentBattle?.battleId,turn:document.querySelector('#battleTurn').textContent,
     states:JSON.parse(JSON.stringify(states)),rewards:document.querySelectorAll('.battle-record-reward').length});''')
   await ctx.route('**/app.js',lambda r:r.fulfill(status=200,content_type='application/javascript',body=served))
   page=await ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   await page.goto('http://127.0.0.1:'+str(server.server_address[1])+'/')
   await page.wait_for_function("document.querySelector('#battleCount').textContent.includes('1 / 4')")
   await page.locator('#skipButton').click()
   await page.wait_for_function("!document.querySelector('#battleNext').disabled")
   assert await page.locator('#speedButton').text_content()=='4×'
   for speed in [6,8,1,2,4]:
    await page.locator('#speedButton').tap()
    assert await page.locator('#speedButton').text_content()==str(speed)+'×'
    assert await page.evaluate("localStorage.getItem('emojin.battleSpeed')")==str(speed)
   assert '1 / 4' in await page.locator('#battleCount').text_content()
   assert await page.locator('#battleTurn').text_content()==str(fixtures['logs'][0]['result']['turns'])+' / 10'
   assert sorted(await page.locator('.battle-record-reward').all_text_contents())==sorted(['☆＋3','💀＋1'])
   assert await page.locator('.dice-tile').count()==2
   await page.wait_for_timeout(1100)
   assert '1 / 4' in await page.locator('#battleCount').text_content()
   assert await page.locator('.battle-record-reward').count()==2
   assert 'skip' not in await page.evaluate('audit.seen')
   assert await page.locator('#skipButton').is_disabled()
   await page.locator('#battleNext').click()
   await page.wait_for_function("document.querySelector('#battleCount').textContent.includes('2 / 4')")
   assert await page.locator('#battleScreen').is_visible()
   await page.wait_for_function("!document.querySelector('#battleNext').disabled")
   await page.locator('#battleNext').click()
   await page.wait_for_function("document.querySelector('#battleCount').textContent.includes('3 / 4')")
   await page.wait_for_function("document.querySelector('#battleTurn').textContent==='10 / 10'",timeout=20000)
   await page.wait_for_function("document.querySelectorAll('.battle-record-reward').length===2")
   # Skip during the acquisition animation must also stop at the result.
   await page.locator('#skipButton').click()
   await page.wait_for_function("!document.querySelector('#battleNext').disabled")
   assert await page.locator('.battle-record-reward').all_text_contents()==['☆＋1','☆＋1']
   await page.wait_for_timeout(700)
   assert '3 / 4' in await page.locator('#battleCount').text_content()
   await page.locator('#battleScreen').click(position={'x':WIDTH//2,'y':int(HEIGHT*.85)})
   await page.wait_for_function("document.querySelector('#battleCount').textContent.includes('4 / 4')")
   await page.wait_for_function("!document.querySelector('#battleNext').disabled")
   assert sorted(await page.locator('.battle-record-reward').all_text_contents())==sorted(['☆＋3','💀＋1'])
   await page.wait_for_timeout(1100)
   assert await page.locator('.battle-record-reward').count()==2
   reward_layout=await page.locator('.battle-record-reward').evaluate_all('els=>els.every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=65&&r.bottom<=innerHeight;})')
   assert reward_layout
   await page.screenshot(path='/tmp/emojin-v4-result-'+str(WIDTH)+'.png')
   layout=await page.locator('.battle-info').evaluate_all('''els=>els.map(el=>{
    const r=el.getBoundingClientRect(),record=el.querySelector('.record-badge').getBoundingClientRect(),hp=el.querySelector('.hearts').getBoundingClientRect();
    return {inside:r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight,separated:record.bottom<=hp.top};})''')
   assert all(r['inside'] and r['separated'] for r in layout),layout
   skulls=page.locator('.battle-info .defeat-skull')
   assert await skulls.count()==2
   assert sorted(await page.locator('.battle-info .defeat-record').all_text_contents())==sorted(['💀×9','💀×'+str(PRIOR+1)])
   await page.locator('#battleNext').click()
   await page.wait_for_function("!document.querySelector('#legendScreen').classList.contains('hidden')")
   await page.wait_for_function("!document.querySelector('#legendContinue').disabled")
   await page.locator('#legendContinue').click()
   await page.wait_for_function("document.querySelector('#legendScreen').classList.contains('hidden')")
   assert await page.locator('#residents .defeat-record').count()==0
   assert await page.locator('.battle-record-reward').count()==0
   star_fit=await page.evaluate("""()=>{
    const sample=document.querySelector('.star-badge svg').cloneNode(true);
    sample.style.cssText='position:fixed;opacity:0;pointer-events:none;width:100px;height:100px';document.body.appendChild(sample);
    const points=[...sample.querySelector('polygon').points].map(p=>[p.x,p.y]);
    function inside(x,y){let hit=false;for(let i=0,j=points.length-1;i<points.length;j=i++){
     const a=points[i],b=points[j];if((a[1]>y)!=(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
    const text=sample.querySelector('text'),results=[];
    for(const n of [0,1,9,10,39,49,50]){text.textContent=n;const b=text.getBBox();results.push({n,fit:[[b.x,b.y],[b.x+b.width,b.y],[b.x,b.y+b.height],[b.x+b.width,b.y+b.height]].every(p=>inside(...p))});}
    sample.remove();return results;
   }""")
   assert all(s['fit'] for s in star_fit),star_fit
   await page.locator('#battleMenuToggle').click()
   assert await page.locator('#battleMenu').is_visible()
   await page.wait_for_timeout(300)
   menu_layout=await page.evaluate("""()=>{
    const button=document.querySelector('#battleMenuToggle'),toggle=button.getBoundingClientRect(),force=document.querySelector('#forceBattleButton').getBoundingClientRect(),menu=document.querySelector('#battleMenu').getBoundingClientRect(),item=document.querySelector('#myBattleButton').getBoundingClientRect();
    const hit=(x,y)=>button.contains(document.elementFromPoint(x,y));
    return {attached:Math.abs(toggle.bottom-force.top-10)<1&&Math.abs(menu.bottom-force.top)<1,centered:Math.abs(toggle.left+toggle.width/2-force.left-force.width/2)<1,touch:toggle.width>=64&&toggle.height>=44,separate:item.bottom<=toggle.top,inView:menu.left>=0&&menu.right<=innerWidth&&menu.top>=0,edges:[[toggle.left+8,toggle.top+8],[toggle.right-8,toggle.bottom-8]].every(p=>hit(...p))};
   }""")
   assert all(menu_layout.values()),menu_layout
   await page.screenshot(path='/tmp/emojin-v4-menu-'+str(WIDTH)+'.png')
   await page.locator('#battleMenuToggle').click()
   assert await page.locator('#battleMenu').is_hidden()
   audit=await page.evaluate('audit')
   assert set(audit['seen'])=={'skip','old','draw','award'} and audit['saved']==0
   award=[p for p in audit['paint'] if p['id']=='award']
   stars=[s['stars'] for p in award for s in p['states'] if s['id']=='award-a']
   assert stars[0]==49 and stars[-1]==50 and max(stars)==50
   assert any(p['rewards']>0 and p['states'][0]['stars']==50 for p in award)
   defeats=[s['defeats'] for p in award for s in p['states'] if s['id']=='award-b']
   assert defeats[0]==PRIOR and defeats[-1]==PRIOR+1 and max(defeats)==PRIOR+1
   assert all(s['defeats']==9 for p in award for s in p['states'] if s['id']=='award-a')
   assert any(p['id']=='old' for p in audit['paint'])
   assert any(s['id']=='old-b' and s['currentHp']==6 for p in audit['paint'] if p['id']=='old' for s in p['states']), 'Historical drain2 HP must not be recalculated as drain1'
   assert await page.evaluate("localStorage.getItem('emojin.battleSpeed')")=='4'
   for speed in [6,8]:
    await page.evaluate("speed=>localStorage.setItem('emojin.battleSpeed',String(speed))",speed)
    await page.reload()
    await page.wait_for_function("document.querySelector('#battleCount').textContent.includes('1 / 4')")
    assert await page.locator('#speedButton').text_content()==str(speed)+'×'
   await page.screenshot(path=f'/tmp/emojin-speed-8-{WIDTH}.png')
   # Exercise the real caption setters, including transitions back to a single line.
   await page.evaluate("document.querySelector('#skipButton').click()")
   await page.wait_for_function("!document.querySelector('#battleNext').disabled")
   for text in ['攻撃を受けた','🛡️ カエルンの防御成功','1行目\n2行目','実況の1行表示']:
    await page.evaluate('text=>testCaption(text)',text)
    assert await page.locator('#battleCaption .caption-line').count()==len(text.split('\n'))
   for lines in [['攻撃で <span class="caption-heart-group"><svg class="heart" viewBox="0 0 24 24"><path d="M2 2 L20 20"/></svg></span>'],['1行目','2行目']]:
    await page.evaluate('lines=>testCaptionRich(lines)',lines)
    assert await page.locator('#battleCaption').evaluate('el=>{const r=el.getBoundingClientRect();return [...el.querySelectorAll(".caption-line,svg")].every(x=>{const b=x.getBoundingClientRect();return b.top>=r.top&&b.bottom<=r.bottom;});}')
   await page.evaluate("testCaption('🛡️ カエルンの防御成功')")
   assert await page.locator('#battleCaption').evaluate('el=>getComputedStyle(el).display==="flex"&&getComputedStyle(el).flexDirection==="column"')
   await page.screenshot(path=f'/tmp/emojin-caption-{WIDTH}.png')
   assert not errors,errors
   print(f'PASS {WIDTH}x{HEIGHT}: old log, ten turns, skip waits for tap with final dice/rewards, persistent rewards, counter {PRIOR} to {PRIOR+1}, fifth-or-later new skull retires, grandfathered winner keeps nine skulls, legend, 1/2/4/6/8 cycle and 6/8 reload persistence, no replay writes, no skulls in town, separated record/HP, larger numbers inside star, menu and triangle attached to battle button')
   await browser.close()
 finally:server.shutdown()
asyncio.run(main())
