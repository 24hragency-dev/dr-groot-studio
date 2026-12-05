export const POSTING_GAP_MS=2*60*60*1000;
const time=value=>Date.parse(value)||0;
// A video may go to several destinations together. The gap is between videos.
export function postingSlot(rows,{jobId,at=null,now=Date.now(),acceptedOnly=false}={}){
 const requested=at?time(at):now;
 if(!requested)throw Error('Choose a valid posting time.');
 const occupied=rows.filter(r=>r.jobId!==jobId&&r.status!=='duplicate_blocked'&&(r.status!=='cancelled'||r.targets?.some(t=>t.bufferPostId)||r.externalId)).flatMap(r=>{
  const accepted=r.targets?.some(t=>t.bufferPostId||['submitting','uncertain','submitted','scheduled','published'].includes(t.status));
  if(acceptedOnly&&!accepted&&!['publishing','uploading','submitted','published','draft_ready'].includes(r.status)&&!(r.attempts>0))return [];
  if(!accepted&&['failed','needs_attention'].includes(r.status)&&!r.attempts)return [];
  const planned=time(r.scheduledAt||r.at||r.postingSlotAt);
  const sent=Math.max(0,...(r.targets||[]).map(t=>time(t.publishedAt||t.submittedAt)),time(r.completedAt));
  const slot=planned||sent||time(r.createdAt);
  // A late publication also protects the two hours following its actual send.
  return [slot,...(sent>slot?[sent]:[])].filter(Boolean);
 }).sort((a,b)=>a-b);
 let chosen=Math.max(requested,at?now+120000:now);
 for(const slot of occupied)if(Math.abs(chosen-slot)<POSTING_GAP_MS)chosen=slot+POSTING_GAP_MS;
 // Buffer needs a little lead time for a custom scheduled post.
 if(chosen>now)chosen=Math.max(chosen,now+120000);
 return {at:new Date(chosen).toISOString(),scheduledAt:at||chosen>now?new Date(chosen).toISOString():null,adjusted:chosen>requested,gapHours:2};
}
