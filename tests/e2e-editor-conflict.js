const assert = require('node:assert/strict');
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(__dirname, '..', 'song-catcher');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const rel = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
(async () => {
  const browser = await chromium.launch();
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
    const a = await context.newPage(), b = await context.newPage(), errors = [];
    for (const page of [a, b]) {
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await page.waitForFunction(() => window.SCCore?.db && SCCore.view === 'home');
    }
    const id = await a.evaluate(async () => {
      const idea = SCCore.newIdea({ title: 'Synthetic original', analyzedAt: 1, duration: 1,
        notes: [{ id: 'n', midi: 60, start: 0, end: .5, edited: true }] });
      await SCCore.store.put('ideas', idea);
      return idea.id;
    });
    const open = page => page.evaluate(id => SCCore.openIdea(id), id);
    const title = () => b.evaluate(async id => (await SCCore.store.get('ideas', id))?.title, id);
    const save = async (page, value) => {
      await page.locator('#title').fill(value);
      return page.evaluate(() => SCCore.saveNow());
    };
    await open(a); await open(b);
    assert.equal(await save(b, 'Synthetic newer'), true);
    assert.equal(await a.evaluate(() => SCCore.navigate('capture')), true);
    assert.equal(await title(), 'Synthetic newer');
    console.log('PASS unchanged stale tab does not overwrite a newer save on departure');

    await open(a);
    assert.equal(await save(b, 'Synthetic latest'), true);
    assert.equal(await save(a, 'Synthetic conflicting draft'), false);
    assert.equal(await title(), 'Synthetic latest');
    assert.equal(await a.locator('#saveState').textContent(), 'Not saved');
    assert.equal(await a.evaluate(() => SCCore.navigate('capture')), false);
    assert.equal(await a.evaluate(() => SCCore.cur.idea.title), 'Synthetic conflicting draft');
    assert.equal(await a.evaluate(() => SCCore.view), 'edit');
    console.log('PASS stale edit is refused, newer row survives, the editor retains its draft');
    const recovery = a.waitForEvent('download');
    await a.getByRole('button', { name: 'Download recovery notes', exact: true }).click();
    const file = await recovery;
    const contents = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
    assert.equal(contents.idea.title, 'Synthetic conflicting draft');
    assert.equal(contents.idea.notes[0].midi, 60);
    console.log('PASS explicit recovery download contains the refused local draft and notes');

    await a.reload(); await a.waitForFunction(() => SCCore.db && SCCore.view === 'home');
    await open(a);
    await b.evaluate(async id => {
      const row = await SCCore.store.get('ideas', id);
      row.verifiedAt = 123; row.verifiedKey = 'synthetic-proof';
      await SCCore.store.put('ideas', row);
    }, id);
    assert.equal(await save(a, 'Synthetic fresh'), true);
    assert.equal(await title(), 'Synthetic fresh');
    assert.equal(await b.evaluate(async id => (await SCCore.store.get('ideas', id)).verifiedAt, id), 123);
    console.log('PASS current editor saves successfully and preserves independently updated metadata');

    await b.evaluate(id => SCCore.store.del('ideas', id), id);
    assert.equal(await save(a, 'Synthetic after deletion'), false);
    assert.equal(await title(), undefined);
    assert.equal(await a.evaluate(() => SCCore.cur.idea.title), 'Synthetic after deletion');
    console.log('PASS deleted ideas are not resurrected by an old editor');
    // An upgrade must not announce a successful save or close the only editor
    // holding a refused draft. Use an actual versionchange event in this disposable context.
    await b.evaluate(() => {
      window.upgradeState = 'requested';
      const request = indexedDB.open('song-catcher', 3);
      request.onblocked = () => { window.upgradeState = 'blocked'; };
      request.onsuccess = () => { window.upgradeState = 'complete'; request.result.close(); };
    });
    await b.waitForFunction(() => window.upgradeState === 'blocked');
    assert.equal(await a.locator('#saveState').textContent(), 'Not saved');
    assert.equal(await a.evaluate(() => SCCore.cur.idea.title), 'Synthetic after deletion');
    assert.match(await a.locator('#notice').textContent(), /changed or removed in another tab/);
    await a.close();
    await b.waitForFunction(() => window.upgradeState === 'complete');
    console.log('PASS database upgrade waits while the refused draft is still recoverable');
    assert.deepEqual(errors, []);
    console.log('PASS no unhandled page errors');
    console.log('ALL PASSED');
    await context.close();
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });