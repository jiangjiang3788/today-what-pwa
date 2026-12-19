from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess,json,hashlib,urllib.request,urllib.error
R=Path(__file__).resolve().parents[1];checks=[]
def ck(v,s):
 assert v,s
 checks.append(s);print('PASS',s,flush=True)
server=subprocess.Popen(['node',str(R/'tests/mock-cloud.mjs')],stdout=subprocess.PIPE,text=True)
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
  def open_cloud(pg):
   pg.locator('[data-nav=me]').click();pg.locator('[data-me-open=data]:visible').click();pg.locator('[data-me-open=cloud]').click()
  def connect(pg):
   open_cloud(pg);pg.locator('#cloudSecret').fill('test-only-not-a-real-secret-00000000');pg.locator('#cloudConnectForm button').click();pg.wait_for_function('!!cloudToken&&!cloudBusy');pg.evaluate('document.activeElement.blur()')
  def synced(pg):
   try:pg.wait_for_function('syncStateText==="已同步"&&!syncBusy',timeout=10000)
   except:
    print(pg.evaluate('({status:syncStateText,safe:syncSafe(),busy:syncBusy,conflict:syncConflict?.initial,base:qaSync.base?.revision,seedDiff:SYNC_FIELDS.filter(k=>!syncEqual(syncProject(db)[k],syncProject(readInitialDemo().data)[k])),errors:[]})'),errors,flush=True);raise
  def run(pg):pg.evaluate('syncRun(true)')
  c1,a=device();ck(a.locator('#appVersion').text_content()=='5.9.5','version');c1.reload();ck(a.evaluate('db.tasks.length===449'),'simulated persisted reopen');
  a.evaluate('db.tasks[0].title="device A title";save()');connect(a);synced(a);ck(a.evaluate('syncStore("base").then(x=>x.revision===1)'),'first device automatically uploads');
  c2,d=device();connect(d);synced(d);ck(d.evaluate('db.tasks[0].title==="device A title"'),'untouched demo device automatically downloads');
  # Preserve device-specific settings, merge different task edits offline.
  c1.set_offline(True);c2.set_offline(True);a.evaluate('db.tasks[1].title="A offline edit";db.settings.device="android";save()');d.evaluate('db.tasks[2].title="B offline edit";db.settings.device="ios";save()');c1.set_offline(False);run(a);synced(a);c2.set_offline(False);run(d);synced(d);run(a);synced(a);ck(a.evaluate('db.tasks[1].title==="A offline edit"&&db.tasks[2].title==="B offline edit"'),'independent offline edits merge on A');ck(d.evaluate('db.tasks[1].title==="A offline edit"&&db.tasks[2].title==="B offline edit"'),'independent offline edits merge on B');ck(a.evaluate('db.settings.device==="android"') and d.evaluate('db.settings.device==="ios"'),'device settings remain local');
  ck(a.evaluate('(()=>{const b=syncProject(db),l=clone(b),r=clone(b);l.tasks.splice(4,1);r.tasks[5].title="independent";const m=syncMerge(b,l,r);return !m.conflicts.length&&!m.data.tasks.some(x=>x.id===b.tasks[4].id)&&m.data.tasks.some(x=>x.title==="independent")})()'),'deletion plus independent edit merge without resurrection')
  ck(a.evaluate('(()=>{const b=syncProject(db),l=clone(b),r=clone(b);l.tasks.splice(4,1);r.tasks[4].title="edited";return syncMerge(b,l,r).conflicts.length===1})()'),'delete vs edit requires conflict choice')
  ck(a.evaluate('(()=>{const l=syncProject(db),r=clone(l);r.tasks[0].title="different";return syncInitial(l,r).conflicts.length===1})()'),'different existing first-connection data requires choice')
  rev=a.evaluate('qaSync.base.revision');run(a);synced(a);ck(a.evaluate('qaSync.base.revision')==rev,'unchanged data does not create a new revision')
  # Concurrent edits to the same task: conflict, no silent overwrite.
  c1.set_offline(True);c2.set_offline(True);a.evaluate('db.tasks[3].title="A conflict";save()');d.evaluate('db.tasks[3].title="B conflict";save()');c1.set_offline(False);run(a);synced(a);c2.set_offline(False);run(d);d.wait_for_function('document.getElementById("syncConflictModal").classList.contains("show")');ck(d.evaluate('db.tasks[3].title==="B conflict"'),'conflict leaves local unchanged');d.screenshot(path='/mnt/data/tw595_conflict.png');d.locator('#syncLater').click();ck(d.evaluate('syncConflict!==null&&db.tasks[3].title==="B conflict"'),'later preserves data');d.locator('#syncResolve').click();d.wait_for_function('document.getElementById("syncConflictModal").classList.contains("show")');d.locator('#syncChooseRemote').click();synced(d);ck(d.evaluate('db.tasks[3].title==="A conflict"'),'chosen remote conflict version applied');ck(d.evaluate('syncStore("conflictCopy").then(x=>x.local.data.tasks[3].title==="B conflict"&&x.remote.data.tasks[3].title==="A conflict")'),'both conflict copies preserved');ck(d.evaluate('cloudApi("list").then(x=>x.backups.length>=2)'),'both conflict copies also saved as manual cloud backups');
  # Activity: simulated visibility transition; no real external app is launched.
  a.evaluate('window.open=()=>null;db.settings.device="desktop";searchContent("xhs","建筑照片",true);');ck(a.evaluate('db.activityLog.some(x=>x.type==="search"&&x.query==="建筑照片"&&!x.leftAt)'),'search attempt recorded before external navigation');a.evaluate('activityHide()');a.wait_for_timeout(1200);a.evaluate('activityReturn()');ck(a.evaluate('db.activityLog.some(x=>x.type==="search"&&x.query==="建筑照片"&&x.returnedAt&&x.durationMs>=1000)'),'simulated leave and return duration recorded');run(a);synced(a);run(d);synced(d);ck(d.evaluate('db.activityLog.some(x=>x.query==="建筑照片"&&x.returnedAt)'),'activity syncs across devices');
  d.locator('[data-nav=me]').click();d.locator('[data-me-open=activity]').click();ck(d.locator('#activityRows').get_by_text('建筑照片 · 小红书',exact=True).is_visible(),'activity timeline visible');d.screenshot(path='/mnt/data/tw595_activity.png');d.locator('#activityToggle').uncheck();d.evaluate('window.open=()=>null;searchContent("browser","not recorded",true)');ck(d.evaluate('!db.activityLog.some(x=>x.query==="not recorded")'),'pause recording');
  # Offline reopen and reconnection.
  c2.set_offline(True);c2.reload();d.wait_for_function('typeof activityReturn==="function"&&db.tasks[3].title==="A conflict"');ck(d.evaluate('db.activityLog.some(x=>x.query==="建筑照片")'),'offline reopen preserves activity');c2.set_offline(False);run(d);synced(d);open_cloud(d);d.wait_for_function('!cloudBusy');d.screenshot(path='/mnt/data/tw595_sync.png');ck(not errors,'no JS exceptions '+str(errors));b.close()
 ck(hashlib.sha256((R/'public/index.html').read_bytes()).hexdigest()==json.loads((R/'public/release.json').read_text())['indexSha256'],'published shell hash correct');print('TOTAL',len(checks),flush=True)
finally:
 server.terminate();server.wait(timeout=5)
