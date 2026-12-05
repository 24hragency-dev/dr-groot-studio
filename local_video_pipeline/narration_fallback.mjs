// Uncertain classification is not permission to replace game dialogue.
export function originalPreviewFallback(job,preferences,error){
 if(error?.code!=='NO_NARRATOR'||job.voiceSelection||preferences.voiceScope==='all')return false;
 job.narrationReview={needed:true,reason:'No narration was confidently identified. This preview keeps the original audio. Watch it, then choose narration lines if needed, or keep the original audio.',classification:job.voiceScope?.plan||[],at:new Date().toISOString()};
 Object.assign(preferences,{voiceScope:'none',preserveMusicSfx:true});
 job.renderPreferences={...preferences};job.forceDubRender=true;
 return true;
}
