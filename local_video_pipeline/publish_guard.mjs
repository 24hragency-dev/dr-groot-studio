import path from 'node:path';
import {mutateJson,readJson} from './studio_store.mjs';
const sameVideo=(a,b)=>a.jobId===b.jobId||!!a.hash&&a.hash===(b.hash||b.contentHash);
const accepted=t=>!!t.bufferPostId||['submitting','uncertain','submitted','scheduled','published'].includes(t.status);
export function createPublishGuard(folder){
 const file=path.join(folder,'publication-claims.json');
 async function claim(input,{resume=false}={}){
  return mutateJson(file,[],async rows=>{
   const conflict=rows.find(r=>r.platform===input.platform&&sameVideo(input,r)&&!(r.owner===input.owner&&(r.status==='failed'||resume&&r.status==='uncertain')));
   const [buffer,direct]=await Promise.all([readJson(path.join(folder,'buffer-publish-queue.json'),[]),readJson(path.join(folder,'publishing-records.json'),[])]);
   const historical=buffer.find(r=>sameVideo(input,r)&&r.targets?.some(t=>!(t.provider==='api'&&t.directRecordId===input.recordId)&&t.service===input.platform&&`buffer:${r.id}:${t.id}`!==input.owner&&accepted(t)))||direct.find(r=>sameVideo(input,r)&&r.platform===input.platform&&`api:${r.id}`!==input.owner&&(r.externalId||['uploading','submitted','published','draft_ready'].includes(r.status)||r.status==='failed'&&r.attempts>0));
   if(conflict||historical){const prior=conflict||historical,error=new Error(`Duplicate prevented: this video already has a ${input.platform} publishing request (${prior.recordId||prior.id||prior.owner}). Check the existing post or schedule; no new post was created.`);error.duplicate=true;throw error;}
   const owned=rows.find(r=>r.owner===input.owner);if(owned)Object.assign(owned,input,{status:'reserved',updatedAt:new Date().toISOString()});else rows.push({...input,status:'reserved',createdAt:new Date().toISOString()});
  });
 }
 const finish=(owner,status)=>mutateJson(file,[],rows=>{const row=rows.find(r=>r.owner===owner);if(row)Object.assign(row,{status,updatedAt:new Date().toISOString()});});
 return {claim,finish};
}
