import {randomUUID} from 'node:crypto';

export const policySources={checkedAt:'2026-11-28',youtube:'https://support.google.com/youtube/answer/72851',earlyYoutube:'https://support.google.com/youtube/answer/13429240',originality:'https://support.google.com/youtube/answer/1311392',tiktok:'https://support.tiktok.com/en/business-and-creator/creator-rewards-program/creator-rewards-program',meta:'https://www.facebook.com/business/learn/lessons/understand-monetization-eligibility-status'};
const platforms=['youtube','tiktok','instagram','facebook'];
const empty=()=>({version:1,profiles:{},earnings:[],links:[],reviews:{}});
const choice=(v,allowed,fallback)=>{if(v===undefined&&fallback!==undefined)return fallback;if(!allowed.includes(v))throw Error('Invalid selection');return v;};
const text=(v,max=500)=>{const s=String(v??'').trim();if(s.length>max)throw Error('Text is too long');return s;};
const number=(v,max=1e12)=>{if(v===undefined||v===null||v==='')return null;const n=Number(v);if(!Number.isFinite(n)||n<0||n>max)throw Error('Enter a valid non-negative number');return n;};
const date=v=>{const s=text(v,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||new Date(s).toISOString().slice(0,10)!==s)throw Error('Choose a valid date');return s;};
const validId=v=>/^[A-Za-z0-9-]{1,100}$/.test(v);
export function eligibility(platform,p={}){
 const known=(...keys)=>keys.every(k=>typeof p[k]==='number'&&Number.isFinite(p[k]));
 if(platform==='youtube'){
  const audience=known('subscribers')&&p.subscribers>=1000,reach=(known('shortViews90')&&p.shortViews90>=10000000)||(known('watchHours365')&&p.watchHours365>=4000);
  const early=known('subscribers','uploads90')&&p.subscribers>=500&&p.uploads90>=3&&((known('shortViews90')&&p.shortViews90>=3000000)||(known('watchHours365')&&p.watchHours365>=3000));
  return {label:audience&&reach?'Ad-revenue numeric thresholds met':early?'Early-access numeric thresholds met':!known('subscribers')||(!known('shortViews90')&&!known('watchHours365'))?'Add your YouTube Studio numbers':'Still building toward thresholds',numericMet:audience&&reach,earlyNumericMet:early,note:'Based on your saved figures. Region, account requirements, policies and YouTube review still apply. Early access does not unlock ad revenue.'};
 }
 if(platform==='tiktok')return {label:known('followers','views30')?'Audience figures recorded · check program access':'Add your TikTok figures',numericMet:false,note:'Confirm current audience thresholds and account access in TikTok Studio. Creator Rewards also depends on region, age, account standing and qualifying original videos at least one minute long.'};
 return {label:'Check your professional dashboard',numericMet:false,note:'Tools vary by account, region and program. Record the status shown in Instagram or Meta Business Suite; this app cannot grant eligibility.'};
}
export function totals(entries=[]){const result={};for(const e of entries){if(e.archivedAt)continue;const row=result[e.currency]??={estimated:0,confirmed:0,received:0};if(Object.hasOwn(row,e.status))row[e.status]+=e.amountMinor;}return result;}
export function contentFlags(job,review={}){
 const flags=[];
 if(!['own','permission'].includes(review.rights))flags.push('Record source permission or ownership');
 if(!['original','substantial'].includes(review.originality))flags.push(review.originality==='reused'?'Reused content: assess original commentary and added value':'Originality has not been reviewed');
 if(!['cleared','none'].includes(review.music))flags.push(review.music==='claim'?'Music claim recorded: check the platform decision':'Music rights have not been reviewed');
 if(review.adSuitability!=='reviewed')flags.push('Review advertiser suitability on the platform');
 if(review.sponsored==='yes'&&review.disclosure!=='yes')flags.push('Check sponsorship / paid-promotion disclosure');
 const duration=Number(job.qualityReport?.duration||job.sourceDuration||job.duration);
 if(duration>0&&duration<60)flags.push('Under 60 seconds: does not meet Creator Rewards length requirement');
 return flags;
}
export const csvCell=v=>{let s=String(v??'');if(/^[\s]*[=+\-@]/.test(s)||/^[\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
export function earningsCsv(entries){return '\ufeff'+[['Date','Platform','Type','Description','Currency','Amount','Status','Video','Archived'],...entries.map(e=>[e.date,e.platform,e.kind,e.description,e.currency,(e.amountMinor/100).toFixed(2),e.status,e.jobId||'',e.archivedAt?'yes':'no'])].map(r=>r.map(csvCell).join(',')).join('\r\n');}
export function createMonetization({store,snapshot}){
 async function get(){const [data,state]=await Promise.all([store.read(),snapshot()]),saved={...empty(),...data.monetization};const jobs=(state.jobs||[]).filter(j=>!data.library?.[j.id]?.trashedAt&&!data.library?.[j.id]?.duplicateOf).map(j=>({id:j.id,title:data.library?.[j.id]?.title||j.title||j.generatedDescription?.slice(0,110)||'Video '+j.id,status:j.status,duration:Number(j.qualityReport?.duration||j.sourceDuration||j.duration)||null,review:saved.reviews[j.id]||{},flags:contentFlags(j,saved.reviews[j.id])}));return {...saved,totals:totals(saved.earnings),eligibility:Object.fromEntries(platforms.map(p=>[p,eligibility(p,saved.profiles[p])])),jobs,sources:policySources,source:'manual',analyticsConnected:false};}
 async function save(input){
  const operation=choice(input.operation,['profile','earning','link','review','archive']);
  const state=await snapshot();const jobIds=new Set((state.jobs||[]).map(j=>j.id));
  let record;
  if(operation==='profile'){
   const platform=choice(input.platform,platforms),value=input.value||{};
   record={platform,name:text(value.name,100),region:text(value.region,80),status:choice(value.status,['unknown','not_eligible','applying','active','paused'],'unknown'),available:choice(value.available,['unknown','yes','no'],'unknown'),source:'manual',updatedAt:new Date().toISOString()};
   for(const key of ['subscribers','shortViews90','watchHours365','uploads90','followers','views30'])record[key]=number(value[key]);
  }
  if(operation==='earning'||operation==='link'){
   const id=input.id||input.requestId||randomUUID();if(!validId(id))throw Error('Invalid record ID');
   const jobId=text(input.jobId,100);if(jobId&&!jobIds.has(jobId))throw Error('Select an existing video');
   record={id,jobId,platform:choice(input.platform,platforms),description:text(input.description,300),updatedAt:new Date().toISOString(),source:'manual'};
   if(!record.description)throw Error('Enter a description');
   if(operation==='earning'){
    const amount=String(input.amount??'');if(!/^\d{1,9}(\.\d{1,2})?$/.test(amount))throw Error('Enter an amount with no more than two decimal places');
    const [whole,fraction='']=amount.split('.');record.amountMinor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    record.currency=choice(input.currency,['AUD','USD','EUR','GBP','NZD','CAD','INR']);record.kind=choice(input.kind,['platform','sponsorship','affiliate']);record.status=choice(input.status,['estimated','confirmed','received']);record.date=date(input.date);
   }else{const url=new URL(input.url);if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.href.length>2000)throw Error('Use a valid HTTP or HTTPS affiliate link');record.url=url.href;record.disclosure=text(input.disclosure,500);}
  }
  if(operation==='review'){
   if(!jobIds.has(input.jobId))throw Error('Select an existing video');
   record={rights:choice(input.rights,['unknown','own','permission'],'unknown'),originality:choice(input.originality,['unknown','original','substantial','reused'],'unknown'),music:choice(input.music,['unknown','cleared','none','claim'],'unknown'),adSuitability:choice(input.adSuitability,['unknown','reviewed'],'unknown'),sponsored:choice(input.sponsored,['unknown','yes','no'],'unknown'),disclosure:choice(input.disclosure,['unknown','yes','no'],'unknown'),notes:text(input.notes,1500),source:'manual',updatedAt:new Date().toISOString()};
  }
  await store.update(data=>{
   const m=data.monetization??=empty();
   if(operation==='profile')m.profiles[record.platform]=record;
   if(operation==='review')m.reviews[input.jobId]=record;
   if(['earning','link'].includes(operation)){const list=m[operation==='earning'?'earnings':'links'],index=list.findIndex(e=>e.id===record.id);if(index<0){if(list.length>=10000)throw Error('Archive/export older records before adding more');list.unshift({...record,createdAt:record.updatedAt});}else{const existing=list[index];list[index]={...existing,...record};}}
   if(operation==='archive'){const list=m[choice(input.collection,['earnings','links'])],row=list.find(e=>e.id===input.id);if(!row)throw Error('Record not found');row.archivedAt=input.restore===true?null:new Date().toISOString();}
   m.updatedAt=new Date().toISOString();
  });
  return get();
 }
 return {get,save};
}
