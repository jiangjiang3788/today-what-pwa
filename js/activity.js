// Personal activity journal. Only events observable within this app are recorded.
const ACT_DEVICE='today_what_activity_device_v1',ACT_PAUSE='today_what_activity_paused_v1';
let activityDevice=storageGet(ACT_DEVICE)||uid('device');try{localStorage.setItem(ACT_DEVICE,activityDevice);}catch{}
const activityDeviceName=/Android/i.test(navigator.userAgent)?'安卓':/iPhone|iPad|iPod/i.test(navigator.userAgent)||(/Macintosh/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1)?'苹果手机/平板':'电脑';
let activityEnabled=storageGet(ACT_PAUSE)!=='1',activitySession=null,activityCard=null,activitySearch=null,activityQueryTimer=null,activityLastQuery='',activityLimit=60;
function activityAllowed(){return activityEnabled&&!databaseReadError&&!storagePersistFailed&&!syncOtherTab;}
function activityMode(){return db.filters.easy?'轻松':({familiar:'熟悉',fresh:'新鲜',explore:'探索'})[db.filters.experience]||'新鲜';}
function activityNew(type,fields={}){return {id:uid('activity'),type,at:now(),deviceId:activityDevice,device:activityDeviceName,mode:activityMode(),...fields};}
function activityAdd(type,fields={}){if(!activityAllowed())return null;const event=activityNew(type,fields);db.activityLog.push(event);if(!save()){db.activityLog.pop();return null;}return event;}
function activityUpdate(id,fields){if(!activityAllowed())return;const event=db.activityLog.find(x=>x.id===id);if(event){Object.assign(event,fields);save();}}
function activityElapsed(start,end=Date.now()){return Math.max(0,end-start);}
function activityFinishCard(){if(!activityCard)return;const c=activityCard;activityCard=null;const durationMs=activityElapsed(c.start);if(durationMs>=1000)activityAdd('card',{at:new Date(c.start).toISOString(),endedAt:now(),durationMs,title:c.title,taskId:c.id,mode:c.mode});}
function activityObserve(){if(!activityAllowed()||document.hidden)return;const t=currentScreen==='home'&&db.homeView==='card'&&!document.querySelector('.modal-backdrop.show')?currentTask():null;
 if(activityCard&&activityCard.id===t?.id)return;activityFinishCard();if(t)activityCard={id:t.id,title:t.title,start:Date.now(),mode:activityMode()};}
