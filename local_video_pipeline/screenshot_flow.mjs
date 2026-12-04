export function startScreenshot(job,file,message,{followUp=false,autoApply,basePreviewVersion}={}){
 const previous=job.visualContext,continuing=followUp&&previous?.file===file,answer=String(message||'').trim();
 const baseInstruction=continuing?(previous.baseInstruction||answer):answer,clarifications=continuing&&previous.baseInstruction?[...(previous.clarifications||[]),answer].filter(Boolean).slice(-5):[];
 const context={file,requireSampleReview:autoApply===false||!!(continuing&&previous.requireSampleReview),basePreviewVersion:basePreviewVersion??(continuing?previous.basePreviewVersion:undefined),baseInstruction:baseInstruction||'',clarifications,...(continuing&&previous.confirmedSelection?{confirmedSelection:previous.confirmedSelection}:{}),status:answer||baseInstruction?'processing':'awaiting_instruction',updatedAt:new Date().toISOString()};job.visualContext=context;return {context,instruction:[context.baseInstruction,...clarifications.map(a=>'Clarification: '+a)].filter(Boolean).join('\n')};
}
export function screenshotTiming(text){
 const input=String(text||''),sec=s=>s.split(':').reduce((v,n)=>v*60+Number(n),0);
 const ranges=[...input.matchAll(/(?:from\s+)?(\d+(?:\.\d+)?(?::\d{1,2}(?:\.\d+)?)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?(?::\d{1,2}(?:\.\d+)?)?)(?:\s*(?:s|sec(?:ond)?s?))?\b/gi)];
 const r=ranges.at(-1);if(r){const start=sec(r[1]),end=sec(r[2]);if(end<=start)throw new Error('End time must be after start time.');return {start,end};}
 const anchors=[...input.matchAll(/\b(\d+(?:\.\d+)?(?::\d{1,2}(?:\.\d+)?)?)\s*(?:seconds?|secs?|s)\b/gi)];
 const a=anchors.at(-1)||input.trim().match(/^(?:at\s+)?(\d+:\d{2}(?:\.\d+)?)$/i);return a?{anchor:sec(a[1])}:null;
}
export function screenshotFollowUp(job,text){return !!job.visualContext&&['awaiting_instruction','awaiting_clarification','awaiting_selection','sample_ready','failed'].includes(job.visualContext.status)&&!!String(text||'').trim()&&!/^(?:\/|https?:)|\b(?:voice|speaker|fps|subtitle|music|hashtag|description|dashboard|accounts|approve|publish|apply|discard|undo|cancel|new video)\b/i.test(text);}
export function canApplyScreenshot(plan,payload){return payload.autoApply!==false&&Number(plan.confidence)>=.9&&['move_logo','blur','remove_overlay','replace_logo','replace_text'].includes(plan.action);}
export function requestOutcome(result){return result?.requiresInput?'needs_input':result?.requiresReview?'needs_review':'complete';}
