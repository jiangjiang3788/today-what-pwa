// Same-origin, manual, immutable backups. No personal data in static assets.
const PREFIX = 'backup:v1:';
const MAX_BYTES = 8 * 1024 * 1024;
const ARRAYS = ['tasks','categories','items','groups','records','taskSignals','contextPresets','contextUsage','deletionLog','itemExperiences','activityLog'];
const validId = id => typeof id === 'string' && /^backup:v1:\d{13}:[0-9a-f-]{36}$/.test(id);
const json = (body,status=200) => new Response(JSON.stringify(body), {status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const fail = (status,error) => json({ok:false,error},status);
async function matches(a,b){
 const [x,y]=await Promise.all([a,b].map(s=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
 const p=new Uint8Array(x),q=new Uint8Array(y);let diff=0;for(let i=0;i<p.length;i++)diff|=p[i]^q[i];return diff===0;
}
function validBackup(v){
 if(!v||v.format!=='today-what-db-v5'||v.version!==5||!v.data||typeof v.data!=='object'||Array.isArray(v.data))return false;
 const d=v.data;
 for(const k of ARRAYS){if(d[k]==null&&!['tasks','categories','items'].includes(k))continue;if(!Array.isArray(d[k]))return false;const ids=new Set();for(const item of d[k]){if(!item||typeof item.id!=='string'||!item.id.trim()||ids.has(item.id))return false;ids.add(item.id);}}
 return d.tasks.every(t=>typeof t.title==='string'&&t.title.trim())&&d.categories.every(c=>typeof c.name==='string'&&c.name.trim())&&d.items.every(i=>typeof i.name==='string'&&i.name.trim());
}
async function readLimited(request){
 if(Number(request.headers.get('Content-Length')||0)>MAX_BYTES)throw new RangeError('too large');
 if(!request.body)throw new SyntaxError('missing body');
 const reader=request.body.getReader();const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw new RangeError('too large');}chunks.push(value);}}finally{reader.releaseLock();}
 const all=new Uint8Array(size);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.byteLength;}return {text:new TextDecoder('utf-8',{fatal:true}).decode(all),size};
}
export default {async fetch(request,env){
 const url=new URL(request.url),base='/api/cloud-backup/',sync=url.pathname.startsWith('/api/sync/');
 if(!sync&&!url.pathname.startsWith(base))return env.ASSETS.fetch(request);
 if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return fail(403,'cross_origin');
 if(!(sync?env.SYNC_STORE:env.BACKUP_KV)||typeof env.BACKUP_SECRET!=='string'||env.BACKUP_SECRET.length<24||env.BACKUP_SECRET.length>256)return fail(503,'not_configured');
 const auth=request.headers.get('Authorization')||'';
 if(!auth.startsWith('Bearer ')||auth.length>263||!await matches(auth.slice(7),env.BACKUP_SECRET))return fail(401,'unauthorized');
 if(sync){try{return await env.SYNC_STORE.get(env.SYNC_STORE.idFromName('personal-v1')).fetch(request);}catch{return fail(503,'storage_unavailable');}}
 const action=url.pathname.slice(base.length);
 try{
  if(action==='list'&&request.method==='GET'){
   const cursor=url.searchParams.get('cursor');if(cursor&&cursor.length>4096)return fail(400,'bad_cursor');
   const result=await env.BACKUP_KV.list({prefix:PREFIX,limit:20,...(cursor?{cursor}:{})});
   const backups=result.keys.filter(k=>validId(k.name)&&k.metadata?.savedAt).map(k=>({id:k.name,...k.metadata}));
   return json({ok:true,backups,cursor:result.list_complete?'':result.cursor||''});
  }
  if(action==='upload'&&request.method==='POST'){
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return fail(415,'bad_type');
   let body;try{body=await readLimited(request);}catch(e){return fail(e instanceof RangeError?413:400,e instanceof RangeError?'too_large':'invalid_backup');}
   let backup;try{backup=JSON.parse(body.text);}catch{return fail(400,'invalid_backup');}
   if(!validBackup(backup))return fail(400,'invalid_backup');
   const savedAt=new Date().toISOString();const id=PREFIX+String(9999999999999-Date.now()).padStart(13,'0')+':'+crypto.randomUUID();
   const metadata={savedAt,bytes:body.size,tasks:backup.data.tasks.length,items:backup.data.items.length,records:(backup.data.records||[]).length};
   // Each upload has its own key: no last-writer-wins overwrite or same-key write throttling.
   await env.BACKUP_KV.put(id,body.text,{metadata});
   return json({ok:true,backup:{id,...metadata}},201);
  }
  if(action==='read'&&request.method==='GET'){
   const id=url.searchParams.get('id');if(!validId(id))return fail(400,'bad_id');
   const result=await env.BACKUP_KV.getWithMetadata(id,{type:'text'});
   if(result.value===null)return fail(404,'not_found');
   const backup=JSON.parse(result.value);if(!validBackup(backup))return fail(500,'invalid_backup');
   return json({ok:true,backup,meta:{id,...result.metadata}});
  }
  return fail(['list','upload','read'].includes(action)?405:404,'unknown_route');
 }catch{return fail(503,'storage_unavailable');}
}};

