import fs from 'node:fs/promises';
import path from 'node:path';
export async function getAsset(folder,id){if(!/^[a-f0-9-]{36}$/.test(String(id)))throw new Error('Choose an uploaded asset');const metadata=JSON.parse(await fs.readFile(path.join(folder,id+'.json'),'utf8'));const file=path.join(folder,id+metadata.extension);await fs.access(file);return {...metadata,file};}
export async function mixMusic({input,output,music,run,ffmpeg,root,audioOverride=null}){
  const volume=Math.min(1,Math.max(0,Number.isFinite(Number(music.volume))?Number(music.volume):.02));const asset=await getAsset(path.join(root,'local_video_pipeline','assets','uploads'),music.assetId);
  const probe=JSON.parse(await run(path.join(path.dirname(ffmpeg),process.platform==='win32'?'ffprobe.exe':'ffprobe'),['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',input],root)),duration=Number(probe.format?.duration);
  if(!Number.isFinite(duration)||duration<=0)throw Error('Music mixing needs a valid source-video duration.');
  const audioIndex=audioOverride?2:0,hasAudio=!!audioOverride||probe.streams?.some(s=>s.codec_type==='audio');const graph=hasAudio?`[${audioIndex}:a]asplit[voice][key];[1:a]volume=${volume},aresample=48000[music];[music][key]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=500[ducked];[voice][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mixed]`:`[1:a]volume=${volume},aresample=48000,atrim=duration=${duration},alimiter=limit=0.95[mixed]`;
  await run(ffmpeg,['-y','-hide_banner','-loglevel','error','-i',input,'-stream_loop','-1','-i',asset.file,...(audioOverride?['-i',audioOverride]:[]),'-filter_complex',graph,'-map','0:v','-map','[mixed]','-c:v','copy','-c:a','aac','-b:a','192k','-t',String(duration),'-movflags','+faststart',output],root);return output;
}
export async function overlayMedia({input,output,overlays,run,ffmpeg,root}){
  const args=['-y','-hide_banner','-loglevel','error','-i',input],graph=[];let last='0:v';
  for(const [i,o]of overlays.slice(0,4).entries()){
    const asset=await getAsset(path.join(root,'local_video_pipeline','assets','uploads'),o.assetId),image=/\.(png|jpe?g|webp)$/i.test(asset.extension);args.push(...(image?['-loop','1']:['-stream_loop','-1']),'-i',asset.file);
    const x=Math.max(0,Math.min(.95,Number(o.x)||0)),y=Math.max(0,Math.min(.95,Number(o.y)||0)),w=Math.max(.03,Math.min(1-x,Number(o.w)||.25)),start=Math.max(0,Number(o.start)||0),end=Math.max(start+.1,Math.min(86400,Number(o.end)||86400));
    const h=Number(o.h)>0?Math.min(1-y,Number(o.h)):null;
    graph.push(`[${i+1}:v][${last}]scale2ref=w=${h?`min(iw*${w}\\,ih*${h}*mdar)`:`iw*${w}`}:h=ow/mdar[asset${i}][base${i}]`);graph.push(`[base${i}][asset${i}]overlay=x=W*${x}${h?`+(W*${w}-w)/2`:''}:y=H*${y}${h?`+(H*${h}-h)/2`:''}:enable='between(t,${start},${end})':shortest=1[out${i}]`);last='out'+i;
  }
  await fs.writeFile(output+'.ffgraph',graph.join(';'));const base=[...args,'-/filter_complex',output+'.ffgraph','-map',`[${last}]`,'-map','0:a?','-c:a','copy','-movflags','+faststart'];try{await run(ffmpeg,[...base,'-c:v','h264_nvenc','-preset','p4','-cq','20',output],root);}catch{await run(ffmpeg,[...base,'-c:v','libx264','-preset','fast','-crf','20',output],root);}return output;
}
