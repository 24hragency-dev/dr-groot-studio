const fastActions=new Set(['approve','publish_now']);
export function fastControlEligible(command,queue,state,renderJobId){
 if(command.status!=='queued'||!fastActions.has(command.action))return false;
 if(command.jobId===renderJobId||command.jobId===state.activeJob?.id)return false;
 if(queue.some(c=>c.id!==command.id&&c.jobId===command.jobId&&(c.status==='processing'||c.status==='queued'&&!fastActions.has(c.action))))return false;
 return state.jobs?.find(j=>j.id===command.jobId)?.status!=='running';
}
export function bufferPollDelay(record,now=Date.now()){
 if(record.pollFailures)return Math.min(3600000,120000*2**Math.min(5,record.pollFailures-1));
 const due=Date.parse(record.scheduledAt||'');if(Number.isFinite(due)&&due-now>300000)return Math.min(3600000,Math.max(60000,due-now-300000));
 const age=now-Date.parse(record.createdAt||record.updatedAt||new Date(now).toISOString());
 return age<300000?15000:age<900000?30000:120000;
}
