import fs from 'node:fs/promises';import path from 'node:path';
import {readJson,mutateJson} from './studio_store.mjs';
const media=/\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|aac|flac|ogg)$/i;
const inside=(parent,file)=>{const rel=path.relative(parent,file);return !!rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
export function fullyPublished(jobId,buffer=[],direct=[]){
 const b=buffer.filter(r=>r.jobId===jobId&&(r.status!=='cancelled'||r.targets?.some(t=>t.bufferPostId)));
 const d=direct.filter(r=>r.jobId===jobId&&(r.status!=='cancelled'||r.externalId||r.attempts>0));
 return b.length+d.length>0&&b.every(r=>r.status==='published'&&r.targets?.length>0&&r.targets.every(t=>t.status==='published'&&!!t.bufferPostId))&&d.every(r=>r.status==='published'&&!!r.externalId);
}
export function createPostedMediaCleanup(root,{fetchImpl=fetch}={}){
 root=path.resolve(root);const folder=path.join(root,'local_video_pipeline'),storeFile=path.join(folder,'studio-data.json');
 async function sweep({apply=false}={}){return mutateJson(path.join(folder,'posted-media-cleanup.json'),{runs:[]},async report=>mutateJson(path.join(folder,'control-queue.json'),[],async lockedControls=>{
  const [state,buffer,direct,controls,queue,deliveries,settings]=await Promise.all([readJson(path.join(folder,'standalone-state.json'),{}),readJson(path.join(folder,'buffer-publish-queue.json'),[]),readJson(path.join(folder,'publishing-records.json'),[]),readJson(path.join(folder,'control-queue.json'),[]),readJson(path.join(folder,'video-queue.json'),[]),readJson(path.join(folder,'telegram-deliveries.json'),[]),readJson(storeFile,{})]);
  if(apply&&!settings.maintenance?.autoDeletePostedMedia)return {enabled:false,files:0,bytes:0,jobs:[]};
  let nativeAvailable=true;const result={enabled:!!settings.maintenance?.autoDeletePostedMedia,dryRun:!apply,files:0,bytes:0,jobs:[]};
  const realRoot=await fs.realpath(root);
  const safeFile=async file=>{if(!inside(root,path.resolve(file)))return false;const s=await fs.lstat(file).catch(()=>null);if(!s?.isFile()||s.isSymbolicLink())return false;return inside(realRoot,await fs.realpath(file));};
  for(const job of state.jobs||[]){
   if(job.status!=='approved'||!job.approvedAt)continue;
   const publishedRows=[...buffer.filter(r=>r.jobId===job.id&&r.status==='published'),...direct.filter(r=>r.jobId===job.id&&r.status==='published')];if(publishedRows.some(r=>r.approvedAt!==job.approvedAt||r.previewVersion!==undefined&&(r.previewVersion||0)!==(job.previewVersion||0)))continue;
   if(!/^[A-Za-z0-9-]+$/.test(job.id)||!fullyPublished(job.id,buffer,direct))continue;
   const prior=settings.library?.[job.id]?.mediaCleanup;if(prior?.status==='complete'&&(!job.pid||['deleted','already_removed','shared_project_retained'].includes(prior.nativeProject?.status)))continue;
   if(job.status==='running'||state.activeJob?.id===job.id&&state.activeJob?.status==='running'||controls.some(c=>c.jobId===job.id&&['queued','processing'].includes(c.status))||queue.some(q=>(q.jobId||q.id)===job.id&&['queued','running','paused'].includes(q.status))||deliveries.some(d=>d.jobId===job.id&&d.status==='sending'))continue;
   const candidates=new Set(),others=new Set((state.jobs||[]).filter(j=>j.id!==job.id).flatMap(j=>[j.preview,j.final]).filter(Boolean).map(f=>path.resolve(f)));
   async function scan(dir,match=()=>true){const real=await fs.realpath(dir).catch(()=>null);if(!real||!inside(realRoot,real))return;for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory())await scan(file,match);else if(media.test(e.name)&&match(e.name))candidates.add(file);}}
   await scan(path.join(folder,'jobs',job.id));await scan(path.join(folder,'versions',job.id));
   await scan(path.join(folder,'previews'),n=>n===`preview-${job.id}.mp4`||n.startsWith(`preview-${job.id}-`));
   await scan(path.join(root,'outputs'),n=>n===`final-${job.id}.mp4`||n.startsWith(`final-${job.id}-`));
   await scan(path.join(root,'work','telegram-previews'),n=>n.startsWith(`preview-${job.id}-`)||n.startsWith(`${job.id}-`));
   for(const d of deliveries.filter(d=>d.jobId===job.id))if(d.file&&inside(path.join(root,'work','telegram-deliveries'),path.resolve(d.file)))candidates.add(path.resolve(d.file));
   for(const q of queue.filter(q=>(q.jobId||q.id)===job.id)){const file=q.input?.localFile;if(file&&inside(path.join(folder,'inbox'),path.resolve(file))&&!queue.some(other=>(other.jobId||other.id)!==job.id&&other.input?.localFile===file))candidates.add(path.resolve(file));}
   const entry={jobId:job.id,files:0,bytes:0,errors:[]};
   if(apply){const safe=await mutateJson(path.join(folder,'telegram-deliveries.json'),[],rows=>{if(rows.some(d=>d.jobId===job.id&&d.status==='sending'))return false;for(const d of rows)if(d.jobId===job.id&&d.status==='queued'){d.status='cancelled';d.error='Local media cleaned after confirmed publication on every destination.';}return true;});if(!safe)continue;await mutateJson(storeFile,{},d=>{d.library??={};(d.library[job.id]??={}).mediaCleanup={status:'deleting',startedAt:new Date().toISOString()};});await mutateJson(path.join(folder,'telegram-deliveries.json'),[],rows=>{for(const d of rows)if(d.jobId===job.id&&d.status==='queued'){d.status='cancelled';d.error='Local media cleaned after confirmed publication on every destination.';}});}
   for(const file of candidates){if(!media.test(file)||others.has(path.resolve(file))||!await safeFile(file))continue;try{const size=(await fs.stat(file)).size;if(apply)await fs.unlink(file);entry.files++;entry.bytes+=size;}catch(e){entry.errors.push({file:path.relative(root,file),error:e.code||e.message});}}
   let nativeProject=prior?.nativeProject||null;
   if(apply&&job.pid){
    if((state.jobs||[]).some(other=>other.id!==job.id&&other.pid===job.pid))nativeProject={status:'shared_project_retained',note:'Another video still references this Dub Studio project.'};
    else if(!nativeAvailable)nativeProject={status:'retry_needed',note:'Dub Studio is unavailable; its project copy will be retried.'};
    else try{const native=await deleteNativeProject(job.pid,fetchImpl);nativeProject=native;entry.bytes+=native.bytes||0;entry.nativeProjects=native.status==='deleted'?1:0;}catch(e){nativeProject={status:'retry_needed',note:e.message};nativeAvailable=false;}
   }
   if(apply)await mutateJson(storeFile,{},d=>{d.library??={};(d.library[job.id]??={}).mediaCleanup={nativeProject,status:entry.errors.length?'retry_needed':'complete',at:new Date().toISOString(),files:entry.files,bytes:entry.bytes,errors:entry.errors,note:'Published on every selected platform. Local original, edited video and working media removed. Post links, captions and history retained. Re-upload to edit again.'};});
   result.files+=entry.files;result.bytes+=entry.bytes;result.jobs.push(entry);
  }
  if(apply){report.runs=[{at:new Date().toISOString(),...result},...(report.runs||[])].slice(0,30);}
  return result;
 }));}
 return {sweep};
}

