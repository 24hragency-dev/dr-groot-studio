import path from 'node:path';import {mutateJson,readJson} from './studio_store.mjs';
export function createTelegramInbox(folder){const file=path.join(folder,'telegram-inbox.json');return {
 receive:async(update,jobId)=>{const m=update.message;if(!m)return;await mutateJson(file,[],items=>{if(items.some(i=>i.id===update.update_id))return;items.unshift({id:update.update_id,chatId:m.chat.id,messageId:m.message_id,jobId,text:m.text||m.caption||'',photo:m.photo?.at(-1)||((m.document?.mime_type||'').startsWith('image/')?m.document:null),voice:m.voice||m.audio||null,status:'received',receivedAt:new Date().toISOString()});items.splice(150);});},
 finish:async(id,error)=>mutateJson(file,[],items=>{const row=items.find(i=>i.id===id);if(row){row.status=error?'failed':'acknowledged';row.error=error?.message||null;row.finishedAt=new Date().toISOString();}}),
 assignJob:async(chatId,messageId,jobId)=>mutateJson(file,[],items=>{const row=items.find(i=>String(i.chatId)===String(chatId)&&i.messageId===messageId);if(row)row.jobId=jobId;}),
 lastFailedAttachment:async chatId=>(await readJson(file,[])).find(i=>String(i.chatId)===String(chatId)&&i.status==='failed'&&(i.photo||i.voice))
};}
