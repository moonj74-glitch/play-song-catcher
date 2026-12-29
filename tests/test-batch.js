'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { runJob } = require('../tools/song-catcher-batch.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-batch-fixture-'));
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const rate = 22050, duration = 9.5;
const frames = Math.round(duration * rate);
const voice = new Float32Array(frames), left = new Float32Array(frames), right = new Float32Array(frames);
const progression = [['C', [48, 52, 55]], ['Am', [45, 48, 52]], ['F', [41, 45, 48]], ['G', [43, 47, 50]]];
let passed = 0, failed = 0;
function check(condition, description) {
  console.log((condition ? 'PASS ' : 'FAIL ') + description);
  if (condition) passed++; else failed++;
}
function tone(target, midi, start, end, gain) {
  const hz = 440 * 2 ** ((midi - 69) / 12);
  for (let i = Math.round(start * rate); i < Math.round(end * rate); i++) {
    const t = i / rate, envelope = Math.max(0, Math.min(1, (t - start) / .02, (end - t) / .02));
    const p = 2 * Math.PI * hz * t;
    target[i] += gain * envelope * (Math.sin(p) + .15 * Math.sin(2 * p));
  }
}
for (const [i, [, [rootNote, third, fifth]]] of progression.entries()) {
  const start = 1.2 + i * 2, end = start + 2;
  tone(left, rootNote, start, end, .24);
  tone(left, fifth, start, end, .24);
  tone(right, third, start, end, .24);
  for (const [j, midi] of [third + 12, fifth + 12, third + 12, rootNote + 12].entries()) {
    tone(voice, midi, start + .05 + j * .5, start + .43 + j * .5, .17);
  }
}
function wav(channels) {
  const data = Buffer.alloc(44 + frames * channels.length * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(channels.length, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * channels.length * 2, 28);
  data.writeUInt16LE(channels.length * 2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < frames; i++) for (let ch = 0; ch < channels.length; ch++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[ch][i])) * 32767), 44 + (i * channels.length + ch) * 2);
  }
  return data;
}
const source = path.join(root, 'synthetic-stereo.wav'), monoSource = path.join(root, 'synthetic-melody.wav');
const stereo = wav([left.map((v, i) => v + voice[i]), right.map((v, i) => v + voice[i])]);
const mono = wav([voice]);
fs.writeFileSync(source, stereo); fs.writeFileSync(monoSource, mono);
const hash = digest(stereo), monoHash = digest(mono);
const job = { assetId: 'fixture-001', sourcePath: source, sourceSha256: hash, audioKind: 'mix', exportMidi: true,
  knownChordChartLocator: 'synthetic:independent-chart',
  segment: { startSec: 1, endSec: 9.4 },
  lyrics: { locator: 'synthetic:fixture-words', timing: 'verified', words: [
    { text: 'Clear', startSec: 1.7 }, { text: 'sky', startSec: 3.7 }, { text: 'soft', startSec: 5.7 }, { text: 'glow', startSec: 7.7 }
  ] }, facts: { bpm: { value: 120, source: 'synthetic fixture setup' }, key: {value: 'C', source: 'synthetic fixture setup'}, meter: { value: 4, source: 'synthetic fixture setup' } } };
