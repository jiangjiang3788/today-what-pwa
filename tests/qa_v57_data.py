"""External personal database QA; requires separately supplied source/full/patch/add paths."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,sys,os
assert len(sys.argv)==5,'Pass original DB, rewritten DB, title patch, add-only backup'
source,full,patch,addition=map(Path,sys.argv[1:])
original=json.loads(source.read_text())['data']; expected=json.loads(full.read_text())['data']
R=Path(__file__).resolve().parents[1]; count=0
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);ctx=b.new_context(**p.devices['iPhone 13'],service_workers='block');page=ctx.new_page();errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
 def ck(v,msg):
  global count
  assert v,msg;count+=1;print('PASS',msg,flush=True)
 def launch(seed=None):
  # Recreate the page to avoid stale top-level lexical bindings after set_content.
  raw=json.dumps(seed,ensure_ascii=False).replace('<','\\u003c')
  script='<script>(()=>{const map=new Map();if('+raw+'!==null)map.set("today_what_db_v5",JSON.stringify('+raw+'));Object.defineProperty(window,"localStorage",{value:{getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}})})()</script>'
  page.set_content((R/'index.html').read_text().replace('<head>','<head>'+script,1),wait_until='load')
 def imp(path):
  page.locator('[data-nav="me"]').click();page.locator('#openImportBtn').click();page.locator('#importFile').set_input_files(str(path));page.wait_for_timeout(250)
 launch();imp(full);ck(page.locator('#replaceImportBtn').is_visible() and '451 条任务' in page.locator('#importPreview').inner_text(),'full edited JSON file preview: 451 total')
 page.locator('#replaceImportBtn').click();page.locator('#confirmOkBtn').click();ck(page.evaluate('db.tasks.length===451&&availableTasks().length===449&&db.items.length===80&&db.categories.length===28'),'full backup successfully restored all counts');ck(page.evaluate('JSON.parse(localStorage.getItem(DB_KEY)).tasks.length')==451,'full backup persisted')
 # Existing-device scenario: deliberately add local preference, completion history, and unsent thought.
 page.close();page=ctx.new_page();page.set_default_timeout(7000);page.on('pageerror',lambda e:errs.append(str(e)));launch(original); first=original['tasks'][0]['id'];page.evaluate('''id=>{const t=findTask(id);t.preference='hidden';t.energy='挺精神';t.note='local edit';db.records.unshift(normalizeExecutionRecord({id:'qa-record',taskId:id,title:t.title,mode:'repeat',reflection:'local record',at:now(),snapshot:taskSnapshot(t)}));db.taskSignals.unshift(normalizeTaskSignal({id:'qa-signal',taskId:id,title:t.title,note:'local thought',at:now()}));save()}''',first)
 before=page.evaluate('clone(db)');imp(patch);ck(page.locator('[data-import-update]').count()==447,'447 title-only updates preview');page.locator('#mergeImportBtn').click();page.wait_for_timeout(300);after=page.evaluate('clone(db)');ck(after['tasks'][0]['title']==expected['tasks'][0]['title'],'title patch applied');
 for a,z in zip(before['tasks'],after['tasks']):
  a.pop('title',None);a.pop('updatedAt',None);z.pop('title',None);z.pop('updatedAt',None);assert a==z
 ck(True,'all prior task fields other than title and updatedAt preserved');ck(before['records']==after['records'] and before['taskSignals']==after['taskSignals'] and before['deletionLog']==after['deletionLog'],'local records, thoughts, deletion history preserved')
 imp(addition);ck('2 条任务' in page.locator('#importPreview').inner_text(),'add-only split file preview');page.locator('#mergeImportBtn').click();ck(page.evaluate('db.tasks.length===451&&db.tasks.some(t=>t.title==="尝试画画")&&db.tasks.some(t=>t.title==="尝试剪纸")'),'two split tasks appended without replacing any old ID')
 imp(addition);page.locator('#mergeImportBtn').click();ck(page.evaluate('db.tasks.length')==451,'reimport split file does not duplicate tasks');ck(page.evaluate('db.records.some(r=>r.id==="qa-record")&&findTask('+json.dumps(first)+').preference==="hidden"'),'local preference and record preserved after both operations');ck(not errs,'no JS errors across real data import paths '+str(errs));print('TOTAL',count);b.close()
