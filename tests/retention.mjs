import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createPostedMediaCleanup} from '../local_video_pipeline/posted_media_cleanup.mjs';
import {atomicJson,readJson,mutateJson} from '../local_video_pipeline/studio_store.mjs';
import {createRetentionApi,readRetention,withRetentionLock,safeBackupFolder,exportRetentionMedia,verifyRetentionBackup,fingerprint,assertRetentionCommandAllowed} from '../local_video_pipeline/retention_api.mjs';

// Every write/deletion is confined to this test's unique temporary fixture.
// No server imports, live project paths, network requests, or posts.
async function fixture(t,{pid=false}={}){
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'retention-test-')),root=path.join(base,'app'),folder=path.join(root,'local_video_pipeline'),backup=path.join(base,'backup');
 await fs.mkdir(path.join(folder,'jobs','video-1'),{recursive:true});await fs.mkdir(backup);
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const source=path.join(folder,'jobs','video-1','source.mp4');await fs.writeFile(source,Buffer.from([0,1,2,3,255]));
 await fs.writeFile(path.join(folder,'jobs','video-1','credentials.json'),'SECRET_DO_NOT_EXPORT');
 const job={id:'video-1',status:'approved',approvedAt:'approval',previewVersion:1,...(pid?{pid:'native-1'}:{})};
 await atomicJson(path.join(folder,'standalone-state.json'),{jobs:[job]});
 await atomicJson(path.join(folder,'studio-data.json'),{maintenance:{autoDeletePostedMedia:true},library:{'video-1':{title:'Preserve me',favorite:true}}});
 await atomicJson(path.join(folder,'publishing-records.json'),[{jobId:job.id,status:'published',externalId:'fake-test-post',approvedAt:job.approvedAt,previewVersion:1}]);
 const native=path.join(root,'runtime','workspace','native-1');if(pid){await fs.mkdir(native,{recursive:true});await fs.writeFile(path.join(native,'native.mp4'),'native media');await fs.writeFile(path.join(native,'token.json'),'SECRET_NATIVE');}
 const calls=[];
 const fetchImpl=async(url,options={})=>{calls.push(options.method||'GET');assert.equal(url,'http://127.0.0.1:8793/projects/native-1');if(options.method==='DELETE'){await fs.rm(native,{recursive:true});return Response.json({ok:true});}return Response.json({work_dir:native});};
 const cleanup=createPostedMediaCleanup(root,{fetchImpl});
 const api=createRetentionApi({root,reply:(res,data,status=200)=>Object.assign(res,{data,status}),body:async req=>req.input});
 return {base,root,folder,backup,source,native,job,calls,cleanup,api};
}

