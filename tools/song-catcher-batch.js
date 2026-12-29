'use strict';
// Offline Song Catcher archive adapter. The only audio engine is the existing app.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const SC = require('../song-catcher/detect.js');
const SongLib = require('../song-catcher/songs.js');
const ENGINE = 'song-catcher-0.10.9/9a1632180f0be634d7b9631e13d2d000ab3a3746';
const ADAPTER = '1.0.1';
const RATE = SC.ANALYSIS_RATE;
const MAX_SECONDS = 300;
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const text = value => typeof value === 'string' && value.trim().length > 0;
const number = value => typeof value === 'number' && Number.isFinite(value);
const round = value => Math.round(value * 1000) / 1000;

async function sourceHash(filename) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function readExact(file, size, offset) {
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < size) {
    const result = await file.read(buffer, read, size - read, offset + read);
    if (!result.bytesRead) throw new Error('Truncated WAV');
    read += result.bytesRead;
  }
  return buffer;
}

async function wavHeader(file, size) {
  const riff = await readExact(file, 12, 0);
  if (riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Supported input: RIFF WAV (PCM or IEEE float)');
  }
  const limit = riff.readUInt32LE(4) + 8;
  if (limit > size || limit < 12) throw new Error('Invalid RIFF size');
  let format = null, data = null;
  for (let offset = 12; offset + 8 <= limit;) {
    const header = await readExact(file, 8, offset);
    const type = header.toString('ascii', 0, 4), bytes = header.readUInt32LE(4), start = offset + 8;
    if (start + bytes > limit) throw new Error('Invalid WAV chunk length');
    if (type === 'fmt ' && !format) {
      if (bytes < 16) throw new Error('Incomplete WAV format');
      const fmt = await readExact(file, Math.min(bytes, 40), start);
      format = { codec: fmt.readUInt16LE(0), channels: fmt.readUInt16LE(2), rate: fmt.readUInt32LE(4),
        block: fmt.readUInt16LE(12), bits: fmt.readUInt16LE(14) };
      // Extensible PCM/float uses the same subtype GUID; reject other codecs.
      if (format.codec === 0xfffe && fmt.length === 40 && fmt.readUInt16LE(16) >= 22 &&
          fmt.subarray(26, 40).equals(Buffer.from('000000001000800000aa00389b71', 'hex'))) {
        format.codec = fmt.readUInt16LE(24);
      }
    }
    if (type === 'data' && !data) data = { start, bytes };
    offset = start + bytes + (bytes & 1);
    if (format && data) break;
  }
  if (!format || !data) throw new Error('Missing WAV format or data');
  const { codec, channels, rate, block, bits } = format;
  if (![1, 2].includes(channels) || rate < 8000 || rate > 96000 ||
      !((codec === 1 && [8, 16, 24, 32].includes(bits)) || (codec === 3 && bits === 32)) ||
      block !== channels * bits / 8 || data.bytes % block) {
    throw new Error('Unsupported WAV format (mono/stereo, PCM 8/16/24/32 or float32, 8–96 kHz)');
  }
  return { ...format, ...data, frames: data.bytes / block };
}

function sample(buffer, offset, info) {
  if (info.codec === 3) {
    const value = buffer.readFloatLE(offset);
    if (!Number.isFinite(value)) throw new Error('Non-finite WAV sample');
    return value;
  }
  if (info.bits === 8) return (buffer[offset] - 128) / 128;
  if (info.bits === 16) return buffer.readInt16LE(offset) / 32768;
  if (info.bits === 24) return buffer.readIntLE(offset, 3) / 8388608;
  return buffer.readInt32LE(offset) / 2147483648;
}

