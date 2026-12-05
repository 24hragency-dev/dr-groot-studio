import {recoveryFor} from './job_recovery.js';
export function needsUserChoice(job={}){return job.status==='failed'&&recoveryFor(job).needsInput;}
export function currentControlIssues(controls=[]){
 const time=c=>Date.parse(c.completedAt||c.startedAt||c.createdAt||0)||0;
 return controls.filter(c=>['failed','needs_input','needs_review'].includes(c.status)&&!controls.some(next=>next.id!==c.id&&next.jobId===c.jobId&&next.action===c.action&&next.status==='complete'&&time(next)>time(c)));
}
export function jobGuidance(job={}){
 if(job.mediaCleanup?.status==='complete')return {title:'Published · Space freed',message:'Local video files were removed after every selected platform confirmed publication. Captions, history and post links remain. Re-upload the source to edit again.',label:'View posting results',pane:'publishing'};
 const fix=recoveryFor(job);
 if(needsUserChoice(job))return {kind:fix.kind,title:fix.kind==='download'?'Source video needed':'Your choice needed',message:fix.kind==='narration'?'Which speech should use your voice? The original audio is safe.':fix.advice,label:fix.label,pane:fix.pane||'repairs',choice:true};
 if(job.status==='failed')return {title:'Processing stopped',message:fix.advice,label:fix.label,pane:fix.pane||'repairs',choice:false};
 if(job.status==='waiting_for_approval'&&job.narrationReview?.needed)return {title:'Preview ready · Original audio',message:job.narrationReview.reason,label:'Watch preview',pane:'review'};
 if(job.status==='waiting_for_approval')return {title:'Ready to review',message:'Watch the picture and listen to the audio, then approve or ask for a change.',label:'Review video',pane:'review'};
 if(job.status==='running')return {title:'Working on your video',message:'Your request is saved. You can leave this page; there is no need to resend it.',label:'View progress',pane:'review'};
 return {title:'Video saved',message:'Open the video to see its preview, edits and posting results.',label:'Open video',pane:'review'};
}
