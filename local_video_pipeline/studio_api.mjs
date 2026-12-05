import {ENV_FILE as APP_ENV} from './runtime_config.mjs';
import {createStableLink} from './stable_link.mjs';
import {createRetentionApi} from './retention_api.mjs';
import {writeDiagnosticsResponse} from './diagnostics_export.mjs';
import {createPostingPreflight} from './posting_preflight.mjs';
import {saveVideoSchedule} from './schedule_video.mjs';
import {compactForClient} from './client_snapshot.mjs';
import {createMobileMedia} from './mobile_media.mjs';
import {createRemoteAccess} from './remote_gateway.mjs';
import {createWorkflowApi} from './workflow_api.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {randomUUID,createHash} from 'node:crypto';
import {createStudioStore,readJson,atomicJson} from './studio_store.mjs';
import {featureCatalog} from './feature_catalog.mjs';
import {createPublishing} from './publishing.mjs';
import {createBufferPublisher} from './buffer_publisher.mjs';
import {createMaintenance} from './maintenance.mjs';
import {spawn} from 'node:child_process';
import {improvementCatalog} from './improvement_catalog.mjs';
import {createThumbnailCache} from './thumbnail_cache.mjs';
import {createMonetization,earningsCsv} from './monetization.mjs';
import {createCommentReplies} from './comment_replies.mjs';
import {createReleaseUpdates} from './release_updates.mjs';

