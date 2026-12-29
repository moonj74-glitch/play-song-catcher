// The repairs made on the public copy on December 14 (its 0.9.6 to 0.9.8), now in the source (0.10.7). Synthetic sound,
// real browser, own server on 8797. SC_ROOT points it at another build, to see it fail there.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher')), PORT = 8797;
let fails = 0;
const ok = async (m, f) => { let c = false, why = ''; try { c = !!(await f()); } catch (e) { why = ' (' + e.message.split('\n')[0].slice(0, 120) + ')'; } console.log((c ? 'PASS  ' : 'FAIL  ') + m + why); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(r);
});
function wav(secs) { // one channel: notes of a scale, half a second each
  const SR = 22050, n = SR * secs, b = Buffer.alloc(44 + n * 2), scale = [60, 62, 64, 65, 67, 69, 71, 72];
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / SR, k = Math.floor(t / 0.5), u = t - k * 0.5, hz = 440 * Math.pow(2, (scale[k % 8] - 69) / 12); b.writeInt16LE(u < 0.42 ? Math.round(9000 * Math.min(1, u / 0.02, (0.42 - u) / 0.02) * Math.sin(2 * Math.PI * hz * t)) : 0, 44 + i * 2); }
  return b;
}
(async () => {
  await new Promise((res) => server.listen(PORT, res));
  const browser = await chromium.launch(), c = await browser.newContext({ viewport: { width: 1200, height: 900 } }), p = await c.newPage(), errors = [];
  p.setDefaultTimeout(5000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
  const file = (s) => { const f = path.join(os.tmpdir(), 'sc-dec14-' + s + '.wav'); fs.writeFileSync(f, wav(s)); return f; };
  await p.setInputFiles('#fileAudio', file(4));
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 60000 });
  await ok('A one-channel recording hides the two split downloads and says why', async () => await p.isHidden('#fsVocal') && await p.isHidden('#fsInst') && await p.isVisible('#fsMono') && await p.isVisible('#fsChords'));
  await p.waitForTimeout(800);
  await ok('Closing the page while an edit waits to be stored asks first; once stored it does not', () => p.evaluate(async () => {
    const ask = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    const before = ask(), t = document.querySelector('#title') || document.querySelector('#edit input[type=text]');
    t.value = 'Waiting edit'; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true }));
    const during = ask(); await new Promise((r) => setTimeout(r, 1200)); const after = ask(); if (before || !during || after) throw new Error([before, during, after].join()); return true;
  }));
  await ok('…and the edit is stored', () => p.evaluate(async () => (await SCCore.store.get('ideas', SongCatcher.cur.idea.id)).title === 'Waiting edit'));
  await p.evaluate(async () => { const i = (await SCCore.store.all('ideas'))[0]; i.notes[0].edited = true; await SCCore.store.put('ideas', i); });
  await p.reload(); await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home');
  await p.getByRole('button', { name: 'Resume' }).click(); await p.waitForFunction(() => SongCatcher.cur && document.querySelector('#progress').hidden);
  await ok('A checked note shows ✓ in the list of notes', () => p.evaluate(() => [...document.querySelectorAll('#edit button')].some((b) => /^[A-G]♯?#?-?\d ✓$/.test(b.textContent.trim()))));
  await ok('Suggested chords are real buttons inside list items', () => p.evaluate(() => { const b = [...document.querySelectorAll('.chord-strip button.chip')]; return b.length > 0 && b.every((x) => !x.hasAttribute('role') && x.parentElement.getAttribute('role') === 'listitem'); }));
  await ok('Space on a button presses that button and does not start playback', async () => { await p.focus('#btnPart'); await p.keyboard.press('Space'); await p.waitForFunction(() => document.querySelector('#modal').open); const quiet = !(await p.evaluate(() => SongCatcher.playing)); await p.keyboard.press('Space').catch(() => {}); await p.evaluate(() => document.querySelector('#modal').open && document.querySelector('#modal').close()); return quiet; });
  // a long recording, so there is time to stop
  await p.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 60000 });
  await p.evaluate(() => document.querySelector('#modal').open && document.querySelector('#modal').close());
  await p.click('.brand').catch(() => {}); await p.waitForFunction(() => SCCore.view === 'home');
  await p.setInputFiles('#fileAudio', file(240)); await p.waitForSelector('#progress:not([hidden])', { timeout: 20000 });
  await ok('While notes are found: the stage is named, Stop has the focus, and the screen behind cannot be reached', () => p.evaluate(() => /Finding the notes/.test(document.querySelector('#pLabel').textContent) && document.activeElement.id === 'pCancel' && document.querySelector('main, #edit').closest('[inert]') !== null));
  await ok('Stop ends the search, keeps the recording and gives the screen back', async () => { await p.click('#pCancel'); await p.waitForTimeout(400); return p.evaluate(async () => document.querySelector('#progress').hidden && !document.querySelector('[inert]') && !!(await SCCore.store.get('audio', SongCatcher.cur.idea.id))); });
  await ok('No page errors ' + errors.join(' | '), async () => !errors.length);
  await browser.close(); server.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
