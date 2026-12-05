import {createHash} from 'node:crypto';
export const voiceScopeStamp=segments=>createHash('sha256').update(JSON.stringify(segments.map(s=>({id:s.id,start:s.start,end:s.end,speaker:s.speaker,text:s.src_text||s.tgt_text})))).digest('hex');
export function narratorPlan(segments,answer){
 const decisions=new Map((answer?.segments||[]).map(s=>[String(s.id),s]));
 return segments.map(s=>{const d=decisions.get(String(s.id)),role=['narrator','game_dialogue','ambient','unknown'].includes(d?.role)?d.role:'unknown',confidence=Math.max(0,Math.min(1,Number(d?.confidence)||0));return {id:String(s.id),speaker:String(s.speaker??'0'),start:Number(s.start),end:Number(s.end),text:s.src_text||s.tgt_text||'',role,confidence,replace:role==='narrator'&&confidence>=.85,reason:String(d?.reason||'Uncertain speech is preserved.').slice(0,300)};});
}
export function selectedVoicePlan(segments,{segmentIds,speakerIds}){const ids=new Set((segmentIds||[]).map(String)),speakers=new Set((speakerIds||[]).map(String));return segments.map(s=>({id:String(s.id),speaker:String(s.speaker??'0'),start:Number(s.start),end:Number(s.end),text:s.src_text||s.tgt_text||'',role:ids.has(String(s.id))||speakers.has(String(s.speaker??'0'))?'narrator':'game_dialogue',replace:ids.has(String(s.id))||speakers.has(String(s.speaker??'0')),confidence:null,reason:'Explicit user selection.'}));}
export function scopeOverlaps(plan){return plan.filter(s=>s.replace).flatMap(s=>plan.filter(o=>!o.replace&&Math.min(s.end,o.end)-Math.max(s.start,o.start)>.08).map(o=>({replace:s.id,preserve:o.id,start:Math.max(s.start,o.start),end:Math.min(s.end,o.end)})));}
export async function applyNativeVoiceScope(project,plan,patch){
 const overlaps=scopeOverlaps(plan);if(overlaps.length)throw new Error('Narration overlaps protected game dialogue. Review these lines before replacing voices; the existing audio is retained.');
 const keep=plan.filter(s=>!s.replace).map(s=>s.id),replace=plan.filter(s=>s.replace).map(s=>s.id);if(!replace.length){const error=new Error('No narrator was identified confidently. Select the narration lines or speaker on the dashboard; game audio is preserved.');error.code='NO_NARRATOR';throw error;}
 if(keep.length)await patch({op:'keep_segments',ids:keep,keep:true});if(replace.length)await patch({op:'keep_segments',ids:replace,keep:false});return {replaced:replace,preserved:keep};
}
