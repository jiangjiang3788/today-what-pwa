from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, sys
R=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('QA_OUT','/tmp/todaywhat-v57-qa'));OUT.mkdir(exist_ok=True)
source=Path(sys.argv[1]) if len(sys.argv)>1 else None
seed=json.loads(source.read_text())['data'] if source else {'version':5,'tasks':[{'id':'t1','title':'听颂钵闭眼休息','originalTitle':'放一段自己喜欢的颂钵声音，闭眼躺一会儿','preference':'daily','mode':'repeat','note':'音量舒适','actions':[{'type':'search','topic':'颂钵','intent':'音频'}]},{'id':'t2','title':'看历史小故事','preference':'daily','mode':'repeat'},{'id':'t3','title':'一个特别长的任务标题必须显示为一行并能完整编辑','preference':'explore','mode':'repeat','actions':[{'type':'select','objectType':'book'}]}],'categories':[],'items':[],'lastTaskId':'t1'}
# Use external JSON optionally; do not embed personal data in the distributable tests.
seed['lastTaskId']=next(t['id'] for t in seed['tasks'] if not t.get('deletedAt') and t.get('preference')=='daily')
active=[t for t in seed['tasks'] if not t.get('deletedAt') and not t.get('completedAt')]
first=active[0]['id']; configured=next(t['id'] for t in active if any(a['type']=='search' for a in t.get('actions',[])))
plain=next(t['id'] for t in active if not t.get('actions')); count=0
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=1,has_touch=True,is_mobile=True,service_workers='block')
 page=ctx.new_page();errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
 raw=json.dumps(seed,ensure_ascii=False).replace('<','\\u003c')
 init='<script>(()=>{const map=new Map([["today_what_db_v5",JSON.stringify('+raw+')]]);Object.defineProperty(window,"localStorage",{value:{getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}})})()</script>'
 html=(R/'index.html').read_text();html=html.replace('<head>','<head>'+init,1)
 page.set_content(html,wait_until='load');page.wait_for_timeout(300);page.locator('#homeViewToggle').click()
 def ck(v,name):
  global count
  assert v,name
  count+=1;print('PASS',name,flush=True)
 def nav(n):page.locator(f'[data-nav="{n}"]').click()
 def row(i):return page.locator(f'#taskList [data-task-id="{i}"]')
 def open_more(r):r.locator('[data-task-edit]').click(button='right');page.wait_for_timeout(200)
 ck(not errs,'no initialization JS errors '+str(errs))
 for w,h in [(320,568),(375,667),(390,844),(430,932),(844,390),(900,800)]:
  page.set_viewport_size({'width':w,'height':h});nav('home');page.wait_for_timeout(80)
  geo=page.evaluate('''()=>{const rect=id=>document.querySelector(id).getBoundingClientRect();const e=rect('#executeBtn'),a=rect('.home-actions'),n=rect('.nav'),m=rect('main');return {e:e.toJSON(),a:a.toJSON(),n:n.toJSON(),m:m.toJSON(),h:innerHeight,w:innerWidth}}''')
  ck(geo['e']['height']>=44 and geo['e']['bottom']<=geo['n']['top']+1 and geo['n']['bottom']<=geo['h']+1 and geo['e']['top']>=0 and geo['e']['right']<=geo['w']+1, f'home timer and nav visible, disjoint {w}x{h} '+str(geo['e']))
  ck(page.locator('#executeBtn').evaluate('e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}'),f'home timer hit test {w}x{h}')
  ck(page.locator('.hero').evaluate('e=>getComputedStyle(e).borderBottomWidth')=='0px' and page.locator('.home-actions').evaluate('e=>getComputedStyle(e).borderTopWidth')=='0px','home lines removed')
 page.set_viewport_size({'width':390,'height':844});nav('home');page.locator('#executeBtn').click();ck(page.evaluate('!!db.activeTimer'),'timer actually starts');page.locator('#executeBtn').click();ck(not page.evaluate('!!db.activeTimer'),'timer actually stops');page.screenshot(path=str(OUT/'home.png'))
 nav('library');r=row(plain);r.scroll_into_view_if_needed();ck(r.locator('.task-row-tools button').count()==2,'two permanent action buttons');ck(r.locator('.task-swipe-actions').evaluate('e=>getComputedStyle(e).visibility')=='hidden','secondary actions hidden');ck(r.locator('.task-row-title').evaluate('e=>getComputedStyle(e).whiteSpace')=='nowrap','one-line title');ck(r.evaluate('e=>getComputedStyle(e).borderBottomWidth')=='0px','list row no separator');
 r.locator('[data-task-search]').click();ck(page.locator('#taskModalQuery').input_value()==next(t['title'] for t in active if t['id']==plain),'unconfigured search falls back to task title');page.locator('#v5ModalCancel').click()
 r=row(configured);r.scroll_into_view_if_needed();r.locator('[data-task-search]').click();ck(page.locator('#taskModalQuery').input_value().strip()!='','configured search preserved');page.locator('#v5ModalCancel').click()
 r=row(first);r.scroll_into_view_if_needed();title=r.locator('[data-task-edit]');box=title.bounding_box();x=box['x']+min(box['width']-5,140);y=box['y']+box['height']/2
 # Real mouse drag delivers pointer events, also verify touch-intent path separately.
 page.mouse.move(x,y);page.mouse.down();page.mouse.move(x-80,y,steps=6);page.mouse.up();page.wait_for_timeout(200)
 ck(r.locator('.task-swipe').evaluate('e=>e.classList.contains("is-open")'),'left drag opens secondary actions');ck(r.locator('.task-swipe-actions').evaluate('e=>getComputedStyle(e).visibility')=='visible','secondary actions visible');ck(r.locator('.task-row-title').bounding_box()['x']>=0,'title stays visible while swipe menu open');page.screenshot(path=str(OUT/'swipe.png'))
 page.keyboard.press('Escape');r=row(first);r.scroll_into_view_if_needed();box=r.locator('[data-task-edit]').bounding_box();x=box['x']+min(box['width']-4,130);y=box['y']+box['height']/2
 cdp=ctx.new_cdp_session(page)
 def gesture(dx,dy):
  cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
  for step in range(1,7):cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+dx*step/6,'y':y+dy*step/6}]})
  cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]});page.wait_for_timeout(220)
 gesture(-85,0);ck(r.locator('.task-swipe').evaluate('e=>e.classList.contains("is-open")'),'touch left swipe opens actions');page.keyboard.press('Escape');gesture(0,65);ck(not r.locator('.task-swipe').evaluate('e=>e.classList.contains("is-open")'),'vertical touch does not open menu');r.scroll_into_view_if_needed();open_more(r)
 
 r.locator('[data-opinion]').click();ck(page.locator('#opinionModal').is_visible(),'swipe thought action opens modal');page.locator('#taskOpinionText').fill('qa');page.locator('#saveOpinionBtn').click();ck(page.evaluate('db.taskSignals.length')==len(seed.get('taskSignals',[]))+1,'thought stored')
 r=row(first);r.scroll_into_view_if_needed();open_more(r);ck(r.locator('.task-swipe').evaluate('e=>e.classList.contains("is-open")'),'desktop right-click fallback');r.locator('[data-complete]').click();ck(page.locator('#completeModal').is_visible(),'swipe completion opens modal');page.locator('#confirmCompleteBtn').click();ck(page.evaluate('db.records.length')==len(seed.get('records',[]))+1,'completion stored')
 r=row(first);r.scroll_into_view_if_needed();open_more(r);page.keyboard.press('Escape');ck(not r.locator('.task-swipe').evaluate('e=>e.classList.contains("is-open")'),'escape closes menu')
 r.locator('[data-task-edit]').dblclick();ck(page.locator('#editTitle').input_value()==next(t['title'] for t in active if t['id']==first),'double click edit intact');page.locator('#cancelEditBtn').click()
 r=row(first);r.scroll_into_view_if_needed();r.locator('[data-start]').click();ck(page.locator('[data-screen=home]').is_visible(),'run opens selected home task');ck(page.evaluate('currentTask().id')==first,'correct task selected')
 nav('library');page.locator('#manageBtn').click();ck(row(first).locator('input[data-select-id]').is_visible() and row(first).locator('.task-row-tools').is_hidden(),'manage selection retained');page.locator('#manageBtn').click();page.evaluate("document.querySelector('[data-screen=library]').scrollTop=0; document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(1300);page.screenshot(path=str(OUT/'library.png'))
 nav('library');page.locator('[data-screen=library] [data-library-view=objects]').click();ck(page.locator('[data-screen=explore]').is_visible(),'pending view inside library');page.locator('[data-screen=explore] [data-library-view=tasks]').click();ck(page.locator('#taskList .task-row-tools').first.locator('button').count()==2,'unified library retains compact task row')
 nav('me');ck(page.locator('#meOverview .settings-label').count()==0,'no settings group headings');ck(page.locator('#meOverview .settings-list').count()==4,'settings groups remain distinct');ck(page.locator('#meOverview .settings-list').nth(1).evaluate('e=>parseFloat(getComputedStyle(e).marginBottom)>=16'),'groups separated by whitespace');page.screenshot(path=str(OUT/'me.png'));page.locator('[data-me-open="app"]').click();ck(page.locator('#appVersion').inner_text()=='5.9.5','release version correct')
 for w in [320,375,390,900]:
  page.set_viewport_size({'width':w,'height':844});nav('library');ck(page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'library no horizontal overflow '+str(w));nav('me');ck(page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'settings no horizontal overflow '+str(w))
 ck(not errs,'no JS errors '+str(errs));print('TOTAL',count,flush=True);b.close()
