// Personal sync: local-first, three-way merge, server revision CAS, no automatic UI reload.
const SYNC_ARRAYS=['tasks','categories','items','groups','records','taskSignals','contextPresets','contextUsage','deletionLog','itemExperiences','activityLog'];
const SYNC_FIELDS=[...SYNC_ARRAYS,'dailyMinutes'];
const syncProject=d=>Object.fromEntries(SYNC_FIELDS.map(k=>[k,clone(d[k]??(k==='dailyMinutes'?{}:[]))]));
const syncCanonical=v=>v===undefined?'undefined':v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(syncCanonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+syncCanonical(v[k])).join(',')+'}';
const syncEqual=(a,b)=>a===b||syncCanonical(a)===syncCanonical(b);
// Compare collection records by stable ID. Independent edits/deletions merge; divergent
// edits to the same record (including delete vs edit) require a choice. No timestamp wins.
function syncMerge(base,local,remote,choice=''){
 const conflicts=[],data={};
 function pick(b,l,r,field,id){
  if(syncEqual(l,r))return l;if(syncEqual(l,b))return r;if(syncEqual(r,b))return l;
  conflicts.push({field,id,title:l?.title||l?.name||r?.title||r?.name||id});return choice==='local'?l:r;
 }
 for(const field of SYNC_ARRAYS){
  if(syncEqual(local[field],remote[field])){data[field]=local[field];continue;}
  if(syncEqual(local[field],base[field])){data[field]=remote[field];continue;}
  if(syncEqual(remote[field],base[field])){data[field]=local[field];continue;}
  const [b,l,r]=[base,local,remote].map(d=>new Map(d[field].map(x=>[x.id,x])));
  // Keep remote ordering, append local-only records. Timeline is sorted on display.
  const ids=new Set([...r.keys(),...l.keys(),...b.keys()]);data[field]=[];
  for(const id of ids){const v=pick(b.get(id),l.get(id),r.get(id),field,id);if(v!==undefined)data[field].push(v);}
 }
 const minutes={};for(const id of new Set([...Object.keys(base.dailyMinutes),...Object.keys(local.dailyMinutes),...Object.keys(remote.dailyMinutes)])){
  const v=pick(base.dailyMinutes[id],local.dailyMinutes[id],remote.dailyMinutes[id],'dailyMinutes',id);if(v!==undefined)Object.defineProperty(minutes,id,{value:v,enumerable:true,writable:true,configurable:true});
 }data.dailyMinutes=minutes;
 return {data,conflicts};
}
function syncBackup(data){return {format:'today-what-db-v5',version:5,exportedAt:now(),data:{...clone(db),...clone(data),activeTimer:null}};}
function syncValidate(data){if(!data||!SYNC_ARRAYS.every(k=>Array.isArray(data[k]))||!data.dailyMinutes||typeof data.dailyMinutes!=='object'||Array.isArray(data.dailyMinutes))throw Error('云端数据格式不正确');parseImport(syncBackup(data));return data;}
function syncDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('todaywhat-sync-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>resolve(r.result);r.onerror=r.onblocked=()=>reject(Error('同步保护存储不可用'));});}
async function syncStore(key,value){const idb=await syncDb();try{return await new Promise((resolve,reject)=>{const tx=idb.transaction('state',value===undefined?'readonly':'readwrite'),store=tx.objectStore('state'),r=value===undefined?store.get(key):store.put(value,key);tx.oncomplete=()=>resolve(r.result);tx.onerror=tx.onabort=()=>reject(Error('同步保护保存失败'));});}finally{idb.close();}}
let syncBusy=false,syncTimer=null,syncConflict=null,syncDeferred='',syncOtherTab=false,syncLastRaw=storageGet(DB_KEY),syncStateText='未连接',syncReady=false;
function syncStatus(s){syncStateText=s;const el=$('syncStatus');if(el)el.textContent=s;const entry=$('cloudEntryStatus');if(entry)entry.textContent=cloudToken?s:'未连接';}
function syncRaw(){return localStorage.getItem(DB_KEY);}
function syncCanSave(){if(syncOtherTab||syncRaw()!==syncLastRaw){syncOtherTab=true;syncStatus('另一窗口已修改，请先导出或刷新');return false;}return true;}
window.todayWhatCanSave=()=>{try{return syncCanSave();}catch{return true;}};
window.todayWhatOnSaved=()=>{syncLastRaw=storageGet(DB_KEY);if(cloudToken&&!syncBusy&&!syncConflict)syncStatus('等待同步');syncSchedule();};
window.addEventListener('storage',e=>{if(e.key===DB_KEY&&e.newValue!==syncLastRaw){syncOtherTab=true;syncStatus('另一窗口已修改，请先导出或刷新');}});
function syncSchedule(delay=4000){if(!cloudToken||!syncReady)return;clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncRun(),delay);}
function syncSafe(){return !document.hidden&&!db.activeTimer&&currentScreen!=='editor'&&!manageMode&&!cloudBusy&&!document.querySelector('.modal-backdrop.show')&&!document.activeElement?.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,[contenteditable=true]');}
async function syncApi(action,{method='GET',body,params={},token=cloudToken}={}){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000),query=new URLSearchParams(params).toString();
 try{const r=await fetch('./api/sync/'+action+(query?'?'+query:''),{method,body,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal});
  if(!(r.headers.get('Content-Type')||'').includes('application/json'))throw Error('同步接口未部署');const d=await r.json();if(!r.ok||!d.ok){const e=Error(r.status===409?'云端有新版本':r.status===413?'同步数据超过 4 MB，请导出备份':cloudMessages[d.error]||'同步暂不可用');e.status=r.status;throw e;}return d;
 }finally{clearTimeout(timer);}
}
function syncCore(d){const {activityLog,...rest}=d;return rest;}
function syncUnionActivity(a,b){return [...new Map([...b,...a].map(x=>[x.id,x])).values()];}
function syncInitial(local,remote,choice=''){
 // An untouched demo library is not personal edits. Never resurrect seed deletions.
 let pristine=false;try{const content=d=>{const x=syncCore(clone(d));for(const k of ['tasks','items'])x[k]=x[k].map(({createdAt,updatedAt,...v})=>v);return x;};pristine=syncEqual(content(local),content(syncProject(readInitialDemo().data)));}catch{}
 const same=syncEqual(syncCore(local),syncCore(remote));
 if(!same&&!pristine&&!choice)return {conflicts:[{title:'首次连接：两台设备已有不同的个人数据'}],data:null};
 return {conflicts:[],data:{...(choice==='local'?local:remote),activityLog:syncUnionActivity(local.activityLog,remote.activityLog)}};
}
function syncShowConflict(conflict,force){
 syncConflict=conflict;syncStatus('有不同版本，待确认');$('syncResolve').hidden=false;
 if(!force&&syncDeferred===conflict.key)return;
 if(!syncSafe())return;
 $('syncConflictTitle').textContent=conflict.initial?'首次同步':'有不同的修改';
 $('syncConflictText').textContent=conflict.initial?'本机与云端都有数据。请选择作为主任务库的一份；另一份会保留为可导出的保护备份。体验记录会合并。':'不同任务的修改已经可以合并。以下内容两边都改过，请选择冲突项以哪边为准；其他修改照常合并，两份原始数据都会保留。';
 $('syncConflictItems').replaceChildren();for(const c of conflict.conflicts.slice(0,6)){const li=document.createElement('li');li.textContent=c.title;$('syncConflictItems').append(li);}if(conflict.conflicts.length>6){const li=document.createElement('li');li.textContent=`另有 ${conflict.conflicts.length-6} 项`;$('syncConflictItems').append(li);}
 $('syncConflictModal').classList.add('show');
}
function syncCloseConflict(){if(syncConflict)syncDeferred=syncConflict.key;$('syncConflictModal').classList.remove('show');}
function syncCheckUnchanged(raw,local,token){return cloudToken===token&&syncSafe()&&!databaseReadError&&!storagePersistFailed&&!syncOtherTab&&syncRaw()===raw&&syncEqual(syncProject(db),local);}
async function syncRun(force=false,choice='',expected=null){
 if(!cloudToken||syncBusy||!syncReady)return;
 if(databaseReadError||storagePersistFailed||syncOtherTab){syncStatus('本机数据需保护，暂停同步');return;}
 if(!syncSafe()){if(force)syncStatus('请先结束编辑或计时，再同步');return;}
 syncBusy=true;const token=cloudToken;let retry=false;
 try{
  if(!syncCanSave())return;
  const raw=syncRaw(),local=syncProject(db),base=await syncStore('base');
  const head=await syncApi('head',{params:{known:base?.revision??-1},token});
  if(!syncCheckUnchanged(raw,local,token)){retry=true;return;}
  if(head.revision===0&&base?.revision){syncStatus('云端存储为空，暂停同步，请核对部署');return;}
  if(base?.revision&&head.revision<base.revision){syncStatus('云端版本异常，暂停同步');return;}
  const remote=head.revision===0?null:syncValidate(head.data??base?.data);
  if(expected&&(head.revision!==expected.revision||!syncEqual(syncCore(local),syncCore(expected.local)))){choice='';expected=null;}
  let merged;
  if(!remote)merged={data:local,conflicts:[]};
  else if(!base?.revision)merged=syncInitial(local,remote,choice);
  else merged=syncMerge(base.data,local,remote,choice);
  if(merged.conflicts.length&&!choice){syncShowConflict({key:String(head.revision)+':'+(base?.revision||0),revision:head.revision,local,remote,initial:!base?.revision,conflicts:merged.conflicts},force);return;}
  const next=syncValidate(merged.data);
  const changedLocal=!syncEqual(local,next),changedCloud=!remote||!syncEqual(remote,next);
  // Persist both sides before a user-authorized conflict resolution; protect local
  // before any automatic remote replacement. Failure aborts rather than overwrites.
  if(choice&&remote){
   const copies={local:syncBackup(local),remote:syncBackup(remote),savedAt:now()};
   await syncStore('conflictCopy',copies);$('syncProtection').hidden=false;$('syncProtectionRemote').hidden=false;
   // Also retain both as ordinary, independently restorable cloud backups. Rare conflict only.
   await cloudApi('upload',{method:'POST',body:JSON.stringify(copies.local),token});
   await cloudApi('upload',{method:'POST',body:JSON.stringify(copies.remote),token});
  }
  if(changedLocal){await syncStore('previous',{raw,backup:syncBackup(local),savedAt:now()});$('syncPrevious').hidden=false;}
  if(!syncCheckUnchanged(raw,local,token)){retry=true;return;}
  let revision=head.revision,savedAt=head.savedAt;
  if(changedCloud){const body=JSON.stringify({base:head.revision,data:next});if(new Blob([body]).size>4*1024*1024)throw Error('同步数据超过 4 MB，请导出备份');const result=await syncApi('write',{method:'POST',body,token});revision=result.revision;savedAt=result.savedAt;}
  // If user changed data during the network write, do not apply stale local data.
  // Keep the old baseline so the next three-way merge reconciles the committed revision.
  if(!syncCheckUnchanged(raw,local,token)){if(changedCloud&&!changedLocal&&cloudToken===token)await syncStore('base',{revision,data:next,savedAt});retry=true;return;}
  if(changedLocal){const nextDb=normalizeDb({...db,...clone(next)});if(!storageSet(DB_KEY,JSON.stringify(nextDb)))throw Error('本机存储空间不足，原数据未替换');db=nextDb;manualTaskId=null;selectedIds.clear();selectedGroupId='all';resetTrail(db.lastTaskId);renderLibraryCategory();if(currentScreen==='home')ensureCurrentCandidate();renderAll();if(currentScreen==='me'&&!$('activityRows').closest('[hidden]'))window.todayWhatActivityOpened?.();}
  await syncStore('base',{revision,data:next,savedAt});
  syncConflict=null;syncDeferred='';$('syncResolve').hidden=true;syncStatus('已同步');$('syncLastTime').textContent=savedAt?new Date(savedAt).toLocaleString('zh-CN',{hour12:false}):'刚刚';
 }catch(e){if(e.status===409){retry=true;syncStatus('正在获取新版本');}else if(e.status===401){syncStatus('密钥已失效，请重新连接');}else if(e.name==='AbortError'||e instanceof TypeError){syncStatus('等待网络 · 本机已保存');}else syncStatus(e.message||'同步暂不可用');}
 finally{syncBusy=false;if(retry)syncSchedule(1500);}
}
$('syncNow').onclick=()=>syncRun(true);$('syncResolve').onclick=()=>syncRun(true);
$('syncLater').onclick=syncCloseConflict;
for(const choice of ['local','remote'])$('syncChoose'+(choice==='local'?'Local':'Remote')).onclick=()=>{const c=syncConflict;syncCloseConflict();syncRun(true,choice,c);};
for(const [id,side] of [['syncProtection','local'],['syncProtectionRemote','remote']])$(id).onclick=async()=>{try{const copy=await syncStore('conflictCopy');if(copy)downloadJson(copy[side],'干点啥_冲突保护_'+side+'_'+dayKey()+'.json');}catch(e){syncStatus(e.message);}};
$('syncPrevious').onclick=async()=>{try{const copy=await syncStore('previous');if(copy)downloadJson(copy.backup,'干点啥_同步前本机备份_'+dayKey()+'.json');}catch(e){syncStatus(e.message);}};
$('syncHistoryBtn').onclick=async()=>{try{const result=await syncApi('history');const host=$('syncHistoryList');host.replaceChildren();for(const item of result.history){const btn=document.createElement('button');btn.className='settings-row';btn.textContent=new Date(item.savedAt).toLocaleString('zh-CN',{hour12:false})+' · 下载 JSON';btn.onclick=async()=>{try{const r=await syncApi('read',{params:{revision:item.revision}});downloadJson(syncBackup(syncValidate(r.data)),'干点啥_同步历史_'+r.revision+'.json');}catch(e){syncStatus(e.message);}};host.append(btn);}if(!result.history.length)host.textContent='暂无历史版本';host.hidden=false;}catch(e){syncStatus(e.message);}};
window.todayWhatCloudChanged=()=>{syncStatus(cloudToken?'等待同步':'未连接');$('syncResolve').hidden=true;syncConflict=null;syncDeferred='';if(cloudToken)syncSchedule(100);};
window.todayWhatCloudOpened=()=>{syncStatus(cloudToken?syncStateText:'未连接');$('syncResolve').hidden=!syncConflict;syncStore('conflictCopy').then(v=>{$('syncProtection').hidden=!v;$('syncProtectionRemote').hidden=!v;}).catch(()=>{});syncStore('previous').then(v=>$('syncPrevious').hidden=!v).catch(()=>{});};
syncReady=true;syncStatus(cloudToken?'等待同步':'未连接');if(cloudToken)syncSchedule(500);
window.addEventListener('online',()=>syncSchedule(100));window.addEventListener('pageshow',()=>syncSchedule(300));document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncSchedule(300);});setInterval(()=>{if(cloudToken&&!document.hidden)syncRun();},30000);
