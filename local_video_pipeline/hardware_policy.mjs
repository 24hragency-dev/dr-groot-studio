export function hardwarePlan(spec={}){
 const ram=Number(spec.ramGiB)||0,free=Number(spec.freeGiB)||0,vram=Number(spec.nvidiaVramGiB)||0;
 const blockers=[],warnings=[];
 if(!spec.windows||Number(spec.build)<19045)blockers.push('Windows 10 22H2 or Windows 11 is required.');
 if(String(spec.architecture).toLowerCase()!=='x64')blockers.push('This installer supports Intel/AMD 64-bit Windows. ARM needs a separate release.');
 if(ram<15)blockers.push('At least 16 GB RAM is needed for this local model setup; 32 GB is recommended.');
 if(free<60)warnings.push('Less than 60 GB is free. Existing components may fit, but new model downloads will be checked before starting.');
 if(ram<31)warnings.push('Memory is limited. Close games and other large apps while processing.');
 if(vram<8)warnings.push('No NVIDIA GPU with at least 8 GB VRAM was detected. CPU processing can be very slow; driver installation stays with the PC owner.');
 const profile=vram>=8&&ram>=31?'gpu':'conservative';
 return {supported:blockers.length===0,profile,label:profile==='gpu'?'Local GPU editing':'Conservative local editing',blockers,warnings,llamaBatch:'128',idleMinutes:'5',ramGiB:ram,freeGiB:free,vramGiB:vram,estimatedInitialDownloadGiB:'20–40+',note:'Estimates only. Setup verifies each missing component and available disk space; a sample export is still needed to verify this PC.'};
}
