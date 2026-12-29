// The findings of the code check of 2026-12-26 in the song library's logic, each made to happen here first.
// Claude, Opus 5.6 (claude-opus-5-6), 0.10.9.
const L = require('../song-catcher/songs.js'), SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (f, m) => { let c = false; try { c = f(); } catch (e) { m += ' (' + e.message + ')'; } console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const row = (cells, map, heads) => L.readImportRow(cells, map, heads);
(async () => {
  ok(() => L.guessField('Artist Name') === 'artist' && L.planImport([['Song Title', 'Artist Name'], ['Angel', 'Sarah']]).items[0].fields.title === 'Angel', '"Artist Name" is the artist, and the song keeps its title');
  ok(() => L.planImport([['Song', 'Album Title'], ['Angel', 'Blue']]).items[0].fields.title === 'Angel', 'an "Album Title" column does not replace the song title');
  ok(() => L.findHeaderRow([['Angel'], ['Blackbird'], ['Redemption Song'], ['Yesterday']]) === -1 && L.planImport([['Angel'], ['Blackbird'], ['Redemption Song'], ['Yesterday']]).items.length === 4, 'a song with "Song" in its title is not taken for the column names');
  ok(() => L.findHeaderRow([['My list'], ['Songs', 'Key'], ['Angel', 'G']]) === 1 && L.findHeaderRow([['Title'], ['Angel']]) === 0, 'real column names are still found');
  ok(() => eq(row(['T', 'Folk', 'Sad'], ['title', 'tags', 'tags'], ['Title', 'Genre', 'Mood']).fields.tags, ['Folk', 'Sad']), 'two tag columns add up');
  ok(() => eq(row(['T', 'one', 'two'], ['title', 'notes', 'notes'], ['Title', 'Notes', 'Comments']).fields.notes, 'one\ntwo'), 'two note columns add up');
  ok(() => eq(row(['X', 'R&B; Rock and Roll'], ['title', 'tags'], ['Title', 'Genre']).fields.tags, ['R&B', 'Rock and Roll']) && eq(row(['X', 'Me and Bobby McGee'], ['title', 'altTitles'], ['Title', 'AKA']).fields.altTitles, ['Me and Bobby McGee']), 'titles and tags are not split at "and" and "&"');
  ok(() => row(['X', 'Ann & Bob'], ['title', 'songwriters'], ['Title', 'Writers']).fields.songwriters.length === 2, 'songwriters still are');
  ok(() => { const r = row([0.03125], ['duration'], ['Length']); return r.fields.durationSec === 2700 && /45 seconds/.test(r.notes.join()); }, 'a length stored as 0:45:00 says that it may have been 45 seconds');
  ok(() => row([225 / 86400], ['duration'], ['Length']).notes.length === 0, 'an ordinary length says nothing');
  ok(() => row(['Learned'], ['readiness'], ['Status']).fields.readiness === 'ready' && row(['Learning'], ['readiness'], ['Status']).fields.readiness === 'learning', '"Learned" is ready, "Learning" is not');
  { const n = [{ midi: 60, start: 0.1, end: 0.4 }]; for (let i = 1; i < 16; i++) n.push({ midi: [60, 62, 64, 65, 67][i % 5], start: i * 0.5, end: i * 0.5 + 0.4 });
    ok(() => { const s = L.moodArrangements(n).moods.map((m) => m.segments[0].start); return s.length === 4 && s.every((x) => Math.abs(x - s[0]) < 1e-9); }, 'all four moods use the same bar lines'); }
  const chords = [{ start: 0, chord: 'Am' }, { start: 2, chord: 'F' }, { start: 4, chord: 'C' }, { start: 6, chord: 'G' }];
  const count = (x) => (x.match(/<harmony>/g) || []).length;
  ok(() => { const x = L.musicXML([{ midi: 60, start: 8, end: 8.5 }], { bpm: 120, beatsPerBar: 4, key: 'C', origin: 0, chords: chords.concat({ start: 8, chord: 'Am' }) }).xml; return count(x) === 1 && /<root-step>A</.test(x); }, 'chords of an introduction do not pile up on beat 1');
  ok(() => { const x = L.musicXML([{ midi: 60, start: 8, end: 8.5 }], { bpm: 120, beatsPerBar: 4, key: 'C', origin: 0, chords }).xml; return count(x) === 1 && /<root-step>G</.test(x); }, 'the chord still sounding when the singing starts is kept');
  ok(() => /<root-step>B<\/root-step><root-alter>-1<\/root-alter>/.test(L.musicXML([{ midi: 60, start: 0, end: 0.5 }], { key: 'C', bpm: 120, chords: [{ start: 0, chord: 'Bb' }] }).xml), 'Bb stays Bb in the key of C');
  ok(() => { const s = L.newSong({ title: 'T' }); s.draft = ''; const l = L.newSetlist({ name: 'S' }); l.items.push(L.newSetItem(s.id)); const snap = L.snapshotSetlist(l, { [s.id]: s }).snapshot; if (L.snapshotChanged(snap.items[0], s)) return false; s.draft = 'new words'; return L.snapshotChanged(snap.items[0], s) === true; }, 'words written after the show was prepared count as a change');
  ok(() => { const s = L.chordShape('Dadd9'); return s.frets.every((f) => f <= 0 || f - s.base <= 3); }, 'the Dadd9 shape fits in its picture');
  ok(() => L.chordShape('G').base === 1 && L.chordShape('Esus2').base === 1, 'the open shapes start at the nut as before');
  // an empty formatted Excel row
  const zip = (files) => { const parts = [], dir = []; let at = 0; const u16 = (n) => [n & 255, n >> 8 & 255], u32 = (n) => [n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24];
    for (const [name, text] of Object.entries(files)) { const nm = Buffer.from(name), d = Buffer.from(text), crc = SC.crc32(new Uint8Array(d)); const h = [...u16(20), ...u16(0), ...u16(0), ...u32(0), ...u32(crc), ...u32(d.length), ...u32(d.length), ...u16(nm.length), ...u16(0)];
      const loc = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, ...h]), nm, d]); dir.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, ...u16(20), ...h, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)]), nm])); parts.push(loc); at += loc.length; }
    const cd = Buffer.concat(dir); const all = Buffer.concat([...parts, cd, Buffer.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(dir.length), ...u16(dir.length), ...u32(cd.length), ...u32(at), 0, 0])]); return all.buffer.slice(all.byteOffset, all.byteOffset + all.length); };
  const book = zip({ '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="5" ht="30" customHeight="1"/><row r="6"><c r="A6" t="inlineStr"><is><t>Song</t></is></c></row></sheetData></worksheet>' });
  let sheets = null, why = ''; try { sheets = await L.readXlsx(book); } catch (e) { why = e.message; }
  ok(() => { const r = sheets[0].rows.filter((x) => x.length); return r.length === 1 && r[0][0] === 'Song' && r[0].n === 6; }, 'an empty Excel row does not take the next song’s row number ' + why);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})();
