// Shared by the UI and regression checks; no remote services.
export function selectedRegion(a,b,width,height){
  if(![a.x,a.y,b.x,b.y,width,height].every(Number.isFinite)||width<=0||height<=0)throw new Error('Invalid frame coordinates');
  const clamp=n=>Math.max(0,Math.min(1,n));
  const x=clamp(Math.min(a.x,b.x)/width),y=clamp(Math.min(a.y,b.y)/height);
  const right=clamp(Math.max(a.x,b.x)/width),bottom=clamp(Math.max(a.y,b.y)/height);
  if((right-x)*width<8||(bottom-y)*height<8)throw new Error('Draw a larger circle around the area');
  return {x,y,w:right-x,h:bottom-y};
}
export function recoveryAdvice(error=''){
  const text=String(error);
  if(/(?:127\.0\.0\.1|localhost).*?(?:refused|10061|connect error)|(?:bad allocation|out of memory|ECONNREFUSED)/i.test(text))return {message:'The local AI model stopped or ran out of memory.',next:'Restore the Dub Studio model service and retry the saved video. No internet proxy or language change is needed for this connection error.',retry:true};
  if(/maximum.*(?:post|day)|limit.*day|daily.*limit|max.*2.*day/i.test(text))return {message:'The platform’s daily posting limit was reached.',next:'Choose a later posting time in Buffer.',retry:false};
  if(/BACKGROUND_REVIEW|hidden background|recover.*confident|reconstruction|review.*sample/i.test(text))return {message:'The background needs your review.',next:'Review the sample. Use a clean reference or a smaller selection if needed.',retry:false};
  if(/401|403|unauthori|token|credential|not connected/i.test(text))return {message:'A connection needs attention.',next:'Open Connections and reconnect the affected service.',retry:false};
  if(/not support.*tools|model.*not found|model.*missing/i.test(text))return {message:'The local model is unavailable or incompatible.',next:'Check System & storage for the configured local model.',retry:false};
  if(/disk|space|ENOSPC/i.test(text))return {message:'There is not enough free disk space.',next:'Free space using System & storage, then retry.',retry:true};
  if(/timeout|timed out|ECONN|fetch failed|network|connection refused|socket/i.test(text))return {message:'A local service or connection did not respond.',next:'Check that the PC and Dub Studio are running, then retry.',retry:true};
  if(/stale|video changed|fresh selection|version/i.test(text))return {message:'This request refers to an older preview.',next:'Load the latest preview and make the selection again.',retry:false};
  return {message:'The request could not finish.',next:'Read the error below. You can retry this request after resolving it.',retry:true};
}
export function editSteps(command){
  const status=command.status,reviewed=command.reviewed===true;
  return ['Requested','Processing','Applied','Reviewed'].map((label,index)=>({label,state:index===0?'done':index===1?(['complete','needs_review','needs_input','failed','cancelled'].includes(status)?'done':status==='processing'?'active':'waiting'):index===2?(status==='complete'?'done':status==='needs_review'?'review':status==='failed'?'failed':'waiting'):reviewed?'done':'waiting'}));
}
