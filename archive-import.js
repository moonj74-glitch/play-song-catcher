/* Song Catcher local archive-analysis importer. Only explicit file selection; no network or file-system service. */
(function (root, factory) {
  'use strict';
  const api = factory(root.SC || (typeof require === 'function' ? require('./detect.js') : null),
    root.SongLib || (typeof require === 'function' ? require('./songs.js') : null));
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SCArchiveImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (SC, L) {
  'use strict';
  const MAX_JSON = 4 * 1024 * 1024, MAX_AUDIO = 128 * 1024 * 1024, PAGE_ROWS = 50;
  const HASH = /^[a-f0-9]{64}$/i;
  const encoder = new TextEncoder();
  const digest = value => SC.sha256(encoder.encode(JSON.stringify(value)));
  const txt = (v, limit = 256) => typeof v === 'string' && v.trim() && v.length <= limit;
  const num = Number.isFinite;
  const copy = value => JSON.parse(JSON.stringify(value));
  const round = n => Math.round(n * 1000) / 1000;
  const fmt = n => num(n) ? n.toFixed(3) + ' s' : '?';
  const isChord = name => name === 'N' || (txt(name, 24) && !!L.parseChord(name));
  const METHOD = new Set(['none', 'detected-backing-triad-candidates', 'inferred-harmonization']);

  function checkRows(rows, type, start, end) {
    if (!Array.isArray(rows) || rows.length > (type === 'chord' ? 1000 : 8000)) throw new Error('Too many or missing ' + type + ' rows');
    let lastStart = start, lastEnd = start;
    rows.forEach(row => {
      if (!row || !num(row.startSec) || !num(row.endSec) || row.startSec < start - .001 ||
          row.endSec > end + .001 || row.endSec <= row.startSec || row.startSec < lastStart - .001 ||
          (type === 'chord' && row.startSec < lastEnd - .001)) throw new Error('Check the ' + type + ' row source times and order');
      if (type === 'chord' && !isChord(row.chord)) throw new Error('Unrecognized chord; use a chord name or N for no chord');
      if (type === 'note' && (!Number.isInteger(row.midi) || row.midi < 0 || row.midi > 127)) throw new Error('MIDI pitch must be a whole number from 0 to 127');
      lastStart = row.startSec; lastEnd = row.endSec;
    });
  }
  function fact(value, kind) {
    if (!value || !txt(value.source, 500)) return { value: null, source: 'PENDING' };
    let explicit = value.value;
    const valid = kind === 'key' ? typeof explicit === 'string' && !!L.parseKey(explicit)
      : kind === 'bpm' ? num(explicit) && explicit >= 30 && explicit <= 260
      : kind === 'meter' ? [2, 3, 4, 6].includes(explicit) : (typeof explicit === 'string' || num(explicit));
    if (!valid) explicit = null;
    // Retain estimate status distinctly. A numerical estimate is never an explicit musical fact.
    const result = { value: explicit, source: value.source };
    if (kind === 'key' && Array.isArray(value.candidates)) result.candidates = value.candidates.slice(0, 3).filter(c => c && typeof c.key === 'string' && L.parseKey(c.key)).map(c => ({ key: c.key, score: num(c.score) ? c.score : null }));
    if (kind === 'bpm' && num(value.bpm)) result.estimate = value.bpm;
    if (kind === 'meter' && [2, 4, 8, 16].includes(value.denominator)) result.denominator = value.denominator;
    if (typeof value.uncertain === 'boolean') result.uncertain = value.uncertain;
    return result;
  }

  function parseAnalysis(json) {
    if (typeof json !== 'string' || json.length > MAX_JSON) throw new Error('Analysis JSON exceeds the 4 MiB limit');
    const raw = JSON.parse(json);
    L.boundedRecord(raw);
    if (!raw || raw.schemaVersion !== 1 || !['1.0.0','1.0.1'].includes(raw.adapter) ||
        !/^song-catcher-0\.10\.9\/[a-f0-9]{40}$/i.test(raw.engine || '') || raw.status !== 'DRAFT') {
      throw new Error('Choose an analysis.json from the supported Song Catcher local batch adapter');
    }
    const { analysisSha256, ...payload } = raw;
    if (!HASH.test(analysisSha256 || '') || digest(payload) !== analysisSha256) throw new Error('Analysis checksum does not match; regenerate the draft from the local adapter');
    const src = raw.source;
    if (!txt(raw.assetId, 200) || !HASH.test(raw.jobKey || '') || !src || !HASH.test(src.sha256 || '') ||
        !HASH.test(src.segmentSha256 || '') || !num(src.startSec) || !num(src.endSec) ||
        src.startSec < 0 || src.endSec <= src.startSec || src.endSec - src.startSec > 300.005 ||
        !METHOD.has(raw.method) || !['mix','backing','melody','unknown'].includes(raw.audioKind)) throw new Error('Invalid archive identity, fingerprint, segment or method');
    checkRows(raw.chordCandidates, 'chord', src.startSec, src.endSec);
    checkRows(raw.melodyNotes, 'note', src.startSec, src.endSec);
    const timing = raw.lyrics?.status;
    if (!['NO_LYRICS', 'UNALIGNED', 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS'].includes(timing) || !Array.isArray(raw.lyrics.words) ||
        raw.lyrics.words.length > 6000 || (timing !== 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS' && raw.lyrics.words.length)) throw new Error('Invalid lyric timing status');
    if (raw.lyrics.providedText != null && (typeof raw.lyrics.providedText !== 'string' || raw.lyrics.providedText.length > L.LIMITS.textChars)) throw new Error('Invalid provided lyric or transcript text');
    let previous = src.startSec;
    const words = raw.lyrics.words.map(word => {
      if (!txt(word.text, 512) || /[\r\n]/.test(word.text) || !num(word.startSec) || word.startSec < previous - .001 || word.startSec >= src.endSec + .001) throw new Error('Invalid or unordered lyric word onset');
      previous = word.startSec;
      return { text: word.text, startSec: word.startSec };
    });
    if (timing === 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS' && !words.length) throw new Error('Verified lyric timing contains no word onsets');
    const flags = Array.isArray(raw.reviewFlags) ? raw.reviewFlags.filter(v => txt(v, 140)).slice(0, 60) : [];
    if (raw.midi?.status === 'DRAFT' && !HASH.test(raw.midi.sha256 || '')) throw new Error('Invalid draft MIDI fingerprint');
    // Deliberately omit the original absolute path and private transcript/chart locators from the saved song.
    const model = {
      assetId: raw.assetId, jobKey: raw.jobKey, engine: raw.engine, adapter: raw.adapter, inputSha256: analysisSha256,
      source: { sha256: src.sha256, segmentSha256: src.segmentSha256, startSec: src.startSec, endSec: src.endSec },
      method: raw.method, audioKind: raw.audioKind, knownChartReference: !!raw.knownChordChartLocator,
      facts: Object.fromEntries(['key', 'bpm', 'meter', 'tuning', 'capo'].map(k => [k, fact(raw[k], k)])),
      lyrics: { status: timing, words, providedText: raw.lyrics.providedText ?? null }, flags,
      chords: raw.chordCandidates.map(c => ({ startSec: c.startSec, endSec: c.endSec, chord: c.chord })),
      notes: raw.melodyNotes.map(n => ({ startSec: n.startSec, endSec: n.endSec, midi: n.midi })),
      originalMidi: raw.midi?.status === 'DRAFT' ? raw.midi.sha256 : null
    };
    model.originalRows = { chords: digest(model.chords), notes: digest(model.notes) };
    if (model.originalMidi && makeReview(model).review.midi.sha256 !== model.originalMidi) throw new Error('Draft MIDI fingerprint does not match the verified melody and facts');
    return model;
  }

  function chartFor(data) {
    const { chords, lyrics } = data;
    const lines = ['{c: Archive analysis draft - review by ear}'];
    if (lyrics.status === 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS') {
      let previous = null, line = [];
      for (const word of lyrics.words) {
        const candidate = chords.find(c => c.startSec <= word.startSec && word.startSec < c.endSec);
        const name = candidate && candidate.chord !== 'N' ? candidate.chord : null;
        line.push((name && name !== previous ? '[' + name + ']' : '') + word.text);
        previous = name;
        if (line.length === 8) { lines.push(line.join(' ')); line = []; }
      }
      if (line.length) lines.push(line.join(' '));
    } else {
      lines.push('{c: Unaligned chord timeline - no verified lyric words}');
      for (const c of chords) lines.push('{c: ' + fmt(c.startSec) + ' - ' + fmt(c.endSec) + '}', c.chord === 'N' ? '{c: No chord}' : '[' + c.chord + ']');
      if (!chords.length) lines.push('{c: No chord candidates}');
      if (lyrics.providedText != null) lines.push('', '{c: Supplied lyric/transcript text - unaligned}', lyrics.providedText);
    }
    return lines.join('\n');
  }

  function makeReview(data) {
    checkRows(data.chords, 'chord', data.source.startSec, data.source.endSec);
    checkRows(data.notes, 'note', data.source.startSec, data.source.endSec);
    const review = copy(data);
    review.status = 'DRAFT_REQUIRES_HUMAN_REVIEW';
    review.editProvenance = { chordRowsChanged: digest(review.chords) !== review.originalRows.chords,
      melodyRowsChanged: digest(review.notes) !== review.originalRows.notes,
      source: 'Archive review controls; no human listening approval assumed' };
    const chart = chartFor(review);
    if (chart.length > L.LIMITS.textChars) throw new Error('The draft exceeds the song text limit');
    let midi = null;
    const { key, bpm, meter } = review.facts, signature = key.value ? L.keySignature(key.value) : null;
    if (signature && bpm.value && meter.value && review.notes.length) {
      midi = SC.midiFile(review.notes.map(n => ({ midi: n.midi,
        start: Math.max(0, n.startSec - review.source.startSec), end: n.endSec - review.source.startSec })),
        0, 25, { bpm: bpm.value, keySignature: signature, title: 'Song Catcher draft melody' });
      review.midi = { status: 'DRAFT', sha256: SC.sha256(midi), sourceTimeOriginSec: review.source.startSec,
        originalDraftUnchanged: !!review.originalMidi && review.originalMidi === SC.sha256(midi), meterStoredInJsonOnly: true };
    } else review.midi = { status: 'PENDING_EXPLICIT_FACTS_OR_MELODY' };
    const textChart = [
      'SONG CATCHER ARCHIVE REVIEW DRAFT', 'Asset ID: ' + review.assetId,
      'Source SHA-256: ' + review.source.sha256, 'Selected PCM SHA-256: ' + review.source.segmentSha256,
      'Source cue: ' + fmt(review.source.startSec) + ' - ' + fmt(review.source.endSec),
      'Chord method: ' + review.method + '; melody/lyric/chord candidates need review by ear.',
      'Facts: ' + ['key', 'bpm', 'meter', 'tuning', 'capo'].map(k => k + '=' + (review.facts[k].value ?? 'PENDING') + ' (' + review.facts[k].source + ')').join('; '),
      'Lyric timing: ' + review.lyrics.status,
      'Known chart reference present: ' + (review.knownChartReference ? 'yes, prefer verified chart' : 'no'),
      'Chord rows:', ...review.chords.map(c => fmt(c.startSec) + ' - ' + fmt(c.endSec) + '  ' + c.chord),
      'Melody draft:', ...review.notes.map(n => fmt(n.startSec) + ' - ' + fmt(n.endSec) + '  ' + SC.midiName(n.midi) + ' (MIDI ' + n.midi + ')'),
      '', chart, '', ...(review.lyrics.providedText != null && review.lyrics.status === 'VERIFIED_WORD_ONSETS_DRAFT_CHORDS' ? ['Supplied original lyric/transcript text (unaltered):', review.lyrics.providedText, ''] : []),
      'Review flags: ' + review.flags.join('; '), 'MIDI status: ' + review.midi.status
    ].join('\n') + '\n';
    return { key: digest(review), review, chart, textChart, midi };
  }

  function mount(onSave) {
    const $ = id => document.getElementById(id);
    const state = { songId: null, token: 0, audioToken: 0, model: null, audioUrl: null, chordPage: 0, notePage: 0, saving: false, savedKey: null };
    const element = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };
    const status = message => { $('archiveStatus').textContent = message; };
    const audio = $('archiveAudio');
    function clearAudio() {
      state.audioToken++; audio.pause(); audio.removeAttribute('src'); audio.load(); audio.hidden = true;
      if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = null; $('archiveAudioFile').value = '';
    }
    function clear() {
      state.token++; state.model = null; state.savedKey = null; state.chordPage = 0; state.notePage = 0;
      clearAudio(); $('archiveAnalysisFile').value = ''; $('archiveReview').hidden = true; status('Choose the local analysis.json file to preview a draft.');
    }
    function bind(songId) { if (state.songId !== songId) { clear(); state.songId = songId; } }
    function preview() {
      if (!state.model) return;
      try {
        const review = makeReview(state.model);
        $('archiveChart').textContent = review.chart;
        $('archiveSave').disabled = state.saving || review.key === state.savedKey;
        $('archiveMidiStatus').textContent = review.midi ? 'Draft melody MIDI available with explicit facts.' : 'Draft MIDI pending explicit tempo, key, meter and melody notes.';
        if (review.key !== state.savedKey) status('Draft ready for review. Save adds a separate version and review attachments.');
      } catch (error) {
        $('archiveSave').disabled = true; status(error.message);
      }
    }
    function button(label, action) {
      const b = element('button', label); b.type = 'button'; b.onclick = action; return b;
    }
    function field(label, value, type, onChange) {
      const box = element('label', label), input = element('input');
      input.type = type; input.value = String(value); input.setAttribute('aria-label', label);
      if (type === 'number') input.step = label.startsWith('MIDI') ? '1' : '.001';
      input.onchange = () => { onChange(type === 'number' ? input.valueAsNumber : input.value.trim()); preview(); };
      box.append(input); return box;
    }
    function rows(type) {
      const chord = type === 'chord', key = chord ? 'chords' : 'notes', page = chord ? 'chordPage' : 'notePage';
      const data = state.model[key], box = $(chord ? 'archiveChordRows' : 'archiveNoteRows'), controls = $(chord ? 'archiveChordPages' : 'archiveNotePages');
      const pages = Math.max(1, Math.ceil(data.length / PAGE_ROWS));
      state[page] = Math.min(state[page], pages - 1);
      box.replaceChildren(); controls.replaceChildren();
      const start = state[page] * PAGE_ROWS;
      data.slice(start, start + PAGE_ROWS).forEach((row, localIndex) => {
        const i = start + localIndex, div = element('div'); div.className = 'archive-review-row'; div.dataset.row = String(i);
        div.append(field('Start (source s)', row.startSec, 'number', v => row.startSec = v),
          field('End (source s)', row.endSec, 'number', v => row.endSec = v),
          field(chord ? 'Chord' : 'MIDI pitch', chord ? row.chord : row.midi, chord ? 'text' : 'number', v => { if (chord) row.chord = v; else row.midi = v; }));
        const actions = element('div'); actions.className = 'buttons';
        actions.append(button('Listen here', () => {
          if (!state.audioUrl) return status('Choose the matching original source WAV for audition first.');
          if (!num(row.startSec) || row.startSec < 0 || !num(audio.duration) || row.startSec >= audio.duration) return status('This source time is outside the audio.');
          audio.currentTime = row.startSec; audio.play().catch(() => status('Press Play to listen from the selected time.'));
        }));
        if (chord) actions.append(button('Split', () => {
          const midpoint = round((row.startSec + row.endSec) / 2);
          if (!(midpoint > row.startSec && midpoint < row.endSec)) return status('This chord row is too short to split.');
          data.splice(i + 1, 0, { ...row, startSec: midpoint }); row.endSec = midpoint; rows(type); preview();
        }));
        actions.append(button('Remove', () => { data.splice(i, 1); rows(type); preview(); }));
        div.append(actions); box.append(div);
      });
      if (!data.length) box.append(element('p', 'No rows.'));
      const prev = button('Previous', () => { state[page]--; rows(type); });
      const next = button('Next', () => { state[page]++; rows(type); });
      prev.disabled = state[page] === 0; next.disabled = state[page] >= pages - 1;
      controls.append(prev, element('span', data.length ? (start + 1) + '–' + Math.min(start + PAGE_ROWS, data.length) + ' of ' + data.length : '0 rows'), next);
    }
    $('archiveAnalysisFile').onchange = async event => {
      const file = event.target.files[0]; event.target.value = ''; if (!file) return;
      clear(); const token = state.token, id = state.songId;
      try {
        if (file.size > MAX_JSON) throw new Error('Analysis JSON exceeds the 4 MiB limit');
        const parsed = parseAnalysis(await file.text());
        if (token !== state.token || id !== state.songId) return;
        state.model = parsed;
        $('archiveReview').hidden = false;
        $('archiveSummary').textContent = 'Asset ' + parsed.assetId + ' · ' + fmt(parsed.source.startSec) + ' to ' + fmt(parsed.source.endSec) + ' · ' + parsed.method;
        $('archiveFlags').textContent = parsed.flags.join(' · ') + (parsed.knownChartReference ? ' · Prefer the verified existing chart.' : '');
        $('archiveFacts').textContent = ['key', 'bpm', 'meter'].map(k => {
          const f = parsed.facts[k]; return k + ': ' + (f.value ?? (f.estimate != null ? 'draft estimate ' + f.estimate : f.candidates?.length ? 'draft options ' + f.candidates.map(c => c.key).join(', ') : 'pending')) + ' (' + f.source + ')';
        }).join(' · ');
        rows('chord'); rows('note'); preview();
      } catch (error) { if (token === state.token) status('Import refused: ' + error.message); }
    };
    $('archiveAudioFile').onchange = async event => {
      const file = event.target.files[0]; event.target.value = ''; if (!file || !state.model) return;
      clearAudio();
      const model = state.model, token = state.token, audioToken = state.audioToken;
      try {
        if (file.size > MAX_AUDIO) throw new Error('This source is too large for in-page verification; use the original local player and source times.');
        status('Checking source fingerprint…');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const hash = globalThis.crypto?.subtle ? Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('') : SC.sha256(bytes);
        if (token !== state.token || model !== state.model || audioToken !== state.audioToken) return;
        if (hash !== model.source.sha256) throw new Error('This audio does not match the analysis source fingerprint.');
        clearAudio(); state.audioUrl = URL.createObjectURL(file); audio.src = state.audioUrl; audio.hidden = false;
        status('Original source verified for read-only audition. It is not added to the song.');
      } catch (error) { if (token === state.token && model === state.model && audioToken === state.audioToken) { clearAudio(); status(error.message); } }
    };
    $('archiveDiscard').onclick = clear;
    $('archiveSave').onclick = async () => {
      if (!state.model || state.saving) return;
      let result;
      try { result = makeReview(state.model); } catch (error) { status(error.message); return; }
      if (result.key === state.savedKey) return;
      const token = state.token, songId = state.songId;
      state.saving = true; $('archiveSave').disabled = true;
      try {
        const saved = await onSave(songId, result);
        if (state.token !== token || state.songId !== songId) return;
        if (saved) { state.savedKey = result.key; preview(); status('Archive review saved as a separate draft version. The writing draft and performance selection are preserved.'); }
        else status('Archive save not confirmed. The preview is still here.');
      } catch (error) { if (state.token === token) status('Archive draft not saved: ' + error.message); }
      finally {
        state.saving = false;
        if (state.model) { try { $('archiveSave').disabled = state.savedKey === makeReview(state.model).key; } catch { $('archiveSave').disabled = true; } }
      }
    };
    return { bind, clear, pause: () => audio.pause() };
  }
  return { parseAnalysis, chartFor, makeReview, mount, MAX_JSON };
});
