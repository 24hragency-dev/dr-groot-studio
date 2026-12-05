import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createTelegramDeliveries} from '../local_video_pipeline/telegram_deliveries.mjs';
const root=path.resolve('work/delivery-space-'+Date.now());await fs.mkdir(root,{recursive:true});const source=path.join(root,'original.mp4');await fs.writeFile(source,'original fixture');
let copied=false;const low=createTelegramDeliveries(root,{diskSpace:async()=>({bavail:0,bsize:4096}),copyFile:async()=>{copied=true;}});
await assert.rejects(()=>low.enqueue({jobId:'low',chatId:'test',source}),/Not enough disk space/);assert(!copied);assert.equal(await fs.readFile(source,'utf8'),'original fixture');
const filling=createTelegramDeliveries(root,{diskSpace:async()=>({bavail:1000000,bsize:4096}),copyFile:async(_source,target)=>{await fs.writeFile(target,'partial');const e=Error('full');e.code='ENOSPC';throw e;}});
await assert.rejects(()=>filling.enqueue({jobId:'fills',chatId:'test',source}),/disk filled/);assert.deepEqual(await fs.readdir(path.join(root,'work/telegram-deliveries')),[]);assert.equal(await fs.readFile(source,'utf8'),'original fixture');
console.log('PASS low space blocks before copying; disk-full partial copy is removed; original video is retained');
