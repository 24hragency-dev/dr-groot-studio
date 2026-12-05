import {currentControlIssues} from './workflow_guidance.js';
import path from 'node:path';import fs from 'node:fs/promises';import {readJson} from './studio_store.mjs';import {recoveryFor} from './job_recovery.js';
export function repairAdvice(error=''){
 if(recoveryFor({error}).kind==='local_model')return recoveryFor({error}).advice;
 if(/ENAMETOOLONG/.test(error))return 'Tracking data now travels in a file. Re-render the saved edit; no need to mark it again.';
 if(/narrator|speaker|protected game/i.test(error))return 'Listen to the transcript and select narration lines. Game dialogue stays protected.';
 if(/translation|source language/i.test(error))return 'Check the original and target language. A same-language dub does not need translation.';
 if(/match.*screenshot|screenshot.*match|selected logo.*located/i.test(error))return 'Use the saved screenshot and give a timestamp such as 16 sec. Review the detected area.';
 if(/401|unauthor|token|expired/i.test(error))return 'Reconnect the affected account. Existing publishing records are retained.';
 if(/fetch|network|timeout|ECONN/i.test(error))return 'Check the local service or connection, then retry this saved request once.';
 return 'Review the failed request and current preview before retrying. Originals are retained.';
}
export function repairItems(state){
 const rows=[],seen=new Set();for(const c of currentControlIssues(state.controls||[])){if(!['failed','needs_input','needs_review'].includes(c.status))continue;const job=state.jobs?.find(j=>j.id===c.jobId);if(!job)continue;const key=c.jobId+':'+c.action+':'+(c.payload?.file||'');if(seen.has(key))continue;seen.add(key);
  const evidence=(job.editEvidence||[]).find(e=>e.requestId===c.id);if(c.status==='failed'&&evidence&&Date.parse(job.updatedAt||0)>Date.parse(c.completedAt||0)&&['waiting_for_approval','approved'].includes(job.status)&&job.previewVersion&&job.previewVersion!==evidence.beforeVersion)continue;
  const requestedVersion=c.payload?.basePreviewVersion??evidence?.beforeVersion;if(['needs_input','needs_review'].includes(c.status)&&requestedVersion!==undefined&&requestedVersion!==(job.previewVersion||0))continue;
  const error=c.error||c.result?.question||(c.status==='needs_review'?'Sample waiting for review':'Selection needs confirmation');rows.push({id:c.id,jobId:job.id,action:c.action,status:c.status,error,advice:repairAdvice(error),retryable:c.status==='failed'&&['rerender','apply_plan','quality_check','sample_preview','visual_instruction','voice_instruction','regenerate_metadata','make_covers','assistant_question','verify_edit_result'].includes(c.action)});
 }for(const job of state.jobs||[]){if(job.status==='failed'&&!rows.some(r=>r.jobId===job.id&&r.action==='video_processing')){const recovery=recoveryFor(job);rows.push({id:'video-'+job.id,jobId:job.id,action:'video_processing',status:'failed',error:job.error||'Processing stopped',advice:recovery.advice,recovery,retryable:false});}if(job.preview&&['failed','uncertain'].includes(job.delivery?.status))rows.unshift({id:'delivery-'+job.id,jobId:job.id,action:'telegram_delivery',status:'failed',error:job.delivery.error||'Telegram preview delivery was not confirmed.',advice:/ENOSPC|disk.*(?:space|filled)|space.*disk/i.test(job.delivery.error||'')?'The Telegram copy ran out of disk space. Free space in System & storage, then resend the saved preview. The original is retained.':'Check the chat, then explicitly resend the current preview. This does not publish to social media.',retryable:false,resendable:true});if(job.semanticReview?.version===(job.previewVersion||0)&&job.semanticReview.status==='needs_visual_review')rows.unshift({id:'visual-'+job.id,jobId:job.id,action:'visual_review',status:'needs_review',error:'Local visual checks flagged remaining text, artifacts or uncertainty.',advice:'Compare the original and edited regions before approving. Technical MP4 checks alone do not establish visual correctness.',retryable:false});}return rows.sort((a,b)=>Date.parse(state.jobs?.find(j=>j.id===b.jobId)?.updatedAt||0)-Date.parse(state.jobs?.find(j=>j.id===a.jobId)?.updatedAt||0)).slice(0,60);
}
export function createWorkflowApi({root,store,bufferPublisher,queueCommand,jobDetail,snapshot,reply,body}){
 async function handle(req,res,u){
  if(!u.pathname.startsWith('/api/studio/workflow'))return false;
  if(u.pathname==='/api/studio/workflow'&&req.method==='GET'){
   const [state,data,posts,queue,verification]=await Promise.all([snapshot(),store.read(),bufferPublisher.records(),store.queue(),readJson(path.join(root,'local_video_pipeline','solution-verification.json'),{})]);
   const calendar=(data.calendar||[]).filter(p=>p.mode!=='buffer'||p.at===data.library?.[p.jobId]?.publishAt).map(p=>{const record=posts.find(r=>r.jobId===p.jobId&&r.scheduledAt===p.at);return {...p,status:record?.status||(p.mode==='buffer'&&Date.parse(p.at)<Date.now()&&p.status==='awaiting_approval'?'expired_awaiting_approval':p.status)};});
   reply(res,{repairs:repairItems(state).filter(r=>!data.library?.[r.jobId]?.duplicateOf&&data.library?.[r.jobId]?.mediaCleanup?.status!=='complete'),calendar,recipes:data.presets||[],posts,queue,verification,postingChecks:['Review this exact preview','Check caption and hashtags','Confirm AI disclosure','Choose the date and time','Confirm each destination'],limits:['Local services need the PC powered on.','Buffer can publish an accepted scheduled upload while the PC is off.','Uncertain publishing responses must be checked in Buffer before retrying.','Hidden background reconstruction needs visual review.']});return true;
  }
  if(u.pathname==='/api/studio/workflow/recover'&&req.method==='POST'){
   // Video restarts and Telegram delivery are separate from edit retries and publishing.
   const request=await body(req);
   if(['retry_video','resend_preview'].includes(request.operation)){
    const state=await snapshot(),job=await jobDetail(String(request.jobId||''));if(!job)throw Error('Select a video first.');
    if((job.previewVersion||0)!==Number(request.previewVersion||0))throw Error('The preview changed. Refresh before retrying.');
    if(state.activeJob?.status==='running'||state.controls?.some(c=>c.jobId===job.id&&['queued','processing'].includes(c.status)))throw Error('Work is already active. Wait for it to finish before retrying.');
    if(request.operation==='resend_preview'){if(!job.preview)throw Error('This video has no completed preview yet. Fix processing first.');const command=await queueCommand('resend_preview',job.id,{expectedPreviewVersion:job.previewVersion||0});reply(res,{ok:true,command,note:'Current preview queued for Telegram delivery. This does not approve or publish.'});return true;}
    if(job.status!=='failed')throw Error('Only a failed video can be retried.');
    const recovery=recoveryFor(job);if(recovery.needsInput)throw Error(recovery.advice);
    if(job.pid){const command=await queueCommand('retry_processing',job.id,{expectedPreviewVersion:job.previewVersion||0});reply(res,{ok:true,command,note:'Retrying the saved Dub Studio project. No new video or publishing request was created.'});return true;}
    const item=(await store.queue()).find(q=>q.jobId===job.id||q.id===job.id);if(!item){const recovered=await store.retryLegacySource(job);if(recovered.duplicate&&recovered.item.jobId!==job.id)await store.update(d=>{d.library??={};(d.library[job.id]??={}).duplicateOf=recovered.item.jobId;});reply(res,{ok:true,note:recovered.duplicate?'This source is already queued or complete under '+recovered.item.jobId+'. No duplicate was created.':'The saved legacy source is queued under its original job ID.',jobId:recovered.item.jobId,duplicate:recovered.duplicate});return true;}if(!['failed','cancelled'].includes(item.status))throw Error('This source request is already active or complete.');
    await store.changeQueue(item.id,'retry');reply(res,{ok:true,note:'The original video request is queued once under the same job.'});return true;
   }
   const input=request,state=await snapshot(),c=state.controls?.find(c=>c.id===input.commandId),job=c&&await jobDetail(c.jobId);
   if(!c||!job||!repairItems(state).find(r=>r.id===c.id&&r.retryable))throw new Error('This request needs review or is no longer available for safe retry.');
   if((job.previewVersion||0)!==Number(input.previewVersion||0))throw new Error('The preview changed. Refresh before retrying.');
   if(state.activeJob?.status==='running'||state.controls?.some(x=>x.jobId===job.id&&['queued','processing'].includes(x.status)))throw new Error('This video already has active work.');
   let action=c.action,payload={...c.payload};if(action==='apply_plan'){action='rerender';payload={};}if(action==='visual_instruction'){delete payload.selectionId;delete payload.basePreviewVersion;payload.autoApply=false;payload.followUp=true;}
   const command=await queueCommand(action,job.id,payload);reply(res,{ok:true,command,note:action==='rerender'?'Re-rendering the saved edit. Approval and posting are unchanged.':'The saved request is queued once.'});return true;
  }
  if(u.pathname==='/api/studio/workflow/recipe'&&req.method==='POST'){
   const input=await body(req),job=await jobDetail(String(input.jobId||''));if(!job)throw new Error('Select a video first.');const name=String(input.name||'').trim().slice(0,70);if(!name)throw new Error('Name this recipe.');
   const source=job.renderPreferences||job.settingsSnapshot||{},keys=['autoGenderVoices','maleVoice','femaleVoice','subtitles','preserveMusicSfx','voiceScope','logoPosition','logoScale','targetFps','exportProfile'],preferences=Object.fromEntries(keys.filter(k=>source[k]!==undefined).map(k=>[k,source[k]]));
   const id='recipe-'+Date.now();await store.savePreset({id,name,description:'Saved voices, branding, captions and export settings. Per-video cuts and removal regions are excluded.',preferences});reply(res,{ok:true,id,name});return true;
  }
  if(u.pathname==='/api/studio/workflow/preflight'&&req.method==='POST'){
   const input=await body(req),job=await jobDetail(String(input.jobId||''));if(!job)throw new Error('Video not found.');const [data,connection,records]=await Promise.all([store.read(),bufferPublisher.status(),bufferPublisher.records()]);
   const at=input.at||data.library?.[job.id]?.publishAt,finalExists=job.final?await fs.stat(job.final).then(s=>s.size>0,()=>false):false,caption=String(job.generatedDescription||'').trim(),checks=[{name:'Current video approved',pass:job.status==='approved'&&(job.approvedPreviewVersion??job.previewVersion)===(job.previewVersion||0)},{name:'MP4 inspection passed',pass:!!job.qualityReport?.pass},{name:'Approved final exists',pass:finalExists},{name:'Description provided and reviewed',pass:!!caption&&!/^https?:\/\/\S+$/.test(caption)&&!job.metadataNeedsReview},{name:'Hashtags provided',pass:!!job.generatedHashtags?.length},{name:'Buffer configured',pass:!!connection.apiConnected},{name:'Approved-video hosting configured',pass:!!connection.automaticMediaTransfer},{name:'Posting time at least two minutes ahead',pass:!!at&&Date.parse(at)>Date.now()+120000},{name:'No existing publishing record',pass:!records.some(r=>r.jobId===job.id)}];
   reply(res,{ok:true,ready:checks.every(c=>c.pass),checks,at:at||null,note:'Read-only check. No video was approved, uploaded or posted.'});return true;
  }
  throw new Error('Workflow action not found.');
 }
 return {handle};
}