async function deleteNativeProject(pid,fetchImpl){
 if(!/^[A-Za-z0-9-]+$/.test(pid))throw Error('Invalid Dub Studio project identifier; native files retained.');
 const url='http://127.0.0.1:8793/projects/'+encodeURIComponent(pid),r=await fetchImpl(url,{signal:AbortSignal.timeout(3000)});
 if([404,410].includes(r.status))return {status:'already_removed',bytes:0};
 if(!r.ok)throw Error('Dub Studio could not verify its project; native copy retained.');
 const p=await r.json();if(!p.work_dir||path.basename(p.work_dir)!==pid||path.basename(path.dirname(p.work_dir)).toLowerCase()!=='workspace')throw Error('Unexpected Dub Studio workspace; native copy retained.');
 let bytes=0;const scan=async dir=>{for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory())await scan(file);else if(e.isFile())bytes+=(await fs.stat(file)).size;}};await scan(p.work_dir);
 const deleted=await fetchImpl(url,{method:'DELETE',signal:AbortSignal.timeout(10000)});if(!deleted.ok)throw Error('Dub Studio did not confirm project cleanup; retry pending.');
 if(await fs.access(p.work_dir).then(()=>true,()=>false))throw Error('Dub Studio still has its project folder; cleanup will retry.');
 return {status:'deleted',bytes,at:new Date().toISOString()};
}