async function decodeSegment(filename, bounds) {
  const file = await fsp.open(filename, 'r');
  try {
    const stat = await file.stat(), info = await wavHeader(file, stat.size);
    const start = bounds ? Math.round(bounds.startSec * info.rate) : 0;
    const end = bounds ? Math.round(bounds.endSec * info.rate) : info.frames;
    if (start < 0 || end <= start || end > info.frames) throw new Error('Segment is outside WAV bounds');
    if ((end - start) / info.rate > MAX_SECONDS) throw new Error('Select a verified cue segment of five minutes or less');
    const seconds = (end - start) / info.rate;
    const audio = Array.from({ length: info.channels }, () => new Float32Array(Math.floor(seconds * RATE)));
    if (!audio[0].length) throw new Error('Segment has no analyzable samples');
    const hash = crypto.createHash('sha256');
    let outputOffset = 0;
    // Stream one second of selected PCM at a time. The original full WAV is never decoded.
    for (let frame = start; frame < end;) {
      const count = Math.min(info.rate, end - frame);
      const raw = await readExact(file, count * info.block, info.start + frame * info.block);
      hash.update(raw);
      let outputLength = 0;
      for (let channel = 0; channel < info.channels; channel++) {
        const values = new Float32Array(count), stride = info.bits / 8;
        for (let i = 0; i < count; i++) values[i] = sample(raw, i * info.block + channel * stride, info);
        const resampled = SC.resample(values, info.rate, RATE);
        outputLength = Math.min(resampled.length, audio[channel].length - outputOffset);
        audio[channel].set(resampled.subarray(0, outputLength), outputOffset);
      }
      outputOffset += outputLength;
      frame += count;
    }
    const after = await file.stat();
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('Source changed during decoding');
    return { audio, startSec: start / info.rate, endSec: end / info.rate, sourceRate: info.rate,
      segmentSha256: hash.digest('hex') };
  } finally { await file.close(); }
}

function validate(job) {
  if (!job || !text(job.assetId) || !text(job.sourcePath) || !path.isAbsolute(job.sourcePath) ||
      !/^[a-f0-9]{64}$/i.test(job.sourceSha256 || '')) throw new Error('Asset ID, absolute sourcePath and sourceSha256 are required');
  if (!['melody', 'mix', 'backing', 'unknown'].includes(job.audioKind)) throw new Error('Specify audioKind: melody, mix, backing, or unknown');
  if (job.exportMidi != null && typeof job.exportMidi !== 'boolean') throw new Error('exportMidi must be true or false');
  if (job.segment && (!number(job.segment.startSec) || !number(job.segment.endSec) ||
      job.segment.startSec < 0 || job.segment.endSec <= job.segment.startSec)) throw new Error('Invalid segment bounds');
  if (job.knownChordChartLocator != null && !text(job.knownChordChartLocator)) throw new Error('Known chord chart locator must be text');
  const facts = job.facts || {};
  for (const label of ['key', 'bpm', 'meter', 'tuning', 'capo']) {
    if (facts[label] && (!text(facts[label].source) || facts[label].value == null)) throw new Error(label + ' requires value and provenance');
  }
  if (facts.key && !SongLib.parseKey(facts.key.value)) throw new Error('Invalid supplied key');
  if (facts.bpm && (!number(facts.bpm.value) || facts.bpm.value < 30 || facts.bpm.value > 260)) throw new Error('Invalid supplied BPM');
  if (facts.meter && ![2, 3, 4, 6].includes(facts.meter.value)) throw new Error('Meter must be 2, 3, 4, or 6 beats per bar');
  if (job.lyrics && (!text(job.lyrics.locator) || !['verified', 'uncertain', 'none'].includes(job.lyrics.timing))) throw new Error('Lyrics require a locator and timing status');
  if (job.lyrics?.text != null && (typeof job.lyrics.text !== 'string' || job.lyrics.text.length > SongLib.LIMITS.textChars)) throw new Error('Provided lyric/transcript text exceeds its supported limit');
  if (job.lyrics && job.lyrics.timing === 'verified') {
    if (!Array.isArray(job.lyrics.words) || !job.lyrics.words.length) throw new Error('Verified timing requires words');
    let previous = -Infinity;
    for (const word of job.lyrics.words) {
      if (!text(word.text) || /[\r\n]/.test(word.text) || !number(word.startSec) || word.startSec < previous) throw new Error('Invalid or unordered lyric word onset');
      previous = word.startSec;
    }
  }
}

