"""Real parent and adventure iframe, mocked cloud. No production writes."""
import asyncio,functools,http.server,importlib.util,threading
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('fixture',ROOT/'tests/adventure.py');fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
async def main():
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(fixture.base.Quiet,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  async with async_playwright() as p:
   browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
   for w,h in [(390,844),(320,568),(844,390)]:
    ctx=await browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,service_workers='block');await ctx.add_init_script(fixture.MOCK);await ctx.route('https://**/*',lambda r:r.abort())
    source=fixture.base.SOURCE.replace('createCloud().then(cloud=>{','Promise.resolve(window.mockCloud).then(cloud=>{');await ctx.route('**/app.js',lambda r:r.fulfill(status=200,content_type='application/javascript',body=source))
    page=await ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));await page.goto('http://127.0.0.1:'+str(server.server_address[1])+'/');await page.wait_for_selector('#bootScreen',state='hidden')
    await page.evaluate("()=>{mockCloud.wallet.balance=10000;rosterMine.push({...own,id:'second',name:'ながい ながい なまえ <img src=x>',emoji:'🐦‍🔥',maxHp:5,currentHp:1});rosterLegends.push({...ownedLegend,id:'second-legend',name:'レジェンドふたりめ',maxHp:6});}")
    await page.locator('#adventureButton').tap();frame=page.frame_locator('#adventureFrame');await frame.locator('#start:enabled').wait_for()
    assert await frame.locator('.play-price').count()==0
    async def menu():
     await frame.locator('#start').tap();await frame.locator('[data-start-mode=mineRandom]:enabled').wait_for()
    await menu();assert await page.evaluate('starts.length')==0;assert await page.evaluate('mockCloud.wallet.balance')==10000
    assert await frame.locator('[data-start-mode]').count()==4
    await frame.locator('[data-start-mode=mineSelect]').tap();assert await frame.locator('.roster-entry').count()==2
    assert await frame.locator('#confirm-start').is_disabled();assert await frame.locator('.roster-entry img').count()==0
    assert await frame.locator('.roster-entry').nth(1).locator('.slot').count()==6
    assert await frame.locator('.roster-entry').nth(1).locator('.roster-hp .heart').count()==5
    assert 'HP' not in await frame.locator('.roster-entry').nth(1).inner_text()
    await frame.locator('.roster-entry').nth(1).tap();assert await frame.locator('#confirm-start').is_enabled()
    assert await page.evaluate('starts.length')==0
    # All controls remain within the viewport; six square abilities cannot stretch the card.
    bounds=await frame.locator('body').evaluate('''()=>{const list=document.querySelector('.start-roster'),back=document.querySelector('#start-back').getBoundingClientRect(),confirm=document.querySelector('#confirm-start').getBoundingClientRect();return {width:document.documentElement.scrollWidth,vw:innerWidth,height:document.documentElement.scrollHeight,vh:innerHeight,back:back.bottom,confirm:confirm.bottom,slots:[...list.querySelectorAll('.slot')].map(s=>{const r=s.getBoundingClientRect();return [r.width,r.height]})}}''')
    assert bounds['width']<=bounds['vw']+1 and bounds['height']<=bounds['vh']+1,bounds
    assert bounds['back']<=h and bounds['confirm']<=h,bounds
    assert all(abs(a-b)<1 for a,b in bounds['slots']),bounds
    await page.screenshot(path=f'/tmp/adventure-start-selection-{w}.png')
    await frame.locator('#start-back').tap();await frame.locator('#start-back').tap();assert await frame.locator('#start').count()==1
    await frame.locator('body').evaluate('()=>{CONFIG.startDarkMs=CONFIG.startDropMs=CONFIG.startHoldMs=CONFIG.startExitMs=1;}')
    for mode,cost,hero,hp in [('mineRandom',100,'own',7),('mineSelect',500,'second',5),('legendRandom',800,'my-legend',8),('legendSelect',1200,'second-legend',6)]:
     before=await page.evaluate('mockCloud.wallet.balance');await menu();await frame.locator('[data-start-mode='+mode+']').tap()
     if mode.endswith('Select'):
      await frame.locator('.roster-entry').nth(1).tap();assert await page.evaluate('mockCloud.wallet.balance')==before;await frame.locator('#confirm-start').tap()
     await frame.locator('.map-screen').wait_for();state=await frame.locator('body').evaluate('()=>({id:run.player.id,hp:run.player.currentHp,max:run.player.maxHp,base:run.player.baseMaxHp,legend:run.legend.name})')
     assert state=={'id':hero,'hp':hp,'max':hp,'base':hp,'legend':'みんなのレジェンド'},state
     assert await page.evaluate('mockCloud.wallet.balance')==before-cost
     await frame.locator('body').evaluate('()=>title()')
    # No active my emojin must not prevent owned-legend modes; poor options are disabled.
    await page.evaluate('rosterMine=[];mockCloud.wallet.balance=800');await frame.locator('#start').tap();await frame.locator('[data-start-mode=legendRandom]:enabled').wait_for()
    for id in ['mineRandom','mineSelect','legendSelect']:assert await frame.locator('[data-start-mode='+id+']').is_disabled()
    await frame.locator('#start-back').tap();await page.evaluate('mockCloud.wallet.balance=99');await frame.locator('#start').tap();await frame.locator('#roster-status').wait_for(state='attached')
    assert await frame.locator('[data-start-mode]:enabled').count()==0
    await frame.locator('#start-back').tap()
    # Leaving while a roster request is pending must not replace the title later.
    await page.evaluate("()=>{window.oldRoster=mockCloud.adventureRoster;mockCloud.adventureRoster=()=>new Promise(r=>window.releaseRoster=r)}")
    await frame.locator('#start').tap();await frame.locator('#start-back').tap();await page.evaluate('releaseRoster({mine:[],legend:[]});mockCloud.adventureRoster=oldRoster');assert await frame.locator('#start').count()==1
    # A lost acknowledgement after payment keeps the exact choice/ID through iframe reload.
    await page.evaluate("()=>{rosterMine=[own];mockCloud.wallet.balance=2000;window.realStart=mockCloud.startAdventure;window.loseAck=true;mockCloud.startAdventure=async(...args)=>{const r=await realStart(...args);if(loseAck){loseAck=false;throw Object.assign(Error('つうしんが とぎれました'),{retryStart:true})}return r}}")
    await menu();await frame.locator('[data-start-mode=legendSelect]').tap();await frame.locator('.roster-entry').nth(1).tap();await frame.locator('#confirm-start').tap();await frame.locator('#retry-start').wait_for();assert await page.evaluate('mockCloud.wallet.balance')==800
    await frame.locator('#start-back').tap();await frame.locator('body').evaluate('()=>location.reload()');await frame.locator('#start:enabled').wait_for();await frame.locator('#start').tap();await frame.locator('#retry-start').wait_for()
    assert await frame.locator('[data-start-mode]').count()==0
    await frame.locator('body').evaluate('()=>{CONFIG.startDarkMs=CONFIG.startDropMs=CONFIG.startHoldMs=CONFIG.startExitMs=1;}');await frame.locator('#retry-start').tap();await frame.locator('.map-screen').wait_for();assert await page.evaluate('mockCloud.wallet.balance')==800
    assert await frame.locator('body').evaluate('()=>run.player.id')=='second-legend';assert await page.evaluate('starts.at(-1)===starts.at(-2)')
    # A definitive unpaid rejection clears the pending choice and returns to free mode selection.
    await frame.locator('body').evaluate('()=>title()');await menu();await frame.locator('[data-start-mode=mineSelect]').tap();await frame.locator('.roster-entry').first.tap();await page.evaluate('rosterMine=[]');await frame.locator('#confirm-start').tap();await frame.locator('[data-start-mode=legendRandom]:enabled').wait_for();assert await frame.locator('#retry-start').count()==0
    assert await page.evaluate('mockCloud.wallet.balance')==800
    assert not errors,errors;await ctx.close()
   await browser.close();print('PASS four modes 390/320/landscape: free browse/cancel, six-slot rosters, exact costs, original full legend HP, disabled options, async cancellation, lost-ack reload same ID/hero and one charge, definitive unpaid retry')
 finally:server.shutdown()
if __name__=='__main__':asyncio.run(main())
