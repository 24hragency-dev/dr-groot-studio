import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {createHash} from 'node:crypto';import {createReadStream} from 'node:fs';
const hash=async file=>{const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');};
async function run(exe,args){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true});let out='',err='';const timer=setTimeout(()=>{p.kill();reject(Error('Upload-copy encoding timed out. The approved original is unchanged.'));},15*60000);p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err=(err+d).slice(-3000));p.on('error',e=>{clearTimeout(timer);reject(e);});p.on('close',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error('Upload-copy encoding failed: '+err.slice(-600)));});});}
export async function deliveryExport({file,sourceHash,ffmpeg,folder,limit=100*1024*1024}){
 if(!/^[a-f0-9]{64}$/.test(sourceHash)||await hash(file)!==sourceHash)throw Error('The approved original changed. Review it before uploading.');
 const source=await fs.stat(file);if(source.size<=limit)return {file,optimized:false,sourceHash,bytes:source.size};
 const ffprobe=path.join(path.dirname(ffmpeg),process.platform==='win32'?'ffprobe.exe':'ffprobe'),probe=async file=>JSON.parse(await run(ffprobe,['-v','error','-show_entries','format=duration:stream=codec_type,bit_rate,width,height','-of','json',file]));
 const meta=await probe(file),duration=Number(meta.format?.duration),audio=meta.streams?.find(s=>s.codec_type==='audio'),audioRate=audio?Number(audio.bit_rate)||192000:0;
 if(!Number.isFinite(duration)||duration<=0)throw Error('Cannot read approved video duration for its upload copy.');
 const bitrate=Math.floor(Math.min(12000000,limit*.88*8/duration-audioRate-16000));if(bitrate<200000)throw Error('This approved video is too long for the hosting size limit. Trim or split it before approving.');
 await fs.mkdir(folder,{recursive:true});const output=path.join(folder,sourceHash+'.mp4'),stamp=output+'.json';
 const cached=await fs.readFile(stamp,'utf8').then(JSON.parse,()=>null);if(cached?.sourceHash===sourceHash&&cached?.fileHash===await fs.stat(output).then(()=>hash(output),()=>null)&&cached.bytes<=limit)return {...cached,file:output};
 const temp=path.join(folder,sourceHash+'.working.mp4'),pass=path.join(folder,sourceHash+'-pass');const common=['-y','-hide_banner','-loglevel','error','-i',file,'-map','0:v:0','-c:v','libx264','-preset','fast','-pix_fmt','yuv420p','-b:v',String(bitrate),'-passlogfile',pass];
 await run(ffmpeg,[...common,'-pass','1','-an','-f','null',process.platform==='win32'?'NUL':'/dev/null']);
 await run(ffmpeg,[...common,'-pass','2','-map','0:a?','-c:a','copy','-movflags','+faststart',temp]);
 const info=await fs.stat(temp),check=await probe(temp);if(info.size>limit||Math.abs(Number(check.format?.duration)-duration)>.15)throw Error('Upload copy did not meet the size/duration checks. The approved original is unchanged.');
 await run(ffmpeg,['-v','error','-xerror','-i',temp,'-map','0:v:0','-map','0:a?','-f','null',process.platform==='win32'?'NUL':'/dev/null']);
 if(await hash(file)!==sourceHash)throw Error('Approved video changed while making its upload copy. Nothing was uploaded.');
 await fs.rename(temp,output);const result={optimized:true,sourceHash,fileHash:await hash(output),bytes:info.size,sourceBytes:source.size,duration,createdAt:new Date().toISOString()};await fs.writeFile(stamp,JSON.stringify(result));return {file:output,...result};
}
