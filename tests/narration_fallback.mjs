import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
import {applyNativeVoiceScope} from '../local_video_pipeline/voice_scope.mjs';
import {originalPreviewFallback} from '../local_video_pipeline/narration_fallback.mjs';
import {prepareOriginalAudio} from '../local_video_pipeline/original_audio.mjs';
import {jobGuidance} from '../local_video_pipeline/workflow_guidance.js';
let error;try{await applyNativeVoiceScope({},[],()=>assert.fail('no speech must not patch'));}catch(e){error=e;}assert.equal(error.code,'NO_NARRATOR');
for(const plan of [[],[{id:'game',replace:false,role:'game_dialogue'}]]){
 const job={voiceScope:{plan}},preferences={voiceScope:'narrator'};assert(originalPreviewFallback(job,preferences,error));assert.equal(preferences.voiceScope,'none');assert(job.narrationReview.needed);assert(job.forceDubRender);
 const dir=path.join(process.cwd(),'work','no-narrator-'+Date.now()+'-'+plan.length);await fs.mkdir(dir,{recursive:true});const input=path.join(dir,'source.mp4'),output=path.join(dir,'working.mp4');await fs.writeFile(input,'original video and game audio');await prepareOriginalAudio({job,source:input,output});assert.deepEqual(await fs.readFile(output),await fs.readFile(input));assert.equal(job.voiceScope.mode,'none');assert(job.narrationReview.needed);
 job.status='waiting_for_approval';assert.match(jobGuidance(job).title,/Preview ready/);
}
assert(!originalPreviewFallback({voiceSelection:{segmentIds:['one']}},{voiceScope:'narrator'},error));
assert(!originalPreviewFallback({},{voiceScope:'all'},error));
assert(!originalPreviewFallback({},{voiceScope:'narrator'},Error('model connection refused')));
assert(!originalPreviewFallback({},{voiceScope:'narrator'},Error('overlaps protected game dialogue')));
console.log('PASS no speech and uncertain narration prepare original preview; explicit selections and technical/audio errors stay protected');
