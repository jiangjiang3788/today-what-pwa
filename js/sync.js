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
  const b=base.dailyMinutes[id],l=local.dailyMinutes[id],r=remote.dailyMinutes[id];const v=syncEqual(l,r)?l:syncEqual(l,b)?r:syncEqual(r,b)?l:Math.max(l||0,r||0);if(v!==undefined)Object.defineProperty(minutes,id,{value:v,enumerable:true,writable:true,configurable:true});
 }data.dailyMinutes=minutes;
 return {data,conflicts};
}
function syncBackup(data){return {format:'today-what-db-v5',version:5,exportedAt:now(),data:{...clone(db),...clone(data),activeTimer:null}};}
function syncValidate(data){if(!data||!SYNC_ARRAYS.every(k=>Array.isArray(data[k]))||!data.dailyMinutes||typeof data.dailyMinutes!=='object'||Array.isArray(data.dailyMinutes))throw Error('云端数据格式不正确');parseImport(syncBackup(data));return data;}
function syncDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('todaywhat-sync-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>resolve(r.result);r.onerror=r.onblocked=()=>reject(Error('同步保护存储不可用'));});}
async function syncStore(key,value){const idb=await syncDb();try{return await new Promise((resolve,reject)=>{const tx=idb.transaction('state',value===undefined?'readonly':'readwrite'),store=tx.objectStore('state'),r=value===undefined?store.get(key):store.put(value,key);tx.oncomplete=()=>resolve(r.result);tx.onerror=tx.onabort=()=>reject(Error('同步保护保存失败'));});}finally{idb.close();}}
const SYNC_DEVICE_KEY='today_what_sync_device_name_v1';
let syncDeviceId=storageGet('today_what_activity_device_v1')||uid('device');try{localStorage.setItem('today_what_activity_device_v1',syncDeviceId);}catch{}
const syncDefaultName=/Android/i.test(navigator.userAgent)?'安卓手机':/iPhone|iPad|iPod/i.test(navigator.userAgent)?'苹果设备':'电脑';
let syncDeviceName=storageGet(SYNC_DEVICE_KEY)||syncDefaultName+' · '+syncDeviceId.slice(-4);
const syncDevice=()=>({id:syncDeviceId,name:syncDeviceName});
let syncBusy=false,syncTimer=null,syncDue=0,syncConflict=null,syncDeferred='',syncOtherTab=false,syncLastRaw=storageGet(DB_KEY),syncStateText='未连接',syncReady=false,syncPending=false,syncManualQueued=false,syncLastCheck=null,syncHead=null,syncDevices=[],syncResultText='',syncApplying=false,syncBase=null;
function syncAgo(at){if(!at)return '—';const seconds=Math.max(0,Math.floor((Date.now()-new Date(at).getTime())/1000));return seconds<1?'刚刚':seconds<60?seconds+'秒前':seconds<3600?Math.floor(seconds/60)+'分钟前':seconds<86400?Math.floor(seconds/3600)+'小时前':Math.floor(seconds/86400)+'天前';}
function syncDiff(before,after){const out={};for(const field of SYNC_ARRAYS){const a=new Map((before?.[field]||[]).map(x=>[x.id,x])),b=new Map((after?.[field]||[]).map(x=>[x.id,x]));let added=0,updated=0,removed=0;for(const [id,v] of b){if(!a.has(id))added++;else if(!syncEqual(a.get(id),v))updated++;}for(const id of a.keys())if(!b.has(id))removed++;if(added||updated||removed)out[field]={added,updated,removed};}return out;}
function syncDescribe(changes){const names={tasks:'任务',items:'对象',categories:'分类',groups:'任务组',records:'执行记录',taskSignals:'想法',activityLog:'体验记录',itemExperiences:'体验',contextPresets:'场景',contextUsage:'场景记录',deletionLog:'删除记录'};return Object.entries(changes||{}).flatMap(([k,v])=>[['added','新增'],['updated','更新'],['removed','移除']].filter(([f])=>v[f]).map(([f,t])=>t+v[f]+'条'+(names[k]||'记录'))).join('、');}
function syncResult(s,show=true){syncResultText=s;$('syncResult').textContent=s;$('syncResult').hidden=!s||!show;}
function syncRender(){const state=cloudToken?syncStateText:'未连接';if($('syncStatus').textContent!==state)$('syncStatus').textContent=state;$('syncStatus').dataset.state=state==='已同步'?'ok':syncBusy?'busy':'warn';$('syncConnection').textContent=state.includes('密钥已失效')?'需重新连接':state.includes('等待网络')?'暂未联网':state==='已同步'?'已连接':'已配置';$('cloudEntryStatus').textContent=state;$('syncBar').hidden=!cloudToken||currentScreen==='editor';$('syncBar').dataset.state=state==='已同步'?'ok':syncBusy?'busy':'warn';$('syncBarText').textContent=state==='已同步'?'已同步 · '+syncAgo(syncLastCheck):state;$('syncLastTime').textContent=syncLastCheck?(state==='已同步'?'':'上次成功同步 · ')+syncAgo(syncLastCheck):'尚未成功同步';$('syncLastTime').title=syncLastCheck?new Date(syncLastCheck).toLocaleString('zh-CN'):'';const localCount=db.tasks.length,remoteCount=syncHead?.counts?.tasks;$('syncCounts').textContent=state==='已同步'&&localCount===remoteCount?localCount+' 条':'本机 '+localCount+' / 云端 '+(remoteCount??'—');$('syncDeviceName').textContent=syncDeviceName;const lastTask=syncHead?.taskChange||(syncHead?.changes?.tasks?syncHead:null);$('syncCloudChange').textContent=lastTask?.savedAt?(lastTask.device?.name||'旧版本设备')+' · '+syncAgo(lastTask.savedAt)+' · '+syncDescribe({tasks:lastTask.changes.tasks}):'暂无新版本任务变更';const busy=syncBusy||syncManualQueued;$('syncNow').querySelector('span').textContent=syncBusy?'正在同步…':syncManualQueued?'等待同步…':'立即同步';$('syncBarNow').firstChild.textContent=syncBusy?'同步中 ':syncManualQueued?'等待中 ':'同步 ';for(const id of ['syncNow','syncBarNow']){$(id).setAttribute('aria-busy',String(busy));$(id).classList.toggle('is-working',busy);}
 const host=$('syncDevices');host.replaceChildren();for(const d of syncDevices){const row=document.createElement('div');row.className='sync-device';const name=document.createElement('strong');name.textContent=d.name+(d.id===syncDeviceId?'（本机）':'');const sub=document.createElement('span');sub.textContent=(d.revision===syncHead?.revision?'已接收':'待接收')+' · '+syncAgo(d.at);row.append(name,sub);host.append(row);}if(!syncDevices.length){const row=document.createElement('p');row.className='cloud-status';row.textContent='设备成功同步后会显示在这里。';host.append(row);}}
function syncStatus(s){syncStateText=s;syncRender();}
function syncRaw(){return localStorage.getItem(DB_KEY);}
function syncCanSave(){if(syncOtherTab||syncRaw()!==syncLastRaw){syncOtherTab=true;syncStatus('另一窗口已修改，请先导出或刷新');return false;}return true;}
window.todayWhatCanSave=()=>{try{return syncCanSave();}catch{return true;}};
window.todayWhatOnSaved=()=>{syncLastRaw=storageGet(DB_KEY);if(syncApplying||!cloudToken)return;if(syncBase&&syncEqual(syncProject(JSON.parse(syncLastRaw)),syncBase.data))return;syncPending=true;if(!syncBusy&&!syncConflict)syncStatus('本机已保存 · 待同步');syncSchedule(1800);};
window.addEventListener('storage',e=>{if(e.key===DB_KEY&&e.newValue!==syncLastRaw){syncOtherTab=true;syncStatus('另一窗口已修改，请先导出或刷新');}});
function syncSchedule(delay=1800){if(!cloudToken||!syncReady)return;const due=Date.now()+delay;if(syncTimer&&syncDue<=due)return;clearTimeout(syncTimer);syncDue=due;syncTimer=setTimeout(()=>{syncTimer=null;syncDue=0;syncRun();},delay);}
function syncBlock(){if(document.hidden)return '应用在后台';if(cloudBusy)return '备份操作进行中';if(currentScreen==='editor'||manageMode||document.querySelector('.modal-backdrop.show'))return '正在编辑或操作';const el=document.activeElement;if(el?.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,[contenteditable=true]')&&el.getClientRects().length)return '正在输入';return '';}
function syncSafe(){return !syncBlock();}
function syncManual(){if(!cloudToken){toast('请先连接云端');return;}const el=document.activeElement;if(el?.matches('input,textarea,[contenteditable=true]'))el.blur();return syncRun(true);}
async function syncApi(action,{method='GET',body,params={},token=cloudToken}={}){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000),query=new URLSearchParams(params).toString();
 try{const r=await fetch('./api/sync/'+action+(query?'?'+query:''),{method,body,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal});
  if(!(r.headers.get('Content-Type')||'').includes('application/json'))throw Error('同步接口未部署');const d=await r.json();if(!r.ok||!d.ok){const e=Error(r.status===409?'云端有新版本':r.status===413?'同步数据超过 4 MB，请导出备份':cloudMessages[d.error]||'同步暂不可用');e.status=r.status;throw e;}return d;
 }finally{clearTimeout(timer);}
}
function syncCore(d){const {activityLog,...rest}=d;return rest;}
function syncUnionActivity(a,b){return [...new Map([...b,...a].map(x=>[x.id,x])).values()];}
function syncInitial(local,remote,choice=''){
 // No common baseline: keep independently created records, never blindly replace the whole library.
 // Untouched seed records missing from the cloud are not resurrected. Shared divergent records require a choice.
 let seed=null;try{seed=syncProject(readInitialDemo().data);}catch{}
 const semantic=v=>{if(!v)return v;const {createdAt,updatedAt,...rest}=v;return rest;};
 const same=(a,b)=>syncEqual(semantic(a),semantic(b));const conflicts=[],data={};
 for(const field of SYNC_ARRAYS){const b=new Map((seed?.[field]||[]).map(x=>[x.id,x])),l=new Map(local[field].map(x=>[x.id,x])),r=new Map(remote[field].map(x=>[x.id,x]));data[field]=[];for(const id of new Set([...r.keys(),...l.keys()])){const x=l.get(id),y=r.get(id),z=b.get(id);let v;
  if(!x)v=y;else if(!y){if(!z)v=x;else if(!same(x,z)){conflicts.push({field,id,title:x.title||x.name||id});v=choice==='local'?x:undefined;}}
  else if(same(x,y))v=y;else if(z&&same(x,z))v=y;else if(z&&same(y,z))v=x;else{conflicts.push({field,id,title:x.title||x.name||y.title||y.name||id});v=choice==='local'?x:y;}
  if(v!==undefined)data[field].push(v);
 }}
 data.dailyMinutes={...remote.dailyMinutes};for(const [k,v] of Object.entries(local.dailyMinutes))Object.defineProperty(data.dailyMinutes,k,{value:Math.max(v,data.dailyMinutes[k]||0),enumerable:true,writable:true,configurable:true});
 return {data,conflicts};
}
function syncShowConflict(conflict,force){
 syncConflict=conflict;syncStatus('有不同版本，待确认');$('syncResolve').hidden=false;
 if(!force&&syncDeferred===conflict.key)return;
 if(!syncSafe())return;
 $('syncConflictTitle').textContent=conflict.initial?'首次同步':'有不同的修改';
 $('syncConflictText').textContent='两边独有的任务和记录会保留。以下内容有不同版本，只需选择这些项目以哪边为准；原始数据会自动留档。';
 $('syncConflictItems').replaceChildren();for(const c of conflict.conflicts.slice(0,6)){const li=document.createElement('li');li.textContent=c.title;$('syncConflictItems').append(li);}if(conflict.conflicts.length>6){const li=document.createElement('li');li.textContent=`另有 ${conflict.conflicts.length-6} 项`;$('syncConflictItems').append(li);}
 $('syncConflictModal').classList.add('show');
}
function syncCloseConflict(){if(syncConflict)syncDeferred=syncConflict.key;$('syncConflictModal').classList.remove('show');}
function syncCheckUnchanged(raw,local,token){return cloudToken===token&&syncSafe()&&!databaseReadError&&!storagePersistFailed&&!syncOtherTab&&syncRaw()===syncLastRaw&&syncEqual(syncProject(db),local);}
async function syncRun(force=false,choice='',expected=null){
 if(!cloudToken||!syncReady){if(force)toast('请先连接云端');return;}
 if(syncBusy){if(force){syncManualQueued=true;syncResult('正在同步，已安排再检查一次。');toast('正在同步，已安排再次检查');syncRender();}return;}
 if(databaseReadError||storagePersistFailed||syncOtherTab){syncStatus('本机数据需保护，暂停同步');if(force){syncResult(syncStateText);toast(syncStateText);}return;}
 const blocked=syncBlock();if(blocked){if(force){syncManualQueued=true;syncResult(blocked+'，结束后自动同步。');toast(blocked+'，稍后自动同步');}if(force||syncPending||syncManualQueued){syncStatus(blocked+' · 待同步');if(!document.hidden)syncSchedule(1500);}return;}
 force=force||syncManualQueued;syncManualQueued=false;syncBusy=true;syncStatus('正在同步…');if(force)syncResult('正在检查本机和云端…');const token=cloudToken;let retry=false;
 try{
  if(!syncCanSave()){if(force)toast(syncStateText);return;}
  const raw=syncRaw(),local=syncProject(db),base=await syncStore('base');syncBase=base||null;
  const head=await syncApi('head',{params:{known:base?.revision??-1},token});syncHead=head;syncDevices=head.devices||[];syncRender();
  if(!syncCheckUnchanged(raw,local,token)){retry=true;return;}
  if(head.revision===0&&base?.revision){syncStatus('云端存储为空，暂停同步');if(force)toast(syncStateText);return;}
  if(base?.revision&&head.revision<base.revision){syncStatus('云端版本异常，暂停同步');if(force)toast(syncStateText);return;}
  const remote=head.revision===0?null:syncValidate(head.data??base?.data);
  if(expected&&(head.revision!==expected.revision||!syncEqual(syncCore(local),syncCore(expected.local)))){choice='';expected=null;}
  let merged;if(!remote)merged={data:local,conflicts:[]};else if(!base?.revision)merged=syncInitial(local,remote,choice);else merged=syncMerge(base.data,local,remote,choice);
  if(merged.conflicts.length&&!choice){syncShowConflict({key:String(head.revision)+':'+(base?.revision||0),revision:head.revision,local,remote,initial:!base?.revision,conflicts:merged.conflicts},force);syncResult('有不同版本，请确认后继续。');return;}
  const next=syncValidate(merged.data),changedLocal=!syncEqual(local,next),changedCloud=!remote||!syncEqual(remote,next);
  if(changedLocal&&db.activeTimer){syncStatus('计时中 · 待接收');syncResult('计时结束后自动接收云端修改，本机数据仍保留。');if(force)toast(syncResultText);syncPending=true;syncSchedule(3000);return;}
  const uploaded=changedCloud?syncDescribe(syncDiff(remote,next)):'',downloaded=changedLocal?syncDescribe(syncDiff(local,next)):'';
  if(choice&&remote){const copies={local:syncBackup(local),remote:syncBackup(remote),savedAt:now()};await syncStore('conflictCopy',copies);$('syncProtection').hidden=false;$('syncProtectionRemote').hidden=false;$('syncRecovery').hidden=false;await cloudApi('upload',{method:'POST',body:JSON.stringify(copies.local),token});await cloudApi('upload',{method:'POST',body:JSON.stringify(copies.remote),token});}
  if(changedLocal){await syncStore('previous',{raw:syncRaw(),backup:syncBackup(local),savedAt:now()});$('syncPrevious').hidden=false;$('syncRecovery').hidden=false;}
  if(!syncCheckUnchanged(raw,local,token)){retry=true;return;}
  let revision=head.revision,savedAt=head.savedAt;
  if(changedCloud){const body=JSON.stringify({base:head.revision,data:next,device:syncDevice()});if(new Blob([body]).size>4*1024*1024)throw Error('同步数据超过 4 MB，请导出备份');const result=await syncApi('write',{method:'POST',body,token});revision=result.revision;savedAt=result.savedAt;syncHead={...head,...result};}
  if(!syncCheckUnchanged(raw,local,token)){if(changedCloud&&!changedLocal&&cloudToken===token){syncBase={revision,data:next,savedAt};await syncStore('base',syncBase);}retry=true;return;}
  if(changedLocal){const nextDb=normalizeDb({...db,...clone(next)});syncApplying=true;try{if(!storageSet(DB_KEY,JSON.stringify(nextDb)))throw Error('本机存储空间不足，原数据未替换');db=nextDb;manualTaskId=null;selectedIds.clear();selectedGroupId='all';resetTrail(db.lastTaskId);renderLibraryCategory();if(currentScreen==='home')ensureCurrentCandidate();renderAll();if(currentScreen==='me'&&!$('activityRows').closest('[hidden]'))window.todayWhatActivityOpened?.();}finally{syncApplying=false;}}
  syncBase={revision,data:next,savedAt};await syncStore('base',syncBase);
  if(cloudToken!==token)return;
  if(!syncEqual(syncProject(db),next)){retry=true;return;}
  // Acknowledge only after the revision is durably present on this device. Older clients still work without ack.
  const own=syncDevices.find(x=>x.id===syncDeviceId);if(!own||own.revision!==revision||own.name!==syncDeviceName||Date.now()-Date.parse(own.at)>300000){try{const ack=await syncApi('ack',{method:'POST',body:JSON.stringify({device:syncDevice(),revision}),token});syncDevices=ack.devices||[];}catch(e){if(e.status===409){retry=true;return;}if(e.status!==404)throw e;}}
  if(cloudToken!==token)return;if(!syncEqual(syncProject(db),next)){retry=true;return;}
  syncPending=false;syncConflict=null;syncDeferred='';$('syncResolve').hidden=true;syncLastCheck=now();syncStatus('已同步');
  const detail=[uploaded?'已上传：'+uploaded:'',downloaded?'已接收：'+downloaded:''].filter(Boolean).join('；');if(detail||force||!syncResultText)syncResult(detail||'已检查，本机和云端一致，没有新变化。',force);if(force)toast(detail||'已同步，没有新变化');
 }catch(e){if(e.status===409){retry=true;syncStatus('云端有新变化 · 正在重试');}else if(e.status===401){syncStatus('密钥已失效，请重新连接');}else if(e.name==='AbortError'||e instanceof TypeError){syncStatus('等待网络 · 本机已保存');}else syncStatus(e.message||'同步暂不可用');syncResult(syncStateText);if(force&&!retry)toast(syncStateText);}
 finally{syncBusy=false;if(retry){syncPending=true;if(force)syncManualQueued=true;syncStatus('有新变化 · 等待同步');}syncRender();if(retry||syncManualQueued)syncSchedule(800);}
}
$('syncNow').onclick=syncManual;$('syncBarNow').onclick=syncManual;$('syncResolve').onclick=()=>syncRun(true);
$('syncBarDetails').onclick=()=>{showScreen('me');showMePage('cloud');};
$('syncRename').onclick=()=>{const name=window.prompt('给这台设备起个名字',syncDeviceName)?.trim();if(!name)return;syncDeviceName=name.slice(0,48);try{localStorage.setItem(SYNC_DEVICE_KEY,syncDeviceName);}catch{}syncRender();syncSchedule(100);};
$('syncLater').onclick=syncCloseConflict;
for(const choice of ['local','remote'])$('syncChoose'+(choice==='local'?'Local':'Remote')).onclick=()=>{const c=syncConflict;syncCloseConflict();syncRun(true,choice,c);};
for(const [id,side] of [['syncProtection','local'],['syncProtectionRemote','remote']])$(id).onclick=async()=>{try{const copy=await syncStore('conflictCopy');if(copy)downloadJson(copy[side],'干点啥_冲突保护_'+side+'_'+dayKey()+'.json');}catch(e){syncStatus(e.message);}};
$('syncPrevious').onclick=async()=>{try{const copy=await syncStore('previous');if(copy)downloadJson(copy.backup,'干点啥_同步前本机备份_'+dayKey()+'.json');}catch(e){syncStatus(e.message);}};
$('syncHistoryBtn').onclick=async()=>{const host=$('syncHistoryList'),btn=$('syncHistoryBtn');if(!host.hidden){host.hidden=true;btn.setAttribute('aria-expanded','false');return;}host.hidden=false;btn.setAttribute('aria-expanded','true');host.textContent='正在读取…';try{const result=await syncApi('history');host.replaceChildren();for(const item of result.history){const row=document.createElement('button');row.className='settings-row action-row';row.type='button';const text=document.createElement('span');text.textContent=new Date(item.savedAt).toLocaleString('zh-CN',{hour12:false})+' · '+(item.device?.name||'旧版本设备')+' · '+item.tasks+'条任务';const icon=document.createElement('span');icon.className='action-icon';icon.textContent='↓';row.append(text,icon);row.onclick=async()=>{try{const r=await syncApi('read',{params:{revision:item.revision}});downloadJson(syncBackup(syncValidate(r.data)),'干点啥_同步历史_'+r.revision+'.json');toast('已发起下载');}catch(e){toast(e.message);}};host.append(row);}if(!result.history.length)host.textContent='暂无历史版本';}catch(e){host.textContent=e.message;}};
window.todayWhatCloudChanged=()=>{syncStatus(cloudToken?'等待同步':'未连接');$('syncResolve').hidden=true;syncConflict=null;syncDeferred='';syncHead=null;syncDevices=[];syncLastCheck=null;syncResult('');syncManualQueued=false;if(cloudToken)syncSchedule(100);};
window.todayWhatCloudOpened=()=>{syncRender();$('syncResolve').hidden=!syncConflict;Promise.all([syncStore('conflictCopy'),syncStore('previous')]).then(([v,p])=>{$('syncProtection').hidden=!v;$('syncProtectionRemote').hidden=!v;$('syncPrevious').hidden=!p;$('syncRecovery').hidden=!v&&!p;}).catch(()=>{});syncSchedule(200);};
window.todayWhatSyncScreen=()=>{syncRender();if(syncPending||syncManualQueued)syncSchedule(200);};
window.todayWhatCloudIdle=()=>{if(syncPending||syncManualQueued)syncSchedule(100);};
for(const btn of document.querySelectorAll('[data-ai-import]'))btn.onclick=()=>openImport();$('importCopyPrompt').onclick=copyPrompt;
syncReady=true;syncStatus(cloudToken?'等待同步':'未连接');if(cloudToken)syncSchedule(500);
window.addEventListener('online',()=>syncSchedule(100));window.addEventListener('pageshow',()=>syncSchedule(300));document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncSchedule(300);});document.addEventListener('focusout',()=>{if(syncPending||syncManualQueued)syncSchedule(300);});setInterval(()=>{if(cloudToken&&!document.hidden)syncRun();},15000);setInterval(()=>{if(cloudToken&&!document.hidden)syncRender();},1000);
