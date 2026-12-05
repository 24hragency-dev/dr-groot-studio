import path from 'node:path';
import {mutateJson,readJson} from './studio_store.mjs';
export function videoLinks(text=''){return [...new Set((text.match(/https?:\/\/[^\s<>]+/gi)||[]).map(v=>v.replace(/[),.;!]+$/,'')))];}
export function safeVideoReplay(update){const m=update.message;if(!m)return false;if(m.video||m.document?.mime_type?.startsWith('video/'))return true;const text=(m.text||'').trim();return videoLinks(text).length>0&&!text.replace(/https?:\/\/[^\s<>]+/gi,'').trim();}
export function createTelegramBacklog(folder){
 const file=path.join(folder,'telegram-update-backlog.json');
 const change=fn=>mutateJson(file,[],fn);
 return {
  receive:async(updates,allowed)=>change(rows=>{for(const update of updates){if(!update.message||!allowed.includes(String(update.message.from?.id))||rows.some(r=>r.id===update.update_id))continue;rows.push({id:update.update_id,update,status:'received',receivedAt:new Date().toISOString()});}const complete=rows.filter(r=>r.status==='done').sort((a,b)=>b.id-a.id).slice(500);const keep=new Set(complete.map(r=>r.id));for(let i=rows.length-1;i>=0;i--)if(rows[i].status==='done'&&!keep.has(rows[i].id))rows.splice(i,1);}),
  recover:async()=>change(rows=>{for(const row of rows){if(row.status==='processing'){row.status=safeVideoReplay(row.update)?'received':'needs_review';row.recoveryNote=row.status==='received'?'Video submission resumed after restart.':'Interrupted instruction retained for review; it was not repeated automatically.';}}}),
  pending:async()=>(await readJson(file,[])).filter(r=>r.status==='received').sort((a,b)=>a.id-b.id).slice(0,100).map(r=>r.update),
  begin:async id=>change(rows=>{const row=rows.find(r=>r.id===id);if(row){if(row.status!=='received')return false;row.status='processing';row.startedAt=new Date().toISOString();}return true;}),
  finish:async(id,error)=>change(rows=>{const row=rows.find(r=>r.id===id);if(row){row.status=error?'failed':'done';row.error=error?.message||null;row.finishedAt=new Date().toISOString();}})
 };
}