function timedSegments(segments, startSec, endSec, kind) {
  return segments.filter(s => s.end > s.start).map(s => ({
    startSec: round(Math.max(startSec, startSec + s.start)),
    endSec: round(Math.min(endSec, startSec + s.end)),
    chord: s.chord, method: kind, confidence: null,
    melodyFit: kind === 'inferred-harmonization' ? s.fit ?? null : null
  })).filter(s => s.endSec > s.startSec);
}

function alignLyrics(lyrics, segments, startSec, endSec) {
  if (!lyrics || lyrics.timing !== 'verified') return { status: lyrics ? 'UNALIGNED' : 'NO_LYRICS', words: [], providedText: lyrics?.text ?? null };
  const words = lyrics.words.filter(w => w.startSec >= startSec && w.startSec < endSec);
  if (words.length !== lyrics.words.length) throw new Error('A verified lyric onset falls outside the selected segment');
  return { status: 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS', providedText: lyrics.text ?? null, words: words.map(word => {
    const chord = segments.find(item => item.startSec <= word.startSec && word.startSec < item.endSec);
    return { ...word, chord: chord && chord.chord !== 'N' ? chord.chord : null };
  }) };
}

function chartFor(result) {
  const list = ['SONG CATCHER DRAFT — listening and human review required', 'Asset: ' + result.assetId,
    'Chord method: ' + result.method, 'Lyric alignment: ' + result.lyrics.status,
    'Timed chord candidates (seconds relative to original recording):'];
  if (result.knownChordChartLocator) list.splice(3, 0, 'Known chart reference: ' + result.knownChordChartLocator);
  if (result.lyrics.locator) list.splice(3, 0, 'Lyric source: ' + result.lyrics.locator);
  for (const chord of result.chordCandidates) list.push(chord.startSec.toFixed(3) + '–' + chord.endSec.toFixed(3) + '  ' + chord.chord);
  if (!result.chordCandidates.length) list.push('No chord candidates available.');
  if (result.lyrics.words.length) {
    let previous = null;
    const parts = result.lyrics.words.map(word => {
      const label = word.chord && word.chord !== previous ? '[' + word.chord + ']' : '';
      previous = word.chord;
      return label + word.text;
    });
    list.push('', 'Draft chords at supplied word onsets:', parts.join(' '));
  }
  if (result.lyrics.providedText != null) list.push('', 'Provided lyric/transcript text (original wording, without invented alignment):', result.lyrics.providedText);
  list.push('', 'Review flags: ' + result.reviewFlags.join('; '));
  return list.join('\n') + '\n';
}

