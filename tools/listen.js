'use strict';
/* One sound file in, everything Song Catcher hears out, without a browser.
     node tools/listen.js SOUND NEW_FOLDER [--band] [--tempo 96] [--key "G major"] [--ornaments] [--json]
   The same engine as the app (detect.js, songs.js). A first draft for a person to correct; nothing is sent anywhere. */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const SC = require('../song-catcher/detect.js'), SongLib = require('../song-catcher/songs.js');
const { version } = require('../package.json');
const HELP = `Usage: node tools/listen.js SOUND NEW_FOLDER [options]
  SOUND        any sound or video file ffmpeg can read, up to 30 minutes. It is only read.
  NEW_FOLDER   made by this command; it must not exist yet
  --band       the sound is a finished song, not a voice alone: notes from the voice in the middle, chords from the rest
  --tempo N    the known tempo (30 to 260). Without it the tempo is a guess
  --key NAME   the known key, like "G major" or "Em". Without it the key is a guess
  --ornaments  also keep very fast runs
  --json       print the result as one line of JSON
Needs Node 18 or newer and ffmpeg (on the path, or named in FFMPEG).
Writes: melody.mid, tab.txt, chords.txt, sheet music.musicxml, notes.json, READ ME FIRST.txt`;
class Problem extends Error {}

function decode(file) {
  const run = (args) => spawnSync(process.env.FFMPEG || 'ffmpeg', args, { maxBuffer: 1.5e9, windowsHide: true });
  const rate = 44100, r = run(['-v', 'error', '-i', file, '-map', '0:a:0', '-t', '1801', '-ac', '2', '-ar', String(rate), '-f', 'f32le', 'pipe:1']);
  if (r.error) throw new Problem(r.error.code === 'ENOENT' ? 'ffmpeg was not found. Install it, or put its full path in FFMPEG.' : `Reading the sound failed: ${r.error.message}`);
  if (r.status !== 0 || !r.stdout.length) throw new Problem(`No sound could be read from ${path.basename(file)}: ${r.stderr.toString().trim().split('\n').pop()}`);
  const n = Math.floor(r.stdout.length / 8), view = new DataView(r.stdout.buffer, r.stdout.byteOffset, n * 8);
  const L = new Float32Array(n), R = new Float32Array(n);
  let apart = 0, loud = 0;
  for (let i = 0; i < n; i++) { const a = view.getFloat32(i * 8, true), b = view.getFloat32(i * 8 + 4, true); L[i] = a; R[i] = b; apart = Math.max(apart, Math.abs(a - b)); loud = Math.max(loud, Math.abs(a), Math.abs(b)); }
  if (n / rate > 1800) throw new Problem('The sound is longer than 30 minutes.');
  if (!(loud > 1e-4)) throw new Problem('The sound is silent or damaged.');
  return { L, R, rate, seconds: n / rate, stereo: apart > 1e-3 };
}
const clock = (t) => { const d = Math.round(t * 10); return `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, '0')}.${d % 10}`; };

