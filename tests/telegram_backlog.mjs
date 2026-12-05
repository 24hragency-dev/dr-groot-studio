import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
import {createTelegramBacklog,videoLinks} from '../local_video_pipeline/telegram_backlog.mjs';
import {createStudioStore} from '../local_video_pipeline/studio_store.mjs';
const root=path.resolve('work/telegram-backlog-test-'+Date.now());await fs.mkdir(root,{recursive:true});
const message=(id,text,from=7)=>({update_id:id,message:{message_id:id,from:{id:from},chat:{id:7},text}});
const updates=Array.from({length:220},(_,i)=>message(i+1,'https://video.example/'+i));
let backlog=createTelegramBacklog(root);await backlog.receive([...updates,message(999,'https://untrusted.example',88)],['7']);
assert.equal((await backlog.pending()).length,100);assert.equal((await backlog.pending())[0].update_id,1);
await backlog.begin(1);backlog=createTelegramBacklog(root);await backlog.recover();assert.equal((await backlog.pending())[0].update_id,1);
console.log('PASS first-start/offline batches retained, authorized users only, interrupted video resumes after restart');
let count=0;for(;;){const batch=await backlog.pending();if(!batch.length)break;for(const u of batch){assert(await backlog.begin(u.update_id));await backlog.finish(u.update_id);count++;}}
assert.equal(count,220);await backlog.receive(updates,['7']);assert.deepEqual(await backlog.pending(),[]);
console.log('PASS more than two Telegram batches drain in order without duplicate handling');
await backlog.receive([message(1000,'approve and post')],['7']);await backlog.begin(1000);await backlog.recover();assert.deepEqual(await backlog.pending(),[]);assert.equal(await backlog.begin(1000),false);
console.log('PASS interrupted approval instruction held for review rather than repeated automatically');
const store=createStudioStore(path.join(root,'store')),input={url:'https://video.example/one',telegramUpdateId:1};
const first=await store.enqueue(7,input);await store.mutateQueue(rows=>rows[0].status='failed');const replay=await store.enqueue(7,input);assert(replay.duplicate);assert.equal(replay.item.id,first.item.id);assert.equal((await store.queue()).length,1);
assert.deepEqual(videoLinks('https://video.example/a\nhttps://video.example/b\nhttps://video.example/a'),['https://video.example/a','https://video.example/b']);
console.log('PASS replay after queue-save crash reuses the same video even if failed; all unique links in a message extracted');