test('pin blocks all local and native cleanup; unpin preserves other records',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{pinned:true});
 assert.equal((await f.cleanup.sweep({apply:true})).jobs.length,0);await fs.access(f.source);await fs.access(f.native);assert.deepEqual(f.calls,[]);
 await f.api.save(f.job.id,{pinned:false});assert.equal((await f.cleanup.sweep({apply:true})).files,1);assert.deepEqual(f.calls,['GET','DELETE']);
 const data=await readJson(path.join(f.folder,'studio-data.json'));assert.equal(data.library[f.job.id].title,'Preserve me');assert.equal(data.library[f.job.id].favorite,true);
 await fs.access(path.join(f.folder,'jobs',f.job.id,'credentials.json'));
});
test('backup verifies local and native bytes, excludes credentials, supports repeat sweep',async t=>{
 const f=await fixture(t,{pid:true});const expected=await fingerprint(f.source);
 await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const dry=await f.cleanup.sweep();assert.equal(dry.files,1);assert.deepEqual(f.calls,[]);assert.deepEqual(await fs.readdir(f.backup),[]);
 const result=await f.cleanup.sweep({apply:true});assert.deepEqual(result.jobs[0].errors,[]);assert.equal(result.jobs[0].backup.status,'verified');assert.equal(result.jobs[0].backup.files,2);
 const exported=result.jobs[0].backup.folder,manifest=await readJson(path.join(exported,'manifest.json'));
 assert.equal(manifest.files[0].sha256,expected.sha256);assert.equal(manifest.files[0].bytes,expected.bytes);
 assert.deepEqual((await fs.readdir(exported)).sort(),['00001.mp4','00002.mp4','manifest.json']);
 assert(!JSON.stringify(manifest).includes('SECRET'));await assert.rejects(fs.access(f.source));await assert.rejects(fs.access(f.native));
 assert.equal((await f.cleanup.sweep({apply:true})).files,0);assert.equal(f.calls.filter(x=>x==='DELETE').length,1);
});
test('invalid or missing backup fails closed before local/native deletion or delivery cancellation',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});await fs.rmdir(f.backup);
 await atomicJson(path.join(f.folder,'telegram-deliveries.json'),[{jobId:f.job.id,status:'queued'}]);
 const result=await f.cleanup.sweep({apply:true});assert.match(result.jobs[0].errors[0].error,/Backup required/);await fs.access(f.source);await fs.access(f.native);assert(!f.calls.includes('DELETE'));
 assert.equal((await readJson(path.join(f.folder,'telegram-deliveries.json')))[0].status,'queued');
});
test('corrupt copy during automatic backup blocks every deletion',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const copy=fs.copyFile;t.mock.method(fs,'copyFile',async(source,destination,flags)=>{const relative=path.relative(await fs.realpath(f.backup),path.join(await fs.realpath(path.dirname(destination)),path.basename(destination)));assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));await copy(source,destination,flags);await fs.writeFile(destination,'corrupt');});
 const result=await f.cleanup.sweep({apply:true});assert.match(result.jobs[0].errors[0].error,/verification failed/);assert.equal(result.files,0);assert(!f.calls.includes('DELETE'));await fs.access(f.source);await fs.access(f.native);
});
test('unavailable native API with required backup preserves local media too',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const cleanup=createPostedMediaCleanup(f.root,{fetchImpl:async()=>{throw Error('fake offline');}});
 const result=await cleanup.sweep({apply:true});assert.match(result.jobs[0].errors[0].error,/fake offline/);await fs.access(f.source);await fs.access(f.native);
});
test('external native runtime exports safely and backup inside its workspace is rejected',async t=>{
 const f=await fixture(t,{pid:true}),external=path.join(f.base,'engine','workspace','native-1');await fs.mkdir(path.dirname(external),{recursive:true});await fs.rename(f.native,external);
 const inside=path.join(external,'backup');await fs.mkdir(inside);await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:inside});
 let deleted=false;const cleanup=createPostedMediaCleanup(f.root,{fetchImpl:async(url,options)=>{if(options.method==='DELETE'){deleted=true;await fs.rm(external,{recursive:true});return Response.json({ok:true});}return Response.json({work_dir:external});}});
 assert.match((await cleanup.sweep({apply:true})).jobs[0].errors[0].error,/separate from/);assert.equal(deleted,false);await fs.access(f.source);
 await f.api.save(f.job.id,{backupFolder:f.backup});assert.deepEqual((await cleanup.sweep({apply:true})).jobs[0].errors,[]);assert.equal(deleted,true);
});
test('changed or corrupted export is rejected by bytes/hash verification',async t=>{
 const f=await fixture(t);const exported=await exportRetentionMedia(f.root,f.job.id,f.backup,[f.source]);await verifyRetentionBackup(exported);
 await fs.writeFile(path.join(exported.folder,'00001.mp4'),Buffer.from([0,1,2,3,254]));await assert.rejects(verifyRetentionBackup(exported),/changed/);await fs.access(f.source);
 const second=await exportRetentionMedia(f.root,f.job.id,f.backup,[f.source]);await fs.writeFile(f.source,'changed source');await assert.rejects(verifyRetentionBackup(second),/changed/);
});
test('backup safety rejects app, ancestor, relative and credential folders',async t=>{
 const f=await fixture(t);for(const dir of [f.root,f.folder,f.base,'relative'])await assert.rejects(safeBackupFolder(f.root,dir));
 const secrets=path.join(f.base,'.ssh');await fs.mkdir(secrets);await assert.rejects(safeBackupFolder(f.root,secrets));
});
test('backup safety rejects linked folders when OS permits fixture links',async t=>{
 const f=await fixture(t),link=path.join(f.base,'linked');
 try{await fs.symlink(f.backup,link,process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('OS sandbox does not permit creation of test links');return;}throw e;}
 await assert.rejects(safeBackupFolder(f.root,link),/links/);
});
test('lock prevents pin/save and a second sweep racing an export; errors release lock',async t=>{
 const f=await fixture(t);await withRetentionLock(f.root,async()=>{await assert.rejects(f.api.save(f.job.id,{pinned:true}),/busy/);await assert.rejects(f.cleanup.sweep({apply:true}),/busy/);});
 await assert.rejects(withRetentionLock(f.root,()=>{throw Error('test interruption');}),/interruption/);await f.api.save(f.job.id,{pinned:true});assert.equal((await readRetention(f.root)).videos[f.job.id].pinned,true);
});
const guardFile=f=>path.join(f.folder,'retention-state.json.guard');
const ownerRecord=pid=>({version:1,pid,hostname:os.hostname(),token:randomUUID(),createdAt:'2000-01-01T00:00:00.000Z'});
async function deadOwnerPid(){
 // Obtain a real exited test-process PID rather than guessing a nonexistent PID.
 const child=spawn(process.execPath,['-e','process.exit(0)'],{stdio:'ignore',windowsHide:true});
 const [code]=await once(child,'exit');assert.equal(code,0);
 assert.throws(()=>process.kill(child.pid,0),{code:'ESRCH'});return child.pid;
}
test('dead owner is recovered and replaced with durable current-process metadata',async t=>{
 const f=await fixture(t),file=guardFile(f),stale=ownerRecord(await deadOwnerPid());await fs.writeFile(file,JSON.stringify(stale));
 await withRetentionLock(f.root,async()=>{
  const current=await readJson(file);assert.equal(current.pid,process.pid);assert.equal(current.hostname,os.hostname());assert.notEqual(current.token,stale.token);assert(Number.isFinite(Date.parse(current.createdAt)));
  await assert.rejects(fs.access(file+'.recovery'),{code:'ENOENT'});
 });
 await assert.rejects(fs.access(file),{code:'ENOENT'});
});
test('live owner is never stolen regardless of lock age or old mtime',async t=>{
 const f=await fixture(t),file=guardFile(f),live=JSON.stringify(ownerRecord(process.pid));await fs.writeFile(file,live);await fs.utimes(file,new Date(0),new Date(0));
 let ran=false;await assert.rejects(withRetentionLock(f.root,()=>{ran=true;}),/busy/);assert.equal(ran,false);assert.equal(await fs.readFile(file,'utf8'),live);
 await assert.rejects(fs.access(file+'.recovery'),{code:'ENOENT'});
});
test('two stale-lock contenders admit exactly one owner without deleting its lock',{timeout:10000},async t=>{
 const f=await fixture(t),file=guardFile(f);await fs.writeFile(file,JSON.stringify(ownerRecord(await deadOwnerPid())));
 let enteredResolve,releaseResolve;const entered=new Promise(resolve=>{enteredResolve=resolve;}),release=new Promise(resolve=>{releaseResolve=resolve;});
 let active=0,maxActive=0;
 const contender=()=>withRetentionLock(f.root,async()=>{active++;maxActive=Math.max(maxActive,active);enteredResolve();try{await release;}finally{active--;}}).then(()=>({ok:true}),error=>({ok:false,error}));
 const contenders=[contender(),contender()];
 try{
  await entered;const loser=await Promise.race(contenders);assert.equal(loser.ok,false);assert.match(loser.error.message,/busy/);
  const winner=await readJson(file);assert.equal(winner.pid,process.pid);
  await assert.rejects(withRetentionLock(f.root,()=>assert.fail('third contender entered')),/busy/);
  assert.equal((await readJson(file)).token,winner.token);
 }finally{releaseResolve();}
 const results=await Promise.all(contenders);assert.equal(results.filter(r=>r.ok).length,1);assert.equal(maxActive,1);await assert.rejects(fs.access(file),{code:'ENOENT'});
});
test('normal acquirer winning the recovery gap keeps its fresh lock',{timeout:10000},async t=>{
 const f=await fixture(t),file=guardFile(f);await fs.writeFile(file,JSON.stringify(ownerRecord(await deadOwnerPid())));
 let gapResolve,resumeResolve,enteredResolve,releaseResolve;
 const gap=new Promise(r=>{gapResolve=r;}),resume=new Promise(r=>{resumeResolve=r;}),entered=new Promise(r=>{enteredResolve=r;}),release=new Promise(r=>{releaseResolve=r;});
 const unlink=fs.unlink;let paused=false;
 t.mock.method(fs,'unlink',async target=>{await unlink(target);if(target===file&&!paused){paused=true;gapResolve();await resume;}});
 const recovering=withRetentionLock(f.root,()=>assert.fail('recovery stole fresh lock')).then(()=>({ok:true}),error=>({ok:false,error}));
 await gap;
 const normal=withRetentionLock(f.root,async()=>{enteredResolve();await release;});
 try{await entered;const owner=await readJson(file);resumeResolve();const result=await recovering;assert.equal(result.ok,false);assert.match(result.error.message,/busy/);assert.equal((await readJson(file)).token,owner.token);}
 finally{resumeResolve();releaseResolve();await normal;}
 await assert.rejects(fs.access(file),{code:'ENOENT'});
});
test('empty, malformed, foreign-host and invalid-PID locks fail closed',async t=>{
 const f=await fixture(t),file=guardFile(f);
 for(const text of ['', '{bad json', 'null',JSON.stringify({pid:process.pid}),JSON.stringify({...ownerRecord(process.pid),pid:0}),JSON.stringify({...ownerRecord(process.pid),pid:1.5}),JSON.stringify({...ownerRecord(process.pid),pid:2147483648}),JSON.stringify({...ownerRecord(process.pid),hostname:'different-computer'}),JSON.stringify({...ownerRecord(process.pid),token:''})]){
  await fs.writeFile(file,text);await assert.rejects(withRetentionLock(f.root,()=>assert.fail('invalid owner entered')),/busy/);assert.equal(await fs.readFile(file,'utf8'),text);
 }
});
test('unreadable locks and ambiguous process probes fail closed',async t=>{
 const f=await fixture(t),file=guardFile(f),text=JSON.stringify(ownerRecord(await deadOwnerPid()));await fs.writeFile(file,text);
 const read=fs.readFile;const unreadable=t.mock.method(fs,'readFile',async(target,...args)=>{if(target===file)throw Object.assign(Error('test access denied'),{code:'EACCES'});return read(target,...args);});
 await assert.rejects(withRetentionLock(f.root,()=>assert.fail('unreadable lock entered')),/busy/);unreadable.mock.restore();assert.equal(await fs.readFile(file,'utf8'),text);
 const kill=process.kill;t.mock.method(process,'kill',function(pid,signal){if(pid===JSON.parse(text).pid&&signal===0)throw Object.assign(Error('test uncertain owner'),{code:'EPERM'});return kill.call(process,pid,signal);});
 await assert.rejects(withRetentionLock(f.root,()=>assert.fail('uncertain owner entered')),/busy/);assert.equal(await fs.readFile(file,'utf8'),text);
});
test('an existing recovery guard fails closed without touching either record',async t=>{
 const f=await fixture(t),file=guardFile(f),text=JSON.stringify(ownerRecord(await deadOwnerPid()));await fs.writeFile(file,text);await fs.writeFile(file+'.recovery','unverifiable recovery');
 await assert.rejects(withRetentionLock(f.root,()=>assert.fail('parallel recovery entered')),/busy/);assert.equal(await fs.readFile(file,'utf8'),text);assert.equal(await fs.readFile(file+'.recovery','utf8'),'unverifiable recovery');
});
test('HTTP route validates origin, method, video existence, body and preserves partial policies',async t=>{
 const f=await fixture(t),url=new URL('http://localhost:9000/api/studio/retention/'+f.job.id);
 const req={method:'POST',headers:{host:'localhost:9000',origin:'http://localhost:9000','x-editor-request':'1'},input:{pinned:true}},res={};
 assert(await f.api.handle(req,res,url));assert.equal(res.status,200);assert.equal(res.data.pinned,true);
 for(const patch of [{headers:{...req.headers,origin:'https://evil.test'}},{method:'DELETE'},{input:{pinned:'false'}},{input:{backupBeforeDelete:true}},{input:{__unknown:true}}]){const output={};await f.api.handle({...req,...patch},output,url);assert(output.status>=400);}
 const missing={};await f.api.handle(req,missing,new URL('http://localhost:9000/api/studio/retention/missing'));assert.equal(missing.status,404);
 await f.api.save(f.job.id,{backupFolder:f.backup});assert.equal((await f.api.get(f.job.id)).pinned,true);
});
test('pending publication and shared pinned native projects remain protected',async t=>{
 const f=await fixture(t,{pid:true});await atomicJson(path.join(f.folder,'publishing-records.json'),[{jobId:f.job.id,status:'submitted',externalId:'fake'}]);assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);
 await atomicJson(path.join(f.folder,'publishing-records.json'),[{jobId:f.job.id,status:'published',externalId:'fake',approvedAt:'approval',previewVersion:1}]);
 await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[f.job,{id:'protected',pid:'native-1',pinned:true}]});await f.cleanup.sweep({apply:true});assert.deepEqual(f.calls,[]);await fs.access(f.native);
});

