import {randomUUID} from 'node:crypto';
export function sessionFor(state,chatId,job){
 state.telegramSessions??={};const s=state.telegramSessions[String(chatId)]??={mode:'auto',notifications:'essential'};
 if(job&&s.jobId!==job.id){state.telegramVideoSessions??={};const keys=['subject','visualSubject','lastInstruction','pendingQuestionImage','draft','pendingVoice'];if(s.jobId)state.telegramVideoSessions[`${chatId}:${s.jobId}`]=Object.fromEntries(keys.filter(k=>s[k]!==undefined).map(k=>[k,s[k]]));for(const k of keys)delete s[k];Object.assign(s,state.telegramVideoSessions[`${chatId}:${job.id}`]||{subject:null,visualSubject:null,lastInstruction:null});s.jobId=job.id;}
 return s;
}
export function isQuestion(text){const t=String(text).trim();if(/^(?:can|could|would|will) you (?:please )?(?:move|change|replace|trim|remove|add|make|set|use|keep|blur|turn|reduce|increase|generate|render)\b/i.test(t))return false;return /^(?:what|why|how|when|where|who|which|is|are|was|were|does|did|do i|do we|can (?:it|this|the|i|we)|could (?:it|this|i|we)|will (?:it|this)|can you (?:explain|tell|describe))\b/i.test(t)||/\?$/.test(t);}
export function subjectOf(text){if(/\blogo\b/i.test(text))return 'logo';if(/\bvoice|narrat|speaker\b/i.test(text))return 'voice';if(/subtitle|caption/i.test(text))return 'subtitles';if(/music|sound|sfx|audio/i.test(text))return 'audio';if(/trim|fps|speed|bright|saturat|crop/i.test(text))return 'video';return null;}
export function resolveFollowUp(text,session){
 const t=String(text).trim();let resolved=t;
 if(/\b(?:it|that|this)\b/i.test(t)&&/smaller|bigger|larger|move|left|right|top|bottom/i.test(t)&&!subjectOf(t)){
  if(session.subject!=='logo'&&!(session.subject==='video'&&/\bfps\b/i.test(session.lastInstruction||'')&&session.visualSubject==='logo'))return {question:'Do you mean our logo, the subtitles, or another marked area?'};
  resolved=t.replace(/\b(?:it|that|this)\b/gi,'our logo');
 }
 if(/^(?:change|replace|use)\s+(?:(?:that|this|the)\s+)?voice\s*[.!]?$/i.test(t))return {question:'Which narrator voice would you like: male, female, or a named installed voice?'};
 if(/^(?:remove|replace|blur)\s+(?:it|that|this)\s*[.!]?$/i.test(t))return {question:'Please send a tightly marked screenshot and say what should replace or cover the selected area.'};
 return {text:resolved,subject:subjectOf(resolved)||session.subject};
}
export function beginDraft(session,job){if(!job?.preview)throw new Error('A completed preview is needed before drafting edits.');if(session.draft&&!['applied','discarded'].includes(session.draft.status)&&session.draft.jobId!==job.id)throw new Error('You have a draft for another video. Apply or discard that draft first.');session.draft={id:randomUUID().slice(0,8),jobId:job.id,version:job.previewVersion||0,instructions:[],status:'editing',createdAt:new Date().toISOString()};return session.draft;}
export function addDraft(session,job,text){const d=session.draft;if(!d||d.jobId!==job.id||d.status!=='editing')throw new Error('Start an edit draft first.');if(d.version!==(job.previewVersion||0))throw new Error('The preview changed. Discard this draft and start a fresh one.');if(d.instructions.length>=10)throw new Error('A draft can contain up to ten changes. Apply or revise it first.');if(text.length>700)throw new Error('Keep each draft instruction under 700 characters.');d.instructions.push(text);return d;}
export function draftText(d){return `Edit draft · ${d.jobId}\n${d.instructions.length?d.instructions.map((s,i)=>`${i+1}. ${s}`).join('\n'):'Send the changes one by one. Nothing is applied until you confirm.'}\n\nApply runs one render for the supported combined settings. Publishing is separate.`;}
export function checkDraft(d,job,id){if(!job||!d||d.id!==id||d.jobId!==job.id||d.status!=='editing')throw new Error('This draft is no longer waiting. Open /draft to see the current draft.');if(d.version!==(job.previewVersion||0))throw new Error('The video changed after this draft. Start a fresh draft on the latest preview.');if(!d.instructions.length)throw new Error('Add at least one change to the draft.');}
export function compileDraft(instructions,preferences={}){
 const settings={},transforms={},seen=new Set();let voice=null;
 function set(key,value){if(seen.has(key))throw new Error('Two draft changes affect '+key+'. Remove one so the result is clear.');seen.add(key);if(key==='voice')voice=value;else if(key.startsWith('transform:'))transforms[key.slice(10)]=value;else settings[key]=value;}
 for(const raw of instructions){const text=raw.trim().replace(/[.!]$/,'');let matched=false;
  // Narrow grammars make the entire draft inspectable; unsupported clauses never disappear.
  if(/^(?:use|change to|switch to|replace (?:only )?(?:the )?narrator with) (?:a )?(male|female)(?: narrator)? voice(?:[.,;] keep game dialogue,? music and (?:sound )?effects)?$/i.test(text)){set('voice',/female/i.test(text)?'female':'male');matched=true;}
  else if(/^(?:use|set(?: to)?|export (?:at|in)) (30|60)\s*fps$/i.test(text)){set('targetFps',Number(text.match(/(30|60)/)[1]));matched=true;}
  else if(/^(?:keep|preserve) (?:the )?original subtitles$/i.test(text)){set('subtitles','preserve');matched=true;}
  else if(/^(?:remove|disable) (?:the )?generated (?:subtitles|captions)$/i.test(text)){set('subtitles','none');matched=true;}
  else if(/^(?:add|generate) (?:the )?(?:new )?subtitles$/i.test(text)){set('subtitles','burn');matched=true;}
  else if(/^(?:move|put|place) (?:our |the )?logo (?:to )?(?:the )?(top|bottom)[ -](left|right)$/i.test(text)){const m=text.match(/(top|bottom)[ -](left|right)/i);set('logoPosition',m[1].toLowerCase()+'_'+m[2].toLowerCase());matched=true;}
  else if(/^(?:make (?:our |the )?logo (?:smaller|bigger|larger)|(?:smaller|bigger|larger) logo)$/i.test(text)){set('logoScale',Math.max(.1,Math.min(.3,(preferences.logoScale||.19)+(/smaller/i.test(text)?-.02:.02))));matched=true;}
  else if(/^(?:keep|preserve|remove|mute) (?:the )?(?:background music|music and (?:sound effects|sfx))$/i.test(text)){set('preserveMusicSfx',!/remove|mute/i.test(text));matched=true;}
  else {const trim=text.match(/^trim (?:from )?(\d+(?:\.\d+)?(?::\d+(?:\.\d+)?)?)\s*(?:to|[-–])\s*(\d+(?:\.\d+)?(?::\d+(?:\.\d+)?)?)$/i),speed=text.match(/^(?:set )?speed (?:to )?(\d+(?:\.\d+)?)x$/i),volume=text.match(/^(?:set )?volume (?:to )?(\d+(?:\.\d+)?)%$/i),brightness=text.match(/^(?:set )?brightness (?:to )?([+-]?\d+(?:\.\d+)?)$/i);
   if(trim){const sec=s=>s.split(':').reduce((v,n)=>v*60+Number(n),0),start=sec(trim[1]),end=sec(trim[2]);if(end<=start)throw new Error('Trim end must be after its start.');set('transform:trim',{start,end});matched=true;}
   else if(speed){const n=Number(speed[1]);if(n<.5||n>2)throw new Error('Choose speed between 0.5x and 2x.');set('transform:speed',n);matched=true;}
   else if(volume){const n=Number(volume[1])/100;if(n<0||n>2)throw new Error('Choose volume from 0% to 200%.');set('transform:volume',n);matched=true;}
   else if(brightness){const n=Number(brightness[1]);if(n<-.3||n>.3)throw new Error('Choose brightness between -0.3 and 0.3.');set('transform:brightness',n);matched=true;}
  }
  if(!matched)throw new Error('This change needs a separate instruction or marked sample: “'+text+'”. Remove it from the draft with /removeedit NUMBER, then send it separately.');
 }
 return {settings,transforms,voice};
}
export function reviewCard(job){const description=job.generatedDescription||job.description||'Description not generated yet.',tags=(job.generatedHashtags||job.hashtags||[]).join(' ');let caption=`Preview · ${job.id}\n${job.qualityReport?.pass?'File checks passed':'File checks need attention'} · Review appearance and sound\n\n${description}\n\n${tags}`;if(caption.length>1000)caption=`Preview · ${job.id}\nReview appearance and sound.\n\n${description.slice(0,480)}…\n\n${tags.slice(0,180)}\n\nFull caption: Description & tags button.`;
 return {caption,reply_markup:{inline_keyboard:[[{text:'Review & post',callback_data:`ux:review:${job.id}`},{text:'Request changes',callback_data:`tc:edit:${job.id}`}],[{text:'Schedule posting',callback_data:`sch:open:${job.id}`}],[{text:'Description & tags',callback_data:`ux:caption:${job.id}`},{text:'Posting status',callback_data:`ux:status:${job.id}`}],[{text:'Draft several edits',callback_data:`tc:draft:${job.id}`},{text:'Ask a question',callback_data:`tc:ask:${job.id}`}]]}};
}

export function isPreviewRequest(text){const t=String(text||'');return !/(?:edit|change|move|remove|blur|trim|voice)/i.test(t)&&/^(?:where\b.*\bpreview\b|(?:can|could) (?:i|you) (?:please )?(?:see|show|send|watch|view)\b.*\bpreview\b|(?:show|send|watch|view)\b.*\bpreview\b)/i.test(t);}
