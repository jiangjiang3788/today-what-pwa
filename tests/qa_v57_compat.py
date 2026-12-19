from pathlib import Path
from playwright.sync_api import sync_playwright
from bs4 import BeautifulSoup
import json,os,tempfile
root=Path(__file__).resolve().parents[1]
qa=Path(tempfile.gettempdir())/'todaywhat-v57-qa-regression';qa.mkdir(exist_ok=True)
# Real JSON payload sizes and FileReader events; native iOS picker itself needs device testing.
seed={'version':5,'categories':[{'id':f'c{i}','name':f'方向{i}','preference':'daily'} for i in range(28)],'items':[{'id':f'i{i}','name':f'对象{i}','categoryId':f'c{i%28}','collected':True} for i in range(80)],'tasks':[{'id':f't{i}','title':f'模拟任务 {i}：在空闲时做一点喜欢的事情','categoryId':f'c{i%28}','preference':'daily' if i<191 else 'explore','mode':'repeat','note':'不在列表显示的备注','content':'可选内容'*20,'deletedAt':'2026-12-01T00:00:00Z' if i>=447 else None} for i in range(449)]}
backup=json.dumps({'format':'today-what-db-v5','version':5,'data':seed},ensure_ascii=False).encode('utf-8-sig')
# Storage adapter explicitly models localStorage and its quota failure; no actual Safari engine.
def markup(initial=None):
 soup=BeautifulSoup((root/'index.html').read_text(),'html.parser')
 for link in soup.select('link'):link.decompose()
 init=soup.new_tag('script');init.string='''window.testStore=new Map();window.failSave=false;window.opened=[];window.open=(...args)=>{opened.push(args);return null};Object.defineProperty(Object,'hasOwn',{value:undefined,configurable:true});Object.defineProperty(window,'localStorage',{value:{getItem:k=>testStore.get(k)||null,setItem:(k,v)=>{if(failSave)throw new DOMException('test quota','QuotaExceededError');testStore.set(k,v)},removeItem:k=>testStore.delete(k)}});'''+('testStore.set("today_what_db_v5",'+json.dumps(initial,ensure_ascii=False)+');' if initial is not None else '')
 soup.head.insert(0,init);return str(soup)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 context=browser.new_context(**p.devices['iPhone 13'],service_workers='block');page=context.new_page();errs=[];page.on('pageerror',lambda e:errs.append(str(e)));page.set_content(markup(),wait_until='load')
 def check(ok,text):assert ok,text;print('PASS',text,flush=True)
 def click(sel):page.locator(sel).click(timeout=4000)
 def nav(n):click('[data-nav="'+n+'"]')
 def open_import():nav('me');click('#openImportBtn')
 def choose(name,buf,mime='application/octet-stream'):page.locator('#importFile').set_input_files({'name':name,'mimeType':mime,'buffer':buf});page.wait_for_timeout(200)
 check(not errs,'iPhone-like Chromium touch/UA initializes without Object.hasOwn')
 check(page.locator('meta[name=todaywhat-build]').get_attribute('content')=='5.7.0','atomic release build metadata')
 open_import();check(page.locator('#importFile').is_visible() and page.locator('#importFile').get_attribute('accept') is None,'visible unrestricted native file input')
 page.screenshot(path=str(qa/'tw57_import.png'))
 choose('invalid.json',b'{not valid}');check('读取失败' in page.locator('#importPreview').inner_text() and page.locator('#importCommitActions').is_hidden(),'invalid file gives persistent error, no commit')
 choose('backup.json',backup);check(page.locator('#replaceImportBtn').is_visible(),'large UTF-8 BOM JSON file read via FileReader');check('449 条任务' in page.locator('#importPreview').inner_text() and page.locator('#importText').input_value()=='','backup preview count without copying whole file into text field');page.screenshot(path=str(qa/'tw57_import_preview.png'))
 click('#replaceImportBtn');check(page.locator('#confirmModal').is_visible(),'overwrite confirmation required');click('#confirmCancelBtn');check(page.locator('#importModal').is_visible() and page.locator('#replaceImportBtn').is_visible(),'cancel returns to preview')
 page.evaluate('failSave=true');click('#replaceImportBtn');click('#confirmOkBtn');check('QuotaExceededError' in page.locator('#importPreview').inner_text() and page.evaluate('db.tasks.length===0'),'quota failure keeps old database and visible error');check(page.evaluate('JSON.parse(testStore.get(DB_KEY)).tasks.length===0'),'quota failure leaves persisted old data untouched')
 page.evaluate('failSave=false');click('#replaceImportBtn');click('#confirmOkBtn');check(page.evaluate('db.tasks.length===449&&availableTasks().length===447&&db.items.length===80&&db.categories.length===28'),'retry succeeds and all backup counts preserved');check(page.evaluate('JSON.parse(testStore.get(DB_KEY)).tasks.length===449'),'import only succeeds after persistent write')
 open_import();choose('same.json',b'{bad}');choose('same.json',json.dumps({'format':'today-what-content-v1','tasks':[{'title':'手机导入重试','note':'原备注'}]},ensure_ascii=False).encode());check(page.locator('#mergeImportBtn').is_visible(),'same-name file retry works');click('#mergeImportBtn');check(page.evaluate('db.tasks.some(t=>t.title==="手机导入重试")'),'content file import works')
 open_import();page.locator('#importText').fill('```json\n'+json.dumps({'format':'today-what-content-v1','tasks':[{'title':'粘贴测试'}]},ensure_ascii=False)+'\n```');click('#previewPasteBtn');click('#mergeImportBtn');check(page.evaluate('db.tasks.some(t=>t.title==="粘贴测试")'),'pasted JSON code block works')
 nav('explore');check(page.locator('#exploreQuery').is_visible() and page.locator('#exploreLocalFilter').is_hidden(),'local and external search separate');page.locator('#exploreQuery').fill('历史 小故事');page.evaluate('db.settings.openMode="web"');
 for k in ['douyin','xhs','zhihu','bili']:
  click('#externalSearchForm [data-search-platform="'+k+'"]');url=page.evaluate('opened[opened.length-1][0]');check({'douyin':'douyin.com','xhs':'xiaohongshu.com','zhihu':'zhihu.com','bili':'bilibili.com'}[k] in url and '%E5%8E%86' in url,'direct correct platform and UTF-8 query '+k)
 click('#externalSearchForm button[type=submit]');check('baidu.com' in page.evaluate('opened[opened.length-1][0]'),'browser button uses saved search provider');page.locator('#exploreQuery').press('Enter');check('baidu.com' in page.evaluate('opened[opened.length-1][0]'),'keyboard Enter uses browser provider');check(page.locator('#v5Modal').is_hidden(),'no redundant external-search modal');check(page.locator('#exploreItems [data-object-edit]').count()==80,'external query does not filter local list')
 click('#exploreLocalSearchBtn');page.locator('#exploreLocalFilter').fill('对象1');check(page.locator('#exploreItems [data-object-edit]').count()<80 and page.locator('#exploreQuery').input_value()=='历史 小故事','local filtering does not change external query');click('#exploreLocalSearchBtn');page.locator('#exploreQuery').fill('')
 for w,h in [(320,568),(375,667),(390,844),(430,932),(900,900)]:
  page.set_viewport_size({'width':w,'height':h});nav('explore');check(page.evaluate('(()=>{const a=document.querySelector(".external-search-line").getBoundingClientRect();return [...document.querySelectorAll("#externalSearchForm input,#externalSearchForm button")].every(x=>{const r=x.getBoundingClientRect();return r.left>=a.left-1&&r.right<=a.right+1&&r.height>=38})})()'),f'platform controls fit and remain tappable at {w}px');check(page.evaluate('(()=>{const a=getComputedStyle(document.querySelector(".explore-direction label")),b=getComputedStyle(document.querySelector(".explore-direction select"));return Number(a.fontWeight)>Number(b.fontWeight)&&parseFloat(a.fontSize)>=parseFloat(b.fontSize)})()'),f'field label hierarchy at {w}px');
  if w in [390,900]:page.evaluate("document.getElementById('toast').classList.remove('show')");page.screenshot(path=str(qa/f'tw57_explore_{w}.png'))
  nav('home');click('#homeContextButton');check(page.locator('#applyContextBtn').bounding_box()['y']+page.locator('#applyContextBtn').bounding_box()['height']<=h+1,f'context confirm stays in viewport {w}px');click('#closeContextBtn')
 check(not errs,'all compatibility scenarios no JavaScript errors')
 # Corrupt existing DB: app must not overwrite it on load.
 second=context.new_page();second.set_content(markup('{invalid local database'),wait_until='load');check(second.evaluate('testStore.get(DB_KEY)==="{invalid local database"&&databaseReadError===true'),'malformed existing DB is not overwritten at startup')
 browser.close()
