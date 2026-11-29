// Generates noisy, fast WhatsApp-style voice notes for the audio evaluation (macOS).
// Text-to-speech with Indian voices (Rishi, en-IN; Lekha, hi-IN), sped up, mixed with
// background noise at several levels, encoded as OGG/Opus mono 16 kHz like WhatsApp.
// Usage: node eval/make-audio.mjs [count]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataset } from './dataset.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'audio');
fs.mkdirSync(OUT, { recursive: true });
const count = Number(process.argv[2]) || 60;

const all = dataset();
const hasKannadaScript = (t) => /[ಀ-೿]/.test(t);
const chosen = [
  ...all.filter((c) => c.id.startsWith('hw-') && !hasKannadaScript(c.text)), // no Kannada TTS voice on macOS
  ...all.filter((c) => c.id.startsWith('gen-')),
].slice(0, count);

// Noise conditions rotate across files: quiet room, kitchen/TV, busy street.
const CONDITIONS = [
  { name: 'quiet', snrDb: 25, color: 'pink', speed: 1.1 },
  { name: 'home', snrDb: 12, color: 'pink', speed: 1.2 },
  { name: 'street', snrDb: 6, color: 'brown', speed: 1.25 },
];

const manifest = { settings: { format: 'OGG/Opus 16 kHz mono (WhatsApp voice note format)', conditions: CONDITIONS, voices: { latin: 'Rishi (en-IN)', devanagari: 'Lekha (hi-IN)' } }, files: [] };
chosen.forEach((c, i) => {
  const cond = CONDITIONS[i % CONDITIONS.length];
  const voice = /[ऀ-ॿ]/.test(c.text) ? 'Lekha' : 'Rishi';
  const aiff = path.join(OUT, `${c.id}.aiff`);
  const wav = path.join(OUT, `${c.id}.speech.wav`);
  const file = `${c.id}.ogg`;
  execFileSync('say', ['-v', voice, '-r', '185', '-o', aiff, c.text]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ac', '1', '-ar', '16000', '-af', `atempo=${cond.speed},loudnorm=I=-20:TP=-2`, wav]);
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString().trim());
  // Noise level relative to speech at roughly -20 LUFS: amplitude scales with 10^(-snr/20).
  const amp = (0.1 * 10 ** (-(cond.snrDb - 10) / 20)).toFixed(4);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav,
    '-f', 'lavfi', '-i', `anoisesrc=color=${cond.color}:amplitude=${amp}:sample_rate=16000:duration=${(dur + 0.6).toFixed(2)}`,
    '-filter_complex', '[0:a]adelay=300|300,apad=pad_dur=0.3[s];[s][1:a]amix=inputs=2:duration=shortest:normalize=0[m]',
    '-map', '[m]', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', path.join(OUT, file)]);
  fs.rmSync(aiff); fs.rmSync(wav);
  manifest.files.push({ id: c.id, file, mimeType: 'audio/ogg', voice, noise: cond.name, snrDb: cond.snrDb, speed: cond.speed, seconds: Math.round(dur * 10) / 10 });
  process.stdout.write(`\r${i + 1}/${chosen.length}`);
});
process.stdout.write('\n');
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Wrote ${manifest.files.length} voice notes to eval/audio/`);
