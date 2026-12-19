const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {webcrypto,createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),base='https://example.test/',events={},store=new Map(),checks=[];
const prefix='today-what-shell-manual-'+encodeURIComponent('/')+'-';const metadata=prefix+'meta',pointer=base+'__offline_pointer__';
class Cache{constructor(){this.map=new Map()}async delete(k){return this.map.delete(k)}async match(k){return this.map.get(typeof k==='string'?k:k.url)?.clone()}async put(k,r){if(failWrites)throw Error("quota");this.map.set(typeof k==='string'?k:k.url,r.clone())}}
const caches={async open(n){if(!store.has(n))store.set(n,new Cache());return store.get(n)},async has(n){return store.has(n)},async delete(n){return store.delete(n)}};
const release=JSON.parse(fs.readFileSync(path.join(root,'release.json'),'utf8'));const html=fs.readFileSync(path.join(root,'index.html'));
const oldPaths=['./','./index.html','./css/app.css','./js/app.js','./js/v5.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png','./icons/apple-touch-icon.png'];
let offline=false,corrupt=false,networkVersion=release.version,requests=0,optionalMissing=false,failWrites=false;
async function fetch(url){requests++;if(offline)throw Error('simulated offline');const u=new URL(typeof url==='string'?url:url.url);if(u.pathname==='/release.json')return new Response(JSON.stringify({...release,version:networkVersion}));if(u.pathname==='/index.html'||u.pathname==='/')return new Response(corrupt?'WRONG HTML':html,{headers:{'content-type':'text/html'}});if(optionalMissing&&u.pathname.startsWith('/icons/'))return new Response('missing',{status:404});const p=path.join(root,u.pathname.slice(1));return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response('missing',{status:404})}
const self={location:{href:base+'sw.js'},addEventListener:(k,f)=>events[k]=f,skipWaiting:async()=>{},clients:{claim:async()=>{}}};
vm.runInNewContext(fs.readFileSync(path.join(root,'sw.js'),'utf8'),{self,caches,fetch,URL,Response,Uint8Array,crypto:webcrypto,AbortController,setTimeout,clearTimeout,console});
function check(c,d){assert.ok(c,d);console.log('PASS',d);checks.push(d)}
async function invoke(k,args={}){let task;events[k]({...args,waitUntil(p){task=p},respondWith(p){task=p}});return await task}
async function msg(type){let result;await invoke('message',{data:{type},ports:[{postMessage:r=>result=r}]});return result}
async function current(){return await (await(await caches.open(metadata)).match(pointer)).json()}
async function main(){
 // A valid V5.5 cache has no hash field. A new worker must preserve it until user requests refresh.
 const old=await caches.open(prefix+'release-old');for(const p of oldPaths)await old.put(new URL(p,base).href,new Response('old app shell'));await old.put(base+'release.json',new Response('{"version":"5.5.0"}'));await (await caches.open(metadata)).put(pointer,new Response(JSON.stringify({cache:prefix+'release-old',version:'5.5.0'})));
 await invoke('install');await invoke('activate');check((await current()).version==='5.5.0'&&requests===0,'worker install preserves existing manual-update V5.5 cache');
 check((await msg('SHELL_STATUS')).ready,'old shell remains available');
 corrupt=true;let res=await msg('REFRESH_APP_SHELL');check(!res.ok&&(await current()).version==='5.5.0'&&await caches.has(prefix+'release-old'),'hash mismatch rejects mixed deployment and preserves old cache');
 corrupt=false;res=await msg('REFRESH_APP_SHELL');check(res.ok&&res.version===release.version&&res.changed,'manual refresh commits verified release');const ptr=await current();check(ptr.version===release.version&&ptr.cache!==prefix+'release-old','cache pointer changes only after staging');
 const c=await caches.open(ptr.cache),a=await(await c.match(base)).text(),b=await(await c.match(base+'index.html')).text();check(a===b&&createHash('sha256').update(b).digest('hex')===release.indexSha256,'root and index are identical verified release bytes');
 offline=true;const priorRequests=requests;let nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check((await nav.text())===b&&requests===priorRequests,'offline navigation served from staged shell (mock)');
 res=await msg('REFRESH_APP_SHELL');check(!res.ok&&(await current()).cache===ptr.cache,'failed offline update preserves valid current generation');
 nav=await invoke('fetch',{request:{method:'GET',url:base+'?repair=1',mode:'navigate'}});check((await nav.text())===b,'failed repair falls back to intact offline shell');
 offline=false;res=await msg('REFRESH_APP_SHELL');check(res.ok&&res.changed===false,'same release does not restage on normal update');
 nav=await invoke('fetch',{request:{method:'GET',url:base+'?repair=1',mode:'navigate'}});check((await nav.text())===b&&(await current()).version===release.version,'explicit repair re-stages intact verified release');
 const latest=await current();const latestCache=await caches.open(latest.cache);
 await latestCache.delete(base+'icons/icon-192.png');offline=true;
 nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check((await nav.text())===b,'missing optional icon does not block offline reopen');
 await latestCache.put(base+'index.html',new Response('broken HTML'));offline=false;optionalMissing=true;
 nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check((await nav.text())===b&&(await current()).cache!==latest.cache,'corrupt cache is repaired on next online navigation even if icons fail');
 const repaired=await current();await (await caches.open(repaired.cache)).delete(base+'index.html');offline=true;
 nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check(nav.status===503&&(await nav.text()).includes('repair=1'),'offline missing cache gives recovery page');
 offline=false;nav=await invoke('fetch',{request:{method:'GET',url:base+'?repair=1',mode:'navigate'}});check((await nav.text())===b,'online retry restores verified shell');
 const p2=await current();await caches.delete(p2.cache);failWrites=true;
 nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check((await nav.text())===b,'cache quota failure still serves verified network shell');failWrites=false;
 nav=await invoke('fetch',{request:{method:'GET',url:base,mode:'navigate'}});check((await nav.text())===b,'next launch restores cache after quota issue');
 check(await invoke('fetch',{request:{method:'GET',url:base+'data/demo.json',mode:'navigate'}})===undefined,'non-app navigation is not replaced with HTML');
 check(!/src="\.\/js\/|href="\.\/css\/app.css/.test(b),'index contains no separately fetched executable CSS or JS');console.log(checks.length+' worker simulation assertions passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
