export function narrationRanges(plan,timing,{duration=Infinity,allowGap=true}={}){
 return plan.filter(s=>s.replace).map(s=>{const t=timing[s.id]||{},start=Math.max(0,Number(s.start)),originalEnd=Number(s.end),dur=Number(t.dur),at=Number(t.at);let end=originalEnd;
  if(![start,end,dur,at].every(Number.isFinite)||dur<=0||end<=start)throw Error('Generated speech timing is missing for '+s.id);
  if(plan.some(p=>!p.replace&&Math.min(end,p.end)-Math.max(start,p.start)>.08))throw Error('Selected narration overlaps protected game dialogue. Review those lines before replacing them.');
  const next=plan.filter(p=>String(p.id)!==String(s.id)&&Number(p.start)>=originalEnd-.001).reduce((n,p)=>Math.min(n,Number(p.start)),Number(duration));
  if(allowGap&&end-start<.6&&dur/(end-start)>1.5){const availableEnd=Math.min(Number(duration),next-.03,originalEnd+1.2);end=Math.max(end,Math.min(start+dur,availableEnd));}
  const fit=Math.max(1,dur/(end-start));if(fit>1.5001)throw Error(`Narration ${s.id} needs ${(dur/1.5).toFixed(2)}s but only ${(end-start).toFixed(2)}s is available before the next speech. Shorten or regenerate that line; protected dialogue was not changed.`);
  return {id:s.id,speaker:s.speaker,start,end,originalEnd,at,dur,fit,extended:end>originalEnd+.001};
 });
}
