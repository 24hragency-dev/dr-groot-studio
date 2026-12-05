import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimateProgress, formatProgressEstimate} from '../local_video_pipeline/progress_estimates.mjs';
import {progressText, createProgressCards} from '../local_video_pipeline/telegram_progress.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

const now = Date.parse('2026-12-06T00:00:00Z'), iso = n => new Date(n).toISOString();
const history = Array.from({length: 12}, (_, i) => ({id: `old-${i}`, status: 'approved', sourceDuration: 100,
  startedAt: iso(now - 3600000), firstPreviewAt: iso(now - 3000000),
  stageHistory: [{stage: 'Downloading', at: iso(now - 3600000)}, {stage: 'Rendering', at: iso(now - 3300000)}]}));
const job = {id: 'current', status: 'running', stage: 'Rendering', percent: 75, sourceDuration: 100,
  startedAt: iso(now - 360000), stageStartedAt: iso(now - 60000),
  stageHistory: [{stage: 'Downloading', at: iso(now - 360000)}, {stage: 'Rendering', at: iso(now - 60000)}]};
const estimate = (j = job, h = history, clock = now) => estimateProgress(j, h, {now: clock});

test('uses observed stage-to-preview durations, range, sample count and confidence', () => {
  const p = estimate();
  assert.deepEqual(p.remainingSeconds, {min: 150, max: 360});
  assert.equal(p.basis, 'stage_to_preview'); assert.equal(p.samples, 12); assert.equal(p.confidence, 'high');
  assert.equal(p.percent, null); assert.match(formatProgressEstimate(p), /2–6 min.*high confidence/);
});
test('time changes within a stage and an overrun becomes unknown, never stuck at zero', () => {
  assert(estimate(job, history, now + 60000).remainingSeconds.max < estimate().remainingSeconds.max);
  const p = estimate(job, history, now + 600000);
  assert.equal(p.remainingSeconds, null); assert.equal(p.reason, 'longer_than_history');
  assert.match(formatProgressEstimate(p), /Taking longer/);
});
test('duration scales comparable history; mismatched profiles and durations are excluded', () => {
  assert(estimate({...job, sourceDuration: 200}).remainingSeconds.max > estimate().remainingSeconds.max);
  assert.equal(estimate({...job, sourceDuration: 1000}).remainingSeconds, null);
  assert.equal(estimate({...job, settingsSnapshot: {voiceScope: 'none'}}).samples, 0);
  for (const value of [undefined, 0, -2, NaN, Infinity]) assert.equal(estimate({...job, sourceDuration: value}).remainingSeconds, null);
});
test('few samples, failures, duplicates, self, future and invalid timelines never create evidence', () => {
  assert.equal(estimate(job, history.slice(0, 2)).remainingSeconds, null);
  assert.equal(estimate(job, Array(12).fill(history[0])).samples, 1);
  assert.equal(estimate(job, history.map(h => ({...h, id: job.id}))).samples, 0);
  for (const change of [{status: 'failed'}, {firstPreviewAt: iso(now + 1)}, {startedAt: 'bad'},
    {stageHistory: [{stage: 'Rendering', at: iso(now - 1000)}, {stage: 'Branding', at: iso(now - 2000)}]}]) {
    assert.equal(estimate(job, history.map(h => ({...h, ...change}))).remainingSeconds, null);
  }
});
test('retries and edits do not mix original and new render clocks', () => {
  for (const change of [{firstPreviewAt: iso(now - 1000)}, {events: [{type: 'rerender_started'}]},
    {stageHistory: [...job.stageHistory, job.stageHistory[0]]}]) {
    assert.equal(estimate({...job, ...change}).reason, 'edited_or_retried_job');
  }
  assert.equal(estimate(job, history.map(h => ({...h, events: [{type: 'rerender_started'}]}))).samples, 0);
});
test('falls back to actual job durations when stage evidence is missing', () => {
  const p = estimate(job, history.map(h => ({...h, stageHistory: []})));
  assert.equal(p.basis, 'job_to_preview'); assert.equal(p.confidence, 'medium');
  assert(p.remainingSeconds.max > p.remainingSeconds.min);
});
test('sample size and observed variation are reflected in confidence and range', () => {
  assert.equal(estimate(job, history.slice(0, 3)).confidence, 'low');
  assert.equal(estimate(job, history.slice(0, 5)).confidence, 'medium');
  const variable = history.map((h, i) => ({...h, firstPreviewAt: iso(now - 3000000 + i * 120000)}));
  assert.equal(estimate(job, variable).confidence, 'medium');
  assert(estimate(job, variable).remainingSeconds.max > estimate().remainingSeconds.max);
});
test('terminal, queued, unknown, invalid and future clocks never claim an ETA', () => {
  for (const status of ['approved', 'waiting_for_approval', 'cancelled', 'failed', 'queued', 'paused', 'editing']) {
    assert.equal(estimate({...job, status}).remainingSeconds, null);
  }
  for (const change of [{startedAt: 'bad'}, {startedAt: iso(now + 1)}, {stage: 'Unrecorded'}]) {
    assert.equal(estimate({...job, ...change}).remainingSeconds, null);
  }
});
test('Telegram omits milestone bars and percentages, with an injected clock', () => {
  const text = progressText(job, history, 'Rendering 75% — provider detail', {now});
  assert(!text.includes('%')); assert(!text.includes('█')); assert.match(text, /2–6 min/);
  assert.match(progressText({...job, sourceDuration: null}, [], '', {now}), /unknown/);
});
test('regular heartbeat edits the same card with updated elapsed time using a fake transport', async () => {
  // All test artifacts stay in a new work/test_ directory. No network transport exists here.
  const folder = await fs.mkdtemp(path.join(process.cwd(), 'work', 'test_progress_cards_'));
  let clock = now; const calls = [];
  const invoke = async (method, body) => {calls.push({method, body}); return {result: {message_id: 1}};};
  const cards = createProgressCards({folder, invoke, now: () => clock});
  await cards.update({chatId: 'fixture', job, history});
  clock += 61000;
  await cards.update({chatId: 'fixture', job, history, periodic: true, mode: 'regular'});
  assert.equal(calls.length, 2); assert.equal(calls[1].method, 'editMessageText');
  assert.equal(calls[1].body.message_id, 1); assert.notEqual(calls[0].body.text, calls[1].body.text);
  await fs.rm(folder, {recursive: true, force: true});
});
