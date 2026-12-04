import path from 'node:path';
import fs from 'node:fs/promises';
import {deliveryExport} from './delivery_export.mjs';
import {openAsBlob} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';

export function createApprovedVideoHost({vault,fetchImpl=fetch,folder=null}){
  async function connect(input){
    if(input.confirmed!==true)throw new Error('Confirm public hosting for approved final videos only');
    const cloudName=String(input.cloudName||'').trim(),apiKey=String(input.apiKey||'').trim(),apiSecret=String(input.apiSecret||'').trim();
    if(!/^[a-z0-9_-]{2,100}$/i.test(cloudName)||!/^\d{5,80}$/.test(apiKey)||apiSecret.length<10||apiSecret.length>300)throw new Error('Enter your Cloudinary cloud name, API key and API secret');
    const response=await fetchImpl(`https://api.cloudinary.com/v1_1/${cloudName}/resources/video/upload?max_results=1`,{headers:{authorization:'Basic '+Buffer.from(apiKey+':'+apiSecret).toString('base64')},signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`Cloudinary connection was not verified (HTTP ${response.status}). Check the credentials and permissions.`);
    await vault.update(d=>{d.cloudinary={cloudName,apiKey,apiSecret,approvedOnly:true,verifiedAt:new Date().toISOString()};});return {connected:true,cloudName};
  }
  async function upload(record,job){
    if(!job||job.status!=='approved'||!job.qualityReport?.pass||job.final!==record.file||job.approvedAt!==record.approvedAt||(job.previewVersion||0)!==(record.previewVersion||0))throw new Error('Only the current approved, quality-checked final can be hosted');
    const secret=(await vault.read()).cloudinary;if(!secret?.approvedOnly)throw new Error('Connect Cloudinary approved-video delivery first');
    const info=await stat(record.file);if(!info.size)throw Error('The approved final is empty.');let delivery={file:record.file,optimized:false,bytes:info.size};if(info.size>100*1024*1024){const config=folder?JSON.parse(await fs.readFile(path.join(path.dirname(folder),'studio.config.json'),'utf8').catch(()=>'{}')):{};const ffmpeg=process.env.STUDIO_FFMPEG||config.ffmpeg||path.join(process.env.LOCALAPPDATA||'','Dub Studio','tools','ffmpeg','ffmpeg.exe');delivery=await deliveryExport({file:record.file,sourceHash:record.hash,ffmpeg,folder:path.join(path.dirname(record.file),'delivery-copies')});}
    const timestamp=Math.floor(Date.now()/1000),publicId='drgroot_approved/'+record.hash;
    const signature=createHash('sha1').update(`overwrite=false&public_id=${publicId}&timestamp=${timestamp}`+secret.apiSecret).digest('hex');
    const form=new FormData();form.set('file',await openAsBlob(delivery.file,{type:'video/mp4'}),'approved.mp4');form.set('api_key',secret.apiKey);form.set('timestamp',String(timestamp));form.set('public_id',publicId);form.set('overwrite','false');form.set('signature',signature);
    const response=await fetchImpl(`https://api.cloudinary.com/v1_1/${secret.cloudName}/video/upload`,{method:'POST',body:form,signal:AbortSignal.timeout(600000)});
    const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(`Approved-video upload failed (Cloudinary HTTP ${response.status}). Check its storage limits and connection.`);
    const url=new URL(result.secure_url||'https://invalid.invalid');if(url.protocol!=='https:'||url.hostname!=='res.cloudinary.com'||!url.pathname.startsWith('/'+secret.cloudName+'/')||result.public_id!==publicId)throw new Error('Cloudinary did not return the expected approved video');
    return {delivery:{optimized:delivery.optimized,bytes:delivery.bytes,sourceHash:record.hash,fileHash:delivery.fileHash||record.hash},url:url.href,publicId,assetId:result.asset_id||null,uploadedAt:new Date().toISOString()};
  }
  return {connect,upload};
}
