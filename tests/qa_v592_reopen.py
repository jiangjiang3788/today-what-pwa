from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright
import json, hashlib
R=Path(__file__).resolve().parents[1]; checks=[]; requests=[]; state={'offline':False,'root':R}
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*a,**kw): super().__init__(*a,directory=str(state['root']),**kw)
 def log_message(self,*a): pass
 def do_GET(self):
  requests.append(self.path)
  if state['offline']:
   self.send_error(503);return
  super().do_GET()
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}/'
def ck(ok,label):
 assert ok,label
 checks.append(label);print('PASS',label,flush=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=b.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36');pg=ctx.new_page();pg.set_default_timeout(10000);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
 def ready():
  pg.wait_for_function('navigator.serviceWorker.controller!==null && document.getElementById("appUpdateSummary")?.textContent==="已就绪"',timeout=20000)
 def pointer_js(body):
  return pg.evaluate('''async()=>{const prefix='today-what-shell-manual-'+encodeURIComponent('/')+'-';const meta=await caches.open(prefix+'meta');const ptr=await(await meta.match(new URL('./__offline_pointer__',location.href).href)).json();const c=await caches.open(ptr.cache);'''+body+'}')
 pg.goto(base);ready();ck(pg.evaluate('db.tasks.length===449'),'fresh online install and seed');ck(not any('/data/demo.json' in x or '/js/' in x or '/css/' in x for x in requests),'no separate seed or executable dependency downloads');ck(pg.evaluate('document.querySelectorAll("#taskList [data-task-id]").length===0'),'hidden library not rendered at startup')
 pg.locator('[data-nav=editor]').click();pg.locator('#quickTitle').fill('QA reopen local task');pg.locator('#quickForm button[type=submit]').click();ck(pg.evaluate('db.tasks.length===450'),'local change saved');local_id=pg.evaluate('db.tasks.at(-1).id');
 # Same origin, close and reopen twice, including offline. No external network request needed for the shell.
 for i in range(2):
  pg.close();pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));state['offline']=True;before=len(requests);pg.goto(base);ck(pg.evaluate(f'db.tasks.some(t=>t.id==={json.dumps(local_id)})'),'offline reopen preserves local task '+str(i+1));ck(not any(x in ('/','/index.html','/data/demo.json') for x in requests[before:]),'offline reopen no shell or seed request '+str(i+1))
 state['offline']=False;ready();
 # Optional assets are not required for a self-contained shell.
 pointer_js('await c.delete(new URL("./icons/icon-192.png",location.href).href);');state['offline']=True;pg.reload();ck(pg.evaluate('db.tasks.length===450'),'missing optional icon does not prevent offline startup');state['offline']=False
 # A corrupt cached index must not be served, even if all other files exist.
 pointer_js('await c.put(new URL("./index.html",location.href).href,new Response("CORRUPTED HTML",{headers:{"Content-Type":"text/html"}}));');pg.reload();ck(pg.evaluate('db.tasks.length===450'),'corrupt cached HTML automatically repaired online');ready();ck(pointer_js('return (await(await c.match(new URL("./index.html",location.href).href)).text()).includes("todaywhat-build");'),'repaired shell stored')
 # Lost cache while offline -> clear recovery page, then online retry restores the same local data.
 pointer_js('await c.delete(new URL("./index.html",location.href).href);');state['offline']=True;pg.reload();ck(pg.locator('h1').text_content()=='暂时无法打开','offline missing shell shows recovery page');state['offline']=False;pg.get_by_text('重新打开',exact=True).click();ck(pg.evaluate('db.tasks.length===450'),'online retry restores application without resetting local data');ready()
 # External app launch is mocked; test repeated gestures and cancellation/return handling.
 pg.evaluate('''window.qaLaunch=[];openExternalApp=u=>window.qaLaunch.push({url:u,active:navigator.userActivation.isActive});window.qaWeb=[];window.open=(...a)=>{window.qaWeb.push(a[0]);};db.settings.device='android';db.settings.openMode='auto';''')
 pg.locator('[data-nav=library]').click();pg.locator('#exploreQuery').fill('建筑照片');btn=pg.locator('#externalSearchForm [data-search-platform=xhs]');btn.click();ck(pg.evaluate('qaLaunch.length===1&&qaLaunch[0].active&&decodeURIComponent(qaLaunch[0].url).includes("建筑照片")'),'first Android app handoff synchronous');pg.wait_for_timeout(1650);fallback=pg.locator('#externalSearchForm .v5-search-fallback');ck(fallback.is_visible() and fallback.locator('a').get_attribute('href').startswith('https://www.xiaohongshu.com/'),'blocked/cancelled handoff offers explicit web fallback');
 # Simulate OS background then foreground; preserve current screen and text, clear pending fallback.
 pg.evaluate('''Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));''');ck(fallback.is_hidden() and pg.locator('#exploreQuery').input_value()=='建筑照片','return clears stale fallback and keeps search text');btn.click();ck(pg.evaluate('qaLaunch.length===2&&qaLaunch[1].active'),'second same-query handoff is a fresh gesture');pg.locator('#exploreQuery').fill('自然风景');btn.click();ck(pg.evaluate('qaLaunch.length===3&&decodeURIComponent(qaLaunch[2].url).includes("自然风景")'),'third different-query handoff');pg.wait_for_timeout(1650);ck('自然风景' in pg.evaluate('decodeURIComponent(document.querySelector("#externalSearchForm .v5-search-fallback a").href)'),'fallback uses latest search');ck(pg.evaluate('qaLaunch.length===3&&qaWeb.length===0'),'no automatic second launch or browser redirect');
 pg.evaluate('db.settings.openMode="web"');btn.click();ck(pg.evaluate('qaLaunch.length===3&&qaWeb.length===1&&qaWeb[0].startsWith("https://")'),'existing web preference bypasses external app scheme');ck(fallback.is_hidden(),'new web search clears previous app fallback');
 # Task search modal survives a return and can launch again.
 pg.locator('#taskList [data-task-search]').first.click();pg.locator('#taskModalQuery').fill('第二次搜索');pg.evaluate('db.settings.openMode="auto"');pg.locator('#v5Modal [data-search-platform=xhs]').click();pg.evaluate('window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));');ck(pg.locator('#v5Modal').is_visible() and pg.locator('#taskModalQuery').input_value()=='第二次搜索','modal and input preserved after simulated page restore');pg.locator('#v5Modal [data-search-platform=xhs]').click();ck(pg.evaluate('qaLaunch.length===5'),'modal repeat launch works');pg.locator('#v5ModalCancel').click();pg.wait_for_timeout(1600);ck(pg.locator('.v5-search-fallback:visible').count()==0,'closing modal cancels delayed fallback');ck(pg.evaluate('db.tasks.length===450'),'search does not modify task data');ck(not errors,'no uncaught page errors '+str(errors));b.close()
server.shutdown();print('TOTAL',len(checks),flush=True)
