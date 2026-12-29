// Removing an attachment, and deleting a song: the song is saved first, the file goes after it (0.10.8, from the
// Perplexity review of a29282e). Made-up songs and files. SC_ROOT points the same checks at another copy.
const assert = require('node:assert/strict');
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const rel = new URL(req.url, 'http://localhost').pathname, f = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel));
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
let bad = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ' :: ' + String(e.message).split('\n').slice(0, 3).join(' ')); } };
(async () => {
  const browser = await chromium.launch();
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const errors = [], url = 'http://127.0.0.1:' + server.address().port + '/';
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
    const tab = async () => { const p = await context.newPage(); p.on('pageerror', (e) => { errors.push(e.message); if (process.env.SHOW) console.log('ERR', e.stack || e.message); }); p.setDefaultTimeout(6000); await p.goto(url); await p.waitForFunction(() => window.SCCore?.db && SCCore.view === 'home'); return p; };
    const a = await tab(), b = await tab();
    const make = (o) => a.evaluate(async (o) => { const s = SongLib.newSong({ title: 'Made-up song', draft: 'Words', attachmentIds: o.ids, performAttachmentIds: o.stage || [] });
      for (const id of o.ids) if (!await SCCore.store.get('files', id)) { const buf = new TextEncoder().encode('Made-up chart ' + id).buffer; await SCCore.store.put('files', { id, songId: s.id, name: id + '.txt', mime: 'text/plain', size: buf.byteLength, crc: SC.crc32(new Uint8Array(buf)), buf, addedAt: 1, role: 'attachment' }); }
      await SCCore.store.put('songs', s); return s.id; }, o);
    const open = (p, id) => p.evaluate((id) => SCCore.lib.openSong(id), id);
    const song = (id) => b.evaluate((id) => SCCore.store.get('songs', id), id);
    const file = (id) => b.evaluate(async (id) => !!await SCCore.store.get('files', id), id);
    const leave = (p) => p.evaluate(() => SCCore.navigate('songs'));
    const remove = async (p, fid) => { await p.locator(`[data-file="${fid}"]`).getByRole('button', { name: 'Remove', exact: true }).click(); await p.locator('#modal').getByRole('button', { name: 'Remove', exact: true }).click(); await p.waitForTimeout(700); };
    const deleteSong = async (p) => { await p.evaluate(() => document.querySelector('#wDelete').click()); await p.locator('#modal').getByRole('button', { name: 'Delete', exact: true }).click(); await p.waitForTimeout(500); };

    await check('A plain removal: the saved song lets go of it, then the file goes, and the history says so', async () => {
      const id = await make({ ids: ['f1', 'f2'], stage: ['f1'] }); await open(a, id); await remove(a, 'f1');
      const s = await song(id); assert.deepEqual(s.attachmentIds, ['f2']); assert.deepEqual(s.performAttachmentIds, []); assert.equal(await file('f1'), false); assert.equal(await file('f2'), true);
      assert.match(s.history.at(-1).text, /^Removed attachment “f1\.txt”$/); assert.equal(await a.locator('#wSave').textContent(), '✓ Saved on this device'); await leave(a); });
    await check('The song was changed in another tab: nothing is deleted, the attachment is back on screen, and it says why', async () => {
      const id = await make({ ids: ['g1'], stage: ['g1'] }); await open(a, id); await open(b, id); await b.locator('#wDraft').fill('Newer words'); assert.equal(await b.evaluate(() => SCCore.lib.saveSong()), true);
      await remove(a, 'g1'); assert.equal(await file('g1'), true, 'the file is kept'); const s = await song(id); assert.deepEqual(s.attachmentIds, ['g1']); assert.equal(s.draft, 'Newer words');
      assert.equal(await a.locator('[data-file="g1"]').count(), 1); assert.match(await a.locator('[data-file="g1"]').textContent(), /shown when performing/); assert.match(await a.locator('#notice').textContent(), /was not removed.*Nothing was deleted/);
      assert.deepEqual(await a.evaluate(() => SCCore.lib.current.history.filter((h) => /Removed attachment/.test(h.text)).length), 0); });
    await check('With nothing else unsaved the song can be left, opened again, and the attachment removed', async () => {
      assert.equal(await leave(a), true); const id = await a.evaluate(async () => (await SCCore.store.all('songs')).find((s) => s.attachmentIds.includes('g1')).id); await leave(b); await open(a, id); await remove(a, 'g1');
      assert.equal(await file('g1'), false); assert.deepEqual((await song(id)).attachmentIds, []); assert.equal((await song(id)).draft, 'Newer words'); await leave(a); });
    await check('With other unsaved words too, they stay on screen and the recovery song has them and the attachment', async () => {
      const id = await make({ ids: ['h1'] }); await open(a, id); await b.evaluate(async (id) => { const s = await SCCore.store.get('songs', id); s.draft = 'Other tab'; await SCCore.store.put('songs', s); }, id);
      await a.locator('#wDraft').fill('My unsaved words'); await remove(a, 'h1'); assert.equal(await file('h1'), true); assert.equal(await a.locator('#wDraft').inputValue(), 'My unsaved words'); assert.equal(await a.locator('#wSave').textContent(), 'Not saved');
      const dl = a.waitForEvent('download'); await a.getByRole('button', { name: 'Download recovery song', exact: true }).click(); const r = JSON.parse(fs.readFileSync(await (await dl).path(), 'utf8'));
      assert.equal(r.song.draft, 'My unsaved words'); assert.deepEqual(r.song.attachmentIds, ['h1']); await a.reload(); await a.waitForFunction(() => window.SCCore?.db); });
    await check('A full device: the save fails, and the file is still there', async () => {
      const id = await make({ ids: ['i1'] }); await open(a, id); await a.evaluate(() => { const put = IDBObjectStore.prototype.put; window.__put = put; IDBObjectStore.prototype.put = function (...x) { if (this.name === 'songs') { const r = put.apply(this, x); this.transaction.abort(); return r; } return put.apply(this, x); }; });
      await remove(a, 'i1'); await a.evaluate(() => { IDBObjectStore.prototype.put = window.__put; }); assert.equal(await file('i1'), true); assert.deepEqual((await song(id)).attachmentIds, ['i1']); assert.equal(await a.locator('[data-file="i1"]').count(), 1);
      await remove(a, 'i1'); assert.equal(await file('i1'), false); assert.deepEqual((await song(id)).attachmentIds, []); await leave(a); });
    await check('A file that another song uses stays, and goes with the last song that uses it', async () => {
      const x = await make({ ids: ['j1'] }), y = await make({ ids: ['j1'] }); await open(a, x); await remove(a, 'j1'); assert.equal(await file('j1'), true); assert.match((await song(x)).history.at(-1).text, /still kept on this device/);
      await leave(a); await open(a, y); await remove(a, 'j1'); assert.equal(await file('j1'), false); await leave(a); });
    await check('A file that a prepared show uses stays, marked for the show', async () => {
      const id = await make({ ids: ['k1'] }); await a.evaluate(async (id) => { const l = SongLib.newSetlist ? SongLib.newSetlist({ name: 'Made-up show' }) : { id: 'set1', name: 'Made-up show', items: [] }; l.snapshot = { at: 1, items: [{ songId: id, text: '', attachmentIds: ['k1'] }] }; await SCCore.store.put('setlists', l); }, id);
      await open(a, id); await remove(a, 'k1'); assert.equal(await b.evaluate(async () => (await SCCore.store.get('files', 'k1')).keptForShow), true); await leave(a); });
    await check('Deleting a song takes its files too, also one attached in another tab', async () => {
      const id = await make({ ids: ['l1'] }); await open(a, id); await b.evaluate(async (id) => { const f = await SCCore.store.get('files', 'l1'); f.id = 'l2'; await SCCore.store.put('files', f); const s = await SCCore.store.get('songs', id); s.attachmentIds.push('l2'); await SCCore.store.put('songs', s); }, id);
      await deleteSong(a); assert.equal(await song(id), undefined); assert.equal(await file('l1'), false); assert.equal(await file('l2'), false); });
    await check('A song that cannot be deleted keeps its files, and it says so', async () => {
      const id = await make({ ids: ['m1'] }); await open(a, id); await a.evaluate(() => { const del = IDBObjectStore.prototype.delete; window.__del = del; IDBObjectStore.prototype.delete = function (...x) { if (this.name === 'songs') throw new DOMException('no', 'UnknownError'); return del.apply(this, x); }; });
      await deleteSong(a); await a.evaluate(() => { IDBObjectStore.prototype.delete = window.__del; }); assert.ok(await song(id)); assert.equal(await file('m1'), true); assert.match(await a.locator('#notice').textContent(), /could not delete “Made-up song”.*still here/); });
    await check('No unhandled errors', async () => assert.deepEqual(errors, []));
    console.log(bad ? bad + ' FAILED' : 'ALL PASSED');
  } finally { await browser.close(); server.close(); }
  process.exitCode = bad ? 1 : 0;
})().catch((e) => { console.error(e); server.close(); process.exitCode = 1; });
