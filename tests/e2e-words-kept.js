// The last change is kept when the page is closed, reloaded or left in the same instant, or hidden and never woken
// (0.10.13). Songs, ideas and setlists; made-up material only. SC_ROOT points the same checks at another copy.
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
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ' :: ' + String(e.message).split('\n').slice(0, 6).join(' ')); } };
(async () => {
  const browser = await chromium.launch(), errors = [];
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const tab = async (c) => { const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(url); await ready(p); return p; };
    const ready = async (p) => { await p.waitForFunction(() => window.SCCore && SCCore.lib && SCCore.view === 'home'); await p.waitForTimeout(150); };
    const fresh = () => browser.newContext({ serviceWorkers: 'block' });
    const left = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('song-catcher-left.')).length);
    const all = (p, kind) => p.evaluate((k) => SCCore.store.all(k), kind);
    // Makes one made-up record of the kind and opens it.
    const make = {
      songs: (p) => p.evaluate(async () => { const s = SongLib.newSong({ title: 'Made-up song', draft: 'First' }); await SCCore.store.put('songs', s); await SCCore.lib.openSong(s.id); return s.id; }),
      setlists: async (p) => { await p.evaluate(() => SCCore.navigate('perform')); await p.locator('#newSetlist').click(); await p.waitForFunction(() => !document.querySelector('#setEdit').hidden); return (await all(p, 'setlists'))[0].id; },
      ideas: (p) => p.evaluate(async () => { const i = SCCore.newIdea({ title: 'Made-up idea', analyzedAt: Date.now(), duration: 2 }); await SCCore.store.put('ideas', i); await SCCore.store.put('audio', { buf: new Uint8Array([1, 2, 3]).buffer, mime: 'audio/wav', name: 'made-up.wav' }, i.id); await SCCore.openIdea(i.id); return i.id; }),
    };
    const box = { songs: '#wDraft', setlists: '#sVenue', ideas: '#title' }, field = { songs: 'draft', setlists: 'venue', ideas: 'title' };
    // Types into the kind's box and leaves in the same instant. twice: with an earlier save of the same thing under way.
    const typeAndLeave = async (p, kind, text, how, twice) => p.evaluate(async ([sel, text, how, twice]) => {
      const e = document.querySelector(sel), type = (t) => { e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
      if (twice) { type('Half'); await new Promise((r) => setTimeout(r, twice)); }
      type(text);
      if (how === 'reload') { location.reload(); return; }
      // Hidden, and put to sleep before any answer from the device's storage arrives.
      IDBObjectStore.prototype.put = () => { throw new Error('asleep'); };
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, [box[kind], text, how, twice || 0]).catch(() => {});
    for (const kind of ['songs', 'setlists', 'ideas']) for (const how of ['reload', 'hidden']) await check(`${kind}: the last change is there after ${how === 'reload' ? 'reloading at once' : 'the page was hidden and never woke'}, also with an earlier save under way`, async () => {
      for (const twice of [0, 401]) {
        const c = await fresh(), p = await tab(c); await make[kind](p); await p.waitForTimeout(100);
        await typeAndLeave(p, kind, 'Newest words', how, twice); if (how === 'reload') await p.waitForTimeout(500); await p.close();
        const q = await tab(c), got = await all(q, kind);
        assert.deepEqual(got.map((r) => r[field[kind]]), ['Newest words'], `${kind} ${how} ${twice}`); assert.equal(await left(q), 0, 'nothing is left waiting'); await c.close();
      }
    });
    for (const kind of ['songs', 'setlists', 'ideas']) await check(`${kind}: changed in another tab meanwhile: that one stays as it is, and the last change is kept beside it and named`, async () => {
      const c = await fresh(), p = await tab(c), id = await make[kind](p), o = await tab(c); await p.waitForTimeout(100);
      await o.evaluate(([k, id, f]) => SCCore.store.edit(k, id, (r) => { r[f] = 'From the other tab'; r.updatedAt += 5000; }), [kind, id, field[kind]]);
      await typeAndLeave(p, kind, 'Newest words', 'hidden'); await p.close();
      const q = await tab(c), got = await all(q, kind); assert.equal(got.length, 2);
      assert.equal(got.find((r) => r.id === id)[field[kind]], 'From the other tab'); const copy = got.find((r) => r.id !== id);
      assert.ok(copy[field[kind]].startsWith('Newest words')); assert.match(copy.title || copy.name, /\(my last changes\)$/);
      assert.match(await q.locator('body').innerText(), /Your last changes were kept/); assert.equal(await left(q), 0);
      if (kind === 'ideas') assert.deepEqual(await q.evaluate(async (id) => [...new Uint8Array((await SCCore.store.get('audio', id)).buf)], copy.id), [1, 2, 3]);
      await c.close();
    });
    await check('An ordinary save leaves nothing waiting, and hiding and coming back changes nothing', async () => {
      const c = await fresh(), p = await tab(c); await make.songs(p);
      await p.locator('#wDraft').fill('Ordinary'); await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
      await p.waitForTimeout(500); assert.equal(await left(p), 0); await p.locator('#wDraft').fill('Ordinary, and more'); await p.waitForTimeout(700);
      assert.equal(await p.locator('#wSave').textContent(), '✓ Saved on this device'); assert.equal((await all(p, 'songs'))[0].draft, 'Ordinary, and more'); assert.equal(await left(p), 0); await c.close();
    });
    await check('Its own save got through after all: nothing is written twice and no copy is made', async () => {
      const c = await fresh(), p = await tab(c); await make.songs(p); await p.locator('#wDraft').fill('Got through');
      await p.evaluate(() => SCCore.keepLeft('songs', SCCore.lib.current, ['made-up'], true)); const key = await p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('song-catcher-left.')));
      await p.waitForTimeout(700); await p.evaluate(([k, v]) => localStorage.setItem(k, v), key); await p.close();
      const q = await tab(c); assert.deepEqual((await all(q, 'songs')).map((s) => s.draft), ['Got through']); assert.equal(await left(q), 0); await c.close();
    });
    await check('Something unreadable there is cleared away, other things in that store are not touched, and the app opens', async () => {
      const c = await fresh(), p = await tab(c); await p.evaluate(() => { localStorage.setItem('song-catcher-left.songs.x.y', '{half'); localStorage.setItem('song-catcher-left.nothing.x.y', '{"v":1,"kind":"nothing","base":[],"record":{"id":"x"}}'); localStorage.setItem('someone-else', 'stays'); }); await p.close();
      const q = await tab(c); assert.equal(await left(q), 0); assert.equal(await q.evaluate(() => localStorage.getItem('someone-else')), 'stays'); assert.equal((await all(q, 'songs')).length, 0); await c.close();
    });
    await check('With that store refused, songs are saved as before', async () => {
      const c = await fresh(); await c.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('refused'); }; }); const p = await tab(c); await make.songs(p);
      await p.locator('#wDraft').fill('Still saved'); await p.waitForTimeout(700); assert.equal((await all(p, 'songs'))[0].draft, 'Still saved'); await c.close();
    });
    await check('No page errors', async () => assert.deepEqual(errors.filter((e) => e !== 'asleep'), []));
  } finally { await browser.close(); server.close(); }
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
})();
