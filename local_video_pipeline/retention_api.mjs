import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {hostname} from 'node:os';
import {createReadStream,constants} from 'node:fs';
import {readJson,atomicJson} from './studio_store.mjs';

export const retentionMedia=/\.(?:mp4|mov|mkv|webm|avi|wav|mp3|m4a|aac|flac|ogg|png|jpe?g|webp|gif|bmp|tiff?)$/i;
export const within=(parent,file)=>{const r=path.relative(parent,file);return r!==''&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const policyFile=root=>path.join(root,'local_video_pipeline','retention-state.json');
const retentionBusy=()=>Error('Retention is busy or its lock owner cannot be verified. Retry after cleanup or export finishes.');
const lockOwner=()=>({version:1,pid:process.pid,hostname:hostname(),token:randomUUID(),createdAt:new Date().toISOString()});
async function readLockOwner(file){
 const stat=await fs.lstat(file);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)throw retentionBusy();
 const owner=JSON.parse(await fs.readFile(file,'utf8'));
 if(!validLockOwner(owner))throw retentionBusy();
 return owner;
}
function validLockOwner(owner){return owner?.version===1&&Number.isInteger(owner.pid)&&owner.pid>0&&owner.pid<=2147483647&&owner.hostname===hostname()&&typeof owner.token==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(owner.token)&&typeof owner.createdAt==='string'&&Number.isFinite(Date.parse(owner.createdAt));}
function ownerIsGone(owner){
 // ESRCH is the only proof we accept. EPERM, PID reuse, and all other
 // ambiguous results retain the lock, regardless of its age.
 try{process.kill(owner.pid,0);return false;}catch(e){return e.code==='ESRCH';}
}
async function createOwnerLock(file){
 const handle=await fs.open(file,'wx'),owner=lockOwner();
 try{await handle.writeFile(JSON.stringify(owner));await handle.sync();return {handle,owner};}
 catch(e){try{await handle.close();}finally{await fs.unlink(file);}throw e;}
}
async function releaseOwnerLock(file,{handle,owner}){
 await handle.close();
 // Do not remove a replacement or an invalid/unreadable record.
 const current=await readLockOwner(file);
 if(current.token!==owner.token||current.pid!==owner.pid)throw retentionBusy();
 await fs.unlink(file);
}
async function acquireRetentionLock(lock){
 try{return await createOwnerLock(lock);}catch(e){if(e.code!=='EEXIST')throw e;}
 // All stale-lock inspection/removal is serialized. A contender must reread
 // the current owner *after* acquiring this guard, never use an old snapshot.
 // An abandoned/invalid recovery guard fails closed and needs manual review;
 // recursively stealing recovery guards would reintroduce the unlink race.
 const recovery=lock+'.recovery';let guard;
 try{guard=await createOwnerLock(recovery);}catch{throw retentionBusy();}
 try{
  let owner;try{owner=await readLockOwner(lock);}catch(e){if(e.code!=='ENOENT')throw retentionBusy();}
  if(owner){
   if(!ownerIsGone(owner))throw retentionBusy();
   await fs.unlink(lock);
  }
  // A normal acquirer can win the unlink/open gap. Exclusive creation makes
  // us yield safely without ever unlinking that winner's fresh lock.
  try{return await createOwnerLock(lock);}catch(e){if(e.code==='EEXIST')throw retentionBusy();throw e;}
 }finally{await releaseOwnerLock(recovery,guard);}
}
// Locks never expire by time: even a days-long live export keeps ownership.
export async function withRetentionLock(root,fn){
 const lock=policyFile(root)+'.guard';await fs.mkdir(path.dirname(lock),{recursive:true});
 const owned=await acquireRetentionLock(lock);
 try{return await fn(owned.owner);}finally{await releaseOwnerLock(lock,owned);}
}
// Call inside enqueueControl's control-queue critical section, using a fresh
// studio-data read. Also check requested composition source videos there.
export function assertRetentionCommandAllowed(cleanup,action){
 if(['exporting','deleting'].includes(cleanup?.status))throw Error('This video is exporting or cleaning its media. Retry after retention finishes.');
 if(['retry_needed','complete'].includes(cleanup?.status)&&!['assistant_question','regenerate_metadata','record_analytics'].includes(action))throw Error('This video’s local media was cleaned or cleanup needs retry. Upload the original again to edit or resend.');
}
// Caller holds both the retention guard and brief control/store locks. Only an
// exporting phase is reversible: deleting might already have removed bytes.
export function recoverStaleRetentionExports(data){
 const recovered=[];
 for(const [id,entry] of Object.entries(data.library||{})){
  const marker=entry.mediaCleanup;
  if(marker?.status==='exporting'&&validLockOwner(marker.owner)&&ownerIsGone(marker.owner)){
   if(marker.previousCleanup)entry.mediaCleanup=marker.previousCleanup;
   else delete entry.mediaCleanup;
   recovered.push(id);
  }
 }
 return recovered;
}
export async function readRetention(root){return readJson(policyFile(root),{videos:{}});}
export async function checkedDirectory(dir){
 const absolute=path.resolve(dir);let cursor=path.parse(absolute).root;
 for(const part of absolute.slice(cursor.length).split(path.sep).filter(Boolean)){cursor=path.join(cursor,part);const s=await fs.lstat(cursor);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Choose an existing folder without links or junctions.');}
 return fs.realpath(absolute);
}
export async function safeBackupFolder(root,input){
 if(typeof input!=='string'||!path.isAbsolute(input)||/^[/\\]{2}/.test(input)||/[\x00-\x1f]/.test(input))throw Error('Choose an existing absolute local backup folder.');
 const folder=await checkedDirectory(input),realRoot=await fs.realpath(root);
 if(folder===path.parse(folder).root||folder===realRoot||within(realRoot,folder)||within(folder,realRoot)||folder.split(path.sep).some(p=>/^(?:\.aws|\.ssh|\.codex|\.azure|\.config|credentials|secrets)$/i.test(p)))throw Error('Choose a dedicated backup folder outside the application and credential folders.');
 return folder;
}
export async function fingerprint(file){
 const hash=createHash('sha256');let bytes=0;for await(const chunk of createReadStream(file)){bytes+=chunk.length;hash.update(chunk);}return {bytes,sha256:hash.digest('hex')};
}
// Only allowlisted media bytes and a minimal manifest are exported; no job JSON or settings.
export async function exportRetentionMedia(root,jobId,folder,files){
 if(!/^[A-Za-z0-9-]+$/.test(jobId))throw Error('Invalid video identifier.');
 folder=await safeBackupFolder(root,folder);
 const destination=await fs.mkdtemp(path.join(folder,`video-${jobId}-`)),entries=[];
 for(const source of files){
  await checkedDirectory(path.dirname(source));const stat=await fs.lstat(source);
  if(!stat.isFile()||stat.isSymbolicLink()||!retentionMedia.test(source))throw Error('Unsafe backup source; all media retained.');
  const name=String(entries.length+1).padStart(5,'0')+path.extname(source).toLowerCase(),target=path.join(destination,name);
  const before=await fingerprint(source);await fs.copyFile(source,target,constants.COPYFILE_EXCL);
  const copied=await fingerprint(target),after=await fingerprint(source);
  if(JSON.stringify(before)!==JSON.stringify(copied)||JSON.stringify(before)!==JSON.stringify(after))throw Error('Backup verification failed; all media retained.');
  entries.push({name,...copied});
 }
 const manifest={version:1,jobId,createdAt:new Date().toISOString(),files:entries};
 await atomicJson(path.join(destination,'manifest.json'),manifest);
 // Verify the persisted manifest and every copied file before authorizing deletion.
 if(JSON.stringify(await readJson(path.join(destination,'manifest.json')))!==JSON.stringify(manifest))throw Error('Backup manifest verification failed.');
 for(const entry of entries){const actual=await fingerprint(path.join(destination,entry.name));if(actual.bytes!==entry.bytes||actual.sha256!==entry.sha256)throw Error('Backup verification failed.');}
 return {status:'verified',folder:destination,files:entries.length,bytes:entries.reduce((n,e)=>n+e.bytes,0),manifest,sourceFiles:[...files]};
}
export async function verifyRetentionBackup(backup){
 await checkedDirectory(backup.folder);
 for(let i=0;i<backup.manifest.files.length;i++){
  const entry=backup.manifest.files[i],source=backup.sourceFiles[i];
  for(const file of [source,path.join(backup.folder,entry.name)]){await checkedDirectory(path.dirname(file));const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Media changed since backup.');const actual=await fingerprint(file);if(actual.bytes!==entry.bytes||actual.sha256!==entry.sha256)throw Error('Media changed since backup; deletion stopped.');}
 }
}

export function createRetentionApi({root,reply,body}){
 root=path.resolve(root);
 async function get(id){const data=await readRetention(root),legacy=(await readJson(path.join(root,'local_video_pipeline','studio-data.json'),{})).library?.[id],state=await readJson(path.join(root,'local_video_pipeline','standalone-state.json'),{});return {pinned:false,backupBeforeDelete:false,backupFolder:'',...data.videos?.[id],...(legacy?.pinned===true||state.jobs?.some(j=>j.id===id&&j.pinned===true)?{pinned:true}:{}),mediaCleanup:legacy?.mediaCleanup||null};}
 async function save(id,input){return withRetentionLock(root,async()=>{
  if(!/^[A-Za-z0-9-]+$/.test(id))throw Error('Invalid video identifier.');
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['pinned','backupBeforeDelete','backupFolder'].includes(k)))throw Error('Invalid retention settings.');
  for(const key of ['pinned','backupBeforeDelete'])if(key in input&&typeof input[key]!=='boolean')throw Error('Retention switches must be boolean.');
  if('backupFolder' in input&&typeof input.backupFolder!=='string')throw Error('Invalid backup folder.');
  const current=await get(id),next={pinned:current.pinned,backupBeforeDelete:current.backupBeforeDelete,backupFolder:current.backupFolder,...input};
  if(input.pinned===false){const state=await readJson(path.join(root,'local_video_pipeline','standalone-state.json'),{}),settings=await readJson(path.join(root,'local_video_pipeline','studio-data.json'),{});if(settings.library?.[id]?.pinned===true||state.jobs?.some(j=>j.id===id&&j.pinned===true))throw Error('An existing job or library pin also protects this video. Clear that pin before unpinning here.');}
  if(next.backupBeforeDelete)next.backupFolder=await safeBackupFolder(root,next.backupFolder);
  const data=await readRetention(root);data.videos??={};data.videos[id]={...next,updatedAt:new Date().toISOString()};await atomicJson(policyFile(root),data);return get(id);
 });}
 async function handle(req,res,u){
  const match=u.pathname.match(/^\/api\/studio\/retention\/([A-Za-z0-9-]+)$/);if(!match)return false;
  try{
   const host=req.headers.host;if(!/^(?:127\.0\.0\.1|localhost):\d+$/.test(host||'')){reply(res,{error:'Open the local dashboard'},403);return true;}
   if(!['GET','POST'].includes(req.method)){reply(res,{error:'Method not allowed'},405);return true;}
   if(req.method==='POST'&&(req.headers.origin!==`http://${host}`||req.headers['x-editor-request']!=='1')){reply(res,{error:'Use the studio page to make this change'},403);return true;}
   const state=await readJson(path.join(root,'local_video_pipeline','standalone-state.json'),{});
   if(!state.jobs?.some(j=>j.id===match[1])&&!await readJson(path.join(root,'local_video_pipeline','jobs',match[1],'job.json'),null)){reply(res,{error:'Video not found'},404);return true;}
   reply(res,req.method==='GET'?await get(match[1]):await save(match[1],await body(req)));
  }catch(e){reply(res,{error:e.message},400);}return true;
 }
 return {handle,get,save};
}
