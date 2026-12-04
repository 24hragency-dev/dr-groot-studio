import {randomUUID} from 'node:crypto';
export const POST_TIMEZONE='Australia/Sydney';
function parts(ms){return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:POST_TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));}
function localTime(y,m,d,h,min){
 const target=Date.UTC(y,m-1,d,h,min);let utc=target;
 for(let i=0;i<4;i++){const p=parts(utc);utc+=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute);}
 const p=parts(utc);if(p.year!==y||p.month!==m||p.day!==d||p.hour!==h||p.minute!==min)throw new Error('That local time does not exist. Choose another date/time.');
 // A repeated daylight-saving hour has two possible UTC times; require a different hour.
 for(const delta of [-3600000,3600000]){const q=parts(utc+delta);if(q.year===y&&q.month===m&&q.day===d&&q.hour===h&&q.minute===min)throw new Error('That hour repeats during the daylight-saving change. Choose another hour.');}
 return utc;
}
export function parsePostingTime(input,now=Date.now()){
 let text=String(input).trim().toLowerCase();let utc;
 const clock=raw=>{const m=raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);if(!m)return null;let h=Number(m[1]),min=Number(m[2]||0);if(min>59||h>(m[3]?12:23)||m[3]&&h<1)return null;if(m[3])h=h%12+(m[3]==='pm'?12:0);return `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;};
 const dated=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(.+)$/);
 if(dated){const time=clock(dated[4]);if(!time)throw new Error('Enter a valid time, for example 7pm or 19:30.');text=`${dated[3]}-${dated[2].padStart(2,'0')}-${dated[1].padStart(2,'0')} ${time}`;}
 if(/^(?:\d{1,2}:\d{2}|\d{1,2}(?::\d{2})?\s*(?:am|pm))$/.test(text)){
  const time=clock(text);if(!time)throw new Error('Enter a valid time, for example 7pm or 19:30.');
  try{return parsePostingTime('today '+time,now);}catch(e){if(!/two minutes/.test(e.message))throw e;return parsePostingTime('tomorrow '+time,now);}
 }
 const offset=text.match(/^in\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)$/);
 if(offset)utc=now+Number(offset[1])*(/^h/.test(offset[2])?3600000:60000);
 else{
  const absolute=text.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})$/);
  const relative=text.match(/^(today|tomorrow)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if(absolute){const [,y,m,d,h,min]=absolute.map(Number);if(h>23||min>59||m<1||m>12||d<1||d>31)throw new Error('Use a valid date and 24-hour time.');utc=localTime(y,m,d,h,min);}
  else if(relative){const p=parts(now),date=new Date(Date.UTC(p.year,p.month-1,p.day+(relative[1]==='tomorrow'?1:0)));let h=Number(relative[2]),min=Number(relative[3]||0);if(min>59||h>(relative[4]?12:23)||relative[4]&&h<1)throw new Error('Use a valid time.');if(relative[4])h=h%12+(relative[4]==='pm'?12:0);utc=localTime(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),h,min);}
  else throw new Error('Use “tomorrow 7pm”, “in 1 hour”, or YYYY-MM-DD HH:MM (24-hour Sydney time).');
 }
 if(utc<now+120000)throw new Error('Choose a posting time at least two minutes ahead.');
 return new Date(utc).toISOString();
}
export const formatPostingTime=at=>new Intl.DateTimeFormat('en-AU',{timeZone:POST_TIMEZONE,dateStyle:'full',timeStyle:'short'}).format(new Date(at))+' (Sydney)';
export function createTelegramScheduler({send,tg,saveState,findJob,saveSchedule,now=Date.now}){
 const pending=(state,chat)=>state.telegramSchedules?.[String(chat)];
 function check(job,chat){if(!job?.preview||String(job.chatId)!==String(chat))throw new Error('Choose your video with /jobs, then use /schedule.');}
 async function open({token,chatId,job,state}){check(job,chatId);state.telegramSchedules??={};state.telegramSchedules[String(chatId)]={jobId:job.id,version:job.previewVersion||0,awaitingTime:true};await saveState(state);await tg(token,'sendMessage',{chat_id:chatId,text:`Schedule video ${job.id}\nAll times: Sydney (${POST_TIMEZONE}).\nChoose a time or type, for example: tomorrow 7pm or 2026-12-01 19:30.\nConfirming the chosen schedule approves this exact preview and submits to Instagram, TikTok and YouTube. No separate approval step.`,reply_markup:{inline_keyboard:[[{text:'In 30 minutes',callback_data:`sch:m30:${job.id}`},{text:'In 1 hour',callback_data:`sch:h1:${job.id}`}],[{text:'Tomorrow 7pm',callback_data:`sch:tomorrow:${job.id}`},{text:'Custom time',callback_data:`sch:custom:${job.id}`}],[{text:'Cancel',callback_data:`sch:cancel:${job.id}`}]]}});return true;}
 async function propose({token,chatId,job,state,text}){check(job,chatId);const at=parsePostingTime(text,now()),id=randomUUID().slice(0,8);state.telegramSchedules??={};state.telegramSchedules[String(chatId)]={id,jobId:job.id,version:job.previewVersion||0,at};await saveState(state);await tg(token,'sendMessage',{chat_id:chatId,text:`Video ${job.id}\nPost on Instagram, TikTok and YouTube:\n${formatPostingTime(at)}\n\n${job.status==='approved'?'This approved video will be submitted to Buffer for this time.':'Confirming approves this exact preview and queues it for this time. No separate approval is needed.'}`,reply_markup:{inline_keyboard:[[{text:'Confirm schedule & approve',callback_data:`sch:confirm:${id}`}],[{text:'Choose another time',callback_data:`sch:open:${job.id}`},{text:'Cancel',callback_data:`sch:cancel:${job.id}`}]]}});return true;}
 async function custom({token,chatId,job,state}){check(job,chatId);state.telegramSchedules??={};state.telegramSchedules[String(chatId)]={jobId:job.id,version:job.previewVersion||0,awaitingTime:true,custom:true};await saveState(state);const sent=await tg(token,'sendMessage',{chat_id:chatId,text:`Type the posting date and time for video ${job.id}.\n\nExamples:\n• tomorrow 7pm\n• 01/12/2026 19:30\n• 2026-12-01 19:30\n• 7pm (next occurrence)\n\nSydney time. I will show the full date for confirmation before saving.\nUse /schedule to return to the time options.`,reply_markup:{force_reply:true,selective:true,input_field_placeholder:'e.g. tomorrow 7pm'}});const p=pending(state,chatId);if(p?.jobId===job.id&&p.custom){p.promptMessageId=sent?.result?.message_id;await saveState(state);}return true;}
 async function callback({token,chatId,data,state}){const m=data.match(/^sch:([a-z0-9]+):([A-Za-z0-9-]+)$/);if(!m)return false;const [,action,id]=m;
  if(action==='confirm'){const p=pending(state,chatId);if(!p||p.id!==id)throw new Error('That schedule confirmation expired. Use /schedule again.');const job=findJob(state,p.jobId);check(job,chatId);if((job.previewVersion||0)!==p.version)throw new Error('The preview changed. Review the latest version and choose its posting time again.');if(Date.parse(p.at)<now()+120000)throw new Error('That posting time is too close or has passed. Use /schedule again.');const result=await saveSchedule(job,p.at);delete state.telegramSchedules[String(chatId)];await saveState(state);await send(token,chatId,`Posting time saved for ${job.id}:\n${formatPostingTime(p.at)}\n${result.note||'Schedule confirmed. No separate approval step is needed.'}`);return true;}
  const job=findJob(state,id);check(job,chatId);
  if(action==='cancel'){if(pending(state,chatId)?.jobId===id){delete state.telegramSchedules[String(chatId)];await saveState(state);}await send(token,chatId,'Time selection cancelled. Any previously saved schedule is unchanged.');return true;}
  if(action==='open')return open({token,chatId,job,state});
  if(action==='custom')return custom({token,chatId,job,state});
  const text={m30:'in 30 minutes',h1:'in 1 hour',tomorrow:'tomorrow 7pm'}[action];if(!text)return false;return propose({token,chatId,job,state,text});
 }
 async function text({token,chatId,text,job,state}){
  const command=String(text).match(/^\/?schedule(?:@\w+)?(?:\s+(.*))?$/i);
  if(command){const value=command[1]?.trim();if(value&&findJob(state,value))return open({token,chatId,job:findJob(state,value),state});return value?propose({token,chatId,job,state,text:value}):open({token,chatId,job,state});}
  const p=pending(state,chatId);if(p?.awaitingTime&&/^(?:\d|today\b|tomorrow\b|in\s+\d)/i.test(String(text).trim())){try{return await propose({token,chatId,job:findJob(state,p.jobId),state,text});}catch(e){await send(token,chatId,e.message+'\nPlease type another time, for example tomorrow 7pm.');return true;}}
  return false;
 }
 return {open,callback,text};
}
