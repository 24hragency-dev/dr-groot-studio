import {estimateProgress} from './progress_estimates.mjs';
import {compactForClient} from './client_snapshot.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSocialAccounts} from './social_accounts.mjs';
import {createTelegramConnection} from './telegram_connection.mjs';
import {createStudioApi} from './studio_api.mjs';
import {telemetry} from './telemetry.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PIPELINE = path.join(ROOT, 'local_video_pipeline');
const STATE = path.join(PIPELINE, 'standalone-state.json');
const CONTROL_QUEUE = path.join(PIPELINE, 'control-queue.json');
const JOBS = path.join(PIPELINE, 'jobs');
const PREVIEWS = path.join(PIPELINE, 'previews');
const OUTPUTS = path.join(ROOT, 'outputs');
const PORT = Number(process.env.DASHBOARD_PORT || 8788);
const socialAccounts=createSocialAccounts({folder:PIPELINE,port:PORT});
const telegramConnection=createTelegramConnection(PIPELINE);
const studioApi=createStudioApi({root:ROOT,port:PORT,queueCommand,jobDetail,snapshot,serveFile});

const json = (res, value, status = 200) => {
  res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
  res.end(JSON.stringify(value));
};

async function readJson(file, fallback = {}) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

async function readBody(req) {
  let body=''; for await (const chunk of req) { body+=chunk; if(body.length>65536) throw new Error('Request too large'); }
  return body ? JSON.parse(body) : {};
}

async function queueCommand(action, jobId, payload = {}) {
  const addedActions=new Set(['reanalyze_language','gameplay_frame','retry_processing','resend_preview','publish_now','replace_channel_branding','replace_frame_text','verify_edit_result','apply_edit_draft','assistant_question','speaker_audio','filler_suggestions','apply_filler_cuts','visual_quality','voice_scope']);
  const allowed=new Set(['approve','reject','rerender','quality_check','regenerate_metadata','update_settings','record_analytics','chat_instruction','sample_preview','visual_instruction','voice_instruction','apply_plan','discard_plan','edit_transform','undo','restore_version','make_covers','choose_cover','set_metadata','caption_choices','style_apply','transcript_edit','speaker_voice','suggest_highlights','scene_suggestions','pause_suggestions','track_region','smart_frame','cleanup_cache','compose','subtitle_style','translate_subtitles','set_music','add_media','clear_media','length_variants','layout_review','timed_logo']);
  if(!allowed.has(action)&&!addedActions.has(action)) throw new Error('Unsupported action');
  if(jobId&&!await jobDetail(jobId))throw new Error('Job not found');
  if(action==='chat_instruction'&&(!String(payload.message||'').trim()||String(payload.message).length>4000))throw new Error('Enter a message of up to 4000 characters');
  const item={id:`control-${Date.now()}-${Math.random().toString(16).slice(2,8)}`,action,jobId,payload,source:'dashboard',status:'queued',createdAt:new Date().toISOString()};
  return studioApi.store.enqueueControl(item);
}

async function files(dir, ext = '') {
  try {
    const entries = (await fs.readdir(dir, {withFileTypes: true})).filter(x => x.isFile() && (!ext || x.name.toLowerCase().endsWith(ext)));
    const withTime = await Promise.all(entries.map(async x => ({name: x.name, time: (await fs.stat(path.join(dir, x.name))).mtimeMs})));
    return withTime.sort((a, b) => b.time - a.time).map(x => x.name);
  }
  catch { return []; }
}

async function snapshot() {
  const state = await readJson(STATE, {preferences: {}});
  const controls = await readJson(CONTROL_QUEUE, []);
  const jobDirs = await fs.readdir(JOBS, {withFileTypes: true}).catch(() => []);
  const diskJobs = [];
  for (const item of jobDirs.filter(x => x.isDirectory())) {
    const folder = path.join(JOBS, item.name);
    const meta = await readJson(path.join(folder, 'job.json'), null);
    if (meta) diskJobs.push(meta);
    else diskJobs.push({id: item.name, status: 'stored', source: path.join(folder, 'source.mp4')});
  }
  const history = Array.isArray(state.jobs) ? [...state.jobs] : diskJobs;
  if (state.lastJob && !history.some(x => x.id === state.lastJob.id)) history.push({...state.lastJob, stage: 'Preview ready', percent: 100, updatedAt: state.lastJob.completedAt || state.lastJob.updatedAt});
  const previews = await files(PREVIEWS, '.mp4');
  const outputs = await files(OUTPUTS, '.mp4');
  let heartbeat = null;
  try { heartbeat = (await fs.stat(path.join(PIPELINE, 'standalone-heartbeat.txt'))).mtime.toISOString(); } catch {}
  return {
    generatedAt: new Date().toISOString(),
    worker: {heartbeat, online: heartbeat ? Date.now() - Date.parse(heartbeat) < 90000 : false},
    activeJob: state.activeJob || null,
    lastJob: state.lastJob || null,
    jobs: history.map(j=>({...j,telemetry:telemetry(j,history),progressEstimate:estimateProgress(j,history)})).sort((a, b) => Date.parse(b.completedAt || b.updatedAt || b.startedAt || 0) - Date.parse(a.completedAt || a.updatedAt || a.startedAt || 0)),
    preferences: state.preferences || {},
    rightsConfirmedChats: Object.keys(state.rightsConfirmed || {}).length,
    controls: (Array.isArray(controls)?controls:[]).slice(0,500),
    previews: previews.map(name => ({name, url: `/media/preview/${encodeURIComponent(name)}`})),
    outputs: outputs.map(name => ({name, url: `/media/output/${encodeURIComponent(name)}`}))
  };
}

