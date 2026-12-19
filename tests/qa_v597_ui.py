from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess,json,urllib.request,urllib.error
R=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node',str(R/'tests/mock-cloud.mjs')],stdout=subprocess.PIPE,text=True)
checks=[]
def ck(v,s):
 assert v,s
 checks.append(s);print('PASS',s,flush=True)
try:
 port=int(server.stdout.readline().strip());base=f'http://127.0.0.1:{port}/'
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);errors=[]
  class Device:
   def __init__(self):
    self.offline=False;self.ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block');self.pg=self.ctx.new_page();self.pg.set_default_timeout(12000);self.pg.on('pageerror',lambda e:errors.append(str(e)));self.pg.expose_function('qaBridge',self.bridge);self.boot()
   def bridge(self,url,options):
    if self.offline:return {'offline':True}
    req=urllib.request.Request(base+url.removeprefix('./'),data=options.get('body','').encode() if options.get('body') else None,headers=options['headers'],method=options['method'])
    try:resp=urllib.request.urlopen(req,timeout=10)
    except urllib.error.HTTPError as e:resp=e
    return {'status':resp.status,'headers':dict(resp.headers),'body':resp.read().decode()}
   def boot(self,local=None,store=None):
    self.pg.goto('about:blank');setup='''<script>window.qaStore=LOCAL;window.qaSync=STORE;Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>qaStore[k]??null,setItem:(k,v)=>{qaStore[k]=String(v)},removeItem:k=>delete qaStore[k]}});window.fetch=async(url,options)=>{const r=await qaBridge(String(url),{method:options.method,headers:options.headers,body:options.body});if(r.offline)throw TypeError('offline');return new Response(r.body,{status:r.status,headers:r.headers})};</script>'''.replace('LOCAL',json.dumps(local or {},ensure_ascii=False).replace('<','\\u003c')).replace('STORE',json.dumps(store or {},ensure_ascii=False).replace('<','\\u003c'))
    self.pg.set_content((R/'public/index.html').read_text().replace('<head>','<head>'+setup,1),wait_until='load');self.pg.wait_for_function('typeof activityReturn==="function"');self.pg.evaluate('syncStore=async(k,v)=>{if(v!==undefined)qaSync[k]=structuredClone(v);return structuredClone(qaSync[k])};cloudSafety=async(mode,v)=>{if(mode==="readwrite")qaSync.safety=structuredClone(v);return structuredClone(qaSync.safety)};');
   def set_offline(self,v):self.offline=v
   def reload(self):
    local,store=self.pg.evaluate('[qaStore,qaSync]');self.boot(local,store)
  def device():
   dev=Device();return dev,dev.pg
  def cloud(pg):
   pg.locator('#syncBarDetails').click() if pg.locator('#syncBarDetails').is_visible() else pg.locator('[data-nav=me]').click()
   if not pg.locator('#cloudPage').is_visible():
    pg.locator('[data-me-open=data]:visible').click();pg.locator('[data-me-open=cloud]').click()
  def connect(pg):
   cloud(pg);pg.locator('#cloudSecret').fill('test-only-not-a-real-secret-00000000');pg.locator('#cloudConnectForm button').click();pg.wait_for_function('syncStateText==="已同步"&&!syncBusy')
  def synced(pg):pg.wait_for_function('syncStateText==="已同步"&&!syncBusy')
  def task(pg,title):
   pg.locator('[data-nav=editor]').click();pg.locator('#quickTitle').fill(title);pg.locator('#quickForm').evaluate('e=>e.requestSubmit()');pg.wait_for_function('(t)=>db.tasks.some(x=>x.title===t)',arg=title)
  c1,a=device();connect(a);ck(a.locator('#syncBar').is_visible(),'persistent sync bar visible');ck(a.locator('#syncCounts').text_content()=='本机 449 / 云端 449','live counts distinguish local and cloud');a.locator('#cloudUpload').click();a.wait_for_function('cloudBackups.length===1');ck(a.locator('#cloudList').inner_text().find('449 条任务')>=0,'manual snapshot 449')
  c2,d=device();connect(d);ck(d.evaluate('syncDevices.length===2'),'both devices acknowledged');
  a.locator('[data-nav=library]').click();task(a,'QA 手机新增任务');synced(a);ck(a.evaluate('syncHead.counts.tasks===450'),'new task automatically uploads without manual backup');ck(a.locator('#syncBarText').inner_text().startswith('已同步 ·'),'relative time in common page');d.locator('#syncNow').click();d.wait_for_function('db.tasks.some(x=>x.title==="QA 手机新增任务")');synced(d);ck(d.locator('#syncCounts').text_content()=='本机 450 / 云端 450','manual sync downloads new task');ck(d.locator('#syncResult').inner_text().find('已接收')>=0,'manual sync has explicit result');ck(d.locator('#cloudList').inner_text().find('449 条任务')>=0,'historical backup stays unchanged');
  d.locator('#syncNow').click();synced(d);ck(d.locator('#syncResult').inner_text().find('没有新变化')>=0,'no-change click has explicit result');ck(d.locator('#syncHistoryBtn').get_attribute('aria-expanded')=='false','history starts collapsed');d.locator('#syncHistoryBtn').click();ck(d.locator('#syncHistoryList').is_visible(),'history expands');d.locator('#syncHistoryBtn').click();ck(not d.locator('#syncHistoryList').is_visible(),'history collapses');
  d.locator('[data-nav=library]').click();d.locator('[data-ai-import]:visible').click();ck(d.locator('#importModal').is_visible(),'AI import direct entry');ck(d.locator('#importCopyPrompt').is_visible(),'copy prompt inside direct import');d.evaluate('window.qaCopied="";copyText=t=>{window.qaCopied=t}');d.locator('#importCopyPrompt').click();ck(d.evaluate('qaCopied===IMPORT_PROMPT&&qaCopied.length===154'),'actual copied short prompt 154 characters');ck(d.evaluate('(()=>{const p=parseImport(JSON.parse(IMPORT_PROMPT.match(/\\{.*\\}/)[0]));return p.tasks.length===1&&p.items.length===1})()'),'short prompt JSON example parses without format');d.locator('#importPastePanel summary').click();d.locator('#importText').fill(json.dumps({'tasks':[{'title':'QA AI导入任务','content':'步骤','category':'QA 分类','note':'提醒','sourceUrl':'https://example.com/post'}],'items':[{'name':'QA 收藏对象','url':'https://example.com/item'}]},ensure_ascii=False));d.locator('#previewPasteBtn').click();d.locator('#mergeImportBtn').click();d.wait_for_function('db.tasks.some(x=>x.title==="QA AI导入任务")');synced(d);a.locator('#syncBarNow').click();a.wait_for_function('db.tasks.some(x=>x.title==="QA AI导入任务")');ck(a.evaluate('db.tasks.length===451'),'AI import automatically syncs');ck(a.evaluate('db.tasks.some(t=>t.title==="QA AI导入任务"&&t.content==="步骤"&&t.note==="提醒"&&t.sourceUrl==="https://example.com/post")&&db.items.some(i=>i.name==="QA 收藏对象")'),'short schema preserves optional fields and object');
  task(d,'QA 另一台新增');synced(d);a.wait_for_function('db.tasks.some(x=>x.title==="QA 另一台新增")',timeout=25000);synced(a);ck(a.evaluate('db.tasks.length===452'),'reverse automatic foreground sync without button');
  # Explicit sync while busy or editing is queued, not silently ignored.
  d.evaluate('cloudBusy=true');d.locator('#syncBarNow').click();ck(d.evaluate('syncManualQueued&&syncStateText.includes("备份操作")'),'busy backup queues manual sync');d.evaluate('cloudBusy=false;window.todayWhatCloudIdle()');synced(d);ck(d.evaluate('!syncManualQueued'),'queued sync completes');
  ck(d.evaluate('(()=>{const l=syncProject(db),r=clone(l);l.tasks.push(normalizeTask({id:"local-only",title:"本机独有"}));r.tasks.push(normalizeTask({id:"remote-only",title:"云端独有"}));const m=syncInitial(l,r);return !m.conflicts.length&&m.data.tasks.some(x=>x.id==="local-only")&&m.data.tasks.some(x=>x.id==="remote-only")})()'),'first connection keeps both unique tasks');
  # A saved change must survive offline and then upload automatically after reconnection.
  c2.set_offline(True);task(d,'QA 离线新增');d.locator('#syncBarNow').click();d.wait_for_function('syncStateText.includes("等待网络")');ck(d.evaluate('JSON.parse(localStorage.getItem(DB_KEY)).tasks.some(x=>x.title==="QA 离线新增")'),'offline change durable');c2.set_offline(False);d.locator('#syncBarNow').click();synced(d);a.locator('#syncBarNow').click();a.wait_for_function('db.tasks.some(x=>x.title==="QA 离线新增")');ck(a.evaluate('db.tasks.length===453'),'offline addition received');
  cloud(d);d.wait_for_function('!cloudBusy&&!syncBusy');d.screenshot(path='/tmp/tw597_cloud_ui.png');d.locator('[data-nav=library]').click();d.screenshot(path='/tmp/tw597_library_ui.png');c2.reload();d.wait_for_function('typeof syncReady!=="undefined"&&syncReady');synced(d);ck(d.evaluate('!!cloudToken&&db.tasks.length===453'),'reload retains key and tasks');ck(not errors,'no browser exceptions '+str(errors));d.locator('[data-nav=home]').click();
  for w,h in [(320,568),(390,844),(844,390)]:
   d.set_viewport_size({'width':w,'height':h});ck(d.evaluate('(()=>{const a=document.querySelector(".home-actions").getBoundingClientRect(),s=document.querySelector("#syncBar").getBoundingClientRect(),n=document.querySelector(".nav").getBoundingClientRect();return a.bottom<=s.top+1&&s.bottom<=n.top+1&&n.bottom<=innerHeight+1})()'),f'connected home layout {w}x{h}');
  d.set_viewport_size({'width':390,'height':844});d.locator('[data-nav=library]').click()
  tid=d.evaluate('db.tasks.find(t=>t.title==="QA AI导入任务").id');row=d.locator(f'#taskList [data-task-id="{tid}"]');row.scroll_into_view_if_needed();delete=row.locator('[data-delete]');ck(delete.count()==1 and not delete.is_visible(),'delete hidden until swipe');row.locator('[data-task-edit]').click(button='right');ck(delete.is_visible(),'delete revealed in swipe tray');ck(row.locator('.task-swipe-actions button').last.get_attribute('data-delete')==tid,'delete last in tray');ck(d.evaluate('(id)=>!findTask(id).deletedAt',tid),'revealing tray never deletes');delete.click();ck(d.locator('#deleteReasonModal').is_visible(),'delete requires confirmation');d.locator('#cancelDeleteReason').click();ck(d.evaluate('(id)=>!findTask(id).deletedAt',tid),'cancel preserves task');
  if not delete.is_visible():row.locator('[data-task-edit]').click(button='right')
  delete.click();d.locator('#confirmDeleteReason').click();ck(d.evaluate('(id)=>!!findTask(id).deletedAt',tid),'soft delete keeps record');synced(d);a.locator('#syncBarNow').click();a.wait_for_function('(id)=>!!findTask(id).deletedAt',arg=tid);synced(a);ck(a.evaluate('(id)=>!!findTask(id).deletedAt',tid),'delete reaches other device');
  d.locator('[data-library-tab="已删除"]').click();row.locator('[data-restore]').click();ck(d.evaluate('(id)=>!findTask(id).deletedAt',tid),'restore from deleted list');synced(d);a.locator('#syncBarNow').click();a.wait_for_function('(id)=>!findTask(id).deletedAt',arg=tid);ck(a.evaluate('(id)=>!findTask(id).deletedAt',tid),'restore reaches other device');ck(not errors,'no browser exceptions after deletion '+str(errors));
  b.close()
 print('TOTAL',len(checks),flush=True)
finally:server.terminate();server.wait(timeout=5)
