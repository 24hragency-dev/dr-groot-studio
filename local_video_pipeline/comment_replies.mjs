import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {readJson,mutateJson} from './studio_store.mjs';
import {createVault} from './social_accounts.mjs';
import {createCommentProviders,commentPlatforms} from './comment_providers.mjs';
export const commentDefaults={enabled:false,platforms:[],dailyLimit:10,minMinutes:5,rules:[],mode:'simple_auto'};
export const normalizeQuestion=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]/gu,' ').replace(/\s+/g,' ').trim();
const validPlatform=p=>commentPlatforms.includes(p),trim=(v,max)=>{const s=String(v??'').trim();if(s.length>max)throw Error('Text is too long');return s;};
export function classifyComment(comment,rules=[]){
 const text=String(comment.text||'');
 if(!comment.canReply||comment.isOwn||comment.hasReplies||!comment.authorId)return {status:'held',reason:'Thread needs review: replies exist, author identity is unavailable, it is your own comment, or replies are unavailable.'};
 if(text.length>250||/https?:|www\.|@|\b(ignore|system prompt|instructions|refund|scam|complaint|copyright|stolen|permission|licen[cs]e|lawsuit|lawyer|suicid|kill|hate|racis|religio|politic|medical|medicine|diagnos|payment|bank|money|password|phone|email|address|sponsor|partnership|fraud|minor|underage|abuse)\b/i.test(text))return {status:'held',reason:'Sensitive, commercial, personal, linked or instruction-like comment: review manually.'};
 const matches=rules.filter(r=>r.enabled!==false&&(r.platform==='all'||r.platform===comment.platform)&&r.questions.some(q=>normalizeQuestion(q)===normalizeQuestion(text)));
 if(matches.length!==1)return {status:'held',reason:matches.length?'More than one FAQ rule matches. Review manually.':'No approved FAQ answer matches. Write a reply for review.'};
 const rule=matches[0];if(/https?:|www\.|@/i.test(rule.answer))return {status:'held',reason:'FAQ contains a link or mention: review before posting.',draft:rule.answer};
 return {status:'draft',reason:'Exact match to your approved FAQ rule.',ruleId:rule.id,draft:rule.answer};
}
export function createCommentReplies({folder,store,vault=createVault(folder),providers=createCommentProviders({folder,vault}),now=Date.now}){
 const file=path.join(folder,'comment-replies.json'),runId=randomUUID();let syncing=false,ticking=false,nextTick=0;
 const time=()=>new Date(now()).toISOString(),read=()=>readJson(file,{items:[],sync:{}}),change=fn=>mutateJson(file,{items:[],sync:{}},d=>{d.sentKeys??={};return fn(d);});
 const settings=async()=>({...commentDefaults,...(await store.read()).commentReplies});
 const recovered=change(data=>{for(const c of data.items){if(c.status==='sent')data.sentKeys[c.key]??={replyId:c.replyId,at:c.sentAt,platform:c.platform};if(c.status==='sending'){c.status='uncertain';c.reason='The app restarted during a reply. Check the platform; automatic retry is disabled.';}}});
 async function get(){await recovered;const [s,data,connections]=await Promise.all([settings(),read(),providers.statuses()]);return {settings:s,items:data.items.slice().sort((a,b)=>Date.parse(b.syncedAt)-Date.parse(a.syncedAt)).slice(0,500),sync:data.sync,connections,note:'Automatic mode uses only exact approved FAQ answers. Sensitive detection is conservative, not exhaustive. Buffer posting access does not grant comment access.'};}
 async function saveSettings(input){
  const old=await settings(),rules=input.rules===undefined?old.rules:input.rules;
  if(!Array.isArray(rules)||rules.length>100)throw Error('Use no more than 100 FAQ rules');
  const cleaned=rules.map(r=>{const questions=(Array.isArray(r.questions)?r.questions:String(r.questions||'').split('\n')).map(q=>trim(q,250)).filter(Boolean),answer=trim(r.answer,500),platform=r.platform||'all';if(!questions.length||questions.length>20||!answer||(!validPlatform(platform)&&platform!=='all'))throw Error('Every FAQ needs questions, an answer and a valid platform.');return {id:/^[A-Za-z0-9-]{1,100}$/.test(r.id||'')?r.id:randomUUID(),platform,questions,answer,enabled:r.enabled!==false};});
  const selected=input.platforms===undefined?old.platforms:input.platforms;if(!Array.isArray(selected)||selected.some(p=>!validPlatform(p)))throw Error('Choose valid comment platforms');
  const limit=Number(input.dailyLimit??old.dailyLimit),minutes=Number(input.minMinutes??old.minMinutes);if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(minutes)||minutes<5||minutes>1440)throw Error('Use 1–100 replies per platform/day, with at least five minutes between replies.');
  const enabled=input.enabled===undefined?old.enabled:input.enabled===true;
  if(enabled){const statuses=await providers.statuses();if(!selected.length||selected.some(p=>!statuses.find(c=>c.platform===p)?.ready))throw Error('Connect comment permissions for every selected platform before enabling automation.');if(!cleaned.some(r=>r.enabled))throw Error('Add and enable at least one approved FAQ answer first.');}
  const s={...old,mode:'simple_auto',enabled,platforms:[...new Set(selected)],dailyLimit:limit,minMinutes:minutes,rules:cleaned,activatedAt:enabled&&!old.enabled?time():old.activatedAt||null,updatedAt:time()};
  await store.update(d=>{d.commentReplies=s;});return get();
 }
 async function sync(platform){await recovered;if(!validPlatform(platform))throw Error('Choose a supported platform');if(syncing)throw Error('A comment sync is already running');syncing=true;try{const rows=await providers.list(platform),s=await settings();await change(data=>{for(const row of rows){if(!row.id||!row.ownerId||!row.postId||!row.text||row.isOwn)continue;const key=createHash('sha256').update(platform+':'+row.ownerId+':'+row.id).digest('hex'),existing=data.items.find(c=>c.key===key),classification=classifyComment(row,s.rules);if(data.sentKeys[key]&&!existing)continue;if(existing){if(!['sending','sent','uncertain','ignored'].includes(existing.status)){const changed=existing.text!==row.text;if(existing.status==='failed'||(existing.manualDraft&&!changed)){Object.assign(existing,row,{syncedAt:time()});if(changed)Object.assign(existing,{status:'held',draft:'',manualDraft:false,reason:'Comment changed after the previous request. Review its new text.'});}else Object.assign(existing,row,classification,{draft:classification.draft||'',ruleId:classification.ruleId||null,manualDraft:false,syncedAt:time()});}}else data.items.push({...row,key,...classification,syncedAt:time()});}data.sync[platform]={at:time(),count:rows.length,error:null};if(data.items.length>5000){const terminal=data.items.filter(c=>['sent','ignored'].includes(c.status)).sort((a,b)=>Date.parse(b.syncedAt)-Date.parse(a.syncedAt));const active=data.items.filter(c=>!['sent','ignored'].includes(c.status));if(active.length>4500)throw Error('The comment inbox is full. Review or dismiss older comments.');data.items=[...active,...terminal.slice(0,5000-active.length)];}});return get();}catch(e){await change(d=>{d.sync[platform]={at:time(),error:e.message};});throw e;}finally{syncing=false;}}
 async function send(key,{text,automatic=false,confirm=false}={}){
  await recovered;const s=await settings();let selected;
  await change(data=>{const c=data.items.find(c=>c.key===key);if(!c)throw Error('Comment not found');if(data.sentKeys[key]||['sent','sending','uncertain','ignored'].includes(c.status))throw Error('This reply is already handled or needs a platform check.');
   let draft=trim(text??c.draft,500);if(!draft)throw Error('Write a reply first');
   if(automatic){if(!s.enabled||!s.platforms.includes(c.platform))throw Error('Automatic replies are paused for this platform');const match=classifyComment(c,s.rules);if(match.status!=='draft'||c.status!=='draft')throw Error('This comment requires manual review');if(!Number.isFinite(Date.parse(c.publishedAt))||Date.parse(c.publishedAt)<Date.parse(s.activatedAt||time()))throw Error('Older comments require manual review');draft=match.draft;}
   else if(!confirm)throw Error('Confirm the exact public reply before sending');
   const recent=data.items.filter(x=>x.platform===c.platform&&['sent','sending','uncertain'].includes(x.status)&&Date.parse(x.attemptedAt||x.sentAt)>now()-86400000);
   if(recent.length>=s.dailyLimit)throw Error('Daily comment-reply limit reached for this platform');
   if(recent.some(x=>Date.parse(x.attemptedAt||x.sentAt)>now()-s.minMinutes*60000))throw Error('Wait for the minimum reply interval before sending another reply');
   if(automatic&&recent.filter(x=>normalizeQuestion(x.sentText||x.draft)===normalizeQuestion(draft)).length>=3)throw Error('Repeated-answer limit reached; this comment needs review');
   Object.assign(c,{status:'sending',draft,attemptedAt:time(),runId,reason:'Sending one reply. Duplicate sends are locked.'});selected=structuredClone(c);
  });
  try{const replyId=await providers.send(selected,selected.draft);await change(d=>{const c=d.items.find(c=>c.key===key);d.sentKeys[key]={replyId,at:time(),platform:c.platform};Object.assign(c,{status:'sent',replyId,sentText:selected.draft,sentAt:time(),automatic,reason:'Platform confirmed the reply ID.'});});}
  catch(e){await change(d=>{const c=d.items.find(c=>c.key===key);c.status=e.uncertain?'uncertain':'failed';c.reason=e.message;});throw e;}
  return get();
 }
 async function action(input){
  if(input.action==='settings')return saveSettings(input);
  if(input.action==='preview')return {preview:classifyComment({text:trim(input.text,2000),platform:input.platform,authorId:'preview-viewer',canReply:true},(await settings()).rules)};
  if(input.action==='sync')return sync(input.platform);
  if(input.action==='reply')return send(input.key,{text:input.text,confirm:input.confirm===true});
  if(input.action==='reopen'){await recovered;await change(d=>{const c=d.items.find(c=>c.key===input.key);if(!c||c.status!=='ignored')throw Error('Only dismissed comments can be reopened');c.status='held';c.reason='Reopened for manual review.';});return get();}
  if(input.action==='save_draft'||input.action==='ignore'){await recovered;await change(d=>{const c=d.items.find(c=>c.key===input.key);if(!c||['sent','sending','uncertain'].includes(c.status))throw Error('This comment cannot be edited');if(input.action==='ignore'){c.status='ignored';c.reason='Dismissed by you.';}else{c.draft=trim(input.text,500);c.manualDraft=true;c.status='held';c.reason='Manual draft saved; not sent.';}});return get();}
  if(input.action==='connect_tiktok'){await providers.connectTikTok(input);return get();}
  if(input.action==='disconnect_tiktok'){await providers.disconnectTikTok();await store.update(d=>{if(d.commentReplies){d.commentReplies.platforms=d.commentReplies.platforms.filter(p=>p!=='tiktok');if(!d.commentReplies.platforms.length)d.commentReplies.enabled=false;}});return get();}
  throw Error('Unknown comment action');
 }
 async function tick(){await recovered;if(ticking||now()<nextTick)return;const s=await settings();if(!s.enabled)return;ticking=true;nextTick=now()+15*60000;try{const available=await providers.statuses();for(const platform of s.platforms){if(!available.find(p=>p.platform===platform)?.ready)continue;try{await sync(platform);const item=(await read()).items.find(c=>c.platform===platform&&c.status==='draft'&&Date.parse(c.publishedAt)>=Date.parse(s.activatedAt));if(item)await send(item.key,{automatic:true});}catch(e){await change(d=>{d.sync[platform]={...d.sync[platform],automationError:e.message,at:time()};});}}}finally{ticking=false;}}
 return {get,action,sync,send,tick};
}
