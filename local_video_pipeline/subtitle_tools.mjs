import fs from 'node:fs/promises';
import {platformMargins} from './editor_quality.mjs';
const assTime=t=>{t=Math.max(0,t);return `${Math.floor(t/3600)}:${String(Math.floor(t/60)%60).padStart(2,'0')}:${(t%60).toFixed(2).padStart(5,'0')}`;};
const text=s=>String(s||'').replace(/[{}]/g,'').replaceAll('\\','/').replace(/\r?\n/g,'\\N');
export function retimeSegments(segments,edits={}){
  if(edits.keepRanges?.length){let offset=0;const kept=[];for(const range of edits.keepRanges){for(const s of segments){const start=Math.max(Number(s.start),range.start),end=Math.min(Number(s.end),range.end);if(end>start)kept.push({...s,start:start-range.start+offset,end:end-range.start+offset});}offset+=range.end-range.start;}return retimeSegments(kept,{...edits,keepRanges:[],removeRanges:[]});}
  const ranges=edits.removeRanges||[],trim=edits.trim||{start:0,end:Infinity},speed=edits.speed||1;
  const removed=t=>ranges.reduce((sum,r)=>sum+Math.max(0,Math.min(t,r.end)-r.start),0);
  return segments.flatMap(s=>{let intervals=[{start:Number(s.start),end:Number(s.end)}];for(const r of ranges)intervals=intervals.flatMap(i=>r.end<=i.start||r.start>=i.end?[i]:[{start:i.start,end:Math.min(i.end,r.start)},{start:Math.max(i.start,r.end),end:i.end}].filter(v=>v.end>v.start));return intervals.map(i=>({...s,start:(Math.max(trim.start,i.start-removed(i.start))-trim.start)/speed,end:(Math.min(trim.end,i.end-removed(i.end))-trim.start)/speed})).filter(s=>s.end>s.start&&s.start>=0);});
}
export function makeAss(segments,{karaoke=false,speakerNames=false,speakerColours=true,fontSize=58,margin=180,position='bottom',translations={},safeProfile='adaptive',backing=false}={}){
  const safe=platformMargins[safeProfile]||platformMargins.adaptive;const left=Math.round(1080*safe.left),right=Math.round(1080*safe.right);margin=Math.max(Number(margin)||0,Math.round(1920*(position==='top'?safe.top:safe.bottom)));
  const speakers=[...new Set(segments.map(s=>String(s.speaker||'Speaker')))];const colours=['&H00FFFFFF','&H0050E5FF','&H00FFC59B','&H00A4F5AA'];
  const header=`[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n`;
  const styles=speakers.map((s,i)=>`Style: S${i},Arial,${fontSize},${speakerColours?colours[i%colours.length]:colours[0]},&H00808080,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,${backing?3:1},3,1,${position==='top'?8:2},${left},${right},${margin},1`).join('\n');
  const events=segments.map(s=>{const speaker=String(s.speaker||'Speaker'),words=String(translations[s.id]||s.tgt_text||s.src_text||'').trim().split(/\s+/).filter(Boolean),duration=Math.max(.01,s.end-s.start);let content=karaoke?words.map((w,i)=>{const timing=s.words?.[i];const ms=timing&&s.words.length===words.length?Math.max(.01,Number(timing.end)-Number(timing.start)):duration/words.length;return `{\\kf${Math.max(1,Math.round(ms*100))}}${text(w)}`;}).join(' '):text(words.join(' '));if(speakerNames)content=text(speaker)+': '+content;return `Dialogue: 0,${assTime(s.start)},${assTime(s.end)},S${speakers.indexOf(speaker)},,0,0,0,,${content}`;}).join('\n');
  return header+styles+'\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n'+events+'\n';
}
export function subtitleWarnings(segments){const warnings=[];for(const s of segments){const duration=s.end-s.start,characters=String(s.tgt_text||s.src_text||'').length;if(duration<=0)warnings.push({id:s.id,reason:'Invalid subtitle time'});else if(characters/duration>22)warnings.push({id:s.id,reason:'Text may be too fast to read'});if(characters>140)warnings.push({id:s.id,reason:'Long subtitle; split into shorter sentences'});}return warnings;}
export async function burnSubtitles({input,output,file,segments,style,run,ffmpeg,root,edits}){
  await fs.writeFile(file,makeAss(retimeSegments(segments,edits),style));const escaped=file.replaceAll('\\','/').replaceAll(':','\\:').replaceAll("'","\\'");
  const args=['-y','-hide_banner','-loglevel','error','-i',input,'-vf',`scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,ass=filename='${escaped}'`,'-c:a','copy','-movflags','+faststart'];try{await run(ffmpeg,[...args,'-c:v','h264_nvenc','-preset','p4','-cq','20',output],root);}catch{await run(ffmpeg,[...args,'-c:v','libx264','-preset','fast','-crf','20',output],root);}return output;
}
