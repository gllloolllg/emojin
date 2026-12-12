import asyncio,functools,http.server,importlib.util,threading,re
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1];spec=importlib.util.spec_from_file_location('base',ROOT/'tests/slot-any-bonus.py');base=importlib.util.module_from_spec(spec);spec.loader.exec_module(base)
async def main():
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(base.Quiet,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  for width,height in [(375,667),(320,568),(390,844)]:
   sizes=[]
   for legacy in [False,True]:
    ctx=await browser.new_context(viewport={'width':width,'height':height},is_mobile=True,has_touch=True,service_workers='block');await ctx.add_init_script(base.MOCK)
    await ctx.route('https://**/*',lambda r:r.abort());source=(ROOT/'app.js').read_text().replace('createCloud().then(cloud=>{','Promise.resolve(window.mockCloud).then(cloud=>{')
    await ctx.route('**/app.js',lambda r:r.fulfill(status=200,content_type='application/javascript',body=source))
    css=(ROOT/'style.css').read_text()
    if legacy:css=re.sub(r'[-\w]+\s*:[^;{}]*dvh[^;{}]*(;|(?=}))','',css)
    await ctx.route('**/style.css',lambda r:r.fulfill(status=200,content_type='text/css',body=css))
    page=await ctx.new_page();await page.goto('http://127.0.0.1:'+str(server.server_address[1])+'/');await page.wait_for_selector('#bootScreen',state='hidden')
    result=await page.evaluate('''()=>{const el=document.createElement('div');el.className='daily-stage';el.style.position='fixed';document.body.append(el);const a=document.querySelector('#app').getBoundingClientRect(),b=el.getBoundingClientRect();return {w:a.width,h:a.height,stage:b.height,adjust:getComputedStyle(document.body).webkitTextSizeAdjust};}''')
    assert result['w']==width and result['h']==height,result
    assert 250<=result['stage']<=340,result
    assert result['adjust']=='100%',result
    sizes.append(result);await ctx.close()
   assert sizes[0]==sizes[1],sizes
   print('PASS',width,height,'modern and dvh-unsupported sizing',sizes[0],flush=True)
  await browser.close()
 server.shutdown()
asyncio.run(main())