async function analyze(job, jobKey, verifiedHash) {
  const decoded = await decodeSegment(job.sourcePath, job.segment);
  const { audio, startSec, endSec } = decoded;
  const flags = ['DRAFT_REQUIRES_EAR_REVIEW', 'CHORD_CONFIDENCE_UNCALIBRATED'];
  if (job.knownChordChartLocator) flags.push('KNOWN_CHART_REVIEW_TAKES_PRECEDENCE');
  let melody = [], chords = [], method = 'none', pitch = null;
  let mono = SC.mixToMono(audio), backing = mono;
  if (job.audioKind === 'mix' && audio.length === 2) {
    const parts = await SC.splitCentre(audio[0], audio[1], RATE);
    mono = parts.vocal;
    backing = parts.instrumental;
    flags.push('CENTER_FOCUS_IS_NOT_A_TRAINED_SEPARATOR');
  } else if (job.audioKind === 'mix') flags.push('MONO_MIX_CANNOT_SEPARATE_VOICE');
  if (job.audioKind !== 'backing') {
    pitch = await SC.analyze(mono, RATE, {});
    melody = pitch.notes.map(n => ({ midi: n.midi, startSec: round(startSec + n.start), endSec: round(Math.min(endSec, startSec + n.end)) }));
  }
  const facts = job.facts || {};
  const key = facts.key || { source: 'Song Catcher melody estimate', ...SongLib.keyCandidates(pitch?.notes || []) };
  const bpm = facts.bpm || { source: 'Song Catcher melody estimate', ...SongLib.estimateTempo(pitch?.notes || []) };
  const meter = facts.meter || { value: null, source: 'PENDING_HUMAN_CONFIRMATION' };
  if (job.audioKind === 'mix' || job.audioKind === 'backing') {
    method = 'detected-backing-triad-candidates';
    chords = timedSegments(await SC.chordTrack(backing, RATE), startSec, endSec, method);
    flags.push('TRIADS_ONLY_NOT_VERIFIED_PERFORMANCE');
  } else if (pitch && pitch.notes.length >= 4) {
    method = 'inferred-harmonization';
    const options = { beatsPerBar: facts.meter?.value || 4 };
    if (facts.key) options.key = facts.key.value;
    if (facts.bpm) options.bpm = facts.bpm.value;
    const suggested = SongLib.suggestChords(pitch.notes, options);
    chords = timedSegments(suggested.segments || [], startSec, endSec, method);
    flags.push('HARMONY_SUGGESTED_NOT_HEARD', 'MONOPHONIC_OR_UNCLASSIFIED');
    if (!facts.meter) flags.push('PROVISIONAL_FOUR_BEAT_GROUPING_METER_UNKNOWN');
  } else flags.push('INSUFFICIENT_CLEAR_MELODY_FOR_HARMONIZATION');
  if (job.audioKind === 'unknown') flags.push('AUDIO_CONTENT_UNCLASSIFIED');
  if (!chords.some(c => c.chord !== 'N')) flags.push('NO_CLEAR_CHORDS');
  if (pitch && Math.abs(pitch.driftCents || 0) > 20) flags.push('TUNING_DRIFT_REVIEW');
  const aligned = alignLyrics(job.lyrics, chords, startSec, endSec);
  if (aligned.status === 'NO_LYRICS') flags.push('NO_LYRICS_PROVIDED');
  else if (aligned.status === 'UNALIGNED') flags.push('LYRIC_TIMING_UNCERTAIN');
  return { schemaVersion: 1, engine: ENGINE, adapter: ADAPTER, jobKey, assetId: job.assetId, status: 'DRAFT',
    source: { path: job.sourcePath, sha256: verifiedHash, segmentSha256: decoded.segmentSha256, startSec, endSec, sourceRate: decoded.sourceRate },
    audioKind: job.audioKind, method, chordCandidates: chords, melodyNotes: melody,
    key, bpm, meter, tuning: facts.tuning || { value: pitch?.tuningCents ?? null, source: 'Song Catcher melody estimate' },
    capo: facts.capo || { value: null, source: 'PENDING_HUMAN_CONFIRMATION' },
    lyrics: { locator: job.lyrics?.locator || null, ...aligned }, knownChordChartLocator: job.knownChordChartLocator || null,
    reviewFlags: flags };
}

function optionalMidi(result, job) {
  if (!job.exportMidi) return null;
  const facts = job.facts || {}, keySignature = facts.key && SongLib.keySignature(facts.key.value);
  const notes = result.melodyNotes.map(n => ({ midi: n.midi, start: Math.max(0, n.startSec - result.source.startSec), end: n.endSec - result.source.startSec })).filter(n => n.end > n.start);
  if (!facts.bpm || !keySignature || !facts.meter || !notes.length) {
    result.midi = { status: 'PENDING_EXPLICIT_FACTS_OR_MELODY' };
    result.reviewFlags.push('MIDI_PENDING_CONFIRMED_TEMPO_KEY_METER_AND_NOTES');
    return null;
  }
  const bytes = Buffer.from(SC.midiFile(notes, 0, 25, { bpm: facts.bpm.value, keySignature, title: 'Song Catcher draft melody' }));
  result.midi = { status: 'DRAFT', filename: 'melody.mid', sha256: digest(bytes), noteCount: notes.length,
    timeOriginSourceSec: result.source.startSec, meterStoredInJsonOnly: true };
  return bytes;
}

