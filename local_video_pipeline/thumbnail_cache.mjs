import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';

// Two small CPU frame extractions at a time, shared across concurrent requests.
export function createThumbnailCache({folder,ffmpeg,run=extract}) {
  const pending=new Map();let active=0;const waiting=[];
  async function slot(){if(active>=2)await new Promise(resolve=>waiting.push(resolve));active++;}
  function release(){active--;waiting.shift()?.();}
  async function get(job){
    if(!/^[A-Za-z0-9-]+$/.test(job?.id||''))throw new Error('Invalid video');
    const input=job.preview||path.join(folder,'jobs',job.id,'source.mp4');
    const stat=await fs.stat(input);
    const version=String(Math.trunc(stat.mtimeMs))+'-'+stat.size;
    const dir=path.join(folder,'jobs',job.id,'thumbnails'),output=path.join(dir,version+'.jpg');
    if(await fs.access(output).then(()=>true).catch(()=>false))return output;
    if(pending.has(output))return pending.get(output);
    const task=(async()=>{await slot();try{await fs.mkdir(dir,{recursive:true});const temporary=output+'.tmp.jpg';
      try{await run(ffmpeg,['-y','-hide_banner','-loglevel','error','-i',input,'-vf','select=eq(n\\,5),scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p','-frames:v','1','-threads','1','-q:v','4',temporary]);
        // Very short clips may contain fewer than six frames.
        if(!await fs.stat(temporary).then(s=>s.size>0).catch(()=>false))await run(ffmpeg,['-y','-hide_banner','-loglevel','error','-i',input,'-vf','scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p','-frames:v','1','-threads','1','-q:v','4',temporary]);
        if(!(await fs.stat(temporary)).size)throw new Error('No frame found');await fs.rename(temporary,output);return output;
      }finally{await fs.unlink(temporary).catch(()=>{});}
    }finally{release();}})();pending.set(output,task);try{return await task;}finally{pending.delete(output);}
  }
  return {get};
}
function extract(binary,args){return new Promise((resolve,reject)=>{const proc=spawn(binary,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});let error='';const timer=setTimeout(()=>{proc.kill();reject(new Error('Thumbnail extraction timed out'));},20000);proc.stderr.on('data',chunk=>{error=(error+chunk).slice(-1000);});proc.on('error',e=>{clearTimeout(timer);reject(e);});proc.on('close',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(error||'Thumbnail unavailable'));});});}
