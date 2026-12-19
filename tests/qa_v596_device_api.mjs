import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import {mockEnv,testSecret} from './mock-cloud.mjs';
import {readFile} from 'node:fs/promises';
const env=mockEnv();let n=0;const ck=(v,s)=>{assert.ok(v,s);console.log('PASS',s);n++};
const seed=JSON.parse(await readFile(new URL('../data/demo.json',import.meta.url),'utf8')).data;
const keys=['tasks','categories','items','groups','records','taskSignals','contextPresets','contextUsage','deletionLog','itemExperiences','activityLog'];
const data=Object.fromEntries(keys.map(k=>[k,seed[k]||[]]));data.dailyMinutes={};
const A={id:'device-a',name:'手机 A'},B={id:'device-b',name:'手机 B'};
async function req(action,packet,token=testSecret){const r=await worker.fetch(new Request('https://example.test/api/sync/'+action,{method:packet?'POST':'GET',headers:{Authorization:'Bearer '+token,...(packet?{'Content-Type':'application/json'}:{})},body:packet?JSON.stringify(packet):undefined}),env);return {status:r.status,data:await r.json()};}
let r=await req('write',{base:0,data,device:A});ck(r.data.device.name===A.name&&r.data.counts.tasks===449,'write identifies source and live counts');ck(r.data.taskChange.changes.tasks.added===449,'task change stored');
r=await req('ack',{device:A,revision:1});ck(r.data.devices[0].revision===1,'first device ack');r=await req('ack',{device:B,revision:1});ck(r.data.devices.length===2,'second device ack');
const next=structuredClone(data);next.tasks.push({...next.tasks[0],id:'new-task',title:'new task'});r=await req('write',{base:1,data:next,device:B});ck(r.data.changes.tasks.added===1&&r.data.counts.tasks===450,'one new task count');ck(r.data.taskChange.device.id===B.id,'last task writer');ck((await req('ack',{device:A,revision:1})).status===409,'stale acknowledgement rejected');
next.activityLog.push({id:'log-1',type:'search'});r=await req('write',{base:2,data:next,device:A});ck(r.data.taskChange.device.id===B.id,'activity does not overwrite last task change');ck(r.data.changes.activityLog.added===1,'activity change tracked');
r=await req('head?known=3');ck(!r.data.data&&r.data.devices.every(d=>d.revision===1),'metadata only, devices still pending');ck((await req('ack',{device:A,revision:3},'wrong')).status===401,'ack authentication');ck((await req('ack',{device:{id:'!',name:'bad'},revision:3})).status===400,'invalid device rejected');console.log('TOTAL',n);
