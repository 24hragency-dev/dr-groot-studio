import fs from 'node:fs/promises';import path from 'node:path';
export function originalAudioPlan(segments=[]){return segments.map(s=>({id:String(s.id),speaker:String(s.speaker??'0'),start:Number(s.start),end:Number(s.end),text:s.src_text||s.tgt_text||s.text||'',replace:false,role:'original',reason:'User selected no narration; original audio is retained.'}));}
export async function prepareOriginalAudio({job,source,output}){
 await fs.access(source).catch(()=>{throw Error('The original video is unavailable. Restore or resend its source before choosing no narration.');});
 if(path.resolve(source)===path.resolve(output))throw Error('Original and working copy must be separate files.');
 await fs.mkdir(path.dirname(output),{recursive:true});await fs.copyFile(source,output);
 job.voiceSelection={mode:'none'};job.voiceScope={mode:'none',plan:originalAudioPlan(job.voiceScope?.plan||[]),note:'No narration replacement. Original dialogue, music and sound effects are retained.'};
 job.voiceAssignmentName=null;job.voiceAssignments={};job.speakerVoices={};job.speakerAudio={};job.speakerRetimeSpans=null;job.gameAudioReport=null;job.finalNarrationAudit=null;job.audioOverride=null;job.forceVoice=false;job.forceAudioRegenerate=false;job.preserveSpeakerAssignments=false;
 job.edits=[...(job.edits||[]).filter(e=>!/voice replacement|original audio retained/i.test(e)),'Original audio retained'];
 job.voiceAudit={mode:'none',configured:true,applicable:false,decodedAudioChanged:false,note:'Voice replacement was explicitly disabled.'};
 return output;
}
