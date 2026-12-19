// Manual cloud backup, isolated from app launch, recommendations and the V5 DB schema.
const CLOUD_KEY='today_what_cloud_token_v1';
let cloudToken='',cloudBusy=false,cloudBackups=[],cloudCursor='',cloudSelected=null;
const cloudEl=id=>document.getElementById(id);
const cloudMessages={not_configured:'云端尚未配置，请先在 Cloudflare 绑定存储和密钥。',unauthorized:'密钥不正确或已更换，请重新连接。',too_large:'备份超过 8 MB，请先导出本地 JSON。',invalid_backup:'备份格式校验未通过，本地数据未修改。',not_found:'暂时未读取到这份备份，请稍后重试（云端传播可能需要约一分钟）。',storage_unavailable:'云端存储暂不可用，请稍后重试。',cross_origin:'请从原应用网址连接。'};
function cloudStatus(s){cloudEl('cloudStatus').textContent=s;}
function cloudRender(){
 cloudEl('cloudConnect').hidden=!!cloudToken;cloudEl('cloudActions').hidden=!cloudToken;const feedback=cloudEl(cloudToken?'cloudBackupFeedback':'cloudConnectFeedback');if(cloudEl('cloudStatus').parentElement!==feedback)feedback.append(cloudEl('cloudStatus'));
 cloudEl('cloudEntryStatus').textContent=cloudToken?(typeof syncStateText==='undefined'?'已保存密钥':syncStateText):'未连接';
 for(const el of cloudEl('cloudPage').querySelectorAll('button:not([data-me-open]):not(#syncNow):not(#syncResolve):not(#syncHistoryBtn)'))el.disabled=cloudBusy;
 cloudEl('cloudList').replaceChildren();
 for(const b of cloudBackups){const btn=document.createElement('button');btn.className='settings-row';btn.type='button';btn.disabled=cloudBusy;const title=document.createElement('span');title.textContent=new Date(b.savedAt).toLocaleString('zh-CN',{hour12:false});const sub=document.createElement('span');sub.className='setting-value';sub.textContent=`${b.tasks} 条任务 · ${Math.max(1,Math.round(b.bytes/1024))} KB`;const arrow=document.createElement('span');arrow.className='setting-chevron';arrow.textContent='›';btn.append(title,sub,arrow);btn.onclick=()=>cloudPreview(b.id);cloudEl('cloudList').append(btn);}
 cloudEl('cloudHistory').hidden=!cloudToken||!cloudBackups.length;
 cloudEl('cloudMore').hidden=!cloudCursor||!cloudToken;
}
async function cloudApi(action,{token=cloudToken,method='GET',body,params={}}={}){
 const query=new URLSearchParams(params).toString(),url='./api/cloud-backup/'+action+(query?'?'+query:'');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{const res=await fetch(url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body,cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
  if(!(res.headers.get('Content-Type')||'').includes('application/json'))throw Error('云端接口未部署，请使用 Workers 完整工程发布。');
  const data=await res.json();if(!res.ok||!data.ok){const e=Error(cloudMessages[data.error]||'云端请求失败，请稍后重试。');e.status=res.status;throw e;}return data;
 }catch(e){if(e.name==='AbortError'||e instanceof TypeError)throw Error('网络连接失败或超时，本地数据未修改。');throw e;}finally{clearTimeout(timer);}
}
function cloudMerge(list){const map=new Map([...cloudBackups,...list].map(b=>[b.id,b]));cloudBackups=[...map.values()].sort((a,b)=>a.id.localeCompare(b.id));}
async function cloudRun(fn){if(cloudBusy)return;cloudBusy=true;cloudRender();try{await fn();}catch(e){if(e.status===401){cloudToken='';cloudBackups=[];cloudCursor='';cloudSelected=null;cloudEl('cloudPreview').hidden=true;try{localStorage.removeItem(CLOUD_KEY);}catch{}}if(e.status===401)window.todayWhatCloudChanged?.();cloudStatus(e.message||'操作失败，本地数据未修改。');}finally{cloudBusy=false;cloudRender();window.todayWhatCloudIdle?.();}}
async function cloudRefresh(more=false){await cloudRun(async()=>{cloudEl('cloudRefresh').hidden=true;cloudStatus('正在读取备份…');try{const result=await cloudApi('list',{params:more?{cursor:cloudCursor}:{}});cloudMerge(result.backups);cloudCursor=result.cursor||'';cloudStatus(cloudBackups.length?'':'暂无历史备份。');}catch(e){cloudEl('cloudRefresh').hidden=false;throw e;}});}
function cloudOnOpen(){if(cloudBusy)return;cloudRender();cloudCheckSafety();if(cloudToken){if(cloudEl('cloudBackupDetails').open)cloudRefresh();}else cloudStatus('首次连接需要输入同步密钥。');}
function cloudSnapshot(){if(databaseReadError)throw Error('原本地数据读取失败，请先导出原始 JSON。');const data=clone(db);data.activeTimer=null;const obj={format:'today-what-db-v5',version:5,exportedAt:now(),data};parseImport(obj);return obj;}
function cloudUpload(){return cloudRun(async()=>{const body=JSON.stringify(cloudSnapshot());if(new Blob([body]).size>8*1024*1024)throw Error(cloudMessages.too_large);cloudStatus('正在上传本地数据…');const result=await cloudApi('upload',{method:'POST',body});cloudMerge([result.backup]);cloudStatus('备份成功 · '+new Date(result.backup.savedAt).toLocaleString('zh-CN',{hour12:false}));toast('已保留一份历史备份');});}
function cloudPreview(id){return cloudRun(async()=>{cloudSelected=null;cloudEl('cloudPreview').hidden=true;cloudStatus('正在读取备份…');const result=await cloudApi('read',{params:{id}});const parsed=parseImport(result.backup);if(parsed.kind!=='backup')throw Error(cloudMessages.invalid_backup);cloudSelected={...result,parsed};const d=parsed.data;cloudEl('cloudPreviewText').textContent=`${new Date(result.meta.savedAt).toLocaleString('zh-CN',{hour12:false})} · ${d.tasks.length} 条任务、${d.items.length} 个对象、${d.records.length} 条执行记录。恢复会替换本机当前数据库，并可能同步到其他设备。`;cloudEl('cloudPreview').hidden=false;cloudEl('cloudPreview').scrollIntoView({block:'nearest'});cloudStatus('备份已读取，尚未修改本机。');});}
// Keep the exact pre-restore local database in IndexedDB, outside localStorage quota.
function cloudSafetyDb(){return new Promise((resolve,reject)=>{const req=indexedDB.open('todaywhat-cloud-safety-v1',1);req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(Error('无法建立本机恢复保护，请先导出 JSON。'));req.onblocked=()=>reject(Error('本机恢复保护被占用，请关闭其他应用窗口。'));});}
async function cloudSafety(mode,value){const idb=await cloudSafetyDb();try{return await new Promise((resolve,reject)=>{const tx=idb.transaction('snapshots',mode),store=tx.objectStore('snapshots');const req=mode==='readwrite'?store.put(value,'previous'):store.get('previous');tx.oncomplete=()=>resolve(req.result);tx.onerror=tx.onabort=()=>reject(Error('本机恢复保护失败，未替换数据。'));});}finally{idb.close();}}
async function cloudCheckSafety(){try{cloudEl('cloudSafetyExport').hidden=!(await cloudSafety('readonly'));}catch{cloudEl('cloudSafetyExport').hidden=true;}}
function cloudRestore(){if(!cloudSelected||cloudBusy)return;if(db.activeTimer)return cloudStatus('请先结束正在运行的计时，再恢复备份。');const selected=cloudSelected;confirmBox('恢复云端备份','将替换本机数据库，恢复结果可能同步到其他设备。恢复前自动保存一份本机数据；历史备份不会被覆盖。确认恢复？',()=>cloudRun(async()=>{
 if(db.activeTimer||storagePersistFailed||databaseReadError)throw Error('请先结束计时或导出本机数据，确认本地存储正常后再恢复。');
 const raw=localStorage.getItem(DB_KEY),before=JSON.stringify(db);if(raw===null)throw Error('本机数据尚未保存，请先导出备份。');
 const next=clone(selected.parsed.data);next.activeTimer=null;const serialized=JSON.stringify(next);
 await cloudSafety('readwrite',{raw,backup:cloudSnapshot(),savedAt:now()});
 cloudEl('cloudSafetyExport').hidden=false;
 if(localStorage.getItem(DB_KEY)!==raw||JSON.stringify(db)!==before)throw Error('恢复期间本机数据发生变化，请重新确认。');
 if(!storageSet(DB_KEY,serialized))throw Error('本机存储失败，原数据未替换。');
 // Reuse the existing import reset sequence without a network reload.
 checkpoint('恢复云端备份');db=next;manualTaskId=null;selectedIds.clear();selectedGroupId='all';resetTrail(db.lastTaskId);renderLibraryCategory();renderAll();cloudSelected=null;cloudEl('cloudPreview').hidden=true;cloudStatus('恢复成功，本机数据已更新。');
 }));}
try{cloudToken=localStorage.getItem(CLOUD_KEY)||'';}catch{}
cloudEl('cloudConnectForm').addEventListener('submit',e=>{e.preventDefault();cloudRun(async()=>{const token=cloudEl('cloudSecret').value.trim();if(token.length<24||token.length>256)throw Error('请输入至少 24 位的备份密钥。');cloudStatus('正在连接…');const result=await cloudApi('list',{token});await syncApi('head',{token});cloudToken=token;cloudEl('cloudSecret').value='';cloudBackups=[];cloudMerge(result.backups);cloudCursor=result.cursor||'';try{localStorage.setItem(CLOUD_KEY,token);}catch{cloudStatus('已连接，但此设备无法记住密钥。');return;}cloudStatus(cloudBackups.length?'':'暂无历史备份。');window.todayWhatCloudChanged?.();});});
cloudEl('cloudBackupDetails').addEventListener('toggle',()=>{if(cloudToken&&cloudEl('cloudBackupDetails').open)cloudRefresh();});cloudEl('cloudUpload').onclick=cloudUpload;cloudEl('cloudRefresh').onclick=()=>cloudRefresh();cloudEl('cloudMore').onclick=()=>cloudRefresh(true);
cloudEl('cloudDisconnect').onclick=()=>{if(cloudBusy)return;confirmBox('断开云端连接','仅断开本机，云端和本机数据都会保留。重新连接时需要密钥。',()=>{cloudToken='';cloudBackups=[];cloudCursor='';cloudSelected=null;cloudEl('cloudPreview').hidden=true;try{localStorage.removeItem(CLOUD_KEY);}catch{}cloudStatus('已断开连接，云端备份仍保留。');window.todayWhatCloudChanged?.();cloudRender();});};
cloudEl('cloudPreviewClose').onclick=()=>{cloudSelected=null;cloudEl('cloudPreview').hidden=true;};
cloudEl('cloudRestore').onclick=cloudRestore;
cloudEl('cloudDownload').onclick=()=>{if(cloudSelected)downloadJson(cloudSelected.backup,'干点啥_云端备份_'+dayKey()+'.json');};
cloudEl('cloudSafetyExport').onclick=()=>cloudRun(async()=>{const saved=await cloudSafety('readonly');if(!saved)throw Error('暂无恢复前备份。');downloadJson(saved.backup,'干点啥_恢复前本地备份_'+dayKey()+'.json');cloudStatus('已发起恢复前备份下载。');});
cloudRender();