async function jobDetail(id) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) return null;
  const state = await readJson(STATE, {});
  let job = Array.isArray(state.jobs) ? state.jobs.find(x => x.id === id) : null;
  if (!job) job = await readJson(path.join(JOBS, id, 'job.json'), null);
  if (!job) return null;
  const finalName = job.final&&path.dirname(path.resolve(job.final))===path.resolve(OUTPUTS)?path.basename(job.final):`final-${id}.mp4`;
  const finalExists = job.status==='approved' && await fs.stat(path.join(OUTPUTS, finalName)).then(() => true).catch(() => false);
  const previewExists=!!job.preview&&await fs.stat(path.join(PREVIEWS,`preview-${id}.mp4`)).then(s=>s.isFile()&&s.size>0).catch(()=>false),sourceExists=await fs.stat(path.join(JOBS,id,'source.mp4')).then(s=>s.isFile()&&s.size>0).catch(()=>false);
  const mediaCleanup=(await readJson(path.join(ROOT,'local_video_pipeline','studio-data.json'),{})).library?.[id]?.mediaCleanup||null;return {...job,mediaCleanup,telemetry:telemetry(job,state.jobs||[]),progressEstimate:estimateProgress(job,state.jobs||[]), sourceUrl:sourceExists?`/media/job/${encodeURIComponent(id)}/source`:null, previewUrl:previewExists?`/media/job/${encodeURIComponent(id)}/preview`:null, finalUrl:finalExists ? `/media/output/${encodeURIComponent(finalName)}` : (previewExists ? `/media/job/${encodeURIComponent(id)}/preview` : null)};
}

async function serveFile(res, file, req) {
  try {
    const ext = path.extname(file).toLowerCase();
    const type = ({'.html':'text/html; charset=utf-8','.mp4':'video/mp4','.jpg':'image/jpeg','.png':'image/png','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wav':'audio/wav','.mp3':'audio/mpeg'})[ext]||'application/octet-stream';
    const stat=await fs.stat(file); if(!stat.isFile())throw new Error('Not a file');
    const headers={'content-type':type,'cache-control':'no-store','accept-ranges':'bytes'};
    let start=0,end=stat.size-1,code=200;
    if(req?.headers.range){const m=req.headers.range.match(/^bytes=(\d*)-(\d*)$/);if(!m){res.writeHead(416,{'content-range':`bytes */${stat.size}`});res.end();return;}
      if(m[1]){start=Number(m[1]);if(m[2])end=Math.min(Number(m[2]),end);}else if(m[2])start=Math.max(0,stat.size-Number(m[2]));
      if(start>end||start>=stat.size){res.writeHead(416,{'content-range':`bytes */${stat.size}`});res.end();return;}code=206;headers['content-range']=`bytes ${start}-${end}/${stat.size}`;
    }
    headers['content-length']=Math.max(0,end-start+1);res.writeHead(code,headers);
    if(req?.method==='HEAD'||stat.size===0){res.end();return;}
    const stream=createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  } catch { if(!res.headersSent){res.writeHead(404);res.end('Not found');}else res.destroy(); }
}

