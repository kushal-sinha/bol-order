// Simulates a phone call the way Exotel or Twilio streams it, using real noisy voice clips,
// and saves what the caller would hear to a WAV file.
//   node scripts/phone-sim.mjs http://localhost:3000 exotel
//   node scripts/phone-sim.mjs https://<cloud-run-url> twilio
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { muLawEncode, muLawDecode } from '../server/ai/phone.js';

const BASE = process.argv[2] || 'http://localhost:3000';
const PROVIDER = process.argv[3] || 'exotel';
const OUT = process.argv[4] || 'phone-call.wav';
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'eval', 'audio-gcp');
const pcm8k = (file) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(DIR, file), '-ac', '1', '-ar', '8000', '-f', 's16le', '-']); return new Int16Array(b.buffer, b.byteOffset, b.length / 2); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

await fetch(`${BASE}/api/reset`, { method: 'POST' });
const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/phone/${PROVIDER}`);
const heardBack = [];
let gotAudioAt = [];
let clears = 0;
let speechEndedAt = 0;
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.event === 'media') {
    const b = Buffer.from(m.media.payload, 'base64');
    heardBack.push(PROVIDER === 'twilio' ? muLawDecode(b) : new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
    if (speechEndedAt) { gotAudioAt.push(Date.now() - speechEndedAt); speechEndedAt = 0; }
  }
  if (m.event === 'clear') clears += 1;
});
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
const sid = 'SIM' + Date.now();
ws.send(JSON.stringify({ event: 'connected' }));
ws.send(JSON.stringify(PROVIDER === 'twilio'
  ? { event: 'start', streamSid: sid, start: { streamSid: sid, callSid: 'CA-sim', customParameters: { from: '+910000000000' } } }
  : { event: 'start', stream_sid: sid, start: { stream_sid: sid, call_sid: 'sim', from: '+910000000000', to: '+910000000001' } }));

/** Streams 8 kHz audio in 20 ms frames, in real time, like a phone line. */
async function stream(pcm) {
  for (let i = 0; i < pcm.length; i += 160) {
    const frame = pcm.subarray(i, i + 160);
    const payload = PROVIDER === 'twilio' ? muLawEncode(frame).toString('base64') : Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString('base64');
    ws.send(JSON.stringify(PROVIDER === 'twilio' ? { event: 'media', streamSid: sid, media: { payload } } : { event: 'media', stream_sid: sid, media: { payload } }));
    await sleep(20);
  }
}
const silence = (s) => new Int16Array(8000 * s);

// The shop should greet the caller first.
await stream(silence(4));
check('shop answers the call with a greeting', heardBack.length > 0, `${heardBack.length} audio chunks`);

// Customer orders over a noisy street line.
const before = heardBack.length;
await stream(pcm8k('hw-07.ogg')); // "do kilo aloo, ek kilo tamatar, aadha kilo pyaaz, ek packet namak"
speechEndedAt = Date.now();
await stream(silence(7));
check('caller hears a spoken reply', heardBack.length > before, `${heardBack.length - before} chunks`);
if (gotAudioAt.length) console.log(`      reply started ${(gotAudioAt[0] / 1000).toFixed(2)} s after the caller stopped`);

const state = await (await fetch(`${BASE}/api/state`)).json();
const order = state.orders[0];
check('order is built from the shop catalogue', order?.lines?.some((l) => /Potato|Tomato|Onion|Salt/.test(l.name)), order?.lines?.map((l) => l.name).join(', '));
check('order is marked as a phone order with the caller', order?.channel === 'phone' && order?.customer?.phone === '+910000000000', `${order?.channel} · ${order?.customer?.area}`);
check('bill waits for the shopkeeper', order?.status === 'draft');

ws.send(JSON.stringify(PROVIDER === 'twilio' ? { event: 'stop', streamSid: sid } : { event: 'stop', stream_sid: sid }));
ws.close();

// Save what the caller heard, so a person can listen to it.
const all = Int16Array.from(heardBack.flatMap((a) => Array.from(a)));
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + all.byteLength, 4); header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(8000, 24);
header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(all.byteLength, 40);
fs.writeFileSync(OUT, Buffer.concat([header, Buffer.from(all.buffer)]));
console.log(`      saved what the caller heard: ${OUT} (${(all.length / 8000).toFixed(1)} s)`);

await fetch(`${BASE}/api/reset`, { method: 'POST' });
const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} phone check(s) failed` : '\nAll phone checks passed');
process.exit(failed ? 1 : 0);
