import test from 'node:test';import assert from 'node:assert/strict';import worker,{clean,validate,hash,classifyAccess,verifyContent,rateLimit,withProjectLock} from './worker.mjs';const a={name:'appsscript',type:'JSON',source:'{}'},b={name:'Code',type:'SERVER_JS',source:'function x(){}'};test('worker hash order independent',async()=>assert.equal(await hash([a,b]),await hash([b,a])));test('worker manifest required',()=>assert.throws(()=>validate([b])));test('worker rejects duplicates',()=>assert.throws(()=>clean([a,a])));test('worker health',async()=>assert.equal((await worker.fetch(new Request('https://example.com/healthz'),{})).status,200));test('worker unauthenticated API',async()=>{const DB={prepare:()=>({bind:()=>({first:async()=>({count:1}),run:async()=>({success:true})})})};assert.equal((await worker.fetch(new Request('https://example.com/api/projects'),{DB})).status,401);});
test('readback verification accepts identical source',async()=>assert.equal((await verifyContent([a,b],async()=>({files:[b,a]}))).hash,await hash([a,b])));test('readback verification rejects changed source',async()=>assert.rejects(()=>verifyContent([a,b],async()=>({files:[a,{...b,source:'different'}]})),/verification failed/));test('permission status distinguishes denied from disabled',()=>{assert.equal(classifyAccess({status:403,message:'Permission denied'}),'denied');assert.equal(classifyAccess({status:403,message:'Enable API at https://script.google.com/home/usersettings'}),'disabled');assert.equal(classifyAccess({status:401}),'reauthorize');assert.equal(classifyAccess({status:403,googleError:{details:[{reason:'SERVICE_DISABLED'}]}}),'service_disabled');});

test('D1 rate limiter rejects requests above the configured limit',async()=>{let count=0;const env={DB:{prepare:()=>({bind:()=>({first:async()=>({count:++count}),run:async()=>({success:true})})})}};await rateLimit(env,'unit-test',1);await assert.rejects(()=>rateLimit(env,'unit-test',1),e=>e.status===429&&e.retryAfter>0);});

test('project write lock serializes concurrent saves and releases after completion',async()=>{
  const locks=new Map();
  const DB={prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){const [id,token,expires,now]=args;const old=locks.get(id);if(old&&old.expires>now)return null;locks.set(id,{token,expires});return {lock_token:token};},async run(){const [id,token]=args;const old=locks.get(id);if(old?.token===token)locks.delete(id);return {success:true};}};}};
  let release,enteredResolve;const entered=new Promise(resolve=>enteredResolve=resolve);const hold=new Promise(resolve=>release=resolve);
  const running=withProjectLock({DB},'shared-script-id',async()=>{enteredResolve();await hold;return 'saved';});
  await entered;
  await assert.rejects(()=>withProjectLock({DB},'shared-script-id',async()=>'should-not-run'),e=>e.status===409);
  release();
  assert.equal(await running,'saved');
  assert.equal(await withProjectLock({DB},'shared-script-id',async()=>'saved-again'),'saved-again');
});
test('project write locks do not block unrelated Apps Script projects',async()=>{
  const locks=new Map();
  const DB={prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){const [id,token,expires,now]=args;const old=locks.get(id);if(old&&old.expires>now)return null;locks.set(id,{token,expires});return {lock_token:token};},async run(){const [id,token]=args;const old=locks.get(id);if(old?.token===token)locks.delete(id);return {success:true};}};}};
  let releaseA,releaseB;const holdA=new Promise(resolve=>releaseA=resolve),holdB=new Promise(resolve=>releaseB=resolve);
  const a=withProjectLock({DB},'script-a',async()=>holdA);
  const b=withProjectLock({DB},'script-b',async()=>holdB);
  releaseA();releaseB();await Promise.all([a,b]);
});
