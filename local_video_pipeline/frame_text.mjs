import {screenshotTiming} from './screenshot_flow.mjs';
export function frameTextReplacement(message){
 const text=String(message||'').trim();if(!/\breplace\b/i.test(text)||/\b(?:don't|do not|never|not to)\s+replace\b/i.test(text)||/\b(?:voice|speaker|narrator|music|sound)\b/i.test(text))return null;
 let m=text.match(/\breplace\s+(?:the\s+)?(?:text\s+)?['"“‘]([^'"”’\n]{1,100})['"”’]\s+(?:with|to)\s+['"“‘]([^'"”’\n]{1,100})['"”’]/i);
 if(!m)m=text.match(/\breplace\s+(?:the\s+)?(?:text\s+)?([\w.@-]{2,70})\s+(?:with|to)\s+([\w.@-]{2,70})\b/i);
 if(!m)return null;const timing=screenshotTiming(text);return {originalText:m[1].trim(),replacementText:m[2].trim(),...(timing?.anchor!==undefined?{at:timing.anchor}:{})};
}
export function mergeRemovalRegions(existing,additions){
 const overlap=(a,b)=>{const area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)),time=Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start));return area/Math.max(.000001,Math.min(a.w*a.h,b.w*b.h))>.55&&time/Math.max(.001,Math.min(a.end-a.start,b.end-b.start))>.5;};
 const kept=existing.filter(old=>!additions.some(r=>overlap(old,r)));const merged=[...kept,...additions];if(merged.length>4)throw new Error('This would exceed four removal regions. Review or remove an existing region first.');return merged;
}
