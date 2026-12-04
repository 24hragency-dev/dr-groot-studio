import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export function brandingCandidate(mark,policy={}){
 const label=String(mark.label||'').trim();
 if(/dr[ ._-]*groot|^drg$/i.test(label))return {...mark,protected:true,replacementEligible:false};
 const protectedMark=mark.kind==='disclosure'||/\b(?:satire|parody|ai.generated|copyright|licensed|attribution|sponsored|paid partnership)\b|©/i.test(label);
 const branding=['channel_banner','channel_name','watermark','logo'].includes(mark.kind);
 return {...mark,protected:protectedMark,replacementEligible:!protectedMark&&branding&&policy.permissionConfirmed===true,replacementText:policy.name||'DR Groot',requiresReview:true};
}
export function bannerBox(box){
 const r=Object.fromEntries(['x','y','w','h'].map(k=>[k,Number(box[k])]));
 if(!Object.values(r).every(Number.isFinite)||r.x<0||r.y<0||r.w<=0||r.h<=0||r.x+r.w>1.001||r.y+r.h>1.001||r.w*r.h>.18)throw Error('Select only the channel banner, not the surrounding scene.');
 return r;
}
export async function createChannelCard({box,width=1080,height=1920,root,ffmpeg,run}){
 const r=bannerBox(box),w=Math.max(160,Math.round(r.w*width/2)*2),h=Math.max(40,Math.round(r.h*height/2)*2),id=randomUUID(),folder=path.join(root,'local_video_pipeline','assets','uploads');
 await fs.mkdir(folder,{recursive:true});const file=path.join(folder,id+'.png'),font=Math.max(18,Math.min(h*.34,w*.09));
 const filter=`drawbox=x=0:y=0:w=iw:h=ih:color=0xe9c46a:t=3,drawtext=fontfile='C\\:/Windows/Fonts/arialbd.ttf':text='DR Groot':fontsize=${font}:fontcolor=white:x=w*0.06:y=(h-th)/2,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='Follow for more':fontsize=${Math.max(12,font*.52)}:fontcolor=0xe9c46a:x=w-tw-w*0.05:y=(h-th)/2`;
 await run(ffmpeg,['-y','-hide_banner','-loglevel','error','-f','lavfi','-i',`color=c=0x10141c:s=${w}x${h}:r=1`,'-vf',filter,'-frames:v','1',file],root);
 await fs.writeFile(path.join(folder,id+'.json'),JSON.stringify({id,name:'DR Groot channel banner',extension:'.png',createdAt:new Date().toISOString()}));
 return {assetId:id,...r,afterCleanup:true};
}
