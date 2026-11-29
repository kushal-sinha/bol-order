// Runs the evaluation and writes eval/results/<mode>.json and eval/results/latest.json.
//
//   node eval/run.mjs                         rules only, in-process (no network)
//   node eval/run.mjs --url=https://... --gemini   Gemini on the live server, text transcripts
//   node eval/run.mjs --url=https://... --audio    Gemini on the live server, noisy audio voice notes (macOS voices)
//   node eval/run.mjs --url=https://... --audio --voices=google   same cases, Google Cloud natural voices (eval/make-audio-gcp.mjs)
//                                                   (generate them first: node eval/make-audio.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataset } from './dataset.mjs';
import { scoreCase, summarize } from './score.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}`))?.split('=')[1] ?? (process.argv.includes(`--${name}`) ? true : undefined);
const url = arg('url');
const voices = arg('voices') === 'google' ? 'google' : 'mac';
const mode = arg('audio') ? (voices === 'google' ? 'gemini-audio-google' : 'gemini-audio') : arg('gemini') ? 'gemini-text' : 'rules';
const limit = Number(arg('limit')) || Infinity;

async function post(p, body) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(url.replace(/\/$/, '') + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || res.status);
    return json;
  }
  throw lastErr || new Error('server kept failing');
}

let predict;
let cases = dataset();
let meta = { mode, at: new Date().toISOString() };

if (mode === 'rules') {
  process.env.GEMINI_VERTEX = 'false';
  const { createApp } = await import('../server/index.js');
  const { evalRun, search } = await createApp({ dataDir: '', opensearchUrl: '', gemini: { enabled: false } });
  search.stop();
  predict = (c) => evalRun({ text: c.text, useAi: false });
  meta.engine = 'Built-in Hinglish parser (no AI)';
} else if (mode === 'gemini-text') {
  if (!url) throw new Error('--url is required');
  predict = (c) => post('/api/eval/text', { text: c.text, useGemini: true });
  meta.engine = 'Gemini on Vertex AI (text transcripts)';
} else {
  if (!url) throw new Error('--url is required');
  var audioDir = voices === 'google' ? 'audio-gcp' : 'audio';
  const manifest = JSON.parse(fs.readFileSync(path.join(DIR, audioDir, 'manifest.json'), 'utf8'));
  const byId = new Map(cases.map((c) => [c.id, c]));
  cases = manifest.files.map((f) => ({ ...byId.get(f.id), audioFile: f.file, mimeType: f.mimeType, noise: f.noise, speed: f.speed, voice: f.voice, kind: `${byId.get(f.id).kind}` }));
  predict = async (c) => post('/api/eval/voice-note', { audio: fs.readFileSync(path.join(DIR, audioDir, c.audioFile)).toString('base64'), mimeType: c.mimeType });
  meta.engine = `Gemini on Vertex AI (noisy audio voice notes, OGG/Opus like WhatsApp; ${voices === 'google' ? 'Google Cloud natural Indian voices' : 'macOS voices'})`;
  meta.audio = manifest.settings;
}

cases = cases.slice(0, limit);
const results = [];
let ms = 0;
const concurrency = mode === 'rules' ? 1 : 4;
for (let i = 0; i < cases.length; i += concurrency) {
  const batch = cases.slice(i, i + concurrency);
  const preds = await Promise.all(batch.map(async (c) => {
    try { return await predict(c); } catch (e) { return { lines: [], error: String(e.message || e) }; }
  }));
  batch.forEach((c, j) => {
    ms += preds[j].ms || 0;
    results.push({ ...scoreCase(c, preds[j]), error: preds[j].error, model: preds[j].model, parsedBy: preds[j].parsedBy });
  });
  process.stdout.write(`\r${results.length}/${cases.length}`);
}
process.stdout.write('\n');

if (mode !== 'rules') for (const r of results) if (!String(r.parsedBy || '').startsWith('gemini')) console.error(`  not Gemini: ${r.id} ${r.error || r.parsedBy || ''}`);
const byGemini = results.filter((r) => String(r.parsedBy || '').startsWith('gemini')).length;
const summary = summarize(results, { ...meta, model: results.find((r) => r.model)?.model || null, avgLatencyMs: mode === 'rules' ? null : Math.round(ms / results.length), errors: results.filter((r) => r.error).length, understoodByGemini: mode === 'rules' ? 0 : byGemini });
// Never report a fallback run as a Gemini result.
if (mode !== 'rules' && byGemini < results.length * 0.95) {
  console.error(`\nNOT A VALID GEMINI RUN: Gemini understood only ${byGemini}/${results.length} cases (the rest fell back to the parser). Nothing was saved.`);
  process.exit(2);
}
const outDir = path.join(DIR, 'results');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `${mode}.json`), JSON.stringify({ summary, results }, null, 2));

// latest.json combines whatever modes have been run.
const combined = {};
for (const m of ['rules', 'gemini-text', 'gemini-audio', 'gemini-audio-google']) {
  const f = path.join(outDir, `${m}.json`);
  if (fs.existsSync(f)) combined[m] = JSON.parse(fs.readFileSync(f, 'utf8')).summary;
}
fs.writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(combined, null, 2));

const s = summary;
console.log(`${s.engine}\n  cases ${s.cases}, items ${s.goldItems}\n  AUTO-MATCH ${s.autoMatchRate}% (target 90%) ${s.meetsTarget ? 'PASS' : 'BELOW TARGET'}\n  asked ${s.outcomes.asked}, wrong qty ${s.outcomes.wrongQty}, missed ${s.outcomes.missed}, extra ${s.outcomes.extra}\n  silent errors ${s.silentErrors} (${s.silentErrorRate}% of added lines)${s.errors ? `\n  request errors ${s.errors}` : ''}`);
