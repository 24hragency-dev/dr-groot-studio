import assert from 'node:assert/strict';import {recoveryCards,recoveryMarkup} from '../local_video_pipeline/recovery_cards.js';
const job={id:'video',status:'waiting_for_approval',preview:'saved.mp4',delivery:{status:'failed',error:'ENOSPC while making a Telegram copy'}};
let cards=recoveryCards(job,{});assert.equal(cards.length,1);assert.equal(cards[0].title,'Video ready · Telegram copy not sent');assert.equal(cards[0].operation,'resend_preview');assert.match(recoveryMarkup(cards,{embedded:true}),/data-recover="resend_preview"/);
cards=recoveryCards({...job,status:'failed',error:'Cannot parse data',delivery:null},{});assert.equal(cards[0].pane,'source');assert.match(recoveryMarkup(cards,{embedded:true}),/Upload replacement video/);
cards=recoveryCards({...job,mediaCleanup:{status:'complete'}},{});assert.equal(cards.length,0);
cards=recoveryCards({...job,delivery:null},{posts:[{jobId:'video',status:'needs_attention',targets:[{error:'daily upload limit reached'}]}]});assert.equal(cards[0].pane,'posting');assert.match(cards[0].message,/successful destinations/);
cards=recoveryCards({...job,delivery:null},{repairs:[{id:'request-1',jobId:'video',action:'rerender',status:'failed',retryable:true,error:'Model stopped'},{id:'request-2',jobId:'video',action:'rerender',status:'failed',retryable:true,error:'Model stopped'}]});assert.equal(cards.length,1);assert.match(recoveryMarkup(cards,{embedded:true}),/data-repair="request-1"/);
assert(!recoveryMarkup([{...cards[0],title:'<img onerror=evil>'}],{embedded:true}).includes('<img'));
console.log('PASS saved previews get delivery recovery, failed sources get upload, posted cleanup hides obsolete errors, posting limits keep partial results, request actions deduplicate and markup escapes data');
