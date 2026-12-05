import path from 'node:path';
import {createHash} from 'node:crypto';
import {readJson,mutateJson} from './studio_store.mjs';
import {createVault} from './social_accounts.mjs';
import {BUFFER_CHANNELS} from './buffer_publisher.mjs';
import {postingSlot} from './posting_spacing.mjs';

// Local evidence only. No network, token refresh, quota estimates or publishing.
const iso = n => new Date(n).toISOString();
function timestamp(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}
const key = d => JSON.stringify([d.provider,d.platform,d.accountId || null]);
const identity = (platform,a={}) => String(a.channelId || a.openId || a.pageId || a.name || platform);
const failed = s => ['failed','error','needs_attention'].includes(s);
function evidence(rows,d) {
  return rows.flatMap(r=>(d.provider==='buffer'?(r.targets||[]):r.targets?[]:[r]).flatMap(t=>{
    if ((t.service||t.platform)!==d.platform || (d.provider==='buffer'?t.id!==d.accountId:t.accountId&&t.accountId!==d.accountId) || !failed(t.status)) return [];
    const limit=providerLimit(t.error);if(!limit)return [];
    const observedAt=t.failedAt||r.failedAt||r.createdAt;
    // Digest rather than retain the potentially sensitive provider error text.
    const signature=createHash('sha256').update(JSON.stringify([r.id,t.id,t.error,observedAt])).digest('hex');
    return [{...limit,sourceId:r.id,observedAt:timestamp(observedAt)===null?null:iso(timestamp(observedAt)),signature}];
  }));
}

// Pass only a provider response/error, never arbitrary UI text. A generic 403,
// authentication error, network failure or "maximum length" is not a limit.
export function providerLimit(error={}) {
  const message = typeof error === 'string' ? error : String(error.message || error.error?.message || '');
  const code = typeof error === 'object' ? String(error.code || error.reason || error.error?.code || '') : '';
  if (/^(quotaExceeded|dailyLimitExceeded|uploadLimitExceeded|rateLimitExceeded|rate_limit_exceeded|too_many_posts|spam_risk_too_many_posts)$/i.test(code) ||
      error?.status === 429 || /\b(?:quota (?:exceeded|exhausted)|(?:daily|posting|upload|publish(?:ing)?) limit (?:reached|exceeded)|reached (?:your |the )?(?:daily|posting|upload) limit|too many (?:posts|uploads|requests)|maximum (?:number of )?(?:daily )?(?:posts|uploads).*(?:reached|exceeded)|already (?:scheduled|published|uploaded) the maximum (?:number of )?(?:posts|uploads)|try (?:again )?another day)\b/i.test(message)) {
    return {kind:'provider_limit',resetAt:timestamp(error?.resetAt) === null ? null : iso(timestamp(error.resetAt))};
  }
  return null;
}

export class PostingPreflightError extends Error {
  constructor(report) {
    super(report.destinations.filter(d=>!d.allowed).map(d=>`${d.platform}: ${d.nextAction}`).join(' ') || report.error || 'Posting preflight is on hold.');
    this.name='PostingPreflightError'; this.code='POSTING_PREFLIGHT_HOLD'; this.report=report;
  }
}

