// End-to-end test of Live talk mode: streams real noisy voice notes into /api/live at
// real-time speed (like a microphone), and checks that Gemini Live hears the order, calls
// the order tools, speaks a reply, and can be interrupted.
//
//   node scripts/live-test.mjs http://localhost:3000
//   node scripts/live-test.mjs https://<your-cloud-run-url>
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const BASE = process.argv[2] || 'http://localhost:3000';
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'eval', 'audio-gcp');
const pcm = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(DIR, file), '-ac', '1', '-ar', '16000', '-f', 's16le', '-']);
const silence = (sec) => Buffer.alloc(Math.round(sec * 16000) * 2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

await fetch(`${BASE}/api/reset`, { method: 'POST' });
const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/live`);
const ev = { heard: '', said: '', tools: [], audioChunks: 0, interrupted: 0, firstAudioAt: [], turns: 0, errors: [] };
let speechEndedAt = 0;
let waitingFirstAudio = false;
let ready;
const readyP = new Promise((r) => { ready = r; });

ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.type === 'ready') { console.log(`      connected: ${m.model} (${m.location})`); ready(); }
  if (m.type === 'heard') ev.heard += m.text;
  if (m.type === 'said') ev.said += m.text;
  if (m.type === 'tool') { ev.tools.push(m.name); console.log(`      tool: ${m.name} ${JSON.stringify(m.args).slice(0, 140)} (${m.ms} ms)`); }
  if (m.type === 'audio') {
    ev.audioChunks += 1;
    if (waitingFirstAudio && speechEndedAt) { ev.firstAudioAt.push(Date.now() - speechEndedAt); waitingFirstAudio = false; }
  }
  if (m.type === 'interrupted') { ev.interrupted += 1; console.log('      interrupted'); }
  if (m.type === 'turnComplete') ev.turns += 1;
  if (m.type === 'error') { ev.errors.push(m.message); console.log(`      error: ${m.message}`); }
});
ws.on('error', (e) => { ev.errors.push(e.message); ready(); });

/** Streams PCM like a microphone: 40 ms chunks in real time. */
async function stream(buf) {
  const chunk = 16000 * 2 * 0.04;
  for (let i = 0; i < buf.length; i += chunk) {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'audio', data: buf.subarray(i, i + chunk).toString('base64') }));
    await sleep(40);
  }
}
async function say(file) {
  await stream(pcm(file));
  speechEndedAt = Date.now();
  waitingFirstAudio = true;
}
const waitFor = async (fn, ms) => { const t = Date.now(); while (!fn() && Date.now() - t < ms) await sleep(100); return fn(); };

await Promise.race([readyP, sleep(15000)]);
check('Gemini Live session opens', ws.readyState === WebSocket.OPEN && !ev.errors.length, ev.errors[0]);

// Turn 1: a noisy street voice note (6 dB SNR, 1.25x speed): "do kilo aloo, ek kilo tamatar, aadha kilo pyaaz, ek packet namak"
await say('hw-07.ogg');
await stream(silence(1.2)); // the customer stops talking; streaming silence like an open mic
await waitFor(() => ev.turns >= 1 && ev.tools.includes('update_order'), 25000);
await waitFor(() => ev.audioChunks > 0 && ev.turns >= 1, 20000);
await sleep(1500);
console.log(`      heard: "${ev.heard.trim()}"\n      said:  "${ev.said.trim()}"`);
check('noisy Hinglish order is heard', /aloo|aalu|alu|potato|tamatar|tomato|आलू|टमाटर/i.test(ev.heard), ev.heard.trim().slice(0, 80));
check('agent calls the order tool (grounded in the catalogue)', ev.tools.includes('update_order'));
const state1 = await (await fetch(`${BASE}/api/state`)).json();
const order = state1.orders[0];
check('order lines come from the shop catalogue', order?.lines?.some((l) => /Potato|Tomato|Onion|Salt/.test(l.name)), order?.lines?.map((l) => l.name).join(', '));
check('agent replies with voice', ev.audioChunks > 0, `${ev.audioChunks} audio chunks`);
check('response latency is measured', ev.firstAudioAt.length > 0, ev.firstAudioAt.length ? `${(ev.firstAudioAt[0] / 1000).toFixed(2)} s from end of speech to first reply audio` : 'no reply');

// Turn 2: interrupt the agent mid-reply with another order.
const turnsBefore = ev.turns;
const interruptsBefore = ev.interrupted;
await say('hw-03.ogg'); // "bhaiya do kilo chawal aur ek darjan ande bhej do"
await stream(silence(0.4));
// Start talking again while the agent is answering (barge-in).
await waitFor(() => ev.audioChunks > 0 && !waitingFirstAudio, 15000);
await sleep(600);
await say('hw-10.ogg');
await stream(silence(1.2));
await waitFor(() => ev.turns > turnsBefore + 1, 25000);
check('customer can interrupt the agent mid-reply', ev.interrupted > interruptsBefore, `${ev.interrupted - interruptsBefore} interruption(s)`);

// Turn 3: finish ("bas itna hi") as text, as the app's "Done" button does.
ws.send(JSON.stringify({ type: 'text', text: 'Bas itna hi, order bhej do.' }));
await waitFor(() => ev.tools.includes('finish_order'), 20000);
check('agent hands the order to the shopkeeper for approval', ev.tools.includes('finish_order'));
const state2 = await (await fetch(`${BASE}/api/state`)).json();
check('bill is NOT sent without the owner (human in the loop)', state2.orders[0]?.status === 'draft', state2.orders[0]?.status);
console.log(`      agent said overall: "${ev.said.trim().slice(0, 300)}"`);
if (ev.firstAudioAt.length) console.log(`      reply latency per turn: ${ev.firstAudioAt.map((ms) => `${(ms / 1000).toFixed(2)} s`).join(', ')}`);

ws.close();
await fetch(`${BASE}/api/reset`, { method: 'POST' });
const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} live check(s) failed` : '\nAll live checks passed');
process.exit(failed ? 1 : 0);
