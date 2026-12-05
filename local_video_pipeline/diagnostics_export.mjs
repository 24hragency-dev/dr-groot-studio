// No raw strings, identifiers, logs, config, paths, URLs or media cross this boundary.
import {STAGES, estimateProgress} from './progress_estimates.mjs';
const statuses = ['queued', 'running', 'processing', 'paused', 'waiting_for_approval', 'approved', 'failed', 'cancelled', 'rejected', 'completed'];
const choose = (value, allowed) => allowed.includes(value) ? value : 'unknown';
const number = (value, max = Number.MAX_SAFE_INTEGER) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
const bool = value => typeof value === 'boolean' ? value : null;
const rows = value => Array.isArray(value) ? value.slice(0, 100).filter(v => v && typeof v === 'object') : [];
function safeEstimate(job, history, now) {
  // Re-project even internal derived objects; never spread source records.
  const p = estimateProgress(job, history, {now});
  return {elapsedSeconds: number(p.elapsedSeconds), stageElapsedSeconds: number(p.stageElapsedSeconds),
    remainingSeconds: p.remainingSeconds ? {min: number(p.remainingSeconds.min), max: number(p.remainingSeconds.max)} : null,
    confidence: choose(p.confidence, ['none', 'low', 'medium', 'high']), samples: number(p.samples, 100),
    basis: choose(p.basis, ['stage_to_preview', 'job_to_preview']),
    reason: choose(p.reason, ['not_running', 'insufficient_history', 'edited_or_retried_job', 'longer_than_history', 'estimated'])};
}
function errorCategory(error){if(!error)return null;const s=typeof error==='string'?error:'';if(/ENOSPC|disk.*(?:space|filled)/i.test(s))return 'storage';if(/no narrator|select.*narration|speech.*overlap/i.test(s))return 'narration_selection';if(/Cannot parse data|Unsupported URL|private video/i.test(s))return 'source_unavailable';if(/quota|posting limit|upload limit|too many/i.test(s))return 'provider_limit';if(/token|authoriz|expired|connect.*account/i.test(s))return 'account';if(/ECONNREFUSED|10061|local model|out of memory/i.test(s))return 'local_model';if(/fetch failed|network|timeout/i.test(s))return 'connection';return 'unknown';}
export function buildDiagnostics({state = {}, queue = [], diskFreeBytes} = {}, {now = Date.now()} = {}) {
  state = state || {};
  if (!Number.isFinite(now) || now < 0 || now > 8640000000000000) throw new TypeError('Invalid diagnostics clock');
  const history = rows(state.jobs);
  const job = (j = {}, index = 0) => ({reference: index, status: choose(j.status, statuses), stage: choose(j.stage, STAGES),
    sourceDurationSeconds: number(j.sourceDuration, 86400 * 7), hasError: !!j.error,errorCategory:errorCategory(j.error),
    qualityPassed: bool(j.qualityReport?.pass), progress: safeEstimate(j, history, now)});
  return {schemaVersion: 1, generatedAt: new Date(now).toISOString(), privacy: 'Allowlisted summary; no media or source text included.',
    worker: {online: bool(state.worker?.online)}, diskFreeBytes: number(diskFreeBytes),
    activeJob: state.activeJob ? job(state.activeJob) : null,
    jobs: history.map(job), queue: rows(queue).map((q, index) => ({reference: index, status: choose(q?.status, statuses), hasError: !!q?.error,errorCategory:errorCategory(q?.error)})),
    controls: rows(state.controls).map((c, index) => ({reference: index, status: choose(c?.status, statuses), hasError: !!c?.error,errorCategory:errorCategory(c?.error)})),
    truncated: {jobs: Array.isArray(state.jobs) && state.jobs.length > 100, queue: Array.isArray(queue) && queue.length > 100,
      controls: Array.isArray(state.controls) && state.controls.length > 100}};
}
export function diagnosticsDownload(input, options) {
  return {filename: 'dr-groot-diagnostics.json', contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(buildDiagnostics(input, options), null, 2) + '\n'};
}
export function writeDiagnosticsResponse(res, input, options) {
  const file = diagnosticsDownload(input, options);
  res.writeHead(200, {'content-type': file.contentType, 'content-disposition': `attachment; filename="${file.filename}"`,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
  res.end(file.body);
}
