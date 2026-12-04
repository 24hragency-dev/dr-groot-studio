import fs from 'node:fs/promises';import path from 'node:path';import {readJson,atomicJson} from './studio_store.mjs';import {telemetry} from './telemetry.mjs';
export function progressText(job,history=[],detail=''){
 const t=telemetry(job,history),p=Math.max(0,Math.min(100,Number(job.percent)||0)),running=job.status==='running',status=({waiting_for_approval:'Ready for review',approved:'Approved',failed:'Stopped — needs attention',cancelled:'Cancelled'})[job.status]||job.stage||'Received';
 const lines=[`Video ${job.id}`,running?job.stage:status];if(job.percent!==null&&job.percent!==undefined)lines.push('█'.repeat(Math.round(p/10))+'░'.repeat(10-Math.round(p/10))+` ${p}%`);
 if(detail)lines.push(detail.slice(0,280));if(running)lines.push(t.etaSeconds===null||(job.events||[]).some(e=>e.type==='rerender_started')?'ETA: not reliable yet':`Estimated time left: about ${Math.max(1,Math.ceil(t.etaSeconds/60))} min`);
 if(job.error)lines.push(job.error.slice(0,600));return lines.join('\n').slice(0,3900);
}
export function createProgressCards({folder,invoke,now=Date.now}){
 const file=path.join(folder,'telegram-progress.json');let serial=Promise.resolve();
 async function update({chatId,job,history=[],detail='',periodic=false,mode='essential'}){
  const task=serial.catch(()=>{}).then(async()=>{if(!job||!chatId)return;const rows=await readJson(file,{}),key=String(chatId)+':'+job.id,old=rows[key],stage=job.stage+'|'+job.status+'|'+(job.percent||0);
   if(old?.uncertain)return {uncertain:true};if(old&&old.stage===stage&&(!periodic||mode!=='regular'||now()-old.at<60000))return {skipped:true};
   const text=progressText(job,history,detail),markup={inline_keyboard:[[{text:'Progress & edits',callback_data:`ux:status:${job.id}`},{text:'Cancel / change',callback_data:`tc:manage:${job.id}`}]]};
   if(old?.messageId){try{await invoke('editMessageText',{chat_id:chatId,message_id:old.messageId,text,reply_markup:markup});rows[key]={...old,stage,at:now()};await atomicJson(file,rows);return {edited:true,messageId:old.messageId};}catch(e){if(/not modified/i.test(e.message))return {skipped:true};if(!/message to edit not found|message can.t be edited/i.test(e.message))throw e;}}
   // Persist before sending so an uncertain network write is not automatically duplicated.
   rows[key]={uncertain:true,at:now(),stage};await atomicJson(file,rows);
   const result=await invoke('sendMessage',{chat_id:chatId,text,reply_markup:markup,disable_notification:true});rows[key]={messageId:result.result?.message_id,stage,at:now(),uncertain:false};if(!rows[key].messageId)throw new Error('Telegram did not confirm the progress card');await atomicJson(file,rows);return {created:true,messageId:rows[key].messageId};
  });serial=task;return task;
 }
 return {update};
}
