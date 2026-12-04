import path from 'node:path';
import {mutateJson} from './studio_store.mjs';
export function telegramFailure(error){const raw=String(error?.message||error||'Telegram request failed');const transient=/timeout|timed out|canceled|cancelled|bad gateway|gateway|ECONN|ENOTFOUND|network|socket|429|too many requests|502|503|504/i.test(raw);const auth=/unauthorized|401|token.*invalid/i.test(raw);return {transient,auth,message:auth?'Telegram rejected the bot token. Reconnect the bot.':transient?'Telegram connection was interrupted. Reconnecting automatically.':raw.replace(/\d{6,}:[A-Za-z0-9_-]{20,}/g,'[hidden]').replace(/C:\\[^\r\n]+/g,'local request').split(/\r?\n/)[0].slice(0,220)};}
export function createTelegramTransport({folder,call,sleep=ms=>new Promise(r=>setTimeout(r,ms)),random=Math.random}){
 const statusFile=path.join(folder,'telegram-health.json');
 async function mark(patch){await mutateJson(statusFile,{},s=>Object.assign(s,patch,{checkedAt:new Date().toISOString()}));}
 async function invoke(request){const op=request.operation,safe=['getUpdates','getMe','getFile','sendChatAction','editMessageText','downloadFile'].includes(op),poll=op==='getUpdates';
  for(let attempt=0;;attempt++){
   try{const result=await call(request);if(!result.ok){const e=new Error(result.description||'Telegram rejected the request');e.retryAfter=Number(result.parameters?.retry_after)||0;throw e;}if(poll)await mark({state:'online',lastSuccessAt:new Date().toISOString(),failures:0,retryAt:null,error:null});return result;
   }catch(e){const failure=telegramFailure(e),delay=Math.min(30000,Math.max((e.retryAfter||0)*1000,1000*2**attempt)+Math.floor(random()*500));if(poll)await mark({state:failure.auth?'offline':'reconnecting',lastFailureAt:new Date().toISOString(),failures:attempt+1,retryAt:new Date(Date.now()+delay).toISOString(),error:failure.message});if(!safe||!failure.transient||attempt>=3){const err=new Error(failure.message);err.transient=failure.transient;throw err;}await sleep(delay);}
  }
 }
 return {invoke};
}
