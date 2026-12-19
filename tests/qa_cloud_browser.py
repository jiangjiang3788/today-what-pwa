from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess,json,hashlib
R=Path(__file__).resolve().parents[1];checks=[]
def ck(v,s):
 assert v,s
 checks.append(s);print('PASS',s,flush=True)
server=subprocess.Popen(['node',str(R/'tests/mock-cloud.mjs')],stdout=subprocess.PIPE,text=True)
try:
 port=int(server.stdout.readline().strip());base=f'http://127.0.0.1:{port}/'
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True);pg=ctx.new_page();pg.set_default_timeout(10000);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));requests=[];pg.on('request',lambda r:requests.append(r.url))
  pg.goto(base);pg.wait_for_function('db.tasks.length===449');pg.wait_for_function('navigator.serviceWorker.controller!==null',timeout=15000)
  ck(pg.locator('#appVersion').text_content()=='5.9.4','correct app version');ck(not any('/api/cloud-backup/' in u for u in requests),'no backup network calls at launch');ck(pg.evaluate('db.tasks.length===449&&db.items.length===80'),'seed preserved');pg.reload();pg.wait_for_function('db.tasks.length===449');ck(pg.evaluate('db.tasks.length===449'),'real service worker second navigation');
  def open_cloud():
   pg.locator('[data-nav=me]').click();pg.locator('[data-me-open=data]:visible').click();pg.locator('[data-me-open=cloud]').click()
  def wait_status(text):pg.wait_for_function('(t)=>document.getElementById("cloudStatus").textContent.includes(t)',arg=text)
  open_cloud();ck(pg.locator('#cloudConnect').is_visible(),'cloud settings only on demand');pg.locator('#cloudSecret').fill('wrong-secret-000000000000000000');pg.locator('#cloudConnectForm button').click();wait_status('密钥不正确');ck(pg.evaluate('localStorage.getItem(CLOUD_KEY)===null'),'wrong key not remembered');pg.locator('#cloudSecret').fill('test-only-not-a-real-secret-00000000');pg.locator('#cloudConnectForm button').click();wait_status('已连接');ck(pg.locator('#cloudUpload').is_visible(),'valid key connects');
  pg.evaluate('db.tasks[0].title="QA first personal title";save()');pg.locator('#cloudUpload').click();wait_status('备份成功');ck(pg.locator('#cloudList button').count()==1,'first backup visible');pg.evaluate('db.tasks[0].title="QA second personal title";save()');pg.locator('#cloudUpload').click();pg.wait_for_function('document.querySelectorAll("#cloudList button").length===2');ck(pg.locator('#cloudList button').count()==2,'second snapshot visible');ck(pg.evaluate('JSON.stringify(cloudSnapshot()).indexOf(cloudToken)===-1'),'key excluded from backup');
  pg.screenshot(path='/mnt/data/tw594_cloud_connected.png');pg.locator('#cloudList button').last.click();pg.wait_for_function('!document.getElementById("cloudPreview").hidden');ck(pg.evaluate('cloudSelected.parsed.data.tasks[0].title==="QA first personal title"'),'older backup selected');ck(pg.evaluate('db.tasks[0].title==="QA second personal title"'),'preview does not restore');pg.locator('#cloudRestore').click();ck(pg.locator('#confirmModal').evaluate('e=>e.classList.contains("show")'),'restore requires confirmation');pg.locator('#confirmCancelBtn').click();ck(pg.evaluate('db.tasks[0].title==="QA second personal title"'),'cancel leaves local data');pg.locator('#cloudRestore').click();pg.locator('#confirmOkBtn').click();pg.wait_for_function('typeof db!=="undefined"&&db.tasks[0].title==="QA first personal title"',timeout=15000);ck(pg.evaluate('db.tasks[0].title==="QA first personal title"'),'confirmed restore persists');ck(pg.evaluate('cloudSafety("readonly").then(s=>s.backup.data.tasks[0].title==="QA second personal title")'),'pre-restore local copy durable');
  open_cloud();pg.wait_for_function('document.querySelectorAll("#cloudList button").length===2');ck(pg.locator('#cloudSafetyExport').is_visible(),'safety backup export visible after reload');ck(pg.locator('#cloudUpload').is_visible(),'key remembered on same device');
  ctx.set_offline(True);pg.locator('#cloudUpload').click();wait_status('网络连接失败');ck(pg.evaluate('db.tasks[0].title==="QA first personal title"'),'offline upload failure preserves data');pg.reload();pg.wait_for_function('db.tasks[0].title==="QA first personal title"');ck(pg.evaluate('db.tasks.length===449'),'offline reopen with personal data');ctx.set_offline(False);open_cloud();pg.wait_for_function('document.querySelectorAll("#cloudList button").length===2');pg.locator('#cloudDisconnect').click();ck(pg.evaluate('localStorage.getItem(CLOUD_KEY)===null'),'disconnect removes remembered key');ck(pg.locator('#cloudConnect').is_visible(),'disconnected form visible');
  ck(not errors,'no JS exceptions '+str(errors));b.close()
 ck(hashlib.sha256((R/'public/index.html').read_bytes()).hexdigest()==json.loads((R/'public/release.json').read_text())['indexSha256'],'published shell hash correct');print('TOTAL',len(checks),flush=True)
finally:
 server.terminate();server.wait(timeout=5)