export function createStudioApi({root,port,queueCommand,jobDetail,snapshot,serveFile}){
  const folder=path.join(root,'local_video_pipeline'),store=createStudioStore(folder);
  const monetization=createMonetization({store,snapshot});
  const comments=createCommentReplies({folder,store});
  const updates=createReleaseUpdates({root});
  // This worker is specific to explicitly enabled comment automation, not the old monitor scheduler.
  const commentTimer=setInterval(()=>comments.tick().catch(()=>{}),60000);commentTimer.unref();
  const publishing=createPublishing({folder});
  const bufferPublisher=createBufferPublisher({folder});
  const maintenance=createMaintenance({root});
  const postingPreflight=createPostingPreflight({folder});
  const thumbnails=createThumbnailCache({folder,ffmpeg:process.env.STUDIO_FFMPEG||path.join(process.env.LOCALAPPDATA||'','Dub Studio','tools','ffmpeg','ffmpeg.exe')});
  const reply=(res,data,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
  async function body(req){let text='';for await(const chunk of req){text+=chunk;if(text.length>1500000)throw new Error('Request is too large');}return JSON.parse(text||'{}');}
  const validId=id=>/^[A-Za-z0-9-]+$/.test(id);
  const workflow=createWorkflowApi({root,store,bufferPublisher,queueCommand,jobDetail,snapshot,reply,body});
  const remote=createRemoteAccess(folder);
  const mobile=createMobileMedia({root});
  const retention=createRetentionApi({root,reply,body});
  async function handle(req,res,u){
    if(!u.pathname.startsWith('/api/studio')&&!u.pathname.startsWith('/media/studio/'))return false;
    try{
      if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host))throw new Error('Open the local dashboard');
      if(req.method!=='GET'&&req.method!=='HEAD'&&(![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(req.headers.origin)||req.headers['x-editor-request']!=='1')){reply(res,{error:'Use the studio page to make this change'},403);return true;}
      if(u.pathname==='/api/studio/updates/status'&&req.method==='GET'){reply(res,await updates.status());return true;}
      if(u.pathname==='/api/studio/updates/check'&&req.method==='POST'){reply(res,await updates.check());return true;}
      if(u.pathname==='/api/studio/updates/download'&&req.method==='POST'){reply(res,await updates.download());return true;}
      if(u.pathname==='/api/studio/updates/install'&&req.method==='POST'){const input=await body(req),s=await snapshot();if(s.activeJob?.status==='running'||s.controls.some(c=>['queued','processing'].includes(c.status)))throw Error('Finish the current video or edit before installing an update.');reply(res,await updates.install(input));return true;}
      if(u.pathname==='/api/studio/comments'){
        if(req.method==='GET')reply(res,await comments.get());
        else if(req.method==='POST')reply(res,await comments.action(await body(req)));
        else reply(res,{error:'Method not allowed'},405);
        return true;
      }
      if(u.pathname==='/api/studio/monetization'){
        if(req.method==='GET')reply(res,await monetization.get());
        else if(req.method==='POST')reply(res,await monetization.save(await body(req)));
        else reply(res,{error:'Method not allowed'},405);
        return true;
      }
      if(u.pathname==='/api/studio/monetization/export'&&req.method==='GET'){
        const data=await monetization.get();res.writeHead(200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="dr-groot-income.csv"','cache-control':'no-store'});res.end(earningsCsv(data.earnings));return true;
      }
      const mobileRoute=u.pathname.match(/^\/media\/studio\/([A-Za-z0-9-]+)\/mobile-(preview|original)$/);if(mobileRoute&&['GET','HEAD'].includes(req.method)){const file=await mobile.get(mobileRoute[1],mobileRoute[2]);await serveFile(res,file,req);return true;}
      if(u.pathname==='/api/studio/posting/preflight'&&req.method==='POST'){
        const input=await body(req),mode=input.mode||'buffer',settings=await store.read();let bufferError=null,youtubeError=null;
        if(mode==='buffer')try{await bufferPublisher.refreshConnectionStatus({force:input.refresh===true});}catch(e){bufferError=e.message;}
        if((mode==='api'&&input.platform==='youtube')||(mode==='buffer'&&settings.publishingRoutes?.youtube==='api'))try{await publishing.verifyYouTube();}catch(e){youtubeError=e.message;}
        const report=await postingPreflight.check({...input,mode});for(const d of report.destinations){const error=d.provider==='buffer'?bufferError:d.platform==='youtube'?youtubeError:null;if(error){d.allowed=false;d.nextAction=error;d.checks.push({code:'connection_verification_failed',action:error});}}report.allowed=!report.error&&report.destinations.every(d=>d.allowed);reply(res,report);return true;
      }
      if(u.pathname==='/api/studio/posting/clear-hold'&&req.method==='POST'){const input=await body(req);if(input.confirmed!==true)throw Error('Check the provider before clearing this hold.');const report=await postingPreflight.check({mode:input.mode||'buffer',platform:input.platform,accountId:String(input.accountId),jobId:input.jobId});const destination=report.destinations.find(d=>d.platform===input.platform&&d.accountId===String(input.accountId));if(!destination)throw Error('Choose a connected destination.');await postingPreflight.clearHold(destination,{confirmed:true});reply(res,{ok:true,note:'Recorded your provider check. No video was posted or retried.'});return true;}
      if(u.pathname==='/api/studio/remote/stable'&&req.method==='POST'){const input=await body(req),remoteState=await readJson(path.join(folder,'remote-access.json'),{});if(remoteState.status!=='online'||!remoteState.url)throw Error('Start the protected remote connection first.');reply(res,await createStableLink({folder}).configure({repository:String(input.repository||''),target:remoteState.url}));return true;}
      if(u.pathname==='/api/studio/remote'&&req.method==='GET'){reply(res,await remote.status());return true;}
      if(u.pathname==='/api/studio/remote/pair'&&req.method==='POST'){reply(res,await remote.issuePairing());return true;}
      if(u.pathname==='/api/studio/remote/enable'&&req.method==='POST'){const configFile=path.join(folder,'remote-tunnel.json'),config=await readJson(configFile,{});if(!config.connectorPath||!await fs.stat(config.connectorPath).then(s=>s.isFile(),()=>false))throw new Error('The official connector must be installed with your permission first.');await atomicJson(configFile,{...config,enabled:true});reply(res,{ok:true,note:'The saved private connection will start within a minute. Your password is unchanged.'});return true;}
      if(u.pathname==='/api/studio/remote/disable'&&req.method==='POST'){const configFile=path.join(folder,'remote-tunnel.json');await atomicJson(configFile,{...await readJson(configFile,{}),enabled:false});reply(res,{ok:true,note:'Remote connection is stopping. Local editing stays available.'});return true;}
      if(u.pathname==='/api/studio/channel-branding'){
        if(req.method==='GET'){reply(res,{policy:(await store.read()).channelBranding||{name:'DR Groot',permissionConfirmed:false}});return true;}
        if(req.method==='POST'){const input=await body(req);const policy={name:'DR Groot',permissionConfirmed:input.permissionConfirmed===true,confirmedAt:new Date().toISOString(),mode:'scan_and_review',preserveDisclosures:true};await store.update(d=>{d.channelBranding=policy;});reply(res,{policy});return true;}
      }
      if(await retention.handle(req,res,u))return true;
      if(await workflow.handle(req,res,u))return true;
      if(u.pathname==='/api/studio/state'){
        const [data,queue,state,posts,bufferPosts]=await Promise.all([store.read(),store.queue(),snapshot(),publishing.records(),bufferPublisher.records()]);reply(res,compactForClient({...data,queue,state,posts,bufferPosts,features:featureCatalog()}));return true;
      }
      if(u.pathname==='/api/studio/improvements'&&req.method==='GET'){reply(res,{items:improvementCatalog()});return true;}
      if(u.pathname==='/api/studio/maintenance'&&req.method==='GET'){reply(res,{settings:await maintenance.settings(),backups:await maintenance.listBackups(),cleanup:await maintenance.cleanup()});return true;}
      if(u.pathname==='/api/studio/maintenance'&&req.method==='POST'){const input=await body(req);await store.update(d=>{const old=d.maintenance||{};d.maintenance={...old,autoBackup:input.autoBackup!==false,backupKeep:Math.max(2,Math.min(90,Number(input.backupKeep)||14)),minFreeGiB:Math.max(1,Math.min(500,Number(input.minFreeGiB)||2)),maxMediaGiB:Math.max(0,Math.min(100000,Number(input.maxMediaGiB)||0)),cleanupEnabled:input.cleanupEnabled===true,autoDeletePostedMedia:input.autoDeletePostedMedia===true,cacheDays:Math.max(1,Math.min(365,Number(input.cacheDays)||14))};});reply(res,{ok:true,settings:await maintenance.settings()});return true;}
      if(u.pathname==='/api/studio/maintenance/backup'&&req.method==='POST'){reply(res,await maintenance.backup('manual'));return true;}
      if(u.pathname==='/api/studio/maintenance/restore'&&req.method==='POST'){const input=await body(req),s=await snapshot(),idle=s.activeJob?.status!=='running'&&!s.controls.some(c=>['queued','processing'].includes(c.status));reply(res,await maintenance.restore(input.id,{confirmed:input.confirmed===true,idle}));return true;}
      if(u.pathname==='/api/studio/maintenance/cleanup'&&req.method==='POST'){const input=await body(req);reply(res,await maintenance.cleanup({apply:input.confirmed===true}));return true;}
      if(u.pathname==='/api/studio/updates/stage'&&req.method==='POST'){const checksum=String(req.headers['x-release-sha256']||'');if(!/^[a-f0-9]{64}$/i.test(checksum))throw new Error('Enter the trusted release SHA-256 checksum');const id=randomUUID(),dir=path.join(root,'work','updates');await fs.mkdir(dir,{recursive:true});const archive=path.join(dir,id+'.zip');let size=0;const limit=new Transform({transform(chunk,_enc,done){size+=chunk.length;done(size>10*1024*1024?new Error('Clean update ZIP must be under 10 MB'):null,chunk);}});await pipeline(req,limit,createWriteStream(archive));const result=await new Promise((resolve,reject)=>{const p=spawn(process.env.STUDIO_PYTHON||'python',[path.join(folder,'stage_update.py'),archive,path.join(dir,id),checksum],{windowsHide:true});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',reject);p.on('close',code=>code===0?resolve(JSON.parse(out)):reject(new Error(err.split('\n').filter(Boolean).at(-1)||'Update validation failed')));});reply(res,result);return true;}
      if(u.pathname==='/api/studio/publishing'&&req.method==='GET'){reply(res,{destinations:await publishing.destinations(),records:await publishing.records()});return true;}
      if(u.pathname==='/api/studio/buffer/status'&&req.method==='GET'){reply(res,await bufferPublisher.status());return true;}
      if(u.pathname==='/api/studio/buffer/connect'&&req.method==='POST'){reply(res,await bufferPublisher.connect((await body(req)).apiKey));return true;}
      if(u.pathname==='/api/studio/buffer/hosting'&&req.method==='POST'){reply(res,await bufferPublisher.connectHosting(await body(req)));return true;}
      const bufferRoute=u.pathname.match(/^\/api\/studio\/buffer\/([A-Za-z0-9-]+)\/(media|retry|resume|refresh|retry-existing|reschedule|recheck-hold)$/);if(bufferRoute&&req.method==='POST'){const input=await body(req);reply(res,bufferRoute[2]==='recheck-hold'?await bufferPublisher.recheckHeld(bufferRoute[1],await jobDetail((await bufferPublisher.records()).find(r=>r.id===bufferRoute[1])?.jobId)):bufferRoute[2]==='reschedule'?await bufferPublisher.rescheduleUnsubmitted(bufferRoute[1],input.at,await jobDetail((await bufferPublisher.records()).find(r=>r.id===bufferRoute[1])?.jobId)):bufferRoute[2]==='refresh'?await bufferPublisher.refreshRecord(bufferRoute[1]):bufferRoute[2]==='retry-existing'?await bufferPublisher.retryExisting(bufferRoute[1],input.service,await jobDetail((await bufferPublisher.records()).find(r=>r.id===bufferRoute[1])?.jobId)):bufferRoute[2]==='resume'?await bufferPublisher.resumeDelivery(bufferRoute[1]):bufferRoute[2]==='media'?await bufferPublisher.setMedia(bufferRoute[1],input.url,input.confirmed):await bufferPublisher.retry(bufferRoute[1],input.service));return true;}
      if(u.pathname==='/api/studio/telegram-users'&&req.method==='GET'){
        const env=await fs.readFile(APP_ENV,'utf8');const allowed=String(env.match(/^TELEGRAM_ALLOWED_USERS=(.*)$/m)?.[1]||'').replace(/["']/g,'').split(',').map(s=>s.trim()).filter(Boolean);reply(res,{allowed,readOnly:true});return true;
      }
      const cancelControl=u.pathname.match(/^\/api\/studio\/control\/([A-Za-z0-9-]+)\/cancel$/);if(cancelControl&&req.method==='POST'){await store.changeControls(items=>{const c=items.find(c=>c.id===cancelControl[1]);if(!c)throw new Error('Edit request not found');if(c.status==='queued')c.status='cancelled';else if(c.status==='processing')c.cancelRequested=true;else throw new Error('This request already finished');});reply(res,{ok:true});return true;}
      if(u.pathname==='/api/studio/diagnostics'&&req.method==='GET'){const [state,queue,disk]=await Promise.all([snapshot(),store.queue(),fs.statfs(root)]);writeDiagnosticsResponse(res,{state,queue,diskFreeBytes:Number(disk.bavail)*Number(disk.bsize)});return true;}

      if(u.pathname==='/api/studio/assets'&&req.method==='GET'){const dir=path.join(folder,'assets','uploads'),items=[];for(const name of await fs.readdir(dir).catch(()=>[]))if(name.endsWith('.json'))items.push(await readJson(path.join(dir,name)));reply(res,{assets:items});return true;}
      if(u.pathname==='/api/studio/assets'&&req.method==='POST'){
        const name=decodeURIComponent(String(req.headers['x-file-name']||'')),extension=path.extname(name).toLowerCase();if(!['.png','.jpg','.jpeg','.webp','.mp4','.mov','.wav','.mp3','.m4a','.ogg'].includes(extension))throw new Error('Upload an image, video clip or audio file');
        const id=randomUUID(),dir=path.join(folder,'assets','uploads');await fs.mkdir(dir,{recursive:true});let size=0;const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;done(size>250*1024*1024?new Error('Asset upload limit is 250 MB'):null,chunk);}});await pipeline(req,limit,createWriteStream(path.join(dir,id+extension)));if(!size)throw new Error('Asset was empty');const metadata={id,name,extension,size,createdAt:new Date().toISOString()};await fs.writeFile(path.join(dir,id+'.json'),JSON.stringify(metadata));reply(res,metadata,201);return true;
      }
      if(u.pathname==='/api/studio/publishing'&&req.method==='POST'){const input=await body(req),job=await jobDetail(String(input.jobId||''));if(!job)throw new Error('Select an existing video');reply(res,await publishing.enqueue(job,input),202);return true;}
      const postRoute=u.pathname.match(/^\/api\/studio\/publishing\/([A-Za-z0-9-]+)\/(retry|cancel|resume)$/);if(postRoute&&req.method==='POST'){reply(res,{record:await publishing.change(postRoute[1],postRoute[2])});return true;}
      if(u.pathname==='/api/studio/health'&&req.method==='GET'){
        const probe=async url=>{try{const r=await fetch(url,{signal:AbortSignal.timeout(5000)});return r.ok?await r.json():null;}catch{return null;}};
        const [dub,models]=await Promise.all([probe('http://127.0.0.1:8793/health'),probe('http://127.0.0.1:11434/api/tags')]);
        reply(res,{dubStudio:!!dub,ollama:!!models,models:(models?.models||[]).map(m=>({name:m.name,size:m.size})),visionModel:models?.models?.some(m=>m.name==='qwen3-vl:8b-instruct-q4_K_M')?'Qwen3 VL 8B local':'Not installed'});return true;
      }
      if(u.pathname==='/api/studio/preset'&&req.method==='POST'){reply(res,{preset:await store.savePreset(await body(req))});return true;}
      if(u.pathname==='/api/studio/settings'&&req.method==='POST'){const input=await body(req);if(input.publishingRoutes?.youtube==='api')await publishing.verifyYouTube();await store.update(data=>{if(['buffer','api'].includes(input.publishingMode))data.publishingMode=input.publishingMode;if(['buffer','api'].includes(input.publishingRoutes?.youtube)){data.publishingRoutes={...data.publishingRoutes,youtube:input.publishingRoutes.youtube};}if(input.defaultPreset&&data.presets.some(p=>p.id===input.defaultPreset))data.defaultPreset=input.defaultPreset;if(typeof input.simpleMode==='boolean')data.simpleMode=input.simpleMode;if(input.notifications)data.notifications={...data.notifications,...input.notifications};if(Array.isArray(input.pronunciations))data.pronunciations=input.pronunciations.slice(0,100).map(p=>({word:String(p.word).slice(0,80),say:String(p.say).slice(0,120)}));});reply(res,{ok:true});return true;}
      if(u.pathname==='/api/studio/enqueue'&&req.method==='POST'){const input=await body(req);const url=new URL(input.url);if(!['http:','https:'].includes(url.protocol))throw new Error('Use an HTTP video link');if(['localhost','127.0.0.1','0.0.0.0'].includes(url.hostname))throw new Error('Use Upload for local files');const state=await readJson(path.join(folder,'standalone-state.json'));const chatId=state.lastJob?.chatId||Object.keys(state.rightsConfirmed||{})[0];if(!chatId)throw new Error('Connect Telegram first');reply(res,await store.enqueue(chatId,{url:url.href,requestText:input.instructions||url.href,noNarration:input.noNarration===true},{presetId:input.presetId,force:!!input.force}),202);return true;}
      if(u.pathname==='/api/studio/upload'&&req.method==='POST'){
        const id=randomUUID(),dir=path.join(folder,'inbox');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,id+'.mp4');let size=0;const hash=createHash('sha256');
        const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;if(size>1024*1024*1024)return done(new Error('Upload limit is 1 GB'));hash.update(chunk);done(null,chunk);}});
        await pipeline(req,limit,createWriteStream(file));if(!size)throw new Error('The upload was empty');const state=await readJson(path.join(folder,'standalone-state.json'));const chatId=state.lastJob?.chatId||Object.keys(state.rightsConfirmed||{})[0];if(!chatId)throw new Error('Connect Telegram first');reply(res,await store.enqueue(chatId,{localFile:file,fileUniqueId:hash.digest('hex'),noNarration:req.headers['x-no-narration']==='true',requestText:decodeURIComponent(String(req.headers['x-instructions']||req.headers['x-file-name']||'Uploaded video'))},{presetId:u.searchParams.get('preset')}),202);return true;
      }
      const queueRoute=u.pathname.match(/^\/api\/studio\/queue\/([A-Za-z0-9-]+)\/(pause|resume|cancel|retry|priority)$/);
      if(queueRoute&&req.method==='POST'){reply(res,{item:await store.changeQueue(queueRoute[1],queueRoute[2])});return true;}
      const thumb=u.pathname.match(/^\/media\/studio\/([A-Za-z0-9-]+)\/thumbnail$/);if(thumb&&req.method==='GET'){const job=await jobDetail(thumb[1]);if(!job)throw new Error('Video not found');await serveFile(res,await thumbnails.get(job),req);return true;}
      const jobRoute=u.pathname.match(/^\/api\/studio\/job\/([A-Za-z0-9-]+)\/(library|transcript|action|metadata|calendar|image|voice|review|retry|subtitles|history|trash|restore|disclosure)$/);
      if(jobRoute){const [,id,action]=jobRoute;const job=await jobDetail(id);if(!job)throw new Error('Video job not found');
        if(action==='review'&&req.method==='POST'){
          const input=await body(req),evidence=(job.editEvidence||[]).find(e=>e.id===input.evidenceId);
          if(!evidence?.applied||!evidence.expectedRenderedChange||evidence.afterVersion!==(job.previewVersion||0)||input.previewVersion!==(job.previewVersion||0))throw new Error('Review the current applied preview before marking this edit reviewed');
          await store.update(d=>{const m=d.library[id]??={};m.editReviews??={};m.editReviews[evidence.id]={version:job.previewVersion||0,at:new Date().toISOString()};});reply(res,{ok:true});return true;
        }
        if(action==='retry'&&req.method==='POST'){
          const input=await body(req),state=await snapshot();if(state.activeJob?.status==='running'||state.controls.some(c=>c.jobId===id&&['queued','processing'].includes(c.status)))throw new Error('Wait for the current work to finish before retrying');
          await store.changeControls(items=>{const c=items.find(c=>c.id===input.commandId&&c.jobId===id);if(!c||c.status!=='failed')throw new Error('This failed request is no longer available to retry');
            if(!['rerender','quality_check','sample_preview','visual_instruction','voice_instruction','regenerate_metadata','make_covers'].includes(c.action))throw new Error('Review and send the original instruction again to avoid repeating a partially applied edit');
            const evidence=[...(job.editEvidence||[])].reverse().find(e=>e.requestId===c.id);if(evidence&&evidence.beforeVersion!==(job.previewVersion||0))throw new Error('This video changed after the failed request. Review the latest preview first');
            c.attempts=[...(c.attempts||[]),{error:c.error,completedAt:c.completedAt}];c.status='queued';c.createdAt=new Date().toISOString();delete c.error;delete c.completedAt;delete c.startedAt;delete c.result;
          });reply(res,{ok:true});return true;
        }
        if(action==='voice'&&req.method==='POST'){
          const type=String(req.headers['content-type']||'').split(';')[0],extension=({'audio/webm':'.webm','video/webm':'.webm','audio/ogg':'.ogg','audio/mp4':'.m4a','audio/wav':'.wav'})[type];if(!extension)throw new Error('Use WebM, Ogg, M4A or WAV audio');
          const dir=path.join(folder,'jobs',id,'references');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,randomUUID()+extension);let size=0;
          try{const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;done(size>15*1024*1024?new Error('Voice recording limit is 15 MB'):null,chunk);}});await pipeline(req,limit,createWriteStream(file));if(!size)throw new Error('The recording was empty');reply(res,{command:await queueCommand('voice_instruction',id,{file,reviewOnly:true})},202);}catch(e){await fs.unlink(file).catch(()=>{});throw e;}return true;
        }
        if(['trash','restore','disclosure'].includes(action)&&req.method==='POST'){
          const input=await body(req);
          if(action==='trash'){const state=await snapshot();if(state.activeJob?.id===id&&state.activeJob?.status==='running'||state.controls.some(c=>c.jobId===id&&['queued','processing'].includes(c.status))||(await store.queue()).some(q=>q.jobId===id&&['queued','running','paused'].includes(q.status)))throw new Error('Finish or cancel this video’s active work before moving it to trash');if((await bufferPublisher.records()).some(r=>r.jobId===id&&['pending','blocked','publishing'].includes(r.status)))throw new Error('This video has pending publishing. Resolve it before moving the video to trash');}
          if(action==='disclosure'&&!['auto','yes','no'].includes(input.choice))throw new Error('Choose automatic, yes or no for AI disclosure');
          await store.update(d=>{const m=d.library[id]??={};if(action==='trash')m.trashedAt=new Date().toISOString();if(action==='restore')delete m.trashedAt;if(action==='disclosure')m.aiDisclosure=input.choice;});reply(res,{ok:true,note:action==='disclosure'?'Saved for future approvals; existing public posts are unchanged.':'Library updated. Local files and public posts are retained.'});return true;
        }
        if(action==='image'&&req.method==='POST'){const version=req.headers['x-preview-version'];if(version!==undefined&&String(job.previewVersion||0)!==String(version))throw new Error('This video changed. Load the latest preview and mark it again');const dir=path.join(folder,'jobs',id,'references');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,randomUUID()+'.jpg');let size=0;const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;size>15*1024*1024?done(new Error('Screenshot limit is 15 MB')):done(null,chunk);}});await pipeline(req,limit,createWriteStream(file));reply(res,{command:await queueCommand('visual_instruction',id,{file,message:decodeURIComponent(String(req.headers['x-instruction']||'')),...(req.headers['x-auto-apply']==='0'?{autoApply:false}:{}),...(version!==undefined?{basePreviewVersion:Number(version)}:{})})},202);return true;}
        if(action==='history'){res.writeHead(200,{'content-type':'application/json','content-disposition':`attachment; filename="${id}-edit-history.json"`});res.end(JSON.stringify({id,events:job.events,chat:job.chat,versions:job.versions,quality:job.qualityReport},null,2));return true;}
        if(action==='subtitles'&&req.method==='GET'){const r=await fetch(`http://127.0.0.1:8793/projects/${job.pid}`,{signal:AbortSignal.timeout(10000)});const project=await r.json();const stamp=n=>{const ms=Math.round(Number(n)*1000),h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60;return [h,m,s].map(v=>String(v).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');};const srt=(project.segments||[]).map((s,i)=>`${i+1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${u.searchParams.get('mode')==='original'?s.src_text:s.tgt_text||s.src_text}\n`).join('\n');res.writeHead(200,{'content-type':'text/plain; charset=utf-8','content-disposition':`attachment; filename="${id}.srt"`});res.end(srt);return true;}
        if(action==='library'&&req.method==='POST'){reply(res,{record:await store.annotate(id,await body(req))});return true;}
        if(action==='transcript'&&req.method==='GET'){if(!job.pid)throw new Error('No transcript yet');const r=await fetch(`http://127.0.0.1:8793/projects/${job.pid}`,{signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error('Open Dub Studio to load this transcript');const p=await r.json();reply(res,{segments:p.segments||[],speakers:[...new Set((p.segments||[]).map(s=>s.speaker))],duration:p.meta?.duration,subtitles:p.subs});return true;}
        if(action==='calendar'&&req.method==='POST'){const input=await body(req);reply(res,await saveVideoSchedule({input,job,store,records:await bufferPublisher.records(),enqueueApproved:bufferPublisher.enqueueApproved,queueCommand,controls:(await snapshot()).controls||[]}));return true;}
        if(req.method==='POST'){const input=await body(req);reply(res,{command:await queueCommand(action==='metadata'?'set_metadata':input.action,id,action==='metadata'?input:input.payload||{})},202);return true;}
      }
      if(u.pathname.startsWith('/media/studio/voice/')){const name=decodeURIComponent(u.pathname.split('/').at(-1));if(!/^[A-Za-z0-9_-]{1,120}$/.test(name))throw new Error('Invalid voice');const r=await fetch('http://127.0.0.1:8793/voices/sample?name='+encodeURIComponent(name),{signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('Voice sample unavailable');res.writeHead(200,{'content-type':r.headers.get('content-type')||'audio/wav','cache-control':'private, max-age=3600'});res.end(Buffer.from(await r.arrayBuffer()));return true;}
      if(u.pathname==='/api/studio/calendar/remove'&&req.method==='POST'){const input=await body(req);await store.update(data=>{data.calendar=data.calendar.filter(p=>p.id!==input.id);});reply(res,{ok:true});return true;}
      if(u.pathname==='/api/studio/storage'){
        const sizes={};for(const name of ['jobs','previews','versions','inbox']){let total=0;const walk=async dir=>{for(const item of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){const file=path.join(dir,item.name);if(item.isDirectory())await walk(file);else total+=(await fs.stat(file)).size;}};await walk(path.join(folder,name));sizes[name]=total;}
        const disk=await fs.statfs(root);reply(res,{categories:sizes,freeBytes:Number(disk.bavail)*Number(disk.bsize),totalBytes:Number(disk.blocks)*Number(disk.bsize)});return true;
      }
      if(u.pathname==='/api/studio/backup'){const [data,state,queue]=await Promise.all([store.read(),snapshot(),store.queue()]);res.writeHead(200,{'content-type':'application/json','content-disposition':'attachment; filename="dr-groot-studio-backup.json"','cache-control':'no-store'});res.end(JSON.stringify({createdAt:new Date().toISOString(),studio:data,jobs:state.jobs,queue,note:'Social tokens and API keys are intentionally excluded.'},null,2));return true;}
      const media=u.pathname.match(/^\/media\/studio\/([A-Za-z0-9-]+)\/(sample|cover-([123])|version-([A-Za-z0-9-]+)|original|frame)$/);
      const variant=u.pathname.match(/^\/media\/studio\/([A-Za-z0-9-]+)\/variant-(\d+(?:\.\d+)?)$/);if(variant){const job=await jobDetail(variant[1]);if(!job?.variants?.some(v=>v.length===Number(variant[2])))throw new Error('Variant not found');await serveFile(res,path.join(folder,'jobs',variant[1],'variants',`length-${Number(variant[2])}.mp4`),req);return true;}
      if(media){const [,id,kind,cover,version]=media;if(!validId(id))throw new Error('Invalid job');const file=kind==='original'?path.join(folder,'jobs',id,'source.mp4'):kind==='sample'?path.join(folder,'jobs',id,'sample.mp4'):kind==='frame'?path.join(folder,'jobs',id,'frame.jpg'):cover?path.join(folder,'jobs',id,'covers',`cover-${cover}.jpg`):path.join(folder,'versions',id,version,'preview.mp4');await serveFile(res,file,req);return true;}
      reply(res,{error:'Studio route not found'},404);return true;
    }catch(e){if(!res.headersSent)reply(res,{error:e.message},400);else res.destroy();return true;}
  }
  return {handle,store};
}
