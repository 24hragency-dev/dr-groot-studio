export function previewRangesToSource(job,ranges){
 if(job.composition||job.speakerRetimeSpans?.length)throw new Error('This video has joined or retimed scenes. Use its transcript/source ranges for precise cuts.');
 const e=job.transforms||{},duration=Number(job.sourceDuration||job.qualityReport?.duration),speed=Number(e.speed||1);if(!(duration>0&&speed>0))throw new Error('Load video timing first.');
 let windows;if(e.keepRanges?.length)windows=e.keepRanges.map(r=>({start:r.start,end:Math.min(duration,r.end)}));else{windows=[];let cursor=0;for(const r of [...(e.removeRanges||[])].sort((a,b)=>a.start-b.start)){if(r.start>cursor)windows.push({start:cursor,end:Math.min(duration,r.start)});cursor=Math.max(cursor,r.end);}if(cursor<duration)windows.push({start:cursor,end:duration});}
 const trim=e.trim||{start:0,end:Infinity};let offset=0;const trimmed=[];
 for(const r of windows){const length=r.end-r.start,a=Math.max(offset,trim.start),b=Math.min(offset+length,trim.end);if(b>a)trimmed.push({start:r.start+a-offset,end:r.start+b-offset});offset+=length;}
 const output=[];for(const range of ranges){const a=Number(range.start)*speed,b=Number(range.end)*speed;if(!(a>=0&&b>a))continue;let offset=0;for(const w of trimmed){const length=w.end-w.start,left=Math.max(a,offset),right=Math.min(b,offset+length);if(right-left>.001)output.push({start:w.start+left-offset,end:w.start+right-offset});offset+=length;}}
 if(!output.length)throw new Error('This range would remove the whole video.');if(output.length>12)throw new Error('This creates too many small clips. Use fewer cuts.');return output;
}
