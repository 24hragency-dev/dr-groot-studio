import fs from 'node:fs/promises';import path from 'node:path';
import {readJson,mutateJson} from './studio_store.mjs';
import {withRetentionLock,readRetention,exportRetentionMedia,verifyRetentionBackup,checkedDirectory,fingerprint,retentionMedia,safeBackupFolder,recoverStaleRetentionExports} from './retention_api.mjs';
const media=/\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|aac|flac|ogg)$/i;
const inside=(parent,file)=>{const rel=path.relative(parent,file);return !!rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
export function fullyPublished(jobId,buffer=[],direct=[]){
 const b=buffer.filter(r=>r.jobId===jobId&&(r.status!=='cancelled'||r.targets?.some(t=>t.bufferPostId||t.directRecordId)));
 const d=direct.filter(r=>r.jobId===jobId&&(r.status!=='cancelled'||r.externalId||r.attempts>0));
 return b.length+d.length>0&&b.every(r=>r.status==='published'&&r.targets?.length>0&&r.targets.every(t=>t.status==='published'&&(t.provider==='api'?!!t.externalId&&d.some(p=>p.id===t.directRecordId&&p.platform===t.service&&p.status==='published'&&p.externalId===t.externalId):!!t.bufferPostId)))&&d.every(r=>r.status==='published'&&!!r.externalId);
}
export function createPostedMediaCleanup(root,{fetchImpl=fetch}={}){
 root=path.resolve(root);
 const folder=path.join(root,'local_video_pipeline'),storeFile=path.join(folder,'studio-data.json'),controlFile=path.join(folder,'control-queue.json');
 async function snapshot(){
  const names=['standalone-state.json','buffer-publish-queue.json','publishing-records.json','control-queue.json','video-queue.json','telegram-deliveries.json','studio-data.json'];
  const [state,buffer,direct,controls,queue,deliveries,settings]=await Promise.all(names.map((name,i)=>readJson(path.join(folder,name),[0,6].includes(i)?{}:[])));
  return {state,buffer,direct,controls,queue,deliveries,settings,retention:await readRetention(root)};
 }
 function published(job,s){
  return job.status==='approved'&&!!job.approvedAt&&fullyPublished(job.id,s.buffer,s.direct)&&[...s.buffer,...s.direct].filter(r=>r.jobId===job.id&&r.status==='published').every(r=>r.approvedAt===job.approvedAt&&(r.previewVersion===undefined||(r.previewVersion||0)===(job.previewVersion||0)));
 }
 const busy=(id,s)=>s.state.activeJob?.id===id&&s.state.activeJob?.status==='running'||s.controls.some(c=>c.jobId===id&&['queued','processing'].includes(c.status))||s.queue.some(q=>(q.jobId||q.id)===id&&['queued','running','paused'].includes(q.status))||s.deliveries.some(d=>d.jobId===id&&d.status==='sending');
 const revision=job=>({approvedAt:job.approvedAt,previewVersion:job.previewVersion||0,pid:job.pid||null,preview:job.preview||null,final:job.final||null,updatedAt:job.updatedAt||null});
 const sameRevision=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function eligible(job,s){
  const current=s.state.jobs?.find(j=>j.id===job.id),policy=s.retention.videos?.[job.id]||{},prior=s.settings.library?.[job.id]?.mediaCleanup;
  if(!current||current.status!=='approved'||!current.approvedAt||!sameRevision(revision(current),revision(job))||!published(current,s))return false;
  if(current.pinned===true||policy.pinned===true||s.settings.library?.[job.id]?.pinned===true||!s.settings.maintenance?.autoDeletePostedMedia)return false;
  if(prior?.approval&&!sameRevision(prior.approval,revision(job)))return false;
  if(busy(job.id,s))return false;
  // A fully published dependent is safe only for its current approval/version.
  if((s.state.jobs||[]).some(other=>other.id!==job.id&&other.composition?.clips?.some(clip=>(typeof clip==='string'?clip:clip?.jobId)===job.id)&&(!published(other,s)||busy(other.id,s))))return false;
  if(s.controls.some(c=>c.jobId!==job.id&&['queued','processing'].includes(c.status)&&c.action==='compose'&&c.payload?.clips?.includes(job.id)))return false;
  return true;
 }
 async function sweep({apply=false}={}){return withRetentionLock(root,async owner=>{
  if(apply)await mutateJson(controlFile,[],()=>mutateJson(storeFile,{},recoverStaleRetentionExports));
  const initial=await snapshot(),{state,buffer,direct,queue,deliveries,settings}=initial;
  if(apply&&!settings.maintenance?.autoDeletePostedMedia)return {enabled:false,files:0,bytes:0,jobs:[]};
  const result={enabled:!!settings.maintenance?.autoDeletePostedMedia,dryRun:!apply,files:0,bytes:0,jobs:[]};
  const realRoot=await fs.realpath(root);
  const safeFile=async file=>{if(!inside(root,path.resolve(file)))return false;const stat=await fs.lstat(file).catch(()=>null);if(!stat?.isFile()||stat.isSymbolicLink())return false;return inside(realRoot,await fs.realpath(file));};
  for(const job of state.jobs||[]){
   if(!/^[A-Za-z0-9-]+$/.test(job.id))continue;
   const policy=initial.retention.videos?.[job.id]||{},prior=settings.library?.[job.id]?.mediaCleanup;
   // Dry-run eligibility is independent of the global enabled switch.
   const previewSnapshot=apply?initial:{...initial,settings:{...settings,maintenance:{...settings.maintenance,autoDeletePostedMedia:true}}};
   if(!eligible(job,previewSnapshot)||['exporting','deleting'].includes(prior?.status))continue;
   if(prior?.status==='complete'&&(!job.pid||['deleted','already_removed','shared_project_retained'].includes(prior.nativeProject?.status)))continue;
   const candidates=new Set(),others=new Set((state.jobs||[]).filter(j=>j.id!==job.id).flatMap(j=>[j.preview,j.final]).filter(Boolean).map(f=>path.resolve(f)));
   async function scan(dir,match=()=>true){const real=await fs.realpath(dir).catch(()=>null);if(!real||!inside(realRoot,real))return;for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory())await scan(file,match);else if(media.test(e.name)&&match(e.name))candidates.add(file);}}
   await scan(path.join(folder,'jobs',job.id));await scan(path.join(folder,'versions',job.id));
   await scan(path.join(folder,'previews'),n=>n===`preview-${job.id}.mp4`||n.startsWith(`preview-${job.id}-`));
   await scan(path.join(root,'outputs'),n=>n===`final-${job.id}.mp4`||n.startsWith(`final-${job.id}-`));
   await scan(path.join(root,'work','telegram-previews'),n=>n.startsWith(`preview-${job.id}-`)||n.startsWith(`${job.id}-`));
   for(const d of deliveries.filter(d=>d.jobId===job.id))if(d.file&&inside(path.join(root,'work','telegram-deliveries'),path.resolve(d.file)))candidates.add(path.resolve(d.file));
   for(const q of queue.filter(q=>(q.jobId||q.id)===job.id)){const file=q.input?.localFile;if(file&&inside(path.join(folder,'inbox'),path.resolve(file))&&!queue.some(other=>(other.jobId||other.id)!==job.id&&other.input?.localFile===file))candidates.add(path.resolve(file));}
   const entry={jobId:job.id,files:0,bytes:0,errors:[]};
   let reserved=false,removed=false,backup=null,previousCleanup=null;
   const owns=marker=>marker?.owner?.token===owner.token;
   const stillSafe=async()=>{const s=await snapshot();return eligible(job,s)&&owns(s.settings.library?.[job.id]?.mediaCleanup);};
   // Lock ordering matches enqueueControl: control queue, then studio data.
   // Only JSON checks/status writes occur here; export/hash/unlink/API calls do not.
   async function mark(status){return mutateJson(controlFile,[],async controls=>{
    const s=await snapshot();s.controls=controls;if(!eligible(job,s))return false;
    return mutateJson(storeFile,{},data=>{
     const library=data.library??={},record=library[job.id]??={},current=record.mediaCleanup;
     if(record.pinned===true||!data.maintenance?.autoDeletePostedMedia)return false;
     if(reserved?!owns(current):['exporting','deleting'].includes(current?.status))return false;
     if(!reserved)previousCleanup=current||null;
     record.mediaCleanup={status,owner,approval:revision(job),startedAt:new Date().toISOString(),previousCleanup};
     return true;
    });
   });}
   try{
    if(apply){if(!await mark(policy.backupBeforeDelete?'exporting':'deleting'))continue;reserved=true;}
    if(apply&&policy.backupBeforeDelete){
     try{
      const files=[];for(const file of candidates)if(media.test(file)&&!others.has(path.resolve(file))&&await safeFile(file))files.push(file);
      if(job.pid&&!(state.jobs||[]).some(other=>other.id!==job.id&&other.pid===job.pid)){
       const native=await inspectNativeProject(job.pid,fetchImpl,root);
       if(native){const destination=await safeBackupFolder(root,policy.backupFolder),workspace=await fs.realpath(native.work_dir);if(destination===workspace||inside(workspace,destination)||inside(destination,workspace))throw Error('Backup folder must be separate from the native workspace.');const scanNative=async dir=>{await checkedDirectory(dir);for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Linked native media cannot be exported safely.');if(e.isDirectory())await scanNative(file);else if(e.isFile()&&retentionMedia.test(file))files.push(file);}};await scanNative(native.work_dir);}
      }
      backup=await exportRetentionMedia(root,job.id,policy.backupFolder,files);await verifyRetentionBackup(backup);
      entry.backup={status:backup.status,folder:backup.folder,files:backup.files,bytes:backup.bytes};
     }catch(e){entry.errors.push({error:'Backup required: '+e.message});entry.backup={status:'failed'};result.jobs.push(entry);continue;}
    }
    if(apply){
     if(!await mark('deleting'))continue;
     const safe=await mutateJson(path.join(folder,'telegram-deliveries.json'),[],rows=>{
      if(rows.some(d=>d.jobId===job.id&&d.status==='sending'))return false;
      for(const d of rows)if(d.jobId===job.id&&d.status==='queued'){d.status='cancelled';d.error='Local media cleaned after confirmed publication on every destination.';}return true;
     });if(!safe)continue;
    }
    for(const file of candidates){
     if(!media.test(file)||others.has(path.resolve(file))||!await safeFile(file))continue;
     try{
      const size=(await fs.stat(file)).size;
      if(apply){
       if(backup)await verifyExportedFile(backup,file);
       // Hashing may itself take minutes. Recheck after it, before unlinking.
       if(!await stillSafe())throw Error('Video changed, pinned, busy, or needed by another video; media retained.');
       const latest=await snapshot();if(!eligible(job,latest)||!owns(latest.settings.library?.[job.id]?.mediaCleanup))throw Error('Video changed before file cleanup; retained.');if(latest.state.jobs?.some(other=>other.id!==job.id&&[other.preview,other.final].filter(Boolean).some(f=>path.resolve(f)===path.resolve(file))))continue;
       await fs.unlink(file);removed=true;
      }
      entry.files++;entry.bytes+=size;
     }catch(e){entry.errors.push({file:path.relative(root,file),error:e.code||e.message});break;}
    }
    let nativeProject=prior?.nativeProject||null;
    if(apply&&job.pid&&!entry.errors.length){
     try{if(!await stillSafe())throw Error('Video changed before native cleanup; retained.');const native=await deleteNativeProject(job.pid,fetchImpl,root,backup,job.id,stillSafe);nativeProject=native;entry.bytes+=native.bytes||0;entry.nativeProjects=native.status==='deleted'?1:0;if(entry.nativeProjects)removed=true;}
     catch(e){nativeProject={status:'retry_needed',note:e.message};entry.errors.push({error:e.message});}
    }
    if(apply&&(!entry.errors.length||removed))await mutateJson(storeFile,{},data=>{
     const record=data.library?.[job.id];if(!owns(record?.mediaCleanup))return;
     record.mediaCleanup={nativeProject,backup:entry.backup||null,approval:revision(job),status:entry.errors.length||nativeProject?.status==='retry_needed'?'retry_needed':'complete',at:new Date().toISOString(),files:entry.files,bytes:entry.bytes,errors:entry.errors,note:'Post links, captions and history retained. Re-upload removed media to edit again.'};
    });
    result.files+=entry.files;result.bytes+=entry.bytes;result.jobs.push(entry);
   }finally{
    if(reserved)await mutateJson(storeFile,{},data=>{
     const record=data.library?.[job.id];if(!owns(record?.mediaCleanup))return;
     if(removed)record.mediaCleanup={status:'retry_needed',approval:revision(job),at:new Date().toISOString(),note:'Cleanup interrupted after removing media; retry requires the same approval.'};
     else if(previousCleanup)record.mediaCleanup=previousCleanup;else delete record.mediaCleanup;
    });
   }
  }
  if(apply)await mutateJson(path.join(folder,'posted-media-cleanup.json'),{runs:[]},report=>{report.runs=[{at:new Date().toISOString(),...result},...(report.runs||[])].slice(0,30);});
  return result;
 });}
 return {sweep};
}

async function inspectNativeProject(pid,fetchImpl,root){
 if(!/^[A-Za-z0-9-]+$/.test(pid))throw Error('Invalid Dub Studio project identifier; native files retained.');
 const url='http://127.0.0.1:8793/projects/'+encodeURIComponent(pid),r=await fetchImpl(url,{signal:AbortSignal.timeout(3000)});
 if([404,410].includes(r.status))return null;
 if(!r.ok)throw Error('Dub Studio could not verify its project; native copy retained.');
 const p=await r.json();if(typeof p.work_dir!=='string'||!path.isAbsolute(p.work_dir)||path.basename(p.work_dir)!==pid||path.basename(path.dirname(p.work_dir)).toLowerCase()!=='workspace')throw Error('Unexpected Dub Studio workspace; native copy retained.');
 await checkedDirectory(p.work_dir);
 return p;
}
async function verifyExportedFile(backup,file){
 const index=backup.sourceFiles.indexOf(file);if(index<0)throw Error('Media was not exported.');
 const saved=backup.manifest.files[index];await checkedDirectory(path.dirname(file));await checkedDirectory(backup.folder);
 for(const target of [file,path.join(backup.folder,saved.name)]){const stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Media changed since export.');const actual=await fingerprint(target);if(actual.bytes!==saved.bytes||actual.sha256!==saved.sha256)throw Error('Media changed since export.');}
}
async function deleteNativeProject(pid,fetchImpl,root,backup,jobId,stillSafe){
 const state=await readJson(path.join(root,'local_video_pipeline','standalone-state.json'),{});
 if(state.jobs?.some(other=>other.id!==jobId&&other.pid===pid))return {status:'shared_project_retained',note:'Another video references this Dub Studio project.'};
 const p=await inspectNativeProject(pid,fetchImpl,root);if(!p)return {status:'already_removed',bytes:0};
 if(backup){const verify=async dir=>{await checkedDirectory(dir);for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Native project changed; retained.');if(e.isDirectory())await verify(file);else if(retentionMedia.test(file))await verifyExportedFile(backup,file);}};await verify(p.work_dir);}
 let bytes=0;const scan=async dir=>{for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory())await scan(file);else if(e.isFile())bytes+=(await fs.stat(file)).size;}};await scan(p.work_dir);
 if(!await stillSafe())throw Error('Video changed or is needed by another video; native copy retained.');
 const deleted=await fetchImpl('http://127.0.0.1:8793/projects/'+encodeURIComponent(pid),{method:'DELETE',signal:AbortSignal.timeout(10000)});if(!deleted.ok)throw Error('Dub Studio did not confirm project cleanup; retry pending.');
 if(await fs.access(p.work_dir).then(()=>true,()=>false))throw Error('Dub Studio still has its project folder; cleanup will retry.');
 return {status:'deleted',bytes,at:new Date().toISOString()};
}