const manifest = path.join(root, 'manifest.json'), output = path.join(root, 'output');
fs.writeFileSync(manifest, JSON.stringify({ schemaVersion: 1, jobs: [job] }));
const cli = path.resolve(__dirname, '../tools/song-catcher-batch.js');
const launch = (mode, dir) => spawnSync(process.execPath, [cli, manifest, mode, ...(dir ? [dir] : [])], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
(async () => {
  const dry = launch('--dry-run');
  check(dry.status === 0 && !fs.existsSync(output), 'Explicit dry run writes no output directory');
  const draft = JSON.parse(dry.stdout).results[0];
  check(draft.status === 'DRAFT' && draft.method === 'detected-backing-triad-candidates', 'Dry run identifies detected backing candidates as a draft');
  const heard = draft.chordCandidates.filter(c => c.chord !== 'N');
  check(heard.map(c => c.chord).join(' ') === progression.map(c => c[0]).join(' '), 'Independent synthetic progression: ' + heard.map(c => c.chord).join(' '));
  check(heard.slice(1).every((c, i) => Math.abs(c.startSec - (3.2 + i * 2)) <= .25), 'Chord onsets use original source time within 0.25 s');
  check(draft.lyrics.words.map(w => w.chord).join(' ') === 'C Am F G' && draft.chart.includes('[C]Clear [Am]sky [F]soft [G]glow'), 'Known word onsets receive the expected candidate chords');
  check(draft.source.sha256 === hash && draft.source.segmentSha256 === digest(stereo.subarray(44 + rate * 4, 44 + Math.round(9.4 * rate) * 4)), 'Source and exact selected PCM hashes are recorded');
  check(draft.bpm.value === 120 && draft.meter.value === 4 && draft.bpm.source === 'synthetic fixture setup', 'Supplied musical facts and provenance preserved');
  check(heard.every(c => c.confidence === null) && draft.reviewFlags.includes('CHORD_CONFIDENCE_UNCALIBRATED'), 'No unsupported chord confidence is invented');
  const written = launch('--write', output);
  const receipt = JSON.parse(written.stdout).results[0];
  check(written.status === 0 && receipt.status === 'WRITTEN_DRAFT', 'Writes a per-job draft JSON and chart');
  const saved = JSON.parse(fs.readFileSync(path.join(receipt.output, 'analysis.json'), 'utf8'));
  const savedChart = fs.readFileSync(path.join(receipt.output, 'chords.txt'), 'utf8');
  check(saved.chartSha256 === digest(savedChart) && savedChart === draft.chart, 'Written result matches dry-run chart deterministically');
  const midi = fs.readFileSync(path.join(receipt.output, 'melody.mid'));
  check(saved.midi.status === 'DRAFT' && saved.midi.sha256 === digest(midi) && midi.toString('ascii', 0, 4) === 'MThd' && saved.midi.timeOriginSourceSec === 1, 'Explicit facts permit a hash-verified draft MIDI with a documented segment origin');
  const { chart: dryChart, ...dryPayload } = draft;
  check(JSON.stringify(saved) === JSON.stringify(dryPayload), 'Written machine-readable result exactly matches the dry-run payload');
  check(saved.knownChordChartLocator === 'synthetic:independent-chart' && saved.reviewFlags.includes('KNOWN_CHART_REVIEW_TAKES_PRECEDENCE'), 'Known chart reference is preserved and takes precedence during review');
  const repeated = launch('--write', output);
  check(repeated.status === 0 && JSON.parse(repeated.stdout).results[0].status === 'SKIPPED_EXACT_COMPLETED', 'Second run skips the exact completed job');
  saved.melodyNotes = [];
  fs.writeFileSync(path.join(receipt.output, 'analysis.json'), JSON.stringify(saved));
  const changed = launch('--write', output);
  check(changed.status === 1 && JSON.parse(changed.stdout).results[0].status === 'FAILED', 'Edited machine-readable result is preserved and does not count as exact completed output');
  check(digest(fs.readFileSync(source)) === hash && digest(fs.readFileSync(monoSource)) === monoHash, 'Original synthetic audio bytes remain unchanged');
  const monophonic = await runJob({ ...job, assetId: 'mono', sourcePath: monoSource, sourceSha256: monoHash,
    audioKind: 'melody', lyrics: undefined }, null);
  check(monophonic.method === 'inferred-harmonization' && monophonic.reviewFlags.includes('HARMONY_SUGGESTED_NOT_HEARD'), 'Melody-only suggestions are explicitly distinguished from detected chords');
  check(monophonic.lyrics.status === 'NO_LYRICS' && monophonic.reviewFlags.includes('NO_LYRICS_PROVIDED'), 'Missing lyrics are explicitly labeled');
  const uncertain = await runJob({ ...job, assetId: 'uncertain', facts: {bpm: job.facts.bpm, meter: job.facts.meter}, lyrics: { locator: 'synthetic:untimed', timing: 'uncertain', text: 'A synthetic line.\nAnother line.' } }, null);
  check(uncertain.lyrics.status === 'UNALIGNED' && !uncertain.lyrics.words.length, 'Uncertain lyric timing yields a timestamped unaligned chart');
  check(uncertain.lyrics.providedText === 'A synthetic line.\nAnother line.' && uncertain.chart.includes('Provided lyric/transcript text'), 'Supplied untimed text is preserved exactly without invented word anchors');
  check(uncertain.midi.status === 'PENDING_EXPLICIT_FACTS_OR_MELODY', 'Missing explicit key withholds MIDI instead of guessing notation facts');
  const damaged = path.join(root, 'damaged.wav'); fs.writeFileSync(damaged, 'invalid');
  fs.writeFileSync(manifest, JSON.stringify({ schemaVersion: 1, jobs: [
    { ...job, assetId: 'bad-hash', sourceSha256: '0'.repeat(64) },
    { ...job, assetId: 'bad-decode', sourcePath: damaged, sourceSha256: digest(fs.readFileSync(damaged)) }
  ] }));
  const failure = launch('--dry-run');
  const errors = JSON.parse(failure.stdout).results;
  check(failure.status === 1 && errors[0].status === 'FAILED' && /SHA-256/.test(errors[0].error), 'Wrong source fingerprint fails explicitly');
  check(errors[1].status === 'FAILED' && /WAV/.test(errors[1].error), 'Damaged decode fails explicitly while the batch continues');
  console.log(passed + ' checks passed; ' + failed + ' failed.');
  console.log(failed ? 'SOME TESTS FAILED' : 'ALL PASSED');
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('sc-batch-fixture-')) fs.rmSync(root, { recursive: true, force: true });
});

