// tools/listen.js: one sound file in, playable files out. Synthetic sound only.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const SC = require('../song-catcher/detect.js');
const tool = path.join(__dirname, '..', 'tools', 'listen.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
if (spawnSync(process.env.FFMPEG || 'ffmpeg', ['-version']).error) { console.log('PASS  Left out: ffmpeg is not installed here'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "Song Catcher's test "));
const at = (n) => path.join(dir, n), run = (...a) => { const r = spawnSync(process.execPath, [tool, ...a], { encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const SR = 44100, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function tones(notes, len, amp) {
  const x = new Float32Array(Math.round(len * SR));
  for (const [m, a, b] of notes) for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) {
    const t = i / SR, env = Math.min(1, (t - a) / 0.02, (b - t) / 0.02), ph = 2 * Math.PI * hz(m) * t;
    x[i] += amp * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
  }
  return x;
}
function wav(file, L, R) {
  const b = Buffer.alloc(44 + L.length * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + L.length * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(L.length * 4, 40);
  for (let i = 0; i < L.length; i++) { b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4); }
  fs.writeFileSync(file, b);
}
const melody = [60, 62, 64, 65, 67, 64, 60], want = melody.map(SC.midiName).join(' ');
const voice = tones(melody.map((m, i) => [m, 0.1 + i * 0.5, 0.55 + i * 0.5]), 4, 0.2);
wav(at('voice alone.wav'), voice, voice);
const left = tones([[45, 0, 2], [52, 0, 2], [41, 2, 4], [48, 2, 4]], 4, 0.25), right = tones([[49, 0, 2], [56, 0, 2], [56, 2, 4], [63, 2, 4]], 4, 0.25);
wav(at('song.wav'), voice.map((v, i) => v + left[i]), voice.map((v, i) => v + right[i]));
const read = (d, f) => fs.readFileSync(path.join(at(d), f)), notes = (d) => JSON.parse(read(d, 'notes.json')).notes.map((n) => n.note).join(' ');

const before = fs.readFileSync(at('voice alone.wav'));
let r = run(at('voice alone.wav'), at('out 1'), '--tempo', '120', '--key', 'C', '--json');
ok(r.code === 0 && notes('out 1') === want, `A voice alone: every note is found (${r.code === 0 ? notes('out 1') : r.err})`);
const said = r.code === 0 ? JSON.parse(r.out) : {};
ok(said.tempo && said.tempo.from === 'given' && said.tempo.bpm === 120 && said.key.from === 'given' && said.notes === 7, 'A given tempo and key are used and called given');
ok(read('out 1', 'melody.mid').subarray(0, 4).toString() === 'MThd', 'The MIDI file is a MIDI file');
const xml = read('out 1', 'sheet music.musicxml').toString();
ok(xml.startsWith('<?xml') && xml.includes('not corrected yet') && (xml.match(/<pitch>/g) || []).length >= 7, 'The sheet music has the notes and says nobody corrected them');
ok(/e\|/.test(read('out 1', 'tab.txt')) && /suggests them/.test(read('out 1', 'chords.txt')), 'There is a tab, and suggested chords are called suggested');
ok(before.equals(fs.readFileSync(at('voice alone.wav'))), 'The sound file is only read');
r = run(at('voice alone.wav'), at('out 1'));
ok(r.code === 2 && /already exists/.test(r.err) && fs.readdirSync(at('out 1')).length === 6, 'A folder that exists is never written over');
r = run(at('song.wav'), at('out 2'), '--band');
ok(r.code === 0 && notes('out 2') === want, `A finished song: the voice in the middle is found (${r.code === 0 ? notes('out 2') : r.err})`);
ok(/Chords heard/.test(read('out 2', 'chords.txt')) && JSON.parse(read('out 2', 'notes.json')).chords.length >= 2, 'The chords are heard from the band, with their times');
r = run(at('voice alone.wav'), at('out 3'), '--band');
ok(r.code === 0 && /could not be told from the band/.test(r.out) && /could not be told/.test(read('out 3', 'READ ME FIRST.txt')), 'A song that is the same on both sides says the voice could not be told apart');
ok(/guess/.test(read('out 3', 'READ ME FIRST.txt')), 'A tempo nobody gave is called a guess');
wav(at('silent.wav'), new Float32Array(SR), new Float32Array(SR)); fs.writeFileSync(at('words.wav'), 'not a sound');
for (const [args, word, what] of [[[at('none.wav'), at('x')], /No file here/, 'a missing file'], [[at('silent.wav'), at('x')], /silent/, 'silence'], [[at('words.wav'), at('x')], /No sound could be read/, 'a file that is not sound'],
  [[at('song.wav'), at('x'), '--tempo', 'fast'], /30 to 260/, 'a bad tempo'], [[at('song.wav'), at('x'), '--key', 'H'], /not a key/, 'a bad key'], [[at('song.wav'), at('x'), '--loud'], /Unknown option/, 'an unknown option'], [[at('song.wav')], /Usage/, 'a missing folder name']]) {
  r = run(...args); ok(r.code === 2 && word.test(r.err) && !fs.existsSync(at('x')), `Refused in plain words, with nothing written: ${what}`);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