async function listen(file, folder, o = {}) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Problem(`No file here: ${file}`);
  if (fs.existsSync(folder)) throw new Problem(`This folder already exists, and nothing is written over: ${folder}`);
  if (o.tempo != null && !(o.tempo >= 30 && o.tempo <= 260)) throw new Problem('--tempo is a number from 30 to 260.');
  if (o.key != null && !SongLib.parseKey(o.key)) throw new Problem(`"${o.key}" is not a key I know. Examples: "G major", "Em", "Bb".`);
  const s = decode(file), mix = SC.mixToMono([s.L, s.R]), warnings = [];
  const split = o.band && s.stereo;
  if (o.band && !s.stereo) warnings.push('Both sides of this file are the same, so the voice could not be told from the band. The notes are from everything together and may be wrong.');
  const heard = await SC.analyze(split ? await SC.centreFocus(s.L, s.R, { sr: s.rate }) : mix, s.rate, { ornaments: !!o.ornaments });
  const notes = heard.notes, midis = notes.map((n) => n.midi);
  if (!notes.length) warnings.push('No notes were found.');
  const guess = SongLib.estimateTempo(notes), keys = SongLib.keyCandidates(notes);
  const tempo = o.tempo != null ? { bpm: o.tempo, from: 'given' } : { bpm: guess.bpm, from: guess.bpm == null ? 'not found' : guess.uncertain ? 'loose guess' : 'guess' };
  const suggested = notes.length ? SongLib.suggestChords(notes, { bpm: o.tempo, key: o.key }) : null;
  const key = o.key != null ? { name: SongLib.parseKey(o.key).name || o.key, from: 'given' } : { name: (suggested && suggested.key) || null, from: !suggested || !suggested.key ? 'not found' : keys.uncertain ? 'loose guess' : 'guess' };
  const track = o.band ? await SC.chordTrack(split ? (await SC.splitCentre(s.L, s.R, s.rate, { part: 'instrumental' })).instrumental : mix, s.rate) : null;
  const shift = SC.chooseOctaveShift(midis), frets = SC.fingerTab(midis.map((m) => m + 12 * shift));
  const missing = frets.filter((p) => !p).length;
  if (missing) warnings.push(`${missing} notes do not fit on the guitar and are shown as ?.`);

  const files = {}, name = path.basename(file);
  if (notes.length) {
    files['melody.mid'] = Buffer.from(SC.midiFile(notes, 0, undefined, { bpm: tempo.bpm || 120, title: path.parse(file).name }));
    files['tab.txt'] = SC.textTab(notes, frets, shift);
    try {
      files['sheet music.musicxml'] = SongLib.musicXML(notes, { title: path.parse(file).name, bpm: tempo.bpm || 100, key: key.name || '',
        chords: track ? track.filter((c) => c.chord !== 'N') : (suggested && suggested.segments) || [] }).xml.replace('pitches as corrected', 'pitches as heard, not corrected yet');
    } catch (e) { warnings.push(`No sheet music: ${e.message}`); }
  }
  if (track) files['chords.txt'] = `Chords heard in ${name} (a first draft; sevenths and slash chords read as plain chords)\n\n` + track.map((c) => `${clock(c.start).padStart(7)}  ${c.chord === 'N' ? '-' : c.chord}`).join('\n') + '\n';
  else if (suggested && suggested.segments && suggested.segments.length) files['chords.txt'] = `Chords that would fit the melody in ${name}. The app suggests them; nobody played them.\n\n${SongLib.chordChartText(suggested.segments)}\n`;
  const result = {
    made_with: `Song Catcher ${version}, tools/listen.js`, source: { name, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), seconds: +s.seconds.toFixed(3) },
    listened_to: split ? 'the voice in the middle of a finished song' : o.band ? 'everything together (no stereo)' : 'the whole sound',
    tempo, key, guitar_octaves: shift, warnings,
    notes: notes.map((n) => ({ note: SC.midiName(n.midi), midi: n.midi, start: +n.start.toFixed(3), end: +n.end.toFixed(3) })),
    chords: track ? track.map((c) => ({ chord: c.chord, start: +c.start.toFixed(3), end: +c.end.toFixed(3) })) : null,
    accuracy: 'DO NOT KNOW. A first draft; a person has to listen and correct it.',
  };
  files['notes.json'] = JSON.stringify(result, null, 1);
  files['READ ME FIRST.txt'] = [`${name}, heard by Song Catcher ${version}`, '', 'This is a first draft. Listen and correct it before anyone plays from it.',
    `Notes: ${notes.length}, from ${result.listened_to}.`, `Tempo: ${tempo.bpm ? Math.round(tempo.bpm * 10) / 10 : 'not found'} (${tempo.from}).`, `Key: ${key.name || 'not found'} (${key.from}).`,
    `Sheet music rounds the rhythm to sixteenth notes.${tempo.from === 'given' ? '' : ' The tempo is not certain, so the bars may be wrong.'}`, ...warnings.map((w) => `NOTE: ${w}`), ''].join('\n');
  const making = `${folder} (unfinished)`;
  if (fs.existsSync(making)) throw new Problem(`Left from a try that stopped; move it away first: ${making}`);
  fs.mkdirSync(making, { recursive: true });
  for (const [n, data] of Object.entries(files)) fs.writeFileSync(path.join(making, n), data, { flag: 'wx' });
  fs.renameSync(making, folder);
  return { folder: path.resolve(folder), files: Object.keys(files), notes: notes.length, tempo, key, chords: track ? track.length : null, warnings };
}

async function main(argv) {
  const o = {}, plain = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--band' || a === '--ornaments' || a === '--json') o[a.slice(2)] = true;
    else if (a === '--tempo' || a === '--key') { if (argv[i + 1] == null) throw new Problem(`${a} needs a value.`); o[a.slice(2)] = a === '--tempo' ? Number(argv[++i]) : argv[++i]; }
    else if (a.startsWith('--')) throw new Problem(`Unknown option: ${a}\n${HELP}`);
    else plain.push(a);
  }
  if (plain.length !== 2) throw new Problem(HELP);
  const r = await listen(plain[0], plain[1], o);
  if (o.json) console.log(JSON.stringify(r));
  else console.log([`${r.notes} notes. Tempo ${r.tempo.bpm || '-'} (${r.tempo.from}), key ${r.key.name || '-'} (${r.key.from}).`, ...r.warnings.map((w) => `NOTE: ${w}`), `Files in ${r.folder}`].join('\n'));
  return 0;
}
if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(`PROBLEM: ${e instanceof Problem ? e.message : e.stack}`); process.exitCode = 2; });
module.exports = { listen, main, Problem };
