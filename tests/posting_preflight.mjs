import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createPostingPreflight,providerLimit} from '../local_video_pipeline/posting_preflight.mjs';

// All evidence is synthetic, in a new isolated folder. No real vault or network.
const folder=await fs.mkdtemp(path.join(os.tmpdir(),'posting-preflight-test-'));
const now=Date.parse('2030-01-01T00:00:00Z'),hour=3600000,iso=n=>new Date(n).toISOString();
let clock=now;
const channels=[{service:'youtube',id:'y'},{service:'tiktok',id:'t'},{service:'instagram',id:'i',expiresAt:iso(now-1)}];
const credentials={buffer:{apiKey:'SECRET_FIXTURE',verifiedAt:iso(now)},accounts:{
  youtube:{accessToken:'PRIVATE_TOKEN',channelId:'channel',expiresAt:iso(now-1)},
  tiktok:{accessToken:'PRIVATE_TOKEN',openId:'open',expiresAt:null},
  facebook:{accessToken:'PRIVATE_TOKEN',pageId:'page',pages:[{id:'page',accessToken:'PAGE_TOKEN'}]}
}};
const vault={read:async()=>structuredClone(credentials)};
const make=()=>createPostingPreflight({folder,vault,channels,clock:()=>clock});
const input={mode:'buffer',jobId:'new'};
const write=async(name,value)=>fs.writeFile(path.join(folder,name),JSON.stringify(value));
const saved=[{id:'old',jobId:'old',status:'needs_attention',createdAt:iso(now-hour),lastPolledAt:iso(now),targets:[
  {id:'y',service:'youtube',status:'failed',bufferPostId:'existing',error:'You have already scheduled the maximum number of posts'},
  {id:'t',service:'tiktok',status:'published',bufferPostId:'ok',submittedAt:iso(now)}
]}];
const originalFetch=globalThis.fetch;globalThis.fetch=()=>assert.fail('No network permitted');
try{
  await write('buffer-publish-queue.json',saved);
  await write('publishing-records.json',[]);
  let preflight=make(),report=await preflight.check(input);
  assert.equal(report.allowed,false);
  assert.equal(report.slot.at,iso(now+2*hour));
  assert.equal(report.reservation,false);
  const [y,t,i]=report.destinations;
  assert.equal(y.checks[0].code,'provider_limit');assert.equal(y.expiry,'unknown');
  assert.equal(y.externallyVerifiedAt,null); // key verifiedAt is not downstream verification
  assert.equal(t.allowed,true);assert.equal(i.checks[0].code,'expired');
  assert.equal(i.expiresAt,iso(now-1));assert.match(y.nextAction,/provider/i);
  assert(!JSON.stringify(report).includes('SECRET_FIXTURE'));
  assert(!JSON.stringify(report).includes('PRIVATE_TOKEN'));
  assert.equal((await preflight.check({...input,jobId:'old'})).slot.scheduledAt,null);
  console.log('PASS seeded partial success: matching Buffer limit holds, other destination allowed, two-hour slot, expired versus unknown');

  await assert.rejects(()=>preflight.assertAllowed({mode:'api',platform:'youtube',jobId:'new'}),e=>e.code==='POSTING_PREFLIGHT_HOLD'&&e.report.destinations[0].expiry==='expired');
  report=await preflight.check({mode:'api',platform:'tiktok',jobId:'new'});
  assert.equal(report.allowed,true);assert.equal(report.destinations[0].expiry,'unknown');
  credentials.accounts.youtube.expiresAt=iso(now+hour);
  report=await preflight.check({mode:'api',platform:'youtube',jobId:'new'});
  assert.equal(report.destinations[0].checks[0].code,'expires_before_slot');
  credentials.accounts.youtube.expiresAt='invalid';
  assert.equal((await preflight.check({mode:'api',platform:'youtube',jobId:'new'})).allowed,true);
  credentials.accounts.youtube.expiresAt='2030-01-01T01:00:00';
  assert.equal((await preflight.check({mode:'api',platform:'youtube',jobId:'new'})).destinations[0].expiry,'unknown');
  delete credentials.accounts.tiktok.accessToken;
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).destinations[0].checks[0].code,'not_configured');
  credentials.accounts.tiktok.accessToken='PRIVATE_TOKEN';
  credentials.accounts.facebook.pages=[];
  assert.equal((await preflight.check({mode:'api',platform:'facebook',jobId:'new'})).destinations[0].checks[0].code,'page_required');
  report=await preflight.check({...input,at:'bad'});assert.equal(report.allowed,false);assert.equal(report.slot,null);
  assert.equal((await preflight.check({...input,at:iso(now+1000)})).allowed,false);
  assert.equal((await preflight.check({...input,platform:'tiktok',at:iso(now+4*hour)})).slot.at,iso(now+4*hour));
  console.log('PASS account configuration, Page authorization, actual expiry at slot, unknown malformed expiry, explicit scheduling');

  const destination={provider:'api',platform:'tiktok',accountId:'open'};
  assert.equal(await preflight.observeFailure(destination,{message:'maximum video length exceeded'}),null);
  for(const error of [{status:403,message:'Forbidden'},{message:'network timeout'},{message:'token expired'}])assert.equal(providerLimit(error),null);
  for(const error of [{code:'quotaExceeded'},{status:429},{message:'You have reached your daily limit'},{message:'daily limit exceeded'}])assert(providerLimit(error));
  await preflight.observeFailure(destination,{code:'quotaExceeded',message:'PRIVATE_TOKEN',resetAt:iso(now+hour)},{sourceId:'fixture'});
  preflight=make(); // persistence across restart
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,false);
  assert.equal((await preflight.check({...input,platform:'tiktok'})).allowed,true); // provider scope
  assert.equal((await preflight.check({mode:'api',platform:'youtube',jobId:'new'})).allowed,true); // platform scope
  credentials.accounts.tiktok.openId='other';
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,true); // account scope
  credentials.accounts.tiktok.openId='open';
  clock=now+hour;
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,true);
  clock=now;
  await preflight.observeFailure(destination,{status:429}); // no guessed reset
  clock=now+365*24*hour;
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,false);
  await assert.rejects(()=>preflight.clearHold(destination),/Check the limit/);
  await preflight.clearHold(destination,{confirmed:true});
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,true);
  clock=now+1;
  await preflight.clearHold({provider:'buffer',platform:'youtube',accountId:'y'},{confirmed:true});
  assert.equal((await preflight.check({...input,platform:'youtube'})).allowed,true);
  saved[0].lastPolledAt=iso(now+2);clock=now+2;
  await write('buffer-publish-queue.json',saved);
  assert.equal((await preflight.check({...input,platform:'youtube'})).allowed,true); // status polling alone is not a new failure
  saved[0].targets.find(t=>t.service==='youtube').failedAt=iso(now+3);clock=now+3;await write('buffer-publish-queue.json',saved);
  assert.equal((await preflight.check({...input,platform:'youtube'})).allowed,false); // confirmed new failure re-holds
  await write('publishing-records.json',[{id:'legacy',platform:'tiktok',status:'failed',error:'daily limit exceeded'}]);
  assert.equal((await preflight.check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,false);
  await preflight.clearHold(destination,{confirmed:true});
  assert.equal((await make().check({mode:'api',platform:'tiktok',jobId:'new'})).allowed,true); // timestamp unknown recovery
  await write('publishing-records.json',[]);
  assert(! (await fs.readFile(path.join(folder,'posting-preflight.json'),'utf8')).includes('PRIVATE_TOKEN'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(folder,'buffer-publish-queue.json'),'utf8')),saved);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(folder,'publishing-records.json'),'utf8')),[]);
  console.log('PASS persistence, provider/platform/account isolation, real reset only, explicit recovery, no queue/approval/dedupe/backoff mutation');

  // Minimal DOM contract with literal text verifies that provider/account values
  // cannot become HTML and submission never runs on a hold or failed preview.
  const element=()=>({children:[],textContent:'',ownerDocument:{createElement:()=>element()},appendChild(p){this.children.push(p);},replaceChildren(){this.children=[];this.textContent='';}});
  const context=vm.createContext({fetch:()=>assert.fail('UI fetch must be injected')});
  vm.runInContext(await fs.readFile(new URL('../local_video_pipeline/posting_preflight_ui.js',import.meta.url),'utf8'),context);
  const ui=context.PostingPreflightUI,container=element(),button={disabled:false};let submits=0;
  const options={container,button,input,submit:async()=>++submits,fetchImpl:async(url,init)=>{
    assert.equal(url,'/api/studio/posting/preflight');assert.equal(init.headers['x-editor-request'],'1');
    return {ok:true,json:async()=>report};
  }};
  report=await preflight.check({...input,platform:'youtube'});
  await assert.rejects(()=>ui.beforeSubmit(options),/limit/i);assert.equal(submits,0);assert.equal(button.disabled,false);
  report=await preflight.check({...input,platform:'tiktok'});
  report.destinations[0].platform='<img onerror=alert(1)>';
  await ui.beforeSubmit(options);assert.equal(submits,1);
  assert(container.children.some(p=>JSON.stringify(p.children).includes('<img onerror=alert(1)>')));
  const allText=node=>[node.textContent,...(node.children||[]).map(allText)].join(' ');assert(allText(container).toLowerCase().includes('expiry: unknown'));
  assert(container.children.some(p=>p.textContent.includes('Two-hour posting slot:')));
  await assert.rejects(()=>ui.beforeSubmit({...options,fetchImpl:async()=>({ok:false})}),/could not be checked/);assert.equal(submits,1);
  let finish;
  const running=ui.beforeSubmit({...options,fetchImpl:()=>new Promise(resolve=>{finish=resolve;})});
  await assert.rejects(()=>ui.beforeSubmit(options),/already running/);
  finish({ok:true,json:async()=>report});await running;assert.equal(submits,2);
  console.log('PASS UI holds, literal DOM text, unknown expiry and slot display, network failure, duplicate click guard');
}finally{
  globalThis.fetch=originalFetch;
  // Only the exact fresh mkdtemp directory created by this test is removed.
  assert(path.resolve(folder).startsWith(path.resolve(os.tmpdir())+path.sep));
  await fs.rm(folder,{recursive:true,force:true});
}
