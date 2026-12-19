from pathlib import Path
from playwright.sync_api import sync_playwright
import json,mimetypes
import os, tempfile
root=Path(__file__).resolve().parents[1]
qa_out=Path(tempfile.gettempdir())/'todaywhat-v56-qa'
qa_out.mkdir(exist_ok=True)
seed={'version':5,'categories':[{'id':'c1','name':'历史','preference':'daily'},{'id':'c2','name':'声音','preference':'explore'},{'id':'c3','name':'手工','preference':'explore'}],'tasks':[{'id':'t1','title':'放一段自己喜欢的颂钵声音，闭眼躺一会儿','preference':'daily','categoryId':'c2','mode':'repeat','note':'闭眼听，不需要总结。','content':'选择自己喜欢的声音。','actions':[{'type':'search','topic':'颂钵','intent':'音频'}],'energy':'没电','place':['在家'],'minutes':10},{'id':'t2','title':'看一个历史小故事','preference':'explore','categoryId':'c1','mode':'repeat','energy':'挺精神','actions':[{'type':'search','topic':'历史故事'}]},{'id':'t3','title':'摘掉耳机，闭眼听房间里的真实声音','preference':'daily','categoryId':'c2','mode':'repeat'},{'id':'t4','title':'隐藏任务','preference':'hidden','mode':'repeat'},{'id':'t5','title':'选一本书阅读','preference':'explore','categoryId':'c1','mode':'once','actions':[{'type':'select','objectType':'book','categoryId':'c1'},{'type':'search','topic':'历史书'}]},{'id':'t6','title':'已经完成的手工','preference':'daily','categoryId':'c3','mode':'once','completedAt':'2026-12-01T00:00:00Z'},{'id':'t7','title':'已删除任务','preference':'daily','deletedAt':'2026-12-01T00:00:00Z'}], 'items':[{'id':'i1','name':'中国古代生活史','type':'book','categoryId':'c1','preference':'daily','collected':True},{'id':'i2','name':'木工方法','type':'method','categoryId':'c3','preference':'explore','collected':False},{'id':'i3','name':'隐藏对象','type':'topic','preference':'hidden','collected':True}], 'lastTaskId':'t1'}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=1,service_workers='block')
 from bs4 import BeautifulSoup
 soup=BeautifulSoup((root/'index.html').read_text(),'html.parser')
 for link in soup.select('link[rel=stylesheet]'):
  tag=soup.new_tag('style');tag.string=(root/link['href']).read_text();link.replace_with(tag)
 for link in soup.select('link'):link.decompose()
 for script in soup.select('script[src]'):
  tag=soup.new_tag('script');tag.string=(root/script['src']).read_text();script.replace_with(tag)
  # move deferred scripts to bottom, preserving original execution order
  soup.body.append(tag.extract())
 init=soup.new_tag('script');init.string="const seed="+json.dumps(seed,ensure_ascii=False)+";(()=>{const map=new Map([['today_what_db_v5',JSON.stringify(seed)]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}});})()";soup.head.insert(0,init)
 page=ctx.new_page(); errs=[]; page.on('pageerror',lambda e:errs.append(str(e)));page.set_content(str(soup),wait_until='load');page.wait_for_timeout(300)
 def nav(n): page.locator(f'[data-nav="{n}"]').click()
 def click(s): page.locator(s).click(timeout=3000)
 def check(v,desc): assert v,desc; print('PASS',desc)
 check(not errs,'initial JavaScript errors: '+str(errs))
 check(page.locator('#taskCard').inner_text().find('颂钵')>=0,'daily home')
 nav('library'); row=page.locator('#taskList [data-task-id="t1"]')
 check(row.locator('.task-row-tools button').count()==4,'four peer icons')
 check(row.locator('.task-detail').count()==0,'note and content only task has no expansion')
 click('#taskList [data-task-id="t1"] [data-task-edit]'); check('闭眼听' not in row.inner_text() and '选择自己喜欢' not in row.inner_text(),'click title never reveals notes or prose under task')
 click('#taskList [data-task-id="t1"] [data-task-search]'); check(page.locator('#v5Modal').is_visible() and row.locator('.task-detail').count()==0,'row external search without expansion'); click('#v5ModalCancel')
 row.locator('[data-task-edit]').dblclick(); check(page.locator('#editNote').input_value()=='闭眼听，不需要总结。' and page.locator('#editContent').input_value()=='选择自己喜欢的声音。','existing content and notes preserved in editor');click('#cancelEditBtn')
 click('#taskList [data-task-id="t1"] [data-opinion]'); page.locator('#taskOpinionText').fill('好听');click('#saveOpinionBtn');check(page.evaluate('db.taskSignals.length')==1,'record thought')
 click('#taskList [data-task-id="t1"] [data-complete]');page.locator('#completeReflection').fill('放松');click('#confirmCompleteBtn');check(page.evaluate('db.records.length')==1,'record completion')
 check(page.locator('#taskList [data-task-id="t3"]').evaluate('e=>e.tagName')=='DIV','no empty expansion')
 page.locator('#taskList [data-task-id="t3"] [data-task-edit]').dblclick();check(page.locator('#editTitle').input_value()=='摘掉耳机，闭眼听房间里的真实声音','double-click edit');click('#cancelEditBtn')
 nav('explore');check(page.locator('#exploreTasks').is_hidden() and page.locator('#exploreItems [data-object-edit="i2"]').count()==1,'default object view only');check(page.locator('[data-explore-mode="objects"]').evaluate('e=>getComputedStyle(e).backgroundColor')!=page.locator('[data-explore-mode="tasks"]').evaluate('e=>getComputedStyle(e).backgroundColor'),'active view visually distinct')
 click('[data-explore-mode="tasks"]');check(page.locator('#exploreItems').is_hidden() and page.locator('#exploreTasks [data-task-id="t1"]').count()==1 and page.locator('#exploreTasks [data-task-id="t2"]').count()==1,'task view includes daily and explore, no objects')
 check(page.locator('#exploreTasks [data-task-id="t4"]').count()==0 and page.locator('#newItem').is_hidden(),'hidden tasks excluded, unrelated add object hidden')
 check(page.locator('#exploreTasks .inline-task-note').count()==0 and page.locator('#exploreTasks [data-task-id="t1"] .task-detail').count()==0,'exploration task notes absent too')
 click('#exploreLocalSearchBtn');page.locator('#exploreLocalFilter').fill('历史');check(page.locator('#exploreTasks [data-task-id="t2"]').count()==1 and page.locator('#exploreTasks [data-task-id="t1"]').count()==0,'local exploration search');click('[data-explore-mode="objects"]');check(page.locator('#exploreItems [data-object-edit="i1"]').count()==1 and page.locator('#exploreItems [data-object-edit="i2"]').count()==0,'same local query preserved across views');click('#exploreLocalSearchBtn')
 check(page.locator('#exploreQuery').is_visible() and page.locator('#v5Modal').is_hidden() and page.locator('#exploreLocalFilter').is_hidden(),'external search always available inline')
 click('[data-explore-mode="mine"]');check(page.locator('#exploreTasks').is_hidden() and page.locator('#exploreItems [data-object-edit="i1"]').count()==1 and page.locator('#exploreItems [data-object-edit="i2"]').count()==0 and page.locator('#exploreItems [data-object-edit="i3"]').count()==1,'collection view preserves hidden collected objects')
 click('[data-explore-mode="tasks"]');page.locator('#exploreCategorySelect').select_option('c1');check(page.locator('#exploreTasks [data-task-id="t1"]').count()==0 and page.locator('#exploreTasks [data-task-id="t2"]').count()==1,'category filtering');check(page.locator('#exploreQuery').is_visible(),'external search independent of local category filter');page.locator('#exploreCategorySelect').select_option('');click('[data-explore-mode="objects"]')
 page.evaluate("document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(350);page.screenshot(path=str(qa_out/'tw56_explore.png'))
 nav('me');check(page.locator('#meOverview').is_visible() and page.locator('#history').is_hidden(),'settings overview and no expanded records');page.evaluate("document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(350);page.screenshot(path=str(qa_out/'tw56_me.png'))
 click('#newCategory');check(page.locator('#v5ModalTitle').inner_text()=='管理分类' and page.locator('[data-edit-cat="c1"]').is_visible(),'category management moved to content management');click('[data-edit-cat="c1"]');check(page.locator('#catName').input_value()=='历史','edit category retained');click('#v5ModalCancel');
 click('[data-me-open="history"]');check(page.locator('#history').is_visible() and '放松' in page.locator('#history').inner_text(),'history subpage');click('#clearHistoryBtn');check(page.locator('#confirmModal').is_visible(),'clear requires confirmation');click('#confirmCancelBtn');click('[data-me-page="history"] [data-me-back]')
 click('[data-me-open="deletions"]');check(page.locator('#clearDeletionLogBtn').is_hidden(),'empty record clear hidden');click('[data-me-page="deletions"] [data-me-back]')
 click('[data-me-open="search"]');check(page.locator('#v5Device').evaluate('e=>e.value')=='auto','search settings intact');click('[data-me-page="search"] [data-me-back]')
 click('[data-me-open="app"]');check(page.locator('#appVersion').inner_text()=='5.6.0' and page.locator('#checkAppUpdateBtn').is_visible(),'app version and update entry');click('[data-me-page="app"] [data-me-back]')
 nav('library');page.evaluate("document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(350);page.screenshot(path=str(qa_out/'tw56_library.png'));click('#taskList [data-task-id="t2"] [data-start]');check('历史' in page.locator('#taskCard').inner_text(),'manual start');check(page.evaluate('db.filters.range')=='daily','manual start does not change current context');click('#executeBtn');check(page.evaluate('!!db.activeTimer'),'timer starts');click('#executeBtn');check(page.evaluate('!db.activeTimer'),'timer stops')
 click('#homeContextButton');check(page.locator('#savePresetBtn').is_visible() and page.locator('#savePresetBtn').bounding_box()['y']<page.locator('#contextConditionRows').bounding_box()['y'],'save scene at top before conditions');check(page.locator('#context-categoryId').count()==1 and page.locator('[data-context-key="categoryId"]').count()==0,'large categories use selector');
 click('[data-context-key="energy"][data-context-value="没电"]');click('[data-context-key="place"][data-context-value="在家"]');page.locator('#context-categoryId').select_option('c2');click('[data-context-key="range"][data-context-value="all"]');check(page.evaluate('contextDraft.energy==="没电"&&contextDraft.filters.place==="在家"&&contextDraft.filters.categoryId==="c2"'),'range does not clear current conditions or category');page.once('dialog',lambda d:d.accept('在家休息'));click('#savePresetBtn');check(page.evaluate('db.contextPresets.some(p=>p.title==="在家休息")'),'save scene');click('#closeContextBtn');click('#homeContextButton');check(page.locator('[data-context-preset]').count()==1,'saved scene available at top');click('[data-context-preset]');check(page.evaluate('db.energy==="没电"&&db.filters.place==="在家"&&db.filters.categoryId==="c2"'),'apply saved scene');click('#homeContextButton');page.evaluate("document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(350);page.screenshot(path=str(qa_out/'tw56_context.png'));click('#resetContextBtn');click('#applyContextBtn');
 nav('editor');check(page.locator('#editorExecutionGroup').evaluate('e=>e.open'),'execution condition default open');check(page.locator('#editorClassificationGroup').evaluate('e=>e.open') and page.locator('#editorOperations').is_hidden(),'new task frequent sections visible; destructive and duplicate controls absent');page.evaluate("document.getElementById('toast').classList.remove('show')");page.wait_for_timeout(350);page.screenshot(path=str(qa_out/'tw56_editor.png'));page.locator('#editTitle').fill('测试新增');click('#saveTaskBtn');check(page.evaluate('db.tasks.some(t=>t.title==="测试新增")'),'title-only new task')
 check(not errs,'all tested interactions no JS errors: '+str(errs))
 # narrow mobile and desktop width layout
 for width in [320,390,900]:
  page.set_viewport_size({'width':width,'height':844});nav('library');check(page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'no horizontal overflow {width}px');nav('me');check(page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'settings no horizontal overflow {width}px');nav('explore');check(page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'explore no horizontal overflow {width}px')
 b.close()
