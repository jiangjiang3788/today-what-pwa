from pathlib import Path
from playwright.sync_api import sync_playwright
import json, hashlib
R=Path(__file__).resolve().parents[1]
html=(R/'index.html').read_text();seed=json.loads((R/'data/demo.json').read_text());expected=seed['data'];key='today_what_db_v5';checks=[]
def check(ok,label):
 assert ok,label
 checks.append(label);print('PASS',label,flush=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=b.new_context(viewport={'width':390,'height':844},service_workers='block');pg=ctx.new_page();errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
 def boot(raw=None,blocked=False):
  val=json.dumps(raw,ensure_ascii=False).replace('<','\\u003c')
  setup=f'''<script>(()=>{{let raw={val};window.qaWrites=0;Object.defineProperty(window,'localStorage',{{configurable:true,value:{{getItem:k=>{{if({str(blocked).lower()})throw Error('blocked');return k==='{key}'?raw:null}},setItem:(k,v)=>{{if(k==='{key}'){{raw=v;window.qaWrites++}}}},removeItem:()=>{{}}}}}})}})()</script>'''
  # New document avoids top-level lexical redeclaration between cases.
  pg.goto('about:blank');pg.set_content(html.replace('<head>','<head>'+setup,1),wait_until='load')
 boot();check(pg.evaluate('db.tasks.length')==449,'first launch seeds 449 tasks');check(pg.evaluate('db.categories.length===28 && db.items.length===80'),'seed categories and objects');check(pg.evaluate('db.records.length===0&&db.taskSignals.length===0&&db.deletionLog.length===0&&db.items.every(i=>!i.collected&&i.experienced===null)'),'no personal records or experience flags');check(pg.evaluate('db.tasks.every(t=>!t.deletedAt&&t.title)'),'active seed only');check(pg.evaluate('JSON.parse(localStorage.getItem("today_what_db_v5")).tasks.length===449'),'first launch persisted');check(pg.locator('#homeRecommendationRows [data-start]').first.is_visible(),'home list run control available');check(pg.evaluate('homePool().length')==449,'all eligible tasks available for soft ranking');check(pg.locator('#appVersion').text_content()=='5.9.7','version displayed');pg.evaluate('openImport()');check(pg.locator('#loadInitialDemoBtn').is_hidden(),'seed import hidden with tasks');pg.evaluate('closeImport()');
 # A normal second launch must not rewrite an unchanged full database.
 stored=pg.evaluate('localStorage.getItem("today_what_db_v5")');boot(stored);check(pg.evaluate('db.tasks.length===449&&window.qaWrites===0'),'second launch retains data without redundant full write');
 # Reload a locally changed or intentionally emptied database.
 boot(json.dumps({'version':5,'tasks':[{'id':expected['tasks'][0]['id'],'title':'LOCAL EDIT','preference':'hidden','mode':'repeat'}], 'records':[], 'categories':[], 'items':[]}));check(pg.evaluate('db.tasks.length===1&&db.tasks[0].title==="LOCAL EDIT"&&db.tasks[0].preference==="hidden"'),'existing edited database not seeded');
 boot(json.dumps({'version':5,'tasks':[], 'categories':[], 'items':[]}));check(pg.evaluate('db.tasks.length===0'),'existing empty database not silently seeded');pg.evaluate('openImport()');check(pg.locator('#loadInitialDemoBtn').is_visible(),'empty device offers one-click seed');pg.locator('#loadInitialDemoBtn').click();check(pg.locator('#replaceImportBtn').is_hidden() and pg.locator('#mergeImportBtn').is_visible(),'seed preview merge only');pg.locator('#mergeImportBtn').click();check(pg.evaluate('db.tasks.length===449'),'manual seed merge');check(pg.evaluate('JSON.parse(localStorage.getItem("today_what_db_v5")).tasks.length===449'),'manual seed persisted');
 boot('{corrupt');check(pg.evaluate('databaseReadError&&window.qaWrites===0'),'corrupt local database not overwritten');check(pg.evaluate('localStorage.getItem("today_what_db_v5")==="{corrupt"'),'raw corrupt content preserved');
 boot(None,True);check(pg.evaluate('databaseReadError&&window.qaWrites===0'),'storage read failure does not trigger initial write');
 check(not errors,'no JS exceptions '+str(errors));b.close()
check(hashlib.sha256((R/'index.html').read_bytes()).hexdigest()==json.loads((R/'release.json').read_text())['indexSha256'],'release hash matches embedded seed');check(all(not i.get('source') for i in expected['items']),'private object provenance removed');check('\u579a\u579a' not in (R/'data/demo.json').read_text(),'personal name generalized in public seed');print('TOTAL',len(checks),flush=True)