export function createPostingPreflight({folder,vault=createVault(folder),channels=BUFFER_CHANNELS,clock=Date.now}={}) {
  const stateFile=path.join(folder,'posting-preflight.json');
  const empty={version:1,holds:{},cleared:{}};
  const records=async()=> (await Promise.all([
    readJson(path.join(folder,'buffer-publish-queue.json'),[]),
    readJson(path.join(folder,'publishing-records.json'),[])
  ])).flat();

  // Called from a confirmed provider failure, with explicit destination scope.
  // Store no raw provider message: it can contain credentials or signed URLs.
  async function observeFailure(destination,error,{sourceId=null}={}) {
    if (!['api','buffer'].includes(destination.provider) || !destination.platform || !destination.accountId)
      throw Error('A provider, platform and account ID are required for a limit hold.');
    const limit=providerLimit(error); if (!limit) return null;
    const hold={...limit,provider:destination.provider,platform:destination.platform,accountId:String(destination.accountId),sourceId,observedAt:iso(clock())};
    await mutateJson(stateFile,empty,s=>{s.holds[key(hold)]=hold;});
    return hold;
  }
  // Trusted local operator action after checking the provider. Does not retry,
  // reset backoff, clear uncertain writes or modify existing publishing records.
  async function clearHold(destination,{confirmed=false}={}) {
    if (!confirmed) throw Error('Check the limit in the provider before clearing this hold.');
    const reviewed=evidence(await records(),destination).map(h=>h.signature);
    await mutateJson(stateFile,empty,s=>{delete s.holds[key(destination)];s.cleared[key(destination)]={at:iso(clock()),evidence:reviewed};});
  }

  async function check({mode='buffer',platform,accountId,jobId,at=null,acceptedOnly=false}={}) {
    if (!['buffer','api'].includes(mode)) throw Error('Choose buffer or api publishing.');
    if (!jobId) throw Error('Select a video for posting preflight.');
    const now=clock(),[credentials,rows,state]=await Promise.all([vault.read(),records(),readJson(stateFile,empty)]);
    let slot=null,error=null;
    if (at !== null && (timestamp(at) === null || timestamp(at)<now+120000)) error='Choose a posting time at least two minutes ahead, with an explicit timezone.';
    else slot=postingSlot(rows,{jobId,at,now,acceptedOnly});
    let selected;
    if (mode==='buffer') {
      const savedChannels=await readJson(path.join(folder,'buffer-channels.json'),null);const availableChannels=Array.isArray(savedChannels)&&savedChannels.length?savedChannels:channels;
      selected=availableChannels.filter(c=>(!platform||c.service===platform)&&(!accountId||c.id===accountId)).map(c=>({provider:mode,platform:c.service,accountId:String(c.id),account:c}));
    } else {
      if (!['youtube','tiktok','facebook'].includes(platform)) throw Error('Choose YouTube, TikTok or Facebook.');
      const a=credentials.accounts?.[platform] || {};
      selected=[{provider:mode,platform,accountId:identity(platform,a),account:a}];
      if (accountId && selected[0].accountId!==accountId) throw Error('The selected account changed. Refresh posting preflight.');
    }
    if (!selected.length) throw Error('The selected destination is not configured.');
    if(mode==='buffer'){const settings=await readJson(path.join(folder,'studio-data.json'),{}),pack=rows.filter(r=>r.jobId===jobId&&r.targets).at(-1);selected=selected.map(d=>{const target=pack?.targets?.find(t=>t.service===d.platform);const provider=target?target.provider||'buffer':d.platform==='youtube'&&settings.publishingRoutes?.youtube==='api'?'api':'buffer';return provider==='api'?{provider:'api',platform:d.platform,accountId:identity(d.platform,credentials.accounts?.[d.platform]),account:credentials.accounts?.[d.platform]||{}}:d;});}
    const destinations=selected.map(d=>{const destinationMode=d.provider;
      const a=d.account,secret=destinationMode==='buffer'?credentials.buffer:a;
      // Buffer channel metadata may carry actual expiry/connection evidence.
      // A Buffer key or verifiedAt alone cannot prove downstream account health.
      const expires=timestamp(a.expiresAt),keyExpires=destinationMode==='buffer'?timestamp(secret?.expiresAt):null;
      const refreshable=destinationMode==='api'&&d.platform==='youtube'&&!!a.refreshToken&&!!credentials.apps?.youtube?.clientId;const refreshBeforeSlot=expires!==null&&expires>now&&expires<=Date.parse(slot?.at||iso(now))+60000&&refreshable;const checks=[];
      if (!(destinationMode==='buffer'?secret?.apiKey:a.accessToken)) checks.push({code:'not_configured',action:`Connect ${destinationMode==='buffer'?'Buffer':d.platform} in Accounts.`});
      if (a.connected===false) checks.push({code:'disconnected',action:`Reconnect ${d.platform} in ${destinationMode==='buffer'?'Buffer':'Accounts'}.`});
      if (destinationMode==='api'&&d.platform==='facebook'&&(!a.pageId||!a.pages?.some(p=>p.id===a.pageId&&p.accessToken))) checks.push({code:'page_required',action:'Select a Facebook Page with publishing authorization in Accounts.'});
      if (expires!==null && expires<=now) checks.push({code:'expired',action:`Refresh or reconnect ${d.platform} authorization, then run preflight again.`});
      else if (expires!==null && expires<=Date.parse(slot?.at||iso(now))+60000&&!refreshBeforeSlot) checks.push({code:'expires_before_slot',action:`Refresh ${d.platform} authorization before the posting slot, then run preflight again.`});
      if (keyExpires!==null&&keyExpires<=now) checks.push({code:'buffer_key_expired',action:'Reconnect the expired Buffer API authorization.'});
      const holds=[];
      const saved=state.holds?.[key(d)];if(saved) holds.push(saved);
      // Legacy API records lack account IDs: conservatively hold that platform
      // until reviewed. A changed provider error or confirmed failure timestamp holds it again.
      holds.push(...evidence(rows,d).filter(h=>!state.cleared?.[key(d)]?.evidence?.includes(h.signature)));
      const hold=holds.find(h=>!h.resetAt||timestamp(h.resetAt)===null||timestamp(h.resetAt)>now);
      if (hold) checks.push({code:'provider_limit',action:hold.resetAt?`Provider limit: wait until ${hold.resetAt}, then recheck. Manage any accepted post in the provider.`:'Provider reported a posting limit. Check the provider for its reset or allowance; reschedule any existing post there. Clear this hold only after confirming recovery.',sourceId:hold.sourceId||null,resetAt:hold.resetAt||null});
      const configured=!!(destinationMode==='buffer'?secret?.apiKey:a.accessToken);
      return {provider:destinationMode,platform:d.platform,accountId:d.accountId,configured,
        connection:!configured?'not_configured':a.connected===false?'disconnected':'configured',
        externallyVerifiedAt:timestamp(a.verifiedAt)===null?null:iso(timestamp(a.verifiedAt)),
        expiresAt:expires===null?null:iso(expires),expiry:expires===null?'unknown':expires<=now?'expired':'known',
        credentialExpiresAt:keyExpires===null?null:iso(keyExpires),
        allowed:!error&&!checks.length,checks,nextAction:checks[0]?.action||error||'No known local blocker. Provider acceptance is not verified.',
        warnings:[...(refreshBeforeSlot?['YouTube authorization will need automatic refresh before upload; the worker rechecks it at the posting time.']:[]),...(expires===null?['Account expiry is unknown.']:[]),'Posting allowance is unknown unless the provider has reported a limit.']};
    });
    return {allowed:!error&&destinations.every(d=>d.allowed),checkedAt:iso(now),error,slot,destinations,source:'local_saved_evidence',reservation:false};
  }
  async function assertAllowed(input) {const report=await check(input);if(!report.allowed)throw new PostingPreflightError(report);return report;}
  return {check,assertAllowed,observeFailure,clearHold};
}

