// Real HTTP redirects and native Fetch Response objects; simulated CacheStorage
// and FetchEvent validation. Optional arguments: directories of previous releases.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {webcrypto,createHash}=require('node:crypto');
const {gzipSync}=require('node:zlib');
const root=path.resolve(__dirname,'..');
const checks=[];
let current=root,offline=false,rootRedirect=false,failWrites=false,requests=[];
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');requests.push(u.pathname);
 if(u.pathname==='/index.html'||(rootRedirect&&u.pathname==='/')){
  res.writeHead(308,{Location:u.pathname==='/index.html'?'/':'/canonical/'});return res.end();
 }
 const f=u.pathname==='/'||u.pathname==='/canonical/'?'index.html':u.pathname.slice(1);
 const p=path.join(current,f);if(!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end('missing');}
 const b=fs.readFileSync(p);if(f==='index.html'){
  const compressed=gzipSync(b);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Encoding':'gzip','Content-Length':compressed.length,'X-Content-Type-Options':'nosniff'});return res.end(compressed);
 }
 res.writeHead(200,{'Content-Type':f.endsWith('.json')?'application/json':'application/octet-stream'});res.end(b);
});
// CacheStorage materializes bytes; each match creates a fresh body. Keeping
// a long-lived chain of native Response.clone streams is not CacheStorage.
class Cache{constructor(){this.map=new Map()}async match(k){const v=this.map.get(typeof k==='string'?k:k.url);if(!v)return undefined;return v.redirected?v.response.clone():new Response(v.bytes.slice(0),{status:v.status,statusText:v.statusText,headers:v.headers});}async put(k,r){if(failWrites)throw Error('quota');const v=r.redirected?{redirected:true,response:r.clone()}:{bytes:await r.arrayBuffer(),status:r.status,statusText:r.statusText,headers:[...r.headers]};this.map.set(typeof k==='string'?k:k.url,v)}async delete(k){this.map.delete(typeof k==='string'?k:k.url)}}
function makeStore(){const store=new Map();return {async open(n){if(!store.has(n))store.set(n,new Cache());return store.get(n)},async has(n){return store.has(n)},async delete(n){return store.delete(n)}}}
let base;
const prefix='today-what-shell-manual-%2F-',metadata=prefix+'meta';
function check(ok,label){assert.ok(ok,label);checks.push(label);console.log('PASS',label)}
async function pointer(caches){return (await (await caches.open(metadata)).match(base+'__offline_pointer__')).json()}
async function shell(caches){const p=await pointer(caches);return (await caches.open(p.cache)).match(base+'index.html')}
function worker(dir,caches){const events={};const self={location:{href:base+'sw.js'},addEventListener:(k,f)=>events[k]=f,skipWaiting:async()=>{},clients:{claim:async()=>{}}};
 const net=async (address,options)=>{if(offline)throw Error('offline');return fetch(address,options)};
 vm.runInNewContext(fs.readFileSync(path.join(dir,'sw.js'),'utf8'),{self,caches,fetch:net,URL,Response,Headers,Uint8Array,crypto:webcrypto,AbortController,setTimeout,clearTimeout,console});
 async function invoke(k,args={}){let task;events[k]({...args,waitUntil(p){task=p},respondWith(p){task=p}});return await task}
 async function msg(type){let result;await invoke('message',{data:{type},ports:[{postMessage:r=>result=r}]});return result}
 async function nav(query='',mode='navigate',pathname=''){const request={method:'GET',url:base+pathname+query,mode,redirect:'manual'};const response=await invoke('fetch',{request});if(response?.redirected&&request.redirect!=='follow')throw Error('a redirected response was used for a request whose redirect mode is not "follow"');return response}
 return {invoke,msg,nav};
}
const hash=async r=>createHash('sha256').update(Buffer.from(await r.clone().arrayBuffer())).digest('hex');
const expected=dir=>JSON.parse(fs.readFileSync(path.join(dir,'release.json'))).indexSha256;
async function main(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}/`;
 const redirected=await fetch(base+'index.html');check(redirected.ok&&redirected.redirected&&redirected.url===base,'real HTTP 308 followed by 200 sets Response.redirected');
 check(redirected.clone().redirected,'native Response.clone retains redirect history');
 check(await hash(redirected)===expected(root),'real gzip HTTP response decodes to the published HTML hash');
 const oldDirs=process.argv.slice(2).map(x=>path.resolve(x));
 for(const dir of oldDirs){
  current=dir;offline=false;const caches=makeStore(),old=worker(dir,caches);await old.invoke('install');await old.invoke('activate');const oldVersion=(await pointer(caches)).version;
  if((await shell(caches)).redirected){check(true,`${oldVersion} original worker stores a redirected Response`);await assert.rejects(old.nav('?qq_aio_chat_type=2'),/redirected response/);check(true,`${oldVersion} fails modeled browser FetchEvent redirect guard on second navigation`);}else{check((await old.nav('?qq_aio_chat_type=2')).ok,`${oldVersion} already has redirect fix`);}
  current=root;offline=true;const patched=worker(root,caches);await patched.invoke('install');await patched.invoke('activate');
  check((await pointer(caches)).version===oldVersion,'worker upgrade preserves existing manual-update generation');
  let r=await patched.nav('?utm_source=chatgpt.com');check(r.ok&&!r.redirected&&await hash(r)===expected(dir),'old redirected cache opens offline after worker upgrade');
  check(r.headers.get('content-type').includes('text/html')&&r.headers.get('x-content-type-options')==='nosniff','cached HTML/security headers retained');
  r=await patched.nav('','same-origin','index.html');check(r.ok&&!r.redirected,'manual redirect mode on cached index fetch is also safe');
  r=await patched.nav('?repair=1');check(r.ok&&!r.redirected&&await hash(r)===expected(dir),'offline repair falls back to safe old HTML');
  offline=false;const res=await patched.msg('REFRESH_APP_SHELL');check(res.ok&&res.version==='5.9.7'&&res.changed,'manual update replaces old cache with verified 5.9.7');
  check(!(await shell(caches)).redirected,'newly staged cache has no redirect history');
 }
 current=root;offline=false;rootRedirect=false;requests=[];const caches=makeStore(),w=worker(root,caches);await w.invoke('install');await w.invoke('activate');
 check(requests.includes('/')&&!requests.includes('/index.html'),'fresh install requests canonical root rather than redirected index.html');
 check(!(await shell(caches)).redirected,'fresh install stores a non-redirected HTML response');
 for(const q of ['', '?qq_aio_chat_type=2','?utm_source=chatgpt.com','?repair=1']){const r=await w.nav(q);check(r.ok&&!r.redirected&&await hash(r)===expected(root),'online navigation '+(q||'root'));}
 offline=true;const before=requests.length;for(const q of ['', '?qq_aio_chat_type=2','?utm_source=chatgpt.com','?repair=1']){const r=await w.nav(q);check(r.ok&&!r.redirected&&await hash(r)===expected(root),'offline navigation '+(q||'root'));}check(requests.length===before,'offline reopen requires no HTTP downloads');
 offline=false;rootRedirect=true;const c2=makeStore(),w2=worker(root,c2);await w2.invoke('install');await w2.invoke('activate');
 const r2=await shell(c2);check(r2.ok&&!r2.redirected&&await hash(r2)===expected(root),'even a redirected canonical root is normalized before storage');
 check(!r2.headers.has('content-encoding')&&!r2.headers.has('content-length')&&r2.headers.get('x-content-type-options')==='nosniff','normalized cached response has safe headers');
 const p2=await pointer(c2);await c2.delete(p2.cache);failWrites=true;const fallback=await w2.nav();check(fallback.ok&&!fallback.redirected&&await hash(fallback)===expected(root),'cache-write failure returns safe verified network HTML even after redirect');failWrites=false;
 const repaired=await w2.nav();check(repaired.ok&&!repaired.redirected&&await hash(repaired)===expected(root),'next navigation restores valid cache');
 const p3=await pointer(c2);await c2.delete(p3.cache);offline=true;const unavailable=await w2.nav();check(unavailable.status===503&&!unavailable.redirected&&(await unavailable.text()).includes('repair=1'),'offline without any shell shows safe retry page');
 offline=false;const recovered=await w2.nav('?repair=1');check(recovered.ok&&!recovered.redirected&&await hash(recovered)===expected(root),'online repair recovers from missing cache');
 check(await w2.nav('','navigate','data/demo.json')===undefined,'data URL is not intercepted as app navigation');check(await w2.nav('','same-origin','api/sync/head')===undefined,'sync API is not intercepted or cached');
 console.log('TOTAL',checks.length);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{server.closeAllConnections();server.close()});