window.todayWhatObserve=()=>queueMicrotask(activityObserve);
window.todayWhatActivity=(type,title,id)=>activityAdd(type,{title,taskId:id});
function activityStartSession(){if(activityAllowed()&&!document.hidden&&!activitySession)activitySession={start:Date.now(),mode:activityMode()};}
function activityEndSession(){if(!activitySession)return;const s=activitySession;activitySession=null;const durationMs=activityElapsed(s.start);if(durationMs>=1000)activityAdd('session',{at:new Date(s.start).toISOString(),endedAt:now(),durationMs,mode:s.mode});}
function activityPending(){return activitySearch&&db.activityLog.find(x=>x.id===activitySearch);}
window.todayWhatSearch=(platform,query,originId,web)=>{
 if(!activityAllowed())return;
 // Record the attempted handoff synchronously, before opening the external app.
 const t=originId?.startsWith('query-')?findHomeEntry(originId.slice(6)):originId==='taskModalQuery'?findTask(window.todayWhatSearchTaskId):null;
 const e=activityAdd('search',{platform:PLATFORMS[platform]?.name||platform,query:String(query).slice(0,1000),title:t?.title||'',taskId:t?.id||null,via:web?'网页':'App',leftAt:null,returnedAt:null,durationMs:null});
 activitySearch=e?.id||null;
};
function activityHide(){
 const e=activityPending();if(e&&!e.leftAt&&!e.returnedAt&&Date.now()-Date.parse(e.at)<30000)activityUpdate(e.id,{leftAt:now()});
 activityFinishCard();activityEndSession();
}
function activityReturn(){if(document.hidden)return;
 // Recover a pending handoff after OS suspension/restart, but only on this device.
 let e=activityPending();if(!e){e=[...db.activityLog].reverse().find(x=>['search','resource'].includes(x.type)&&x.deviceId===activityDevice&&x.leftAt&&!x.returnedAt);}
 if(e?.leftAt&&!e.returnedAt){const durationMs=activityElapsed(Date.parse(e.leftAt));if(Number.isFinite(durationMs))activityUpdate(e.id,{returnedAt:now(),durationMs});}
 activitySearch=null;activityStartSession();activityObserve();
}
window.todayWhatTimer=(taskId,startedAt,endedAt)=>{if(!activityAllowed())return;const t=findTask(taskId);db.activityLog.push(activityNew('timer',{at:new Date(startedAt).toISOString(),endedAt:new Date(endedAt).toISOString(),durationMs:Math.max(0,endedAt-startedAt),taskId,title:t?.title||'任务计时'}));};
// Debounce internal search; never collect each keystroke or other form input.
function activityLocalQuery(el){clearTimeout(activityQueryTimer);const query=el.value.trim();if(!query){activityLastQuery='';return;}const key=el.id+':'+query;if(key===activityLastQuery)return;activityLastQuery=key;activityAdd('library-search',{query:query.slice(0,1000),title:'任务库查找'});}
for(const id of ['taskSearch','exploreLocalFilter']){const el=$(id);el.addEventListener('input',()=>{clearTimeout(activityQueryTimer);activityQueryTimer=setTimeout(()=>activityLocalQuery(el),1200);});el.addEventListener('blur',()=>activityLocalQuery(el));}
document.addEventListener('click',e=>{
 const fallback=e.target.closest('[data-activity-search]');if(fallback){window.todayWhatSearch(fallback.dataset.activitySearch,fallback.dataset.activityQuery,'',true);return;}
 const a=e.target.closest('a[href]');if(a&&a.target==='_blank'&&a.closest('.task-card,.task-item,.compact-item,#v5ModalBody')){let address='';try{const u=new URL(a.href);if(!['http:','https:'].includes(u.protocol))return;address=u.origin+u.pathname;}catch{return;}const event=activityAdd('resource',{title:(a.textContent||a.querySelector('img')?.alt||'打开资料').trim().slice(0,300),url:address.slice(0,1000),leftAt:null,returnedAt:null,durationMs:null});activitySearch=event?.id||null;}
 const b=e.target.closest('[data-start],[data-task-search],[data-task-select],[data-item-search],[data-experience-item]');if(b){const id=b.dataset.start||b.dataset.taskSearch||b.dataset.taskSelect||b.dataset.itemSearch||b.dataset.experienceItem;const t=findTask(id)||db.items.find(x=>x.id===id);if(t)activityAdd('open',{title:t.title||t.name,taskId:id});}
 queueMicrotask(activityObserve);
},true);
const playingVideos=new Map();
function activityVideoStop(v){const started=playingVideos.get(v);if(!started)return;playingVideos.delete(v);const durationMs=activityElapsed(started);if(durationMs>=1000)activityAdd('video',{at:new Date(started).toISOString(),endedAt:now(),durationMs,title:v.closest('.task-card')?currentTask()?.title||'视频':'视频'});}
document.addEventListener('playing',e=>{if(e.target.tagName==='VIDEO'&&!document.hidden&&!playingVideos.has(e.target))playingVideos.set(e.target,Date.now());},true);
for(const name of ['pause','ended','waiting','seeking','emptied'])document.addEventListener(name,e=>{if(e.target.tagName==='VIDEO')activityVideoStop(e.target);},true);
document.addEventListener('visibilitychange',()=>{if(document.hidden){for(const v of playingVideos.keys())activityVideoStop(v);activityHide();}else{activityReturn();for(const v of document.querySelectorAll('video'))if(!v.paused&&!v.ended&&v.readyState>=3)playingVideos.set(v,Date.now());}});window.addEventListener('pagehide',activityHide);window.addEventListener('pageshow',activityReturn);
function activityDuration(ms){if(!Number.isFinite(ms))return '';const s=Math.floor(ms/1000);return s<60?s+'秒':s<3600?Math.floor(s/60)+'分'+(s%60?String(s%60)+'秒':''):Math.floor(s/3600)+'小时'+Math.floor(s%3600/60)+'分';}
function activityRender(){
 $('activityToggle').checked=activityEnabled;const host=$('activityRows');host.replaceChildren();const rows=[...db.activityLog,...db.records.map(x=>({type:'complete',title:x.title||x.snapshot?.title,at:x.at})),...db.itemExperiences.map(x=>({type:'experience',title:x.itemName||'对象体验',at:x.at})),...db.taskSignals.filter(x=>['opinion','not_done'].includes(x.type)).map(x=>({type:x.type,title:x.snapshot?.title,at:x.at}))].sort((a,b)=>String(b.at).localeCompare(String(a.at)));
 for(const x of rows.slice(0,activityLimit)){
  const row=document.createElement('div');row.className='activity-row';const main=document.createElement('div');main.className='activity-main';const sub=document.createElement('div');sub.className='activity-meta';
  const labels={search:'搜索',card:'刷卡展示',open:'打开',timer:'任务计时',session:'应用前台',resource:'打开资料',video:'应用内视频播放',complete:'完成',experience:'对象体验',opinion:'记想法',not_done:'未执行',create:'新增任务',edit:'编辑任务',object:'收录对象',object_edit:'编辑对象','library-search':'库内查找'};
  main.textContent=x.type==='search'?`${x.query} · ${x.platform}`:x.type==='library-search'?`查找 · ${x.query}`:x.title||labels[x.type]||'操作记录';
  const time=new Date(x.at).toLocaleString('zh-CN',{hour12:false});const parts=[time,x.device,x.mode,labels[x.type]];
  if(['search','resource'].includes(x.type)){if(x.returnedAt)parts.push('返回 '+new Date(x.returnedAt).toLocaleString('zh-CN',{hour12:false}),'离开 '+activityDuration(x.durationMs));else if(x.leftAt)parts.push('已离开 · 返回未记录');else parts.push('已发起 · 未检测到离开');}else if(Number.isFinite(x.durationMs))parts.push(activityDuration(x.durationMs));
  sub.textContent=parts.filter(Boolean).join(' · ');row.append(main,sub);host.append(row);
 }
 if(!rows.length)host.textContent='还没有体验记录。';$('activityMore').hidden=rows.length<=activityLimit;
}
$('activityMore').onclick=()=>{activityLimit+=60;activityRender();};
$('activityToggle').onchange=e=>{if(!e.target.checked){activityFinishCard();activityEndSession();}activityEnabled=e.target.checked;try{localStorage.setItem(ACT_PAUSE,activityEnabled?'0':'1');}catch{}if(activityEnabled){activityStartSession();activityObserve();}activityRender();};
$('activityExport').onclick=()=>downloadJson({format:'today-what-activity-v1',exportedAt:now(),records:db.activityLog,completions:db.records,objectExperiences:db.itemExperiences,taskSignals:db.taskSignals},'干点啥_体验记录_'+dayKey()+'.json');
window.todayWhatActivityOpened=()=>{activityLimit=60;activityRender();};
activityReturn();
