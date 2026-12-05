import {estimateProgress,formatProgressEstimate} from './progress_estimates.mjs';
import {needsUserChoice,jobGuidance} from './workflow_guidance.js';
import {recoveryAdvice} from './workspace_helpers.js';
export const quickInstructions={male:'Replace only the narrator with a male voice. Keep game dialogue, music and sound effects.',female:'Replace only the narrator with a female voice. Keep game dialogue, music and sound effects.',subtitles:'Keep the original subtitles.'};
export function workspaceKeyboard(jobId){return [
 [{text:'Watch preview',callback_data:`ux:preview:${jobId}`},{text:'Make changes',callback_data:`tc:edit:${jobId}`}],
 [{text:'Review & post',callback_data:`ux:review:${jobId}`},{text:'Progress',callback_data:`ux:status:${jobId}`}],
 [{text:'Description & tags',callback_data:`ux:caption:${jobId}`},{text:'More options',callback_data:`ux:more:${jobId}`}]
];}
export function workspaceStatus(job,controls=[],library={},posts=[],history=[]){
 if(!job)return 'No video selected. Send a video or use /jobs.';
 const busy=controls.find(c=>c.jobId===job.id&&c.status==='processing')||controls.find(c=>c.jobId===job.id&&c.status==='queued'),percent=Math.max(0,Math.min(100,Number(job.percent)||0));
 const status=needsUserChoice(job)?'Your choice needed':({waiting_for_approval:'Ready for review',running:'Processing',approved:'Approved',failed:'Needs attention'})[job.status]||job.status;
 const rows=[`Video ${job.id}`,busy?`Edit request: ${busy.status} · ${busy.action.replaceAll('_',' ')}`:`${status} · ${job.stage||''}`];
 if(job.status==='running')rows.push('█'.repeat(Math.round(percent/10))+'░'.repeat(10-Math.round(percent/10))+` ${percent}%`);
 if(job.status==='running')rows.push(formatProgressEstimate(estimateProgress(job,history)));
 if(job.narrationReview?.needed)rows.push('Preview ready with original audio. No narrator confidently identified. Watch first, then choose narration in Edit or keep the original.');
 if(job.error){const g=jobGuidance(job);rows.push(g.message);if(!g.choice)rows.push('Details are available in the video’s recovery panel.');}
 if(job.qualityReport)rows.push('File checks: '+(job.qualityReport.pass?'passed':'need attention')+' · Check appearance and sound yourself.');
 const evidence=(job.editEvidence||[]).filter(e=>e.expectedRenderedChange).slice(-4).reverse();
 if(evidence.length){rows.push('\nRecent edits');for(const e of evidence){const checked=library.editReviews?.[e.id]?.version===(job.previewVersion||0)&&e.afterVersion===(job.previewVersion||0);rows.push(`${e.applied?'✓ Applied':e.status==='needs_review'?'◐ Sample needs review':e.status==='failed'?'✗ Failed':'○ '+e.status} · ${String(e.requested&&e.requested!=='{}'?e.requested:e.action).slice(0,110)}${checked?' · Reviewed':''}`);}}
 const record=posts.filter(p=>p.jobId===job.id&&p.status!=='cancelled').at(-1);if(record)rows.push('\nPosting',...record.targets.map(t=>`${t.service}: ${t.status}${t.error?' — '+t.error:''}${t.url?'\n'+t.url:''}`));
 if(busy)rows.push('\nYour request is saved. I’ll send the result; no need to resend.');
 return rows.join('\n').slice(0,3800);
}
export function controlProgress(command,job,seconds){
 const action=command.action;
 const stage=job?.status==='running'?`${job.stage} · ${job.percent||0}%`:action==='visual_instruction'?'Reading the marked frame and preparing a review sample':action==='voice_instruction'?'Transcribing your voice instruction locally':action==='approve'?'Preparing the approved final and publishing queue':action==='chat_instruction'?'Understanding and applying your edit request':'Working on '+action.replaceAll('_',' ');
 return `Still working: ${stage}\n${Math.floor(seconds)} seconds elapsed. Your request is saved; no need to resend.`;
}
export function failureMessage(error){const a=recoveryAdvice(error);return `${a.message}\n${a.next}\n\nExact error: ${error}`.slice(0,3700);}