// Single strongly consistent store. Revision checks and history commit atomically.
// A full snapshot is deliberately capped below the SQLite key/value limit.
const SYNC_FIELDS=[...ARRAYS,'dailyMinutes'];
const SYNC_MAX=4*1024*1024;
const validSync=d=>d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).every(k=>SYNC_FIELDS.includes(k))&&ARRAYS.every(k=>Array.isArray(d[k]))&&d.dailyMinutes&&typeof d.dailyMinutes==='object'&&!Array.isArray(d.dailyMinutes)&&Object.values(d.dailyMinutes).every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)&&validBackup({format:'today-what-db-v5',version:5,data:d});
const syncCounts=d=>({tasks:d.tasks.length,items:d.items.length,records:d.records.length});
function syncChanges(before,after){const out={};for(const field of ARRAYS){const a=new Map((before?.[field]||[]).map(x=>[x.id,JSON.stringify(x)])),b=new Map(after[field].map(x=>[x.id,JSON.stringify(x)]));let added=0,updated=0,removed=0;for(const [id,v] of b){if(!a.has(id))added++;else if(a.get(id)!==v)updated++;}for(const id of a.keys())if(!b.has(id))removed++;if(added||updated||removed)out[field]={added,updated,removed};}return out;}
const validDevice=d=>d&&typeof d.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(d.id)&&typeof d.name==='string'&&d.name.trim().length>0&&d.name.length<=48;
const publicHead=c=>c?{revision:c.revision,savedAt:c.savedAt,counts:syncCounts(c.data),device:c.device||null,changes:c.changes||null,taskChange:c.taskChange||null}:{revision:0,counts:{tasks:0,items:0,records:0}};
export class PersonalSync {
 constructor(ctx,env){this.storage=ctx.storage;this.env=env;}
 async fetch(request){
  const u=new URL(request.url),action=u.pathname.slice('/api/sync/'.length);
  // Defense in depth; only the authenticated Worker can route here.
  if(!this.env.BACKUP_SECRET||!await matches((request.headers.get('Authorization')||'').slice(7),this.env.BACKUP_SECRET))return fail(401,'unauthorized');
  try{
   if(action==='head'&&request.method==='GET'){
    const current=await this.storage.get('current');
    const devices=await this.storage.get('devices')||[];
    if(!current)return json({ok:true,...publicHead(null),devices});
    const known=Number(u.searchParams.get('known'));
    return json({ok:true,...publicHead(current),devices,...(known===current.revision?{}:{data:current.data})});
   }
   if(action==='write'&&request.method==='POST'){
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return fail(415,'bad_type');
    let body,packet;try{body=await readLimited(request);if(body.size>SYNC_MAX)return fail(413,'too_large');packet=JSON.parse(body.text);}catch(e){return fail(e instanceof RangeError?413:400,'invalid_backup');}
    if(!Number.isSafeInteger(packet?.base)||packet.base<0||!validSync(packet.data))return fail(400,'invalid_backup');
    return await this.storage.transaction(async tx=>{
     const old=await tx.get('current'),rev=old?.revision||0;
     if(packet.base!==rev)return json({ok:false,error:'revision_conflict',revision:rev},409);
     const next={revision:rev+1,savedAt:new Date().toISOString(),data:packet.data,device:validDevice(packet.device)?{id:packet.device.id,name:packet.device.name}:null,changes:syncChanges(old?.data,packet.data)};
     next.taskChange=next.changes.tasks?{device:next.device,savedAt:next.savedAt,changes:{tasks:next.changes.tasks}}:old?.taskChange||null;
     if(old)await tx.put('history:'+old.revision,old);
     await tx.put('current',next);
     if(rev>10)await tx.delete('history:'+(rev-10));
     return json({ok:true,...publicHead(next)});
    });
   }
   if(action==='ack'&&request.method==='POST'){
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return fail(415,'bad_type');
    let packet;try{const body=await readLimited(request);if(body.size>2048)return fail(413,'too_large');packet=JSON.parse(body.text);}catch{return fail(400,'invalid_backup');}
    if(!validDevice(packet?.device)||!Number.isSafeInteger(packet.revision)||packet.revision<1)return fail(400,'invalid_backup');
    return await this.storage.transaction(async tx=>{const current=await tx.get('current');if(!current||packet.revision!==current.revision)return fail(409,'revision_conflict');const old=await tx.get('devices')||[];const d={id:packet.device.id,name:packet.device.name,revision:packet.revision,at:new Date().toISOString()};const devices=[d,...old.filter(x=>x.id!==d.id)].slice(0,24);await tx.put('devices',devices);return json({ok:true,devices});});
   }
   if(action==='history'&&request.method==='GET'){
    const rows=await this.storage.list({prefix:'history:'});
    return json({ok:true,history:[...rows.values()].map(x=>({revision:x.revision,savedAt:x.savedAt,tasks:x.data.tasks.length,device:x.device||null,changes:x.changes||null})).sort((a,b)=>b.revision-a.revision)});
   }
   if(action==='read'&&request.method==='GET'){
    const revision=Number(u.searchParams.get('revision'));if(!Number.isSafeInteger(revision)||revision<1)return fail(400,'bad_id');
    const old=await this.storage.get('history:'+revision);return old?json({ok:true,...old}):fail(404,'not_found');
   }
   return fail(['head','write','ack','history','read'].includes(action)?405:404,'unknown_route');
  }catch{return fail(503,'storage_unavailable');}
 }
}
