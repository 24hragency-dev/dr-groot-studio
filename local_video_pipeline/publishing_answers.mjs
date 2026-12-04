export function isPublishingStatusQuery(message=''){
 const text=String(message);
 return /\b(?:buffer|cloudinary)\b/i.test(text)&&/\b(?:connect(?:ed|ion)?|account|status|setup|set up|ready|post(?:ing|ed)?|publish(?:ing|ed)?|already|work(?:ing)?)\b/i.test(text)||/\b(?:posting status|publishing status|why.*(?:not|isn.t|hasn.t|won.t).*(?:post|publish)|(?:post|publish).*(?:not working|failed))\b/i.test(text);
}
export function publishingStatusReply({connection,records=[],job=null}){
 if(!connection)return 'I could not read the saved publishing connection. Check Connections on the dashboard; I cannot confirm that it is disconnected.';
 const lines=[connection.apiConnected?'Buffer: connected. You do not need to reconnect it.':'Buffer: not configured in this app. Connect its API key in Connections.',connection.automaticMediaTransfer?'Cloudinary: connected for approved final videos.':'Cloudinary: approved-video hosting still needs connection.'];
 if(connection.apiConnected)lines.push('Destinations: '+(connection.channels||[]).map(c=>c.service).join(', ')+'.');
 if(job){const record=records.filter(r=>r.jobId===job.id).at(-1);if(record){lines.push('\nVideo '+job.id+': '+String(record.status||'pending').replaceAll('_',' '));if(record.error)lines.push('Posting issue: '+record.error);for(const t of record.targets||[])lines.push(t.service+': '+t.status+(t.error?' - '+t.error:''));if(record.error||record.targets?.some(t=>t.error))lines.push('This is a publishing issue, not evidence that Buffer is disconnected. Open Posting status on this video for recovery.');}else lines.push(job.status==='failed'?'This video has a processing error to fix before approval: '+(job.error||'See the video page.'):'No publishing request is recorded for this selected video. Review and approve its latest preview before posting.');}
 return lines.join('\n').slice(0,3600);
}
