import {platformMargins} from './editor_quality.mjs';
export function telemetry(job,history=[]){
  const now=Date.now(),running=job.status==='running',end=running?now:Date.parse(job.completedAt||job.updatedAt||job.startedAt),elapsed=Math.max(0,(end-Date.parse(job.startedAt||new Date()))/1000);
  const stageElapsed=Math.max(0,(end-Date.parse(job.stageStartedAt||job.updatedAt||job.startedAt))/1000);
  const duration=Number(job.sourceDuration||job.qualityReport?.duration),rates=history.filter(j=>j.id!==job.id&&j.firstPreviewAt&&j.sourceDuration>0&&j.startedAt).map(j=>(Date.parse(j.firstPreviewAt)-Date.parse(j.startedAt))/1000/j.sourceDuration).filter(r=>r>0&&r<600).sort((a,b)=>a-b);
  let etaSeconds=null;if(running&&duration>0&&rates.length>=3)etaSeconds=Math.max(0,Math.round(rates[Math.floor(rates.length/2)]*duration-elapsed));
  return {elapsedSeconds:Math.round(elapsed),stageElapsedSeconds:Math.round(stageElapsed),lastActivityAt:job.updatedAt,etaSeconds,etaSamples:rates.length,etaNote:etaSeconds===null?'Learning from comparable completed jobs; no reliable ETA yet.':'Estimate from completed jobs; model loading and content complexity can change it.'};
}
export function currentLogoBox(preferences={},width=1080,height=1920,aspect=1.6){
 const w=Math.max(.1,Math.min(.3,Number(preferences.logoScale)||.19)),h=w*width/Math.max(1,height)/aspect,p=preferences.logoPosition||'top_right';
 return {x:preferences.logoPlacement?.x??(p.endsWith('left')?26/width:1-w-26/width),y:preferences.logoPlacement?.y??(p.startsWith('bottom')?1-h-26/height:26/height),w,h};
}
export function chooseSafeCorner(faces,scale=.19,{profile='adaptive',width=1080,height=1920,aspect=1.6}={}){
 const m=platformMargins[profile]||platformMargins.adaptive,w=Math.max(.1,Math.min(.3,Number(scale)||.19)),h=w*width/height/aspect;
 const positions={top_right:{x:1-m.right-w,y:m.top,w,h},top_left:{x:m.left,y:m.top,w,h},bottom_right:{x:1-m.right-w,y:1-m.bottom-h,w,h},bottom_left:{x:m.left,y:1-m.bottom-h,w,h}};
 const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
 const choices=Object.entries(positions).map(([corner,box])=>({corner,box,overlap:faces.reduce((n,f)=>n+overlap(box,f),0),collisions:faces.filter(f=>overlap(box,f)>0).length})).sort((a,b)=>a.collisions-b.collisions||a.overlap-b.overlap);return {...choices[0],requiresReview:choices[0].collisions>0,candidates:choices};
}
