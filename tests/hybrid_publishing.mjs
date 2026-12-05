import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createBufferPublisher} from '../local_video_pipeline/buffer_publisher.mjs';
import {createPublishing} from '../local_video_pipeline/publishing.mjs';
import {createPostingPreflight} from '../local_video_pipeline/posting_preflight.mjs';
import {createPublishGuard} from '../local_video_pipeline/publish_guard.mjs';
import {fullyPublished} from '../local_video_pipeline/posted_media_cleanup.mjs';
import {atomicJson,readJson} from '../local_video_pipeline/studio_store.mjs';
const folder=await fs.mkdtemp(path.join(os.tmpdir(),'studio-hybrid-'));
try{
const settings={publishingMode:'buffer',publishingRoutes:{youtube:'api'},library:{}};
await atomicJson(path.join(folder,'studio-data.json'),settings);
const channels=['instagram','tiktok','youtube'].map(service=>({service,id:'buffer-'+service,name:service}));
await atomicJson(path.join(folder,'buffer-channels.json'),channels);
const data={accounts:{youtube:{channelId:'channel-1',name:'Test channel',accessToken:'fake',refreshToken:'fake-refresh',expiresAt:new Date(Date.now()+3600000).toISOString()}},apps:{youtube:{clientId:'fake-client'}},buffer:{apiKey:'fake-buffer'},cloudinary:{approvedOnly:true,cloudName:'fixture',apiKey:'12345',apiSecret:'fake-secret'},uploadSessions:{}};
const vault={read:async()=>structuredClone(data),update:async fn=>fn(data)};
const writes=[];
const fetchImpl=async(url,options={})=>{
 if(String(url).startsWith('https://api.cloudinary.com/')){const id=options.body.get('public_id');return Response.json({secure_url:'https://res.cloudinary.com/fixture/video/upload/final.mp4',public_id:id});}
 if(url==='https://api.buffer.com'){
  const q=JSON.parse(options.body).query;
  if(q.includes('createPost')){assert(!q.includes('buffer-youtube'),'YouTube must not go to Buffer');const service=q.includes('buffer-instagram')?'instagram':'tiktok';writes.push(service);return Response.json({data:{createPost:{post:{id:'post-'+service,status:'sent',externalLink:'https://example.com/'+service}}}});}
  throw Error('Unexpected Buffer call');
 }
 if(String(url).includes('upload/youtube/v3/videos')){writes.push('youtube-init');return new Response('',{status:200,headers:{location:'https://www.googleapis.com/upload/session/one'}});}
 if(url==='https://www.googleapis.com/upload/session/one'){writes.push('youtube-bytes');for await(const chunk of options.body){}return Response.json({id:'yt-final'});}
 throw Error('Unexpected network '+url);
};
const file=path.join(folder,'final.mp4');await fs.writeFile(file,'synthetic video fixture');
const job={id:'video-1',status:'approved',final:file,approvedAt:'approval-1',qualityReport:{pass:true},previewVersion:1,generatedDescription:'Synthetic QA clip',generatedHashtags:['#test']};
const publisher=createBufferPublisher({folder,vault,fetchImpl,channels}),direct=createPublishing({folder,vault,fetchImpl});
let result=await publisher.enqueueApproved(job);
assert.equal(result.record.targets.find(t=>t.service==='youtube').provider,'api');
const preflight=createPostingPreflight({folder,vault,channels});
await atomicJson(path.join(folder,'posting-preflight.json'),{version:1,holds:{[JSON.stringify(['buffer','youtube','buffer-youtube'])]:{provider:'buffer',platform:'youtube',accountId:'buffer-youtube',kind:'provider_limit',resetAt:null}},cleared:{}});
const report=await preflight.check({mode:'buffer',jobId:job.id});assert.equal(report.destinations.find(d=>d.platform==='youtube').provider,'api');assert(report.allowed);
await publisher.processOne({jobById:async()=>job});
assert.deepEqual(writes.sort(),['instagram','tiktok']);
let api=(await direct.records())[0];assert.equal(api.platform,'youtube');assert.equal(api.privacy,'public');
assert.equal(api.status,'queued');
await direct.processOne({jobById:async()=>job});
api=(await direct.records())[0];assert.equal(api.status,'published');assert.equal(api.externalId,'yt-final');
await publisher.processOne({jobById:async()=>job});
result=(await publisher.records())[0];assert.equal(result.status,'published');assert.equal(result.targets.find(t=>t.service==='youtube').url,'https://youtu.be/yt-final');
assert(fullyPublished(job.id,[result],await direct.records()));
assert(!fullyPublished(job.id,[result],[]),'mirror alone must never authorize deletion');
await publisher.enqueueApproved(job);await direct.processOne({jobById:async()=>job});await publisher.processOne({jobById:async()=>job});
assert.equal(writes.filter(x=>x==='youtube-init').length,1);assert.equal(writes.length,4);
// Accepted legacy Buffer records retain their provider in preflight and reject a cross-provider duplicate.
const legacy={...result,id:'legacy',jobId:'legacy-video',targets:channels.map(c=>({...c,status:'scheduled',bufferPostId:'old-'+c.service}))};
await atomicJson(path.join(folder,'buffer-publish-queue.json'),[result,legacy]);
const legacyReport=await preflight.check({mode:'buffer',jobId:'legacy-video'});assert.equal(legacyReport.destinations.find(d=>d.platform==='youtube').provider,'buffer');
assert.equal(legacyReport.destinations.find(d=>d.platform==='youtube').allowed,false);
await assert.rejects(createPublishGuard(folder).claim({owner:'api:attempt-legacy',recordId:'attempt-legacy',jobId:legacy.jobId,hash:'different',platform:'youtube'}),/Duplicate prevented/);
const future=new Date(Date.now()+6*3600000).toISOString();settings.library['video-2']={publishAt:future};await atomicJson(path.join(folder,'studio-data.json'),settings);
const nextFile=path.join(folder,'next.mp4');await fs.writeFile(nextFile,'different synthetic video');const next={...job,id:'video-2',final:nextFile};
await publisher.enqueueApproved(next);await publisher.processOne({jobById:async id=>id===next.id?next:job});
const scheduled=(await direct.records()).find(p=>p.jobId===next.id);assert.equal(scheduled.status,'scheduled');
const pack=(await publisher.records()).find(r=>r.jobId===next.id);assert.equal(scheduled.at,pack.scheduledAt);
await direct.processOne({jobById:async()=>next});assert.equal(writes.filter(x=>x==='youtube-init').length,1,'future direct upload must wait');
console.log('PASS hybrid approval: Instagram/TikTok Buffer only, YouTube direct public upload, mirror completion, repeated approvals deduplicated, legacy routes preserved; zero real network/posts');
}finally{await fs.rm(folder,{recursive:true,force:true});}