async function runJob(job, outDir) {
  validate(job);
  const hash = await sourceHash(job.sourcePath);
  if (hash !== job.sourceSha256.toLowerCase()) throw new Error('Source SHA-256 does not match manifest');
  const key = digest(JSON.stringify({ engine: ENGINE, adapter: ADAPTER, job }));
  const target = outDir && path.join(outDir, key);
  if (target && fs.existsSync(target)) {
    const json = JSON.parse(await fsp.readFile(path.join(target, 'analysis.json'), 'utf8'));
    const chart = await fsp.readFile(path.join(target, 'chords.txt'), 'utf8');
    const { analysisSha256, ...payload } = json;
    if (analysisSha256 !== digest(JSON.stringify(payload)) || json.jobKey !== key || json.source.sha256 !== hash || json.chartSha256 !== digest(chart) || chart !== chartFor(json)) {
      throw new Error('Existing output is incomplete or changed; preserved for review');
    }
    if (json.midi?.status === 'DRAFT' && digest(await fsp.readFile(path.join(target, 'melody.mid'))) !== json.midi.sha256) {
      throw new Error('Existing draft MIDI changed; preserved for review');
    }
    return { assetId: job.assetId, status: 'SKIPPED_EXACT_COMPLETED', jobKey: key, output: target };
  }
  const result = await analyze(job, key, hash);
  if (await sourceHash(job.sourcePath) !== hash) throw new Error('Source changed during analysis');
  const midi = optionalMidi(result, job);
  const chart = chartFor(result);
  result.chartSha256 = digest(chart);
  result.analysisSha256 = digest(JSON.stringify(result));
  if (!target) return { ...result, chart };
  await fsp.mkdir(outDir, { recursive: true });
  const temp = await fsp.mkdtemp(path.join(outDir, '.writing-'));
  try {
    await fsp.writeFile(path.join(temp, 'analysis.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    await fsp.writeFile(path.join(temp, 'chords.txt'), chart, { flag: 'wx' });
    if (midi) await fsp.writeFile(path.join(temp, 'melody.mid'), midi, { flag: 'wx' });
    await fsp.rename(temp, target);
  } catch (error) {
    if (path.dirname(temp) === path.resolve(outDir) && path.basename(temp).startsWith('.writing-')) {
      await fsp.rm(temp, { recursive: true, force: true });
    }
    throw error;
  }
  return { assetId: job.assetId, status: 'WRITTEN_DRAFT', jobKey: key, output: target, reviewFlags: result.reviewFlags };
}

async function main(args) {
  const [manifestPath, mode, output] = args;
  if (!manifestPath || !['--dry-run', '--write'].includes(mode) || (mode === '--write' && !output) ||
      args.length !== (mode === '--write' ? 3 : 2)) throw new Error('Usage: node tools/song-catcher-batch.js MANIFEST.json --dry-run | --write OUTPUT_DIRECTORY');
  if ((await fsp.stat(manifestPath)).size > 1024 * 1024) throw new Error('Manifest exceeds 1 MiB');
  const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.jobs) || !manifest.jobs.length || manifest.jobs.length > 100) throw new Error('Expected schemaVersion 1 and 1–100 jobs');
  const results = [];
  for (const job of manifest.jobs) {
    try { results.push(await runJob(job, mode === '--write' ? path.resolve(output) : null)); }
    catch (error) { results.push({ assetId: job?.assetId || null, status: 'FAILED', error: error.message }); }
  }
  console.log(JSON.stringify({ engine: ENGINE, adapter: ADAPTER, mode, results }, null, 2));
  return results.some(result => result.status === 'FAILED') ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(error.message); process.exitCode = 2;
});
module.exports = { runJob, chartFor, main };
