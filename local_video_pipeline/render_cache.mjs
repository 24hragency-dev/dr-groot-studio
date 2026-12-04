import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {mediaDigest} from './edit_evidence.mjs';import {atomicJson,readJson} from './studio_store.mjs';
export function createRenderCache(folder){
 async function step(name,{files=[],settings={}},output,render){const inputs=[];for(const file of files.filter(Boolean)){const digest=await mediaDigest(file);if(!digest)throw new Error('A required render input is unavailable');inputs.push(digest);}const key=createHash('sha256').update(JSON.stringify({version:1,name,inputs,settings})).digest('hex'),dir=path.join(folder,'render-cache',key),record=await readJson(path.join(dir,'stage.json'),null),cached=path.join(dir,'output'+path.extname(output));
  if(record?.complete&&await mediaDigest(cached)===record.digest){await fs.copyFile(cached,output);return {reused:true,key};}
  await render();const digest=await mediaDigest(output);if(!digest)throw new Error('Render did not create its expected output');await fs.mkdir(dir,{recursive:true});await fs.copyFile(output,cached);await atomicJson(path.join(dir,'stage.json'),{complete:true,key,digest,createdAt:new Date().toISOString()});return {reused:false,key};
 }
 return {step};
}
