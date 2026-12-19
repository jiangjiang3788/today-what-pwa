/* Stable offline worker. The published app shell changes only by explicit refresh,
   after first installation. A new release is staged in a separate cache. */
const BASE = new URL('./', self.location.href);
const url = path => new URL(path, BASE).href;
const PREFIX = 'today-what-shell-manual-' + encodeURIComponent(BASE.pathname) + '-';
const META = PREFIX + 'meta';
const POINTER = url('./__offline_pointer__');
const PATHS = ['./','./index.html','./css/app.css','./js/app.js','./js/v5.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png','./icons/apple-touch-icon.png'];
const RELEASE = url('./release.json');
const INDEX = url('./index.html');
async function readPointer(){try{const c=await caches.open(META),r=await c.match(POINTER);return r?await r.json():null;}catch{return null;}}
async function writePointer(p){const c=await caches.open(META);await c.put(POINTER,new Response(JSON.stringify(p),{headers:{'Content-Type':'application/json'}}));}
async function sha256(response){const buf=await response.clone().arrayBuffer();return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');}
async function validShell(p){try{if(!p?.cache||!(await caches.has(p.cache)))return false;const c=await caches.open(p.cache);if(!(await Promise.all(PATHS.map(x=>c.match(url(x))))).every(Boolean))return false;const release=await c.match(RELEASE);if(!release)return true;const data=await release.json();if(data.version!==p.version&&p.version!=='legacy')return false;return !data.indexSha256||await sha256(await c.match(INDEX))===data.indexSha256;}catch{return false;}}
async function network(url){const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('下载失败：'+new URL(url).pathname+' ('+r.status+')');return r;}
async function getRelease(){const r=await network(RELEASE);const v=await r.clone().json();if(typeof v.version!=='string'||!v.version.trim())throw Error('版本文件无效');return {response:r,version:v.version,indexSha256:v.indexSha256||""};}
async function stageShell(release, previous){
 const name=PREFIX+'release-'+Date.now()+'-'+Math.random().toString(36).slice(2);
 try{
  const c=await caches.open(name);
  // The release is one self-contained index. Store identical bytes for root and index.
  const index=await network(INDEX);if(release.indexSha256&&await sha256(index)!==release.indexSha256)throw Error('发布文件版本不一致，请稍后重试');
  const files=await Promise.all(PATHS.filter(path=>path!=='./'&&path!=='./index.html').map(async path=>[url(path),await network(url(path))]));
  files.push([INDEX,index],[url('./'),index.clone()]);
  // The release manifest is published last. Reject a deployment changing mid-download.
  const after=await getRelease();if(after.version!==release.version||after.indexSha256!==release.indexSha256)throw Error('发布正在进行，请稍后重试');
  await Promise.all([...files,[RELEASE,release.response]].map(([u,r])=>c.put(u,r)));
  const next={cache:name,version:release.version};if(!await validShell(next))throw Error('缓存不完整');
  await writePointer(next); // commit point; old generation remains intact until here
  if(previous?.cache?.startsWith(PREFIX+'release-')&&previous.cache!==name)await caches.delete(previous.cache).catch(()=>{});
  return next;
 }catch(e){await caches.delete(name).catch(()=>{});throw e;}
}
let operation=null;
function serial(fn){if(!operation)operation=Promise.resolve().then(fn).finally(()=>{operation=null;});return operation;}
async function initialize(){const p=await readPointer();if(await validShell(p))return p;
 // Upgrade from V5.0 without replacing a usable existing shell on a browser's automatic worker check.
 const legacy={cache:'today-what-shell-v5.0-offline-1',version:'legacy'};
 if(await validShell(legacy)){await writePointer(legacy);return legacy;}
 return stageShell(await getRelease(),p);
}
self.addEventListener('install',e=>e.waitUntil(serial(initialize).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{
 const type=e.data?.type;if(!['SHELL_STATUS','REFRESH_APP_SHELL'].includes(type))return;
 e.waitUntil((async()=>{try{
  if(type==='SHELL_STATUS'){const p=await readPointer();e.ports?.[0]?.postMessage({ok:true,ready:await validShell(p),version:p?.version||''});return;}
  const result=await serial(async()=>{const p=await readPointer(),release=await getRelease();if(p?.version===release.version&&await validShell(p))return {version:p.version,changed:false};const next=await stageShell(release,p);return {version:next.version,changed:true};});
  e.ports?.[0]?.postMessage({ok:true,...result});
 }catch(error){e.ports?.[0]?.postMessage({ok:false,error:error?.message||'更新失败'});}})());
});
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==BASE.origin||!u.pathname.startsWith(BASE.pathname))return;
 const target=r.mode==='navigate'?INDEX:r.url;
 if(r.mode==='navigate'&&u.searchParams.get('repair')==='1'){
  e.respondWith((async()=>{try{const p=await serial(async()=>stageShell(await getRelease(),await readPointer()));const c=await caches.open(p.cache);return await c.match(INDEX);}catch(err){const p=await readPointer();const c=p?.cache?await caches.open(p.cache):null;const hit=c?await c.match(INDEX):null;if(hit)return hit;return fetch(r);}})());return;
 }
 // Only app shell files are offline-cached; remote media and searches remain on demand.
 if(r.mode!=='navigate'&&!PATHS.map(url).includes(target)&&target!==RELEASE)return;
 e.respondWith((async()=>{const p=await readPointer();if(p?.cache&&await caches.has(p.cache)){const hit=await (await caches.open(p.cache)).match(target);if(hit)return hit;}return fetch(r);})());
});
