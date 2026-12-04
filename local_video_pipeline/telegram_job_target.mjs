export function telegramJobTarget({state,chatId,text,replyJobId}){
 const match=String(text||'').match(/^(?:(?:\/?(?:select|edit)(?:\s+video)?|video(?:\s+job)?|job)\s+)?(\d{13}-[a-z0-9]{6})(?=\s|$)\s*/i);
 const explicit=match?.[1],id=explicit||replyJobId;
 if(!id)return {text,jobId:null};
 if(explicit&&replyJobId&&explicit!==replyJobId)throw new Error('The typed video ID and replied-to preview are different. Reply to the intended preview or send its ID without replying to another video.');
 const job=state.jobs?.find(j=>j.id===id);if(!job||String(job.chatId)!==String(chatId))throw new Error('That video was not found in your chat. Select it using /jobs.');
 return {jobId:id,text:explicit?String(text).slice(match[0].length).trim():text,explicit:!!explicit};
}
