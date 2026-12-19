import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import {mockEnv,testSecret} from './mock-cloud.mjs';
import {readFile} from 'node:fs/promises';
const env=mockEnv();let count=0;const ck=(v,s)=>{assert.ok(v,s);console.log('PASS',s);count++};
const seed=JSON.parse(await readFile(new URL('../data/demo.json',import.meta.url),'utf8')).data;
const fields=['tasks','categories','items','groups','records','taskSignals','contextPresets','contextUsage','deletionLog','itemExperiences','activityLog'];
const data=Object.fromEntries(fields.map(k=>[k,seed[k]||[]]));data.dailyMinutes={};
async function req(action,{token=testSecret,method='GET',body,headers={},environment=env}={}){const r=await worker.fetch(new Request('https://example.test/api/sync/'+action,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},body}),environment);return {status:r.status,headers:r.headers,data:await r.json()};}
const write=(base,d=data)=>req('write',{method:'POST',body:JSON.stringify({base,data:d})});
ck((await req('head',{token:''})).status===401,'unauthenticated denied');ck((await req('head',{headers:{Origin:'https://other.test'}})).status===403,'cross-origin denied');ck((await req('head',{environment:{...env,SYNC_STORE:undefined}})).status===503,'missing binding fails closed');ck((await req('head')).data.revision===0,'initial revision 0');ck((await write(0,{...data,settings:{}})).status===400,'device settings not accepted');ck((await write(0,{...data,activityLog:[{id:'x'},{id:'x'}]})).status===400,'duplicate IDs rejected');
ck((await write(0)).data.revision===1,'initial write');let head=await req('head?known=1');ck(head.data.revision===1&&!head.data.data,'unchanged head metadata only');ck(head.headers.get('cache-control').includes('no-store'),'no private cache');
const a=structuredClone(data),b=structuredClone(data);a.tasks[0].title='A';b.tasks[0].title='B';const results=await Promise.all([write(1,a),write(1,b)]);ck(results.filter(r=>r.status===200).length===1&&results.filter(r=>r.status===409).length===1,'concurrent writes CAS only one wins');ck((await req('read?revision=1')).data.data.tasks[0].title===data.tasks[0].title,'old version preserved');ck((await req('head')).data.revision===2,'revision monotonic');
env.SYNC_STORE.storage.fail=true;ck((await write(2)).status===503,'storage error reported');env.SYNC_STORE.storage.fail=false;ck((await req('head')).data.revision===2,'failed write leaves current intact');
for(let rev=2;rev<15;rev++)ck((await write(rev)).status===200,'write revision '+(rev+1));ck((await req('history')).data.history.length===10,'history bounded to ten prior revisions');ck((await req('read?revision=1')).status===404,'expired revision unavailable');ck((await req('read?revision=14')).data.revision===14,'recent revision downloadable');console.log('TOTAL',count);
