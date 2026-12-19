# Browser UI with simulated storage and HTTP bridge. Real navigation is blocked by the test environment.
from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess,json,hashlib,urllib.request,urllib.error
R=Path(__file__).resolve().parents[1];checks=[]
def ck(v,s):
 assert v,s
 checks.append(s);print('PASS',s,flush=True)
server=subprocess.Popen(['node',str(R/'tests/mock-cloud.mjs')],stdout=subprocess.PIPE,text=True)
try:
 port=int(server.stdout.readline().strip());backend=f'http://127.0.0.1:{port}/';state={'offline':False}
 def bridge(url,options):
  if state['offline']:return {'offline':True}
  req=urllib.request.Request(backend+url.removeprefix('./'),data=options.get('body','').encode() if options.get('body') else None,headers=options['headers'],method=options['method'])
  try:resp=urllib.request.urlopen(req,timeout=10)
  except urllib.error.HTTPError as e:resp=e
  return {'status':resp.status,'headers':dict(resp.headers),'body':resp.read().decode()}
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block');pg=ctx.new_page();pg.set_default_timeout(10000);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.expose_function('qaBridge',bridge)
  setup='''<script>window.qaStore={};window.qaRequests=[];Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>qaStore[k]??null,setItem:(k,v)=>{qaStore[k]=String(v)},removeItem:k=>delete qaStore[k]}});window.fetch=async(url,options)=>{qaRequests.push(String(url));const r=await qaBridge(String(url),{method:options.method,headers:options.headers,body:options.body});if(r.offline)throw TypeError('offline');return new Response(r.body,{status:r.status,headers:r.headers})};</script>'''
  pg.set_content((R/'public/index.html').read_text().replace('<head>','<head>'+setup,1),wait_until='load');pg.wait_for_function('db.tasks.length===449')
  # IndexedDB is unavailable on the opaque about:blank origin. Exercise commit guards with an in-memory stand-in.
  pg.evaluate('window.qaSafety=null;cloudSafety=async(mode,value)=>{if(window.qaSafetyFail)throw Error("本机恢复保护失败，未替换数据。");if(mode==="readwrite")window.qaSafety=value;return window.qaSafety;}')
  ck(pg.locator('#appVersion').text_content()=='5.9.4','correct app version');ck(pg.evaluate('qaRequests.length===0'),'no backup network calls at launch');ck(pg.evaluate('db.tasks.length===449&&db.items.length===80'),'seed preserved')
  def open_cloud():
   pg.locator('[data-nav=me]').click();pg.locator('[data-me-open=data]:visible').click();pg.locator('[data-me-open=cloud]').click()
  def wait_status(text):pg.wait_for_function('(t)=>document.getElementById("cloudStatus").textContent.includes(t)',arg=text)
  open_cloud();ck(pg.locator('#cloudConnect').is_visible(),'cloud settings only on demand');pg.locator('#cloudSecret').fill('wrong-secret-000000000000000000');pg.locator('#cloudConnectForm button').click();wait_status('密钥不正确');ck(pg.evaluate('localStorage.getItem(CLOUD_KEY)===null'),'wrong key not remembered');pg.locator('#cloudSecret').fill('test-only-not-a-real-secret-00000000');pg.locator('#cloudConnectForm button').click();wait_status('已连接');ck(pg.locator('#cloudUpload').is_visible(),'valid key connects')
  pg.evaluate('db.tasks[0].title="QA first personal title";save()');pg.locator('#cloudUpload').click();wait_status('备份成功');ck(pg.locator('#cloudList button').count()==1,'first backup visible');pg.evaluate('db.tasks[0].title="QA second personal title";save()');pg.locator('#cloudUpload').click();pg.wait_for_function('document.querySelectorAll("#cloudList button").length===2');ck(pg.locator('#cloudList button').count()==2,'second snapshot visible');ck(pg.evaluate('JSON.stringify(cloudSnapshot()).indexOf(cloudToken)===-1'),'key excluded from backup')
  pg.screenshot(path='/mnt/data/tw594_cloud_connected.png');pg.locator('#cloudList button').last.click();pg.wait_for_function('!document.getElementById("cloudPreview").hidden');ck(pg.evaluate('cloudSelected.parsed.data.tasks[0].title==="QA first personal title"'),'older backup selected');ck(pg.evaluate('db.tasks[0].title==="QA second personal title"'),'preview does not restore');pg.locator('#cloudRestore').click();ck(pg.locator('#confirmModal').evaluate('e=>e.classList.contains("show")'),'restore requires confirmation');pg.locator('#confirmCancelBtn').click();ck(pg.evaluate('db.tasks[0].title==="QA second personal title"'),'cancel leaves local data')
  pg.evaluate('window.qaSafetyFail=true');pg.locator('#cloudRestore').click();pg.locator('#confirmOkBtn').click();wait_status('本机恢复保护失败');ck(pg.evaluate('db.tasks[0].title==="QA second personal title"'),'safety write failure blocks restore');pg.evaluate('window.qaSafetyFail=false');pg.locator('#cloudRestore').click();pg.locator('#confirmOkBtn').click();wait_status('恢复成功');ck(pg.evaluate('db.tasks[0].title==="QA first personal title"&&JSON.parse(localStorage.getItem(DB_KEY)).tasks[0].title==="QA first personal title"'),'confirmed restore persists');ck(pg.evaluate('qaSafety.backup.data.tasks[0].title==="QA second personal title"'),'pre-restore local copy captured (mock)');ck(pg.locator('#cloudSafetyExport').is_visible(),'safety export visible')
  state['offline']=True;pg.locator('#cloudUpload').click();wait_status('网络连接失败');ck(pg.evaluate('db.tasks[0].title==="QA first personal title"'),'offline upload failure preserves data');state['offline']=False;pg.locator('#cloudDisconnect').click();ck(pg.evaluate('localStorage.getItem(CLOUD_KEY)===null'),'disconnect removes remembered key');ck(pg.locator('#cloudConnect').is_visible(),'disconnected form visible');ck(not errors,'no JS exceptions '+str(errors));b.close()
 ck(hashlib.sha256((R/'public/index.html').read_bytes()).hexdigest()==json.loads((R/'public/release.json').read_text())['indexSha256'],'published shell hash correct');print('TOTAL',len(checks),flush=True)
finally:
 server.terminate();server.wait(timeout=5)
