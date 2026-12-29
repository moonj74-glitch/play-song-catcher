// Three things that would make a first-time songwriter give up (Vibe's newcomer run, VCC-GAME-07, December 28, 2026):
// notes found in a recording with chords get a plain warning, chords chosen by tapping say they are not saved yet, and
// Write offers a new song and replaces the stand-in title with what is typed. Every sound here is made by this file.
// Phone-sized touch screen. Runs its own server on port 8799. (Chromium, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-newcomer');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8799, URL = `http://localhost:${PORT}/`, SR = 44100;
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const MEL = [60, 64, 67, 64, 65, 69, 67, 64, 62, 65, 69, 67, 64, 67, 65, 62], BEAT = 2 / 3;
const CHORDS = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]];
function wav(level) { // the melody, with chords underneath at this loudness (0: the melody alone)
  const n = Math.round(MEL.length * BEAT * SR), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / SR, k = Math.min(MEL.length - 1, Math.floor(t / BEAT)), u = t - k * BEAT, w = 2 * Math.PI * hz(MEL[k]) * u;
    let v = 0.25 * Math.min(1, u / 0.03, (BEAT - u) / 0.03) * (Math.sin(w) + 0.5 * Math.sin(2 * w) + 0.3 * Math.sin(3 * w));
    if (level) for (const m of CHORDS[Math.floor(k / 4) % 4]) { const c = 2 * Math.PI * hz(m) * t; v += level * (Math.sin(c) + 0.5 * Math.sin(2 * c)); }
    b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  return b;
}
(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const p = await context.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  const bring = async (name, level) => {
    await p.evaluate(() => SCCore.navigate('capture'));
    await p.setInputFiles('#fileAudio', { name: name + '.wav', mimeType: 'audio/wav', buffer: wav(level) });
    await p.waitForFunction((t) => window.SongCatcher && SongCatcher.cur && SongCatcher.cur.idea.title.includes(t) && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, name, { timeout: 30000 });
  };
  const sideways = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  // 1. a recording with chords
  await bring('melody alone', 0);
  ok((await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => n.midi).join())) === MEL.join(), 'The melody alone: every note is right');
  ok(!(await p.isVisible('#analysisMsg')), 'The melody alone: no warning');
  let info = await p.textContent('#anaInfo');
  ok(/finds one melody/.test(info) && /chords, harmonies or a band/.test(info), 'An imported recording says that chords or a band give wrong notes');
  ok(!/Your singing/.test(info) && /The tuning is close to standard pitch/.test(info), 'The tuning sentence speaks of the tuning, not of right or wrong singing');
  await bring('melody with chords', 0.1);
  const got = await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => n.midi).join());
  ok(got !== MEL.join(), 'With chords underneath, the notes found are not the melody (the case the warning is for)');
  ok(await p.isVisible('#analysisMsg') && /Check these notes by ear/.test(await p.textContent('#analysisMsg')), 'With chords underneath: the warning stands above the notes');
  ok(await sideways() <= 0, 'The page does not run off the side of the phone');
  await p.screenshot({ path: path.join(OUT, 'chords-warning.png') });
  await p.reload(); await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList >> text=melody with chords');
  await p.waitForFunction(() => window.SongCatcher && SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 15000 });
  ok(await p.isVisible('#analysisMsg'), 'The warning is there again after a reload');
  await p.evaluate(() => SCCore.navigate('songs'));

  // 2. chords chosen by tapping
  await bring('for the chords', 0);
  ok(!(await p.isVisible('#chKeep')), 'Before any tap there is nothing to keep');
  const first = await p.textContent('#chStrip .chip b');
  await p.click('#chStrip .chip');
  const now = await p.textContent('#chStrip .chip b');
  ok(now !== first && await p.isVisible('#chKeep') && /Not saved yet: the chord you chose/.test(await p.textContent('#chKeep')), 'After a tap it says that the chosen chord is not saved yet');
  await p.click('#chStrip .chip >> nth=1');
  ok(/the 2 chords you chose/.test(await p.textContent('#chKeep')), 'It counts the chosen chords');
  ok(await sideways() <= 0, 'Still nothing off the side of the phone');
  await p.locator('#chKeep').scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(OUT, 'chords-not-saved.png') });
  await p.click('#chToSong'); await p.waitForTimeout(400);
  ok(await p.isVisible('#chKeep'), 'Not part of a song yet: nothing was added, so it still says not saved');
  const title = await p.evaluate(() => SongCatcher.cur.idea.title);
  await p.click('#ideaSong button:has-text("Make it a song")'); await p.waitForSelector('#writeSong', { state: 'visible' });
  await p.evaluate(() => SCCore.navigate('capture')); await p.waitForTimeout(300);
  if (await p.evaluate(() => SCCore.view) === 'home') await p.click(`#ideaList >> text=${title}`);
  await p.waitForSelector('#chStrip .chip', { state: 'visible' });
  if (!(await p.isVisible('#chKeep'))) await p.click('#chStrip .chip');
  await p.click('#chToSong');
  await p.waitForFunction(() => document.querySelector('#chKeep').hidden, null, { timeout: 5000 }).then(() => ok(true, 'Added to a song: the line goes away'), async () => ok(false, 'Added to a song: the line goes away (' + await p.textContent('#chKeep') + ')'));
  await p.click('#chStrip .chip >> nth=2');
  ok(await p.isVisible('#chKeep'), 'Another tap after that: it says so again');

  // 3. Write first, on a page where no song has been opened
  await p.waitForTimeout(800); await p.reload(); await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.evaluate(() => SCCore.navigate('write'));
  await p.waitForSelector('#writeNone', { state: 'visible' });
  ok(await p.isVisible('#writeNew') && await p.isVisible('#writePick'), 'Write with no song open offers a new song and the list of songs');
  await p.screenshot({ path: path.join(OUT, 'write-first.png') });
  await p.click('#writePick'); await p.waitForFunction(() => SCCore.view === 'songs', null, { timeout: 5000 }).then(() => ok(true, 'Choose a song goes to the songs'), () => ok(false, 'Choose a song goes to the songs'));
  await p.evaluate(() => SCCore.navigate('write')); await p.click('#writeNew');
  await p.waitForSelector('#writeSong', { state: 'visible' });
  await p.tap('#wTitle'); await p.keyboard.type('River Road');
  ok(await p.inputValue('#wTitle') === 'River Road', 'Tapping the title and typing replaces the stand-in title');
  await p.tap('#wTitle'); await p.keyboard.press('End'); await p.keyboard.type(' Two');
  ok(await p.inputValue('#wTitle') === 'River Road Two', 'A real title is left alone when it is tapped');
  await p.waitForTimeout(1500); await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.db, null, { timeout: 15000 });
  await p.evaluate(() => SCCore.navigate('songs')); await p.waitForTimeout(500);
  ok(/River Road Two/.test(await p.textContent('body')), 'The song and its title are still there after a reload');
  ok(!errors.length, 'No page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