/* INTEGRATION CONTRACT (not installed in excluded API/worker files):
 * studio_api.mjs import:
 * import {createPostingPreflight} from './posting_preflight.mjs';
 * Inside createStudioApi, after folder is defined:
 * const preflight=createPostingPreflight({folder});
 * Inside handle's try block AFTER the existing host/origin/editor checks:
 * if(u.pathname==='/api/studio/posting/preflight-ui.js'&&req.method==='GET'){
 *   await serveFile(res,path.join(folder,'posting_preflight_ui.js'));return true;
 * }
 * if(u.pathname==='/api/studio/posting/preflight'&&req.method==='POST'){
 *   const {mode,platform,accountId,jobId,at}=await body(req);
 *   reply(res,await preflight.check({mode,platform,accountId,jobId,at}));return true;
 * }
 * This reuses the authenticated local API route to serve the UI asset without
 * adding it to dashboard_server.mjs's static whitelist. No clear-hold HTTP route
 * is exposed: clearing is an explicit trusted operator call after provider review.
 * Before existing enqueue: await preflight.assertAllowed({mode:'api',platform:input.platform,jobId:job.id,at:input.at??null});
 * UI preview is advisory: always repeat at the worker write boundary. For Buffer,
 * check EACH pending target before marking it submitting / guard.claim / graph:
 * const report=await preflight.check({mode:'buffer',platform:target.service,
 *   accountId:target.id,jobId:record.jobId,at:record.scheduledAt,acceptedOnly:true});
 * if(!report.allowed){
 *   await update(record.id,r=>{r.targets.find(t=>t.id===target.id).preflightHold=report;});
 *   return; // return from this target callback, leaving it pending
 * }
 * Reuse the worker's already reserved slot; recheck if report.slot differs.
 * Do not move any accepted target, reset attempts, release claims or retry writes.
 * In confirmed failure catch / refreshRecord failure branch:
 * await preflight.observeFailure({provider:'buffer',platform:target.service,
 *   accountId:target.id},e,{sourceId:record.id});
 * Pass structured provider errors before existing code discards their reason/code.
 * For API use provider:'api' and the actual channelId/openId/pageId/name identity.
 * API worker: check before attempts++ / account refresh / guard.claim / upload;
 * leave held request queued/scheduled with its existing backoff and continue the
 * next eligible destination. Keep all approval/hash/dedupe guards in place.
 * Limit failures found in saved records are also read on every check, including
 * provider errors discovered later by Buffer polling. No reset time is guessed.
 */
