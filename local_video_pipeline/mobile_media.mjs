import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {readJson} from './studio_store.mjs';
export function createMobileMedia({root}){
 const inflight=new Map();let serial=Promise.resolve();
 const run=(exe,args)=>new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',reject);p.on('close',c=>c===0?resolve(out):reject(new Error(err.slice(-400)||'Mobile preview preparation failed')));});
 async function get(jobId,kind){
  if(!/^[A-Za-z0-9-]+$/.test(jobId)||!['preview','original'].includes(kind))throw new Error('Invalid mobile video request');
  const source=kind==='preview'?path.join(root,'local_video_pipeline','previews',`preview-${jobId}.mp4`):path.join(root,'local_video_pipeline','jobs',jobId,'source.mp4'),stat=await fs.stat(source);if(stat.size<6500000)return source;
  const key=`${kind}-${jobId}-${stat.size}-${Math.floor(stat.mtimeMs)}`,dir=path.join(root,'work','mobile-dashboard'),output=path.join(dir,key+'.mp4');if(await fs.stat(output).then(s=>s.size>1000,()=>false))return output;if(inflight.has(key))return inflight.get(key);
  const task=serial.catch(()=>{}).then(async()=>{
   await fs.mkdir(dir,{recursive:true});const config=await readJson(path.join(root,'studio.config.json'),{}),tools=path.join(process.env.LOCALAPPDATA||'','Dub Studio','tools','ffmpeg'),ffmpeg=process.env.STUDIO_FFMPEG||config.ffmpeg||path.join(tools,'ffmpeg.exe'),ffprobe=config.ffprobe||path.join(path.dirname(ffmpeg),'ffprobe.exe');
   const meta=JSON.parse(await run(ffprobe,['-v','error','-show_entries','format=duration','-of','json',source])),duration=Number(meta.format?.duration);if(!(duration>0))throw new Error('Video timing is unavailable');const rate=Math.max(140,Math.min(1200,Math.floor(5500000*8/duration/1000)-80)),temporary=output+'.partial.mp4',args=['-y','-hide_banner','-loglevel','error','-i',source,'-vf','scale=trunc(iw*min(1\\,540/iw)/2)*2:trunc(ih*min(1\\,540/iw)/2)*2','-c:a','aac','-b:a','80k','-b:v',rate+'k','-maxrate',rate+'k','-bufsize',rate*2+'k','-movflags','+faststart'];
   try{try{await run(ffmpeg,[...args,'-c:v','h264_nvenc','-preset','p4',temporary]);}catch{await run(ffmpeg,[...args,'-c:v','libx264','-preset','fast',temporary]);}await fs.rename(temporary,output);return output;}finally{await fs.rm(temporary,{force:true}).catch(()=>{});}
  });serial=task;inflight.set(key,task);try{return await task;}finally{inflight.delete(key);}
 }
 return {get};
}
