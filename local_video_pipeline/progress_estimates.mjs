// Pure, clock-injected estimates. Milestone percentages are deliberately ignored.
export const STAGES = Object.freeze(['Received', 'Downloading', 'Transcribing', 'Voice replacement', 'Rendering', 'Overlay review', 'Branding', 'Quality inspection', 'Preview ready']);
const time = value => typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
const duration = job => Number(job.sourceDuration ?? job.qualityReport?.duration);
const entries = value => Array.isArray(value) ? value.filter(e => e && typeof e === 'object') : [];
const repeated = job => entries(job.events).some(e => e.type === 'rerender_started') ||
  new Set(entries(job.stageHistory).map(e => e.stage)).size !== entries(job.stageHistory).length;
function profile(job) {
  const p = job.settingsSnapshot || {};
  return JSON.stringify([p.voiceScope ?? null, p.targetFps ?? null, p.exportProfile ?? null, p.subtitles ?? null]);
}
function stageStart(job) {
  const transitions = entries(job.stageHistory);
  // An explicit timestamp must agree with the last recorded transition, when present.
  const last = transitions.at(-1);
  if (last && last.stage !== job.stage) return NaN;
  const recorded = time(last?.at), explicit = time(job.stageStartedAt);
  if (Number.isFinite(recorded) && Number.isFinite(explicit) && recorded !== explicit) return NaN;
  return Number.isFinite(recorded) ? recorded : explicit;
}
function validHistory(job, end) {
  let previous = time(job.startedAt);
  if (!Number.isFinite(previous) || end <= previous) return false;
  for (const entry of entries(job.stageHistory)) {
    const at = time(entry.at);
    if (!STAGES.includes(entry.stage) || !Number.isFinite(at) || at < previous || at > end) return false;
    previous = at;
  }
  return true;
}
const quantile = (a, q) => a[Math.floor((a.length - 1) * q)];
export function estimateProgress(job = {}, history = [], {now = Date.now()} = {}) {
  job = job || {};
  history = entries(history);
  const start = time(job.startedAt), stageAt = stageStart(job);
  const result = {percent: null, elapsedSeconds: Number.isFinite(start) && start <= now ? Math.floor((now - start) / 1000) : null,
    stageElapsedSeconds: Number.isFinite(stageAt) && stageAt <= now ? Math.floor((now - stageAt) / 1000) : null,
    remainingSeconds: null, confidence: 'none', samples: 0, basis: null, reason: 'not_running'};
  if (job.status !== 'running') return result;
  result.reason = 'insufficient_history';
  if (repeated(job) || job.firstPreviewAt) return {...result, reason: 'edited_or_retried_job'};
  const d = duration(job);
  if (!(d > 0) || !Number.isFinite(d) || !Number.isFinite(start) || start > now || !STAGES.includes(job.stage) || !validHistory(job, now)) return result;
  const candidates = [], seen = new Set();
  for (const h of history) {
    if (!h || h === job || (job.id != null && h.id === job.id) || (h.id != null && seen.has(h.id))) continue;
    if (h.id != null) seen.add(h.id);
    const end = time(h.firstPreviewAt), hd = duration(h), scale = d / hd;
    if (!['waiting_for_approval', 'approved'].includes(h.status) || repeated(h) || !validHistory(h, end) || end > now || !(scale >= .5 && scale <= 2) || profile(h) !== profile(job)) continue;
    candidates.push({h, end, scale});
  }
  let samples = [];
  if (Number.isFinite(stageAt) && stageAt >= start && stageAt <= now) {
    samples = candidates.flatMap(({h, end, scale}) => {
      const entry = entries(h.stageHistory).find(e => e.stage === job.stage);
      const at = time(entry?.at);
      return Number.isFinite(at) && at < end ? [(end - at) / 1000 * scale] : [];
    });
  }
  let elapsed = result.stageElapsedSeconds, basis = 'stage_to_preview';
  if (samples.length < 3) {
    samples = candidates.map(({h, end, scale}) => (end - time(h.startedAt)) / 1000 * scale);
    elapsed = result.elapsedSeconds; basis = 'job_to_preview';
  }
  samples = samples.filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  result.samples = samples.length;
  if (samples.length < 3 || elapsed === null) return result;
  // Empirical spread plus a margin; confidence is a heuristic, not a calibrated probability.
  const low = quantile(samples, .1) * .75, high = Math.max(low + 60, quantile(samples, .9) * 1.35);
  result.basis = basis;
  if (elapsed >= high) return {...result, reason: 'longer_than_history'};
  const confidence = samples.length >= 10 && high / Math.max(1, low) <= 3 && basis === 'stage_to_preview' ? 'high' : samples.length >= 5 ? 'medium' : 'low';
  return {...result, confidence, reason: 'estimated', remainingSeconds: {
    min: Math.max(0, Math.floor((low - elapsed) / 30) * 30),
    max: Math.max(60, Math.ceil((high - elapsed) / 30) * 30)} };
}
export function formatProgressEstimate(p) {
  const elapsed = p.stageElapsedSeconds ?? p.elapsedSeconds;
  const activity = elapsed === null ? '' : ` · ${Math.floor(elapsed / 60)} min elapsed`;
  if (!p.remainingSeconds) return `Time remaining: unknown${activity}${p.reason === 'longer_than_history' ? ' · Taking longer than comparable jobs' : ''}`;
  const {min, max} = p.remainingSeconds;
  return `Estimated time to preview: ${Math.floor(min / 60)}–${Math.ceil(max / 60)} min · ${p.confidence} confidence (${p.samples} comparable jobs)${activity}`;
}
