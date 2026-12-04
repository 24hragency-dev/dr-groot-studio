import {randomUUID} from 'node:crypto';
export async function saveVideoSchedule({input,job,store,records,enqueueApproved,queueCommand,controls=[],now=Date.now()}){
 const time=Date.parse(input.at);if(!Number.isFinite(time)||time<now+120000)throw Error('Select a date and time at least two minutes ahead');
 const approve=input.autoPublish&&input.approve===true;
 if(approve&&Number(input.expectedPreviewVersion)!==Number(job.previewVersion||0))throw Error('The video changed. Review the current preview before scheduling.');
 if(approve&&(!job.preview||!job.qualityReport?.pass))throw Error('Wait for a completed preview that passes file checks before scheduling.');
 if(input.autoPublish&&records.some(r=>r.jobId===job.id&&r.status!=='cancelled'))throw Error('This video already has a publishing request. Manage that existing schedule in Buffer; no second post will be created.');
 const approvalPending=controls.find(c=>c.jobId===job.id&&c.action==='approve'&&['queued','processing'].includes(c.status));
 if(approvalPending&&approvalPending.payload?.expectedPreviewVersion!==undefined&&approvalPending.payload.expectedPreviewVersion!==(job.previewVersion||0))throw Error('A previous approval is finishing. Wait, then schedule the current preview.');
 await store.update(data=>{data.calendar??=[];data.library??={};if(input.autoPublish)data.calendar=data.calendar.filter(p=>!(p.jobId===job.id&&p.mode==='buffer'));data.calendar.push({id:randomUUID(),jobId:job.id,at:new Date(time).toISOString(),platform:input.autoPublish?'all three':String(input.platform||'tiktok'),mode:input.autoPublish?'buffer':'reminder',status:input.autoPublish&&job.status!=='approved'?(approve?'approval_queued':'awaiting_approval'):'planned',note:String(input.note||'').slice(0,300)});if(input.autoPublish)(data.library[job.id]??={}).publishAt=new Date(time).toISOString();});
 let queued,command;if(input.autoPublish&&job.status==='approved')queued=await enqueueApproved(job);else if(approve)command=approvalPending||await queueCommand('approve',job.id,{expectedPreviewVersion:job.previewVersion||0});
 return {ok:true,queued,command,note:input.autoPublish?(job.status==='approved'?'Already approved—queued for the chosen time on all three platforms. No further approval needed.':approve?'Scheduling approved this preview. Final checks and Buffer submission are queued; no second approval is needed.':'Time saved only. Approve the video before submission.'):'Calendar reminder saved.'};
}
