import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildDiagnostics, diagnosticsDownload, writeDiagnosticsResponse} from '../local_video_pipeline/diagnostics_export.mjs';
const now = Date.parse('2026-12-06T00:00:00Z');
const secrets = ['sk-seeded-token-ONLY', 'password=seeded-password', 'Bearer seeded-access-secret',
  'user.seeded@example.com', '-1001234567890', 'raw prompt seeded private instructions',
  'C:\\Users\\PrivatePerson\\Videos\\secret.mp4', '/home/privateperson/secret.mp4',
  '\\\\private-server\\personal\\secret.mp4', 'https://video.example/private?token=seeded',
  'https://source.example/private', 'data:video/mp4;base64,SECRETMEDIA'];
const poison = Object.fromEntries(['token', 'password', 'authorization', 'email', 'chatId', 'requestText',
  'preview', 'path', 'personalPath', 'videoUrl', 'sourceLink', 'media'].map((key, i) => [key, secrets[i]]));
const rawText = secrets.join(' ');
const job = {...poison, id: rawText, status: 'running', stage: 'Rendering', sourceDuration: 120, startedAt: 'invalid',
  error: rawText, detail: rawText, qualityReport: {pass: true, ...poison}, events: [{type: rawText, detail: rawText}]};
const input = {...poison, state: {...poison, worker: {online: true, ...poison}, activeJob: job, jobs: [job],
  controls: [{...poison, id: rawText, action: rawText, status: 'failed', error: rawText}]},
  queue: [{...poison, id: rawText, status: 'queued', error: rawText}], diskFreeBytes: 1024};

test('seeded credentials, PII, prompts, paths, links and media never enter serialized JSON', () => {
  const file = diagnosticsDownload(input, {now});
  for (const secret of secrets) assert(!file.body.includes(secret), secret);
  const report = JSON.parse(file.body);
  assert.equal(report.jobs[0].reference, 0); assert.equal(report.jobs[0].hasError, true);
  assert.equal(report.worker.online, true); assert.equal(report.jobs[0].stage, 'Rendering');
  assert.deepEqual(Object.keys(report.jobs[0]).sort(), ['reference', 'status', 'stage', 'sourceDurationSeconds', 'hasError', 'errorCategory', 'qualityPassed', 'progress'].sort());
});
test('every allowlisted input position rejects arbitrary strings and nested secret objects', () => {
  for (const secret of [...secrets, poison]) {
    const j = {id: secret, stage: secret, status: secret, sourceDuration: secret, startedAt: secret,
      stageStartedAt: secret, qualityReport: {pass: secret}, error: secret};
    const data = {state: {worker: {online: secret}, activeJob: j, jobs: [j], controls: [j]}, queue: [j], diskFreeBytes: secret};
    const serialized = diagnosticsDownload(data, {now}).body;
    for (const s of secrets) assert(!serialized.includes(s));
    const r = JSON.parse(serialized);
    assert.equal(r.activeJob.stage, 'unknown'); assert.equal(r.activeJob.sourceDurationSeconds, null);
    assert.equal(r.worker.online, null); assert.equal(r.diskFreeBytes, null);
  }
});
test('download response has a fixed JSON filename, no caching and no path or media reads', () => {
  let headers, body;
  const response = {writeHead(status, h) {assert.equal(status, 200); headers = h;}, end(b) {body = b;}};
  writeDiagnosticsResponse(response, input, {now});
  assert.match(headers['content-disposition'], /attachment; filename="dr-groot-diagnostics.json"/);
  assert.equal(headers['cache-control'], 'no-store'); assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.match(headers['content-type'], /application\/json/); assert.equal(JSON.parse(body).schemaVersion, 1);
});
test('unknown fields and circular media references are ignored without serialization', () => {
  const circular = {}; circular.media = circular;
  assert.doesNotThrow(() => diagnosticsDownload({...input, media: circular}, {now}));
  assert.deepEqual(input.state.activeJob, job); // source objects are not rewritten
  assert.equal(buildDiagnostics({}, {now}).activeJob, null);
});
test('bounded summaries reject numeric strings, nonfinite numbers and oversized durations', () => {
  for (const diskFreeBytes of ['1234', NaN, Infinity, -1]) assert.equal(buildDiagnostics({diskFreeBytes}, {now}).diskFreeBytes, null);
  const report = buildDiagnostics({state: {jobs: Array(105).fill({...job, sourceDuration: 1e12})}}, {now});
  assert.equal(report.jobs.length, 100); assert.equal(report.truncated.jobs, true);
  assert.equal(report.jobs[0].sourceDurationSeconds, null);
});
test('partial and malformed saved records fail closed without including source text', () => {
  const r = buildDiagnostics({state: {jobs: [null, 1, {stageHistory: 'secret', events: [null]}], controls: [null]}, queue: [null]}, {now});
  assert.equal(r.jobs.length, 1); assert.equal(r.jobs[0].status, 'unknown');
  assert.equal(r.jobs[0].progress.remainingSeconds, null);
  assert.deepEqual(buildDiagnostics({state: null}, {now}).jobs, []);
});
