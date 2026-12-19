import worker,{PersonalSync} from '../worker/index.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {Readable} from 'node:stream';
export class MemoryKV {
 data=new Map();fail=false;
 async put(k,value,{metadata}){if(this.fail)throw Error('mock failure');this.data.set(k,{value,metadata});}
 async getWithMetadata(k){return this.data.get(k)||{value:null,metadata:null};}
 async list({prefix,limit,cursor}){if(this.fail)throw Error('mock failure');const keys=[...this.data.keys()].filter(k=>k.startsWith(prefix)).sort();const start=Number(cursor||0),end=start+limit;return {keys:keys.slice(start,end).map(name=>({name,metadata:this.data.get(name).metadata})),list_complete:end>=keys.length,cursor:String(end)};}
}
// Atomic in-memory model of the DO storage contract, not a Cloudflare runtime.
export class MemoryDOStorage {
 data=new Map();queue=Promise.resolve();fail=false;
 async get(k){return structuredClone(this.data.get(k));}
 async put(k,v){if(this.fail)throw Error('mock failure');this.data.set(k,structuredClone(v));}
 async delete(k){this.data.delete(k);}
 async list({prefix}){return new Map([...this.data].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,structuredClone(v)]));}
 transaction(fn){const job=this.queue.then(async()=>{const before=structuredClone(this.data);try{return await fn(this);}catch(e){this.data=before;throw e;}});this.queue=job.catch(()=>{});return job;}
}
function mockSync(){const storage=new MemoryDOStorage();const instance=new PersonalSync({storage},{BACKUP_SECRET:testSecret});return {storage,idFromName:n=>n,get:()=>instance};}
export const testSecret='test-only-not-a-real-secret-00000000';
export const mockEnv=()=>({SYNC_STORE:mockSync(),BACKUP_KV:new MemoryKV(),BACKUP_SECRET:testSecret,ASSETS:{fetch:async request=>{const u=new URL(request.url);if(u.pathname==='/index.html')return new Response(null,{status:308,headers:{Location:'/'}});const root=resolve(new URL('../public',import.meta.url).pathname),p=resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!p.startsWith(root+'/'))return new Response('not found',{status:404});try{const bytes=await readFile(p),type={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.png':'image/png'}[extname(p)]||'application/octet-stream';return new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'no-store'}});}catch{return new Response('not found',{status:404});}}}});
if(process.argv[1]&&resolve(process.argv[1])===new URL(import.meta.url).pathname){const env=mockEnv();const server=createServer(async(req,res)=>{try{const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:'half'})});const response=await worker.fetch(request,env);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});server.listen(0,'127.0.0.1',()=>console.log(server.address().port));}