const server = http.createServer(async (req, res) => {
  try {
  if(![`127.0.0.1:${PORT}`,`localhost:${PORT}`].includes(req.headers.host)){json(res,{error:'Open the local studio address'},403);return;}
  if(!['GET','HEAD'].includes(req.method)&&![`http://127.0.0.1:${PORT}`,`http://localhost:${PORT}`].includes(req.headers.origin)){json(res,{error:'Make changes from the local dashboard'},403);return;}
  const u = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  if(await studioApi.handle(req,res,u))return;
  if(await socialAccounts.handle(req,res,u))return;
  if(u.pathname==='/api/telegram/status'){
    if(![`127.0.0.1:${PORT}`,`localhost:${PORT}`].includes(req.headers.host))return json(res,{error:'Open Telegram settings on this PC'},403);
    return json(res,await telegramConnection.status());
  }
  if (u.pathname === '/api/state') return json(res, compactForClient(await snapshot()));
  if(u.pathname==='/api/voices'){
    try{const r=await fetch('http://127.0.0.1:8793/voices',{signal:AbortSignal.timeout(5000)});if(!r.ok)throw new Error('Dub Studio voice list unavailable');const data=await r.json();return json(res,{voices:data.voices||[]});}catch(e){return json(res,{voices:[],error:e.message},503);}
  }
  const actionRoute=u.pathname.match(/^\/api\/job\/([A-Za-z0-9-]+)\/action$/);
  if(req.method==='POST'&&actionRoute){try{const body=await readBody(req);const item=await queueCommand(body.action,actionRoute[1],body.payload||{});return json(res,{ok:true,command:item},202);}catch(e){return json(res,{ok:false,error:e.message},400);}}
  if(req.method==='POST'&&u.pathname==='/api/preferences'){try{const body=await readBody(req);const item=await queueCommand('update_settings',body.jobId||null,{preferences:body.preferences||{},rerender:!!body.rerender});return json(res,{ok:true,command:item},202);}catch(e){return json(res,{ok:false,error:e.message},400);}}
  if (u.pathname.startsWith('/api/job/')) {
    const detail = await jobDetail(decodeURIComponent(u.pathname.slice('/api/job/'.length)));
    return detail ? json(res, compactForClient(detail)) : json(res, {error:'Job not found'}, 404);
  }
  if(u.pathname==='/help.html')return serveFile(res,path.join(PIPELINE,'how_to_use.html'));
  if (u.pathname === '/' || u.pathname === '/index.html' || u.pathname==='/studio.html') return serveFile(res, path.join(PIPELINE, 'studio.html'));
  if(u.pathname==='/legacy.html')return serveFile(res,path.join(PIPELINE,'dashboard.html'));
  if(['/retention_ui.js','/progress_estimates.mjs','/recovery_cards.js','/posting_preflight_ui.js','/workflow_guidance.js','/updates_ui.js','/comments_ui.js','/monetization_ui.js','/redesign.css','/redesign_model.js','/redesign_workspace.js','/redesign_job.js','/activity.js','/job_recovery.js','/timeline_ranges.js','/finish_workspace.js','/finish_workspace.css','/workspace_plus.js','/workspace_helpers.js','/workspace_plus.css','/studio_ui.js','/studio_ui.css','/studio.js','/studio.css','/job_studio.js','/buffer_setup.js','/studio_improvements.js','/job_improvements.js','/chat_screenshots.js'].includes(u.pathname))return serveFile(res,path.join(PIPELINE,path.basename(u.pathname)));
  if (u.pathname === '/job.html') return serveFile(res, path.join(PIPELINE, 'job_detail.html'));
  if (u.pathname === '/brand-logo.png') return serveFile(res,path.join(PIPELINE,'assets','dr-groot-logo-transparent-v2.png'));
  if (u.pathname === '/accounts.html') return serveFile(res,path.join(PIPELINE,'buffer_connect.html'));
  if (u.pathname === '/api-accounts.html') return serveFile(res,path.join(PIPELINE,'accounts.html'));
  if (u.pathname.startsWith('/media/preview/')) return serveFile(res, path.join(PREVIEWS, path.basename(decodeURIComponent(u.pathname))), req);
  if (u.pathname.startsWith('/media/output/')) return serveFile(res, path.join(OUTPUTS, path.basename(decodeURIComponent(u.pathname))), req);
  const media = u.pathname.match(/^\/media\/job\/([A-Za-z0-9-]+)\/(source|preview)$/);
  if (media) {
    const file = media[2] === 'source' ? path.join(JOBS, media[1], 'source.mp4') : path.join(PREVIEWS, `preview-${media[1]}.mp4`);
    return serveFile(res, file, req);
  }
  res.writeHead(404); res.end('Not found');
  } catch(e){console.error('Dashboard request failed:',e.message);if(!res.headersSent)json(res,{error:'Request could not be completed'},500);else res.destroy();}
});

server.listen(PORT, '127.0.0.1', () => console.log(`Local video dashboard: http://127.0.0.1:${PORT}`));
