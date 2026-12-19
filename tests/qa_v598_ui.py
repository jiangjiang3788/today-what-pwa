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
  c1,a=device();connect(a);ck(a.locator('#syncCounts').inner_text()=='449 条','one live count when synced');ck(not a.locator('#cloudUpload').is_visible(),'backup collapsed by default');ck(not a.locator('#syncDevices').is_visible(),'device details collapsed');ck(a.locator('#syncStatus').inner_text()=='已同步','clear sync status');ck(a.locator('#syncStatus').evaluate('e=>e.getBoundingClientRect().height<40'),'status fits on one line');ck(a.locator('#syncLastTime').inner_text()=='刚刚' or a.locator('#syncLastTime').inner_text().endswith('前'),'relative sync time');a.screenshot(path='/tmp/tw598_cloud.png');a.locator('#syncDeviceDetails summary').click();ck(a.locator('#syncDevices').is_visible(),'device disclosure opens');a.locator('#syncDeviceDetails summary').click();ck(not a.locator('#syncDevices').is_visible(),'device disclosure closes');a.locator('#cloudBackupDetails > summary').click();a.wait_for_function('!cloudBusy');ck(not a.locator('#cloudRefresh').is_visible(),'auto refresh backups');a.locator('#cloudUpload').click();a.wait_for_function('cloudBackups.length===1&&!cloudBusy');ck('449 条任务' in a.locator('#cloudList').inner_text(),'backup snapshot independent');a.locator('#cloudBackupDetails > summary').click();a.locator('#syncHistoryBtn').click();ck(a.locator('#syncHistoryList').is_visible(),'history expands');a.locator('#syncHistoryBtn').click();ck(not a.locator('#syncHistoryList').is_visible(),'history collapses');
  c2,d=device();connect(d);ck(d.evaluate('syncDevices.length===2'),'two devices connected');
  ck(d.evaluate(r"quickTextRows('甲\n乙').length===1&&quickTextRows('甲\n\n乙').length===1&&quickTextRows('甲\n\n\n乙').length===2"),'exact two-empty-line separator')
  ck(d.evaluate(r"quickTextRows('甲\r\n \r\n\t\r\n乙\n\n\n\n丙').map(x=>x.title).join('|')==='甲|乙|丙'"),'CRLF and whitespace-only separators')
  d.locator('[data-nav=editor]').click();d.locator('#quickTitle').fill('QA 批量任务一\n\n\nQA 批量任务二\n同一任务的补充\n\n\nQA 批量任务三');ck(d.locator('#quickSave').inner_text()=='新增 3 条','live count for plain text');ck(not d.locator('#quickDetails').is_visible(),'batch cannot accidentally enter single editor');d.screenshot(path='/tmp/tw598_quick.png');d.locator('#quickSave').click();synced(d);ck(d.evaluate('db.tasks.length===452'),'three separate tasks saved');ck(d.evaluate(r'db.tasks.some(t=>t.title==="QA 批量任务二\n同一任务的补充")'),'ordinary newline preserved');a.locator('#syncBarNow').click();a.wait_for_function('db.tasks.some(x=>x.title==="QA 批量任务三")');synced(a);ck(a.evaluate('db.tasks.length===452'),'batch sync reaches other device');ck(a.locator('#syncCounts').inner_text()=='452 条','live total updates');
  d.locator('[data-nav=editor]').click();d.evaluate('window.qaCopied="";copyText=t=>{window.qaCopied=t}');d.locator('#quickCopyPrompt').click();ck(d.evaluate('qaCopied===IMPORT_PROMPT&&qaCopied.length<=150'),'short prompt accessible in quick capture');d.locator('#quickTitle').fill('[{"title":"QA 数组任务","search":"精确搜索词"},"QA 数组任务二"]');ck(d.locator('#quickSave').inner_text()=='新增 2 条','JSON batch count');d.locator('#quickSave').click();synced(d);ck(d.evaluate('db.tasks.length===454&&db.tasks.find(t=>t.title==="QA 数组任务").actions[0].topic==="精确搜索词"'),'JSON batch with search saved');a.locator('#syncBarNow').click();a.wait_for_function('db.tasks.some(x=>x.title==="QA 数组任务二")');synced(a);ck(a.evaluate('db.tasks.length===454'),'JSON batch sync reaches other device');
  d.locator('[data-nav=editor]').click();d.locator('#quickTitle').fill('[{"title":"有效"},{}]');ck('第2条' in d.locator('#quickHint').inner_text(),'invalid array shows precise error');d.locator('#quickSave').click();ck(d.locator('#quickCaptureModal').is_visible() and d.evaluate('db.tasks.length===454'),'invalid array creates no partial tasks');d.locator('#quickClose').click();
  task(d,'QA 普通新增');synced(d);a.locator('#syncBarNow').click();a.wait_for_function('db.tasks.some(x=>x.title==="QA 普通新增")');synced(a);ck(a.evaluate('db.tasks.length===455'),'single text still syncs');a.locator('#syncNow').click();synced(a);ck('没有新变化' in a.locator('#syncResult').inner_text(),'manual sync gives no-change feedback');
  c2.reload();d.wait_for_function('syncReady');synced(d);ck(d.evaluate('!!cloudToken&&db.tasks.length===455'),'reload retains key and tasks');ck(not errors,'no browser exceptions '+str(errors));
  b.close()
 print('TOTAL',len(checks),flush=True)
finally:server.terminate();server.wait(timeout=5)