// Exercise the integration contract without editing the user's studio_store.
async function enqueueWithRetention(f,item){
 return mutateJson(path.join(f.folder,'control-queue.json'),[],async queue=>{
  const data=await readJson(path.join(f.folder,'studio-data.json'),{});
  assertRetentionCommandAllowed(data.library?.[item.jobId]?.mediaCleanup,item.action);
  if(item.action==='compose')for(const id of item.payload?.clips||[])assertRetentionCommandAllowed(data.library?.[id]?.mediaCleanup,'compose');
  queue.push(item);return item;
 });
}
async function noGlobalLocks(f){
 for(const name of ['control-queue.json','studio-data.json','posted-media-cleanup.json'])await assert.rejects(fs.access(path.join(f.folder,name+'.lock')),{code:'ENOENT'});
}
test('unrelated enqueue succeeds during long export/deletion; same-job edits and composition sources are blocked',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const copy=fs.copyFile;let exported=false,deleted=false;
 t.mock.method(fs,'copyFile',async(...args)=>{
  if(!exported){exported=true;await noGlobalLocks(f);
   const data=await readJson(path.join(f.folder,'studio-data.json'));assert.equal(data.library[f.job.id].mediaCleanup.status,'exporting');assert.equal(data.library[f.job.id].mediaCleanup.owner.pid,process.pid);
   // Age does not permit editing or require keeping any global queue lock.
   data.library[f.job.id].mediaCleanup.startedAt='2000-01-01T00:00:00Z';await atomicJson(path.join(f.folder,'studio-data.json'),data);
   await enqueueWithRetention(f,{id:'unrelated-export',jobId:'other-video',action:'rerender',status:'queued'});
   await assert.rejects(enqueueWithRetention(f,{jobId:f.job.id,action:'rerender',status:'queued'}),/exporting/);
   await assert.rejects(enqueueWithRetention(f,{jobId:'other-video',action:'compose',payload:{clips:[f.job.id]},status:'queued'}),/exporting/);
  }return copy(...args);
 });
 const unlink=fs.unlink;t.mock.method(fs,'unlink',async file=>{
  if(file===f.source){deleted=true;await noGlobalLocks(f);const data=await readJson(path.join(f.folder,'studio-data.json'));assert.equal(data.library[f.job.id].mediaCleanup.status,'deleting');await enqueueWithRetention(f,{id:'unrelated-delete',jobId:'other-video',action:'rerender',status:'queued'});await assert.rejects(enqueueWithRetention(f,{jobId:f.job.id,action:'rerender',status:'queued'}),/cleaning/);}
  return unlink(file);
 });
 const result=await f.cleanup.sweep({apply:true});assert.deepEqual(result.jobs[0].errors,[]);assert(exported&&deleted);
 assert.deepEqual((await readJson(path.join(f.folder,'control-queue.json'))).map(c=>c.id),['unrelated-export','unrelated-delete']);
});
test('failed export releases its job marker and keeps edits available',async t=>{
 const f=await fixture(t);await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});await fs.rmdir(f.backup);
 await f.cleanup.sweep({apply:true});assert.equal((await readJson(path.join(f.folder,'studio-data.json'))).library[f.job.id].mediaCleanup,undefined);
 await enqueueWithRetention(f,{jobId:f.job.id,action:'rerender',status:'queued'});await fs.access(f.source);
});
test('stale exporting marker recovers only for a provably dead owner',async t=>{
 const dead=await deadOwnerPid();
 for(const [owner,recover] of [[ownerRecord(dead),true],[ownerRecord(process.pid),false],[{},false]]){
  const f=await fixture(t);await mutateJson(path.join(f.folder,'studio-data.json'),{},data=>{data.library[f.job.id].mediaCleanup={status:'exporting',owner,startedAt:'2000-01-01T00:00:00Z'};});
  const result=await f.cleanup.sweep({apply:true});assert.equal(result.files,recover?1:0);
  if(!recover){await fs.access(f.source);assert.equal((await readJson(path.join(f.folder,'studio-data.json'))).library[f.job.id].mediaCleanup.status,'exporting');}
 }
});
test('dead export recovery never removes a newer unposted edit',async t=>{
 const f=await fixture(t),dead=await deadOwnerPid();
 await mutateJson(path.join(f.folder,'studio-data.json'),{},data=>{data.library[f.job.id].mediaCleanup={status:'exporting',owner:ownerRecord(dead),approval:{approvedAt:'old',previewVersion:1}};});
 await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[{...f.job,approvedAt:'new',previewVersion:2}]});
 assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);await enqueueWithRetention(f,{jobId:f.job.id,action:'rerender',status:'queued'});
});
test('approval, preview version, timestamp, and pins changed during export protect local/native media',async t=>{
 for(const change of ['approval','previewVersion','updatedAt','pinned']){
  const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
  const copy=fs.copyFile;let changed=false;const mocked=t.mock.method(fs,'copyFile',async(...args)=>{await copy(...args);if(changed)return;changed=true;
   if(change==='pinned')await mutateJson(path.join(f.folder,'studio-data.json'),{},data=>{data.library[f.job.id].pinned=true;});
   else await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[{...f.job,...(change==='approval'?{approvedAt:'new'}:change==='previewVersion'?{previewVersion:2}:{updatedAt:'new'})}]});
  });
  try{assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);await fs.access(f.native);assert(!f.calls.includes('DELETE'));}finally{mocked.mock.restore();}
 }
});
test('newer media arriving during deletion verification is retained',async t=>{
 const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const stat=fs.stat;let changed=false;t.mock.method(fs,'stat',async(file,...args)=>{
  const value=await stat(file,...args);if(file===f.source&&!changed){changed=true;await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[{...f.job,previewVersion:2}]});await fs.writeFile(f.source,'newer edit bytes');}return value;
 });
 const result=await f.cleanup.sweep({apply:true});assert.equal(result.files,0);assert.equal(await fs.readFile(f.source,'utf8'),'newer edit bytes');await fs.access(f.native);assert(!f.calls.includes('DELETE'));
});
test('unpublished composition dependencies added during export block cleanup; current published dependencies allow it',async t=>{
 for(const published of [false,true]){
  const f=await fixture(t,{pid:true});await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
  const dependent={id:'dependent',status:'approved',approvedAt:'dependent-approval',previewVersion:1,composition:{clips:[f.job.id]}};
  const copy=fs.copyFile;let added=false;const mocked=t.mock.method(fs,'copyFile',async(...args)=>{await copy(...args);if(added)return;added=true;await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[f.job,dependent]});if(published)await mutateJson(path.join(f.folder,'publishing-records.json'),[],rows=>{rows.push({jobId:dependent.id,status:'published',externalId:'fake-dependent',approvedAt:dependent.approvedAt,previewVersion:1});});});
  try{const result=await f.cleanup.sweep({apply:true});if(published){assert.equal(result.files,1);assert(f.calls.includes('DELETE'));}else{assert.equal(result.files,0);await fs.access(f.source);await fs.access(f.native);assert(!f.calls.includes('DELETE'));}}finally{mocked.mock.restore();}
 }
});
test('dependent publication from an older approval does not release its source media',async t=>{
 const f=await fixture(t,{pid:true}),dependent={id:'dependent',status:'approved',approvedAt:'new-approval',previewVersion:2,composition:{clips:[f.job.id]}};
 await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[f.job,dependent]});await mutateJson(path.join(f.folder,'publishing-records.json'),[],rows=>{rows.push({jobId:dependent.id,status:'published',externalId:'fake-old',approvedAt:'old-approval',previewVersion:1});});
 assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);await fs.access(f.native);
});
test('dependent edits still queued or awaiting review protect composition sources',async t=>{
 for(const mode of ['queued','review']){
  const f=await fixture(t,{pid:true}),dependent={id:'dependent',status:mode==='review'?'waiting_for_approval':'approved',approvedAt:'approval',previewVersion:1,composition:{clips:[f.job.id]}};
  await atomicJson(path.join(f.folder,'standalone-state.json'),{jobs:[f.job,dependent]});await mutateJson(path.join(f.folder,'publishing-records.json'),[],rows=>{rows.push({jobId:dependent.id,status:'published',externalId:'fake-old',approvedAt:'approval',previewVersion:1});});
  if(mode==='queued')await atomicJson(path.join(f.folder,'control-queue.json'),[{jobId:dependent.id,action:'rerender',status:'queued'}]);
  assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);await fs.access(f.native);
 }
});
test('queued same-job edit during export prevents deletion and is never overwritten',async t=>{
 const f=await fixture(t);await f.api.save(f.job.id,{backupBeforeDelete:true,backupFolder:f.backup});
 const copy=fs.copyFile;let queued=false;t.mock.method(fs,'copyFile',async(...args)=>{await copy(...args);if(queued)return;queued=true;
  // Simulate a legacy caller lacking the new enqueue guard; final safety must
  // still retain its command and media rather than overwriting the queue.
  await mutateJson(path.join(f.folder,'control-queue.json'),[],rows=>{rows.push({id:'legacy-edit',jobId:f.job.id,action:'rerender',status:'queued'});});
 });
 assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);assert.equal((await readJson(path.join(f.folder,'control-queue.json')))[0].id,'legacy-edit');
});
test('recovered export retains earlier partial-cleanup history and protects newer approvals',async t=>{
 const f=await fixture(t),dead=await deadOwnerPid(),previous={status:'retry_needed',approval:{approvedAt:'older-approval',previewVersion:0},files:3};
 await mutateJson(path.join(f.folder,'studio-data.json'),{},data=>{data.library[f.job.id].mediaCleanup={status:'exporting',owner:ownerRecord(dead),previousCleanup:previous};});
 assert.equal((await f.cleanup.sweep({apply:true})).files,0);await fs.access(f.source);assert.deepEqual((await readJson(path.join(f.folder,'studio-data.json'))).library[f.job.id].mediaCleanup,previous);
});
