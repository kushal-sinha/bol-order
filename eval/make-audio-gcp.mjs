// Same 60 voice-note cases as eval/make-audio.mjs, but spoken by Google Cloud Text-to-Speech
// natural Indian voices (Chirp 3 HD) instead of the macOS voices, which mispronounce Hindi and
// Kannada words. The same speed-up, background noise and OGG/Opus encoding are applied on top.
//
//   gcloud services enable texttospeech.googleapis.com
//   node eval/make-audio-gcp.mjs            (uses your gcloud login and current project)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataset } from './dataset.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'audio-gcp');
fs.mkdirSync(OUT, { recursive: true });

const project = execFileSync('gcloud', ['config', 'get-value', 'project']).toString().trim();
const token = execFileSync('gcloud', ['auth', 'print-access-token']).toString().trim();

// Exactly the cases used for the macOS-voice set, so the two results compare like for like.
const ids = JSON.parse(fs.readFileSync(path.join(DIR, 'audio', 'manifest.json'), 'utf8')).files.map((f) => f.id);
const byId = new Map(dataset().map((c) => [c.id, c]));
const chosen = ids.map((id) => byId.get(id));

const CONDITIONS = [
  { name: 'quiet', snrDb: 25, color: 'pink', speed: 1.1 },
  { name: 'home', snrDb: 12, color: 'pink', speed: 1.2 },
  { name: 'street', snrDb: 6, color: 'brown', speed: 1.25 },
];
// Two men and two women per language, rotated across files.
const VOICES = {
  'en-IN': ['en-IN-Chirp3-HD-Charon', 'en-IN-Chirp3-HD-Kore', 'en-IN-Chirp3-HD-Puck', 'en-IN-Chirp3-HD-Aoede'],
  'hi-IN': ['hi-IN-Chirp3-HD-Charon', 'hi-IN-Chirp3-HD-Kore', 'hi-IN-Chirp3-HD-Puck', 'hi-IN-Chirp3-HD-Aoede'],
};

async function speak(text, voice, languageCode) {
  const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'content-type': 'application/json' },
    body: JSON.stringify({ input: { text }, voice: { languageCode, name: voice }, audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24000 } }),
  });
  if (!res.ok) throw new Error(`Text-to-Speech ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return Buffer.from((await res.json()).audioContent, 'base64');
}

const manifest = { settings: { format: 'OGG/Opus 16 kHz mono (WhatsApp voice note format)', conditions: CONDITIONS, voices: 'Google Cloud Text-to-Speech, Chirp 3 HD (en-IN for Latin-script Hinglish, hi-IN for Devanagari)' }, files: [] };
for (const [i, c] of chosen.entries()) {
  const cond = CONDITIONS[i % CONDITIONS.length];
  const lang = /[ऀ-ॿ]/.test(c.text) ? 'hi-IN' : 'en-IN';
  const voice = VOICES[lang][i % 4];
  const raw = path.join(OUT, `${c.id}.raw.wav`);
  const wav = path.join(OUT, `${c.id}.speech.wav`);
  const file = `${c.id}.ogg`;
  fs.writeFileSync(raw, await speak(c.text, voice, lang));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '16000', '-af', `atempo=${cond.speed},loudnorm=I=-20:TP=-2`, wav]);
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString().trim());
  const amp = (0.1 * 10 ** (-(cond.snrDb - 10) / 20)).toFixed(4);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav,
    '-f', 'lavfi', '-i', `anoisesrc=color=${cond.color}:amplitude=${amp}:sample_rate=16000:duration=${(dur + 0.6).toFixed(2)}`,
    '-filter_complex', '[0:a]adelay=300|300,apad=pad_dur=0.3[s];[s][1:a]amix=inputs=2:duration=shortest:normalize=0[m]',
    '-map', '[m]', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', path.join(OUT, file)]);
  fs.rmSync(raw); fs.rmSync(wav);
  manifest.files.push({ id: c.id, file, mimeType: 'audio/ogg', voice, noise: cond.name, snrDb: cond.snrDb, speed: cond.speed, seconds: Math.round(dur * 10) / 10 });
  process.stdout.write(`\r${i + 1}/${chosen.length}`);
}
process.stdout.write('\n');
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Wrote ${manifest.files.length} voice notes to eval/audio-gcp/`);
