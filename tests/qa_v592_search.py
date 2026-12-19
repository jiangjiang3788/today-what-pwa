from pathlib import Path
from playwright.sync_api import sync_playwright
import json
R=Path(__file__).resolve().parents[1]; checks=[]
def ck(ok,label):
 assert ok,label
 checks.append(label);print('PASS',label,flush=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=b.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,service_workers='block',user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36');pg=ctx.new_page();pg.set_default_timeout(5000);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
 html=(R/'index.html').read_text()
 setup='<script>const store=new Map();Object.defineProperty(window,"localStorage",{value:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});</script>'
 pg.set_content(html.replace('<head>','<head>'+setup,1),wait_until='load')
 ck(pg.evaluate('db.tasks.length===449'),'first launch seed')
 ck(pg.evaluate('document.querySelectorAll("#taskList [data-task-id]").length===0'),'hidden library not rendered at startup')
 # External app launch is mocked; test repeated gestures and cancellation/return handling.
 pg.evaluate('''window.qaLaunch=[];openExternalApp=u=>window.qaLaunch.push({url:u,active:navigator.userActivation.isActive});window.qaWeb=[];window.open=(...a)=>{window.qaWeb.push(a[0]);};db.settings.device='android';db.settings.openMode='auto';''')
 pg.locator('[data-nav=library]').click();pg.locator('#exploreQuery').fill('建筑照片');btn=pg.locator('#externalSearchForm [data-search-platform=xhs]');btn.click();ck(pg.evaluate('qaLaunch.length===1&&qaLaunch[0].active&&decodeURIComponent(qaLaunch[0].url).includes("建筑照片")'),'first Android app handoff synchronous');pg.wait_for_timeout(1650);fallback=pg.locator('#externalSearchForm .v5-search-fallback');ck(fallback.is_visible() and fallback.locator('a').get_attribute('href').startswith('https://www.xiaohongshu.com/'),'blocked/cancelled handoff offers explicit web fallback');
 # Simulate OS background then foreground; preserve current screen and text, clear pending fallback.
 pg.evaluate('''Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));''');ck(fallback.is_hidden() and pg.locator('#exploreQuery').input_value()=='建筑照片','return clears stale fallback and keeps search text');btn.click();ck(pg.evaluate('qaLaunch.length===2&&qaLaunch[1].active'),'second same-query handoff is a fresh gesture');pg.locator('#exploreQuery').fill('自然风景');btn.click();ck(pg.evaluate('qaLaunch.length===3&&decodeURIComponent(qaLaunch[2].url).includes("自然风景")'),'third different-query handoff');pg.wait_for_timeout(1650);ck('自然风景' in pg.evaluate('decodeURIComponent(document.querySelector("#externalSearchForm .v5-search-fallback a").href)'),'fallback uses latest search');ck(pg.evaluate('qaLaunch.length===3&&qaWeb.length===0'),'no automatic second launch or browser redirect');
 pg.evaluate('db.settings.openMode="web"');btn.click();ck(pg.evaluate('qaLaunch.length===3&&qaWeb.length===1&&qaWeb[0].startsWith("https://")'),'existing web preference bypasses external app scheme');ck(fallback.is_hidden(),'new web search clears previous app fallback');
 # Task search modal survives a return and can launch again.
 pg.locator('#taskList [data-task-search]').first.click();pg.locator('#taskModalQuery').fill('第二次搜索');pg.evaluate('db.settings.openMode="auto"');pg.locator('#v5Modal [data-search-platform=xhs]').click();pg.evaluate('window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));');ck(pg.locator('#v5Modal').is_visible() and pg.locator('#taskModalQuery').input_value()=='第二次搜索','modal and input preserved after simulated page restore');pg.locator('#v5Modal [data-search-platform=xhs]').click();ck(pg.evaluate('qaLaunch.length===5'),'modal repeat launch works');pg.locator('#v5ModalCancel').click();pg.wait_for_timeout(1600);ck(pg.locator('.v5-search-fallback:visible').count()==0,'closing modal cancels delayed fallback');ck(pg.evaluate('db.tasks.length===449'),'search does not modify task data');ck(not errors,'no uncaught page errors '+str(errors));b.close()
print("TOTAL",len(checks),flush=True)
