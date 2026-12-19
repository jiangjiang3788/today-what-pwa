/* Manual updates, self-contained verified shell, and recovery of damaged caches.
   Personal data lives in localStorage, never in this worker. */
const BASE = new URL('./', self.location.href);
const url = path => new URL(path, BASE).href;
const PREFIX = 'today-what-shell-manual-' + encodeURIComponent(BASE.pathname) + '-';
const META = PREFIX + 'meta';
const POINTER = url('./__offline_pointer__');
const OPTIONAL = ['./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png','./icons/apple-touch-icon.png'];
const LEGACY_PATHS = ['./','./index.html','./css/app.css','./js/app.js','./js/v5.js',...OPTIONAL];
const RELEASE = url('./release.json');
const INDEX = url('./index.html');
const ROOT = url('./');
// FetchEvent navigation requests use redirect: manual. A followed redirect's
// Response retains its URL list even after cloning and CacheStorage round trips.
// A fresh Response has no redirect history. Keep the decoded HTML and headers.
function navigationSafe(response){
 if(!response.redirected)return response;
 const headers=new Headers(response.headers);
 for(const name of ['content-encoding','content-length','transfer-encoding'])headers.delete(name);
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
async function readPointer(){try{const c=await caches.open(META),r=await c.match(POINTER);return r?await r.json():null;}catch{return null;}}
async function writePointer(p){const c=await caches.open(META);await c.put(POINTER,new Response(JSON.stringify(p),{headers:{'Content-Type':'application/json'}}));}
async function sha256Bytes(buf){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');}
function fromBytes(bytes,response){const headers=new Headers(response.headers);for(const name of ['content-encoding','content-length','transfer-encoding'])headers.delete(name);return new Response(bytes.slice(0),{status:response.status,statusText:response.statusText,headers});}
async function cachedShell(p){
 try{
  if(!p?.cache||!(await caches.has(p.cache)))return null;
  const c=await caches.open(p.cache),index=await c.match(INDEX),r=await c.match(RELEASE);
  if(!index||!index.ok)return null;
  const release=r?await r.json():null;
  if(release&&release.version!==p.version&&p.version!=='legacy')return null;
  if(release?.indexSha256){const bytes=await index.arrayBuffer();return await sha256Bytes(bytes)===release.indexSha256?fromBytes(bytes,index):null;}
  // Older releases used separate executable JS/CSS. Preserve their stricter contract.
  if(p.version==='legacy'||release)return (await Promise.all(LEGACY_PATHS.map(x=>c.match(url(x))))).every(Boolean)?index:null;
  return null;
 }catch{return null;}
}
async function validShell(p){return !!(await cachedShell(p));}
async function network(address,ms=8000){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),ms);
 try{const r=await fetch(address,{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error('\u4e0b\u8f7d\u5931\u8d25 ('+r.status+')');const bytes=await r.arrayBuffer();return fromBytes(bytes,r);}finally{clearTimeout(timer);}
}
async function getRelease(){const r=await network(RELEASE);const v=await r.json();if(typeof v.version!=='string'||!v.version.trim())throw Error('\u7248\u672c\u6587\u4ef6\u65e0\u6548');return {response:new Response(JSON.stringify(v),{headers:r.headers}),version:v.version,indexSha256:v.indexSha256||''};}
async function stageShell(release,previous){
 const name=PREFIX+'release-'+Date.now()+'-'+Math.random().toString(36).slice(2);
 let verifiedIndex=null;
 try{
  const index=await network(ROOT),indexBytes=await index.arrayBuffer();
  if(release.indexSha256&&await sha256Bytes(indexBytes)!==release.indexSha256)throw Error('\u53d1\u5e03\u6587\u4ef6\u7248\u672c\u4e0d\u4e00\u81f4');
  // Current HTML includes all executable code, styles and initial data. Legacy shells still need their dependencies.
  const paths=release.indexSha256?[]:LEGACY_PATHS.filter(x=>x!=='./'&&x!=='./index.html');
  const files=await Promise.all(paths.map(async path=>[url(path),await network(url(path))]));
  const after=await getRelease();if(after.version!==release.version||after.indexSha256!==release.indexSha256)throw Error('\u53d1\u5e03\u6b63\u5728\u8fdb\u884c\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5');
  if(release.indexSha256)verifiedIndex=fromBytes(indexBytes,index);
  const c=await caches.open(name);
  await Promise.all([...files,[INDEX,fromBytes(indexBytes,index)],[url('./'),fromBytes(indexBytes,index)],[RELEASE,release.response]].map(([u,r])=>c.put(u,r)));
  const next={cache:name,version:release.version};if(!await validShell(next))throw Error('\u5e94\u7528\u7f13\u5b58\u4e0d\u5b8c\u6574');
  await writePointer(next);
  // Optional assets cannot prevent the app from opening. Cache them opportunistically.
  if(release.indexSha256)await Promise.allSettled(OPTIONAL.map(async path=>c.put(url(path),await network(url(path),3000))));
  if(previous?.cache?.startsWith(PREFIX+'release-')&&previous.cache!==name)await caches.delete(previous.cache).catch(()=>{});
  return next;
 }catch(e){await caches.delete(name).catch(()=>{});if(verifiedIndex)e.verifiedIndex=verifiedIndex;throw e;}
}
let operation=null;
function serial(fn){if(!operation)operation=Promise.resolve().then(fn).finally(()=>{operation=null;});return operation;}
async function initialize(){const p=await readPointer();if(await validShell(p))return p;
 const legacy={cache:'today-what-shell-v5.0-offline-1',version:'legacy'};
 if(await validShell(legacy)){await writePointer(legacy);return legacy;}
 return stageShell(await getRelease(),p);
}
// A failed first cache attempt must not permanently strand a newly installed worker.
self.addEventListener('install',e=>e.waitUntil(serial(initialize).catch(()=>null).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{
 const type=e.data?.type;if(!['SHELL_STATUS','REFRESH_APP_SHELL'].includes(type))return;
 e.waitUntil((async()=>{try{
  if(type==='SHELL_STATUS'){const p=await readPointer();e.ports?.[0]?.postMessage({ok:true,ready:await validShell(p),version:p?.version||''});return;}
  const before=await readPointer();
  const result=await serial(async()=>{const p=await readPointer(),release=await getRelease();if(p?.version===release.version&&await validShell(p))return p;return stageShell(release,p);});
  // The page reloads only if its build differs or the cache was repaired.
  e.ports?.[0]?.postMessage({ok:true,version:result.version,changed:result.cache!==before?.cache});
 }catch(error){e.ports?.[0]?.postMessage({ok:false,error:error?.message||'\u66f4\u65b0\u5931\u8d25'});}})());
});
function offlinePage(){return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>今天干点啥</title><style>body{font:16px system-ui,sans-serif;background:#faf8f3;color:#39372f;margin:0;padding:15vh 8vw;line-height:1.7}h1{font-size:24px}a{color:inherit}</style><h1>暂时无法打开</h1><p>离线应用文件不完整。联网后重试即可，不需要清除个人数据。</p><a href="${url('./?repair=1')}">重新打开</a></html>`,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});}
async function navigate(repair){
 const p=await readPointer(),hit=await cachedShell(p);
 if(hit&&!repair)return hit;
 try{
  const next=await serial(async()=>{const current=await readPointer();if(!repair&&await validShell(current))return current;return stageShell(await getRelease(),current);});
  const recovered=await cachedShell(next);if(recovered)return recovered;
 }catch(e){if(hit)return hit;if(e?.verifiedIndex)return e.verifiedIndex;}
 return hit||offlinePage();
}
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==BASE.origin||!u.pathname.startsWith(BASE.pathname))return;
 // Never replace media, data files or other same-origin pages with the app shell.
 if(r.mode==='navigate'&&(u.pathname===BASE.pathname||u.pathname===new URL(INDEX).pathname)){
  e.respondWith(navigate(u.searchParams.get('repair')==='1').then(navigationSafe));return;
 }
 if(!LEGACY_PATHS.map(url).includes(r.url)&&r.url!==RELEASE)return;
 e.respondWith((async()=>{try{const p=await readPointer();if(p?.cache&&await caches.has(p.cache)){const hit=await (await caches.open(p.cache)).match(r.url);if(hit)return (r.url===ROOT||r.url===INDEX)&&r.redirect!=='follow'?navigationSafe(hit):hit;}}catch{}return fetch(r);})());
});
