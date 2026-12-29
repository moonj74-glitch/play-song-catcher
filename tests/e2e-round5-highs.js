/* Round 5 findings SC-1, SC-2 and SC-3 (Claude Code's review of 2026-12-23), as steps a person would take. Claude, Opus 5.6
   (claude-opus-5-6), 2026-12-23. Made-up songs and a fake microphone only (Chromium, not Safari). Its own server, on any free port. */
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(__dirname, '..', 'song-catcher');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, s) => { const rel = new URL(q.url, 'http://x').pathname, f = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel)); if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); s.end(fs.readFileSync(f)); });
let pass = 0, fail = 0;
const log = (ok, m) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + m); };
const step = async (name, fn) => { try { await fn(); } catch (e) { log(false, name + ' stopped: ' + e.message.split('\n')[0]); } };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const URL_ = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(__dirname, 'mary.wav')}`, '--autoplay-policy=no-user-gesture-required'] });
  const context = async (init) => { const c = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, permissions: ['microphone'] }); if (init) await c.addInitScript(init); return c; };
  const errors = [];
  const open = async (c) => { const p = await c.newPage(); p.setDefaultTimeout(12000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept()); await p.goto(URL_); await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home'); return p; };
  const song = async (p, words) => { const id = await p.evaluate(async (w) => { const s = SongLib.newSong({ title: 'Made-up song' }); s.draft = w; await SCCore.store.put('songs', s); return s.id; }, words); await p.evaluate((id) => SCCore.lib.openSong ? SCCore.lib.openSong(id) : SCCore.tabs.write(id), id); await p.waitForSelector('#writeSong:not([hidden])'); return id; };
  const stored = (p, id) => p.evaluate((id) => SCCore.store.get('songs', id), id);
  const noRoom = (p) => p.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { const r = window.__put.apply(this, a); this.transaction.abort(); return r; }; /* a full device undoes the whole write */ });
  const read = async (dl) => JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));

  await step('SC-1', async () => {
    const c = await context(), p = await open(c), id = await song(p, 'first line');
    // the review's timing case, made certain: a lyric line is stored after the file is made and just before the copy is marked
    await p.evaluate((id) => { const st = SCCore.store; let done = false; for (const m of ['put', 'patch']) { const real = st[m]; st[m] = async (s, ...rest) => { if (s === 'songs' && !done) { done = true; await SCCore.txn(['songs'], (t) => { const o = t.objectStore('songs'), r = o.get(id); r.onsuccess = () => { r.result.draft += '\nadded while copying'; o.put(r.result); }; }); } return real(s, ...rest); }; } }, id);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#wCopy')]); await p.waitForFunction(async (id) => (await SCCore.store.get('songs', id)).exportRequestedAt > 0, id);
    const s = await stored(p, id); log(/added while copying/.test(s.draft), 'SC-1: a line stored while a song copy is being made is still there afterwards');
    log((await read(dl)).songs[0].draft === 'first line', 'SC-1: the file holds the song as it was when the copy was asked for'); log(s.exportRequestedKey !== await p.evaluate((s) => SongLib.songKey(s), s), 'SC-1: the copy mark does not claim to cover the newer line'); await c.close();
    const c2 = await context(), q = await open(c2), id2 = await song(q, 'verse one');
    await q.evaluate((id) => { const st = SCCore.store; let done = false; for (const m of ['put', 'patch']) { const real = st[m]; st[m] = async (s, ...rest) => { if (s === 'songs' && !done) { done = true; await SCCore.txn(['songs'], (t) => { const o = t.objectStore('songs'), r = o.get(id); r.onsuccess = () => { r.result.draft += '\nadded during backup'; o.put(r.result); }; }); } return real(s, ...rest); }; } }, id2);
    const [bk] = await Promise.all([q.waitForEvent('download'), q.evaluate(() => { SCCore.exportBackup(); })]); await q.waitForFunction(async (id) => (await SCCore.store.get('songs', id)).exportRequestedAt > 0, id2); log(/added during backup/.test((await stored(q, id2)).draft) && (await read(bk)).songs.length === 1, 'SC-1: the same during a full backup'); await c2.close();
  });
  await step('SC-3', async () => {
    const c = await context(), p = await open(c), id = await song(p, 'stored words'); await noRoom(p);
    await p.fill('#wDraft', 'typed while the device is full'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('#wSave').textContent));
    const dl = await Promise.all([p.waitForEvent('download', { timeout: 6000 }).catch(() => null), p.click('#wCopy')]).then((x) => x[0]);
    log(!!dl && (await read(dl)).songs[0].draft === 'typed while the device is full', 'SC-3: with a full device, the song copy button gives a file with the typed words');
    if (dl) { await p.waitForTimeout(300); log(/NOT saved on this device/.test(await p.locator('#notice').innerText()), 'SC-3: and says plainly that they are not saved here'); log((await stored(p, id)).draft === 'stored words' && !(await stored(p, id)).exportRequestedAt, 'SC-3: the stored song is unchanged and not marked as copied'); }
    await c.close();
    const c2 = await context(), q = await open(c2); await song(q, 'a verse'); await q.evaluate(() => SCCore.lib.saveSong && SCCore.lib.saveSong()); await noRoom(q);
    const bk = await Promise.all([q.waitForEvent('download', { timeout: 6000 }).catch(() => null), q.evaluate(() => { SCCore.exportBackup(); })]).then((x) => x[0]); log(!!bk && (await read(bk)).songs[0].draft === 'a verse', 'SC-3: a full device can still make a full backup'); await c2.close();
  });
  const secsOf = (p) => p.evaluate(async () => (await SCCore.store.all('ideas')).map((i) => i.duration));
  const recording = async (p, secs) => { await p.click('#btnRecord'); await p.waitForFunction((s) => parseFloat((document.querySelector('#recCaptured').textContent.match(/· 0:(\d+)/) || [])[1]) >= s, secs, { timeout: 20000 }); };
  const stop = async (p) => { await p.click('#btnStop'); await p.waitForFunction(() => SCCore.view === 'edit' || (SCCore.view === 'home' && !document.querySelector('#notice').hidden), null, { timeout: 20000 }); };
  for (const [how, init] of [['browser locks', null], ['no browser locks', () => Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined })]]) await step('SC-2 with ' + how, async () => {
    const c = await context(init), A = await open(c); await recording(A, 3); const B = await open(c); await B.waitForTimeout(1800);
    const rb = B.getByRole('button', { name: 'Recover it' }); const offered = await rb.count(); log(offered === 0, `SC-2 (${how}): a second window does not offer the take still being made as unfinished`);
    if (offered) await rb.click(); else log(/being made in another Song Catcher window/.test(await B.locator('#recovery').innerText()), `SC-2 (${how}): it says a recording is being made in the other window`);
    await A.waitForTimeout(2500); const captured = await A.evaluate(() => parseFloat(document.querySelector('#recCaptured').textContent.match(/^0:(\d+)/)[1])); await stop(A); const d = await secsOf(A);
    log(d.length >= 1 && Math.max(...d) >= captured, `SC-2 (${how}): Stop keeps the whole take (${captured} s captured, ${d.map((x) => x.toFixed(1)).join(', ')} s stored)`);
    if (!init && !offered) { await B.bringToFront(); await B.waitForFunction(() => document.querySelector('#recovery').hidden, null, { timeout: 8000 }); log(true, 'SC-2: the second window clears the message by itself once the take is saved'); }
    await c.close();
  });
  await step('SC-2 taken anyway', async () => {
    const c = await context(), A = await open(c); await recording(A, 3);
    await A.evaluate(async () => { const s = await SCCore.store.all('sessions'), k = await SCCore.store.keys('chunks'); await SCCore.txn(['sessions', 'chunks'], (t) => { for (const x of s) t.objectStore('sessions').delete(x.id); for (const x of k) t.objectStore('chunks').delete(x); }); }); // what an older version in another window would do
    await A.waitForTimeout(2200); const captured = await A.evaluate(() => parseFloat(document.querySelector('#recCaptured').textContent.match(/^0:(\d+)/)[1])); await stop(A); const d = await secsOf(A);
    log(d.length === 1 && d[0] >= captured, `SC-2: even if another window removes the stored pieces, Stop saves the whole take (${captured} s captured, ${d.map((x) => x.toFixed(1)).join(', ') || 'nothing'} stored)`); if (d.length) log((await A.evaluate(async () => (await SCCore.store.keys('chunks')).length)) === 0, 'SC-2: and leaves no stray pieces behind'); await c.close();
  });
  await step('SC-2 really unfinished', async () => {
    const c = await context(), A = await open(c); await recording(A, 3); await A.close({ runBeforeUnload: false }); const B = await open(c); await B.getByRole('button', { name: 'Recover it' }).click(); await B.waitForFunction(() => SCCore.view === 'edit'); const d = await secsOf(B); log(d.length === 1 && d[0] >= 2.5, `SC-2: a window that closed mid-take still leaves it to be recovered (${d.map((x) => x.toFixed(1))} s)`); await c.close();
  });
  log(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close(); server.close(); console.log(`${pass} passed, ${fail} failed`); if (!fail) console.log('ALL PASSED'); process.exit(fail ? 1 : 0);
})();
