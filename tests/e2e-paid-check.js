// The findings of the code check of 2026-12-26, each made to happen in the running app (made-up songs only).
// Claude, Opus 5.6 (claude-opus-5-6), 0.10.9.
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const ROOT = path.resolve(__dirname, '..', 'song-catcher'), MARY = path.join(__dirname, 'mary.wav');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
let fails = 0;
const check = async (m, fn) => { let why = ''; try { const r = await fn(); if (r !== true) why = JSON.stringify(r); } catch (e) { why = String(e).slice(0, 400); } console.log((why ? 'FAIL  ' : 'PASS  ') + m + (why ? ' :: ' + why : '')); if (why) fails++; };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1000, height: 800 }, timezoneId: 'America/New_York' });
  await ctx.addInitScript(() => { window.__media = []; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!window.__media.includes(this)) window.__media.push(this); return play.call(this); }; });
  const url = 'http://127.0.0.1:' + server.address().port + '/', errors = [];
  const start = async () => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept()); await p.goto(url); await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view !== undefined && window.SCPerform); await p.waitForTimeout(150); return p; };
  const p = await start();
  const wait = (ms) => p.waitForTimeout(ms), closeModal = () => p.evaluate(() => { const m = document.querySelector('#modal'); if (m.open) m.close(); });
  const notice = () => p.evaluate(() => [...document.querySelectorAll('#notice, .notice')].map((x) => x.hidden ? '' : x.textContent).join(' '));
  const put = (s, v) => p.evaluate(([s, v]) => SCCore.store.put(s, v), [s, v]);
  const long = Array.from({ length: 90 }, (_, i) => `[G]Line ${i} of a [D]made-up song`).join('\n');
  const ids = await p.evaluate(async (long) => { const out = {}; for (const [k, f] of Object.entries({ a: { title: 'Alpha River', draft: long, durationSec: 360 }, b: { title: 'Bravo River', draft: '[C]Bravo words' }, c: { title: 'Charlie', draft: 'x' }, d: { title: 'Delta', draft: 'y' } })) { const s = SongLib.newSong(f); s.draft = f.draft; s.durationSec = f.durationSec || null; await SCCore.store.put('songs', s); out[k] = s.id; } return out; }, long);
  const mk = (name, songs) => p.evaluate(async ([name, songs]) => { const l = SongLib.newSetlist({ name }); for (const s of songs) l.items.push(SongLib.newSetItem(s)); l.updatedAt = Date.now() - 5000; await SCCore.store.put('setlists', l); return l.id; }, [name, songs]);
  const one = await mk('One', [ids.a]), two = await mk('Two', [ids.b]);
  const getSet = (id) => p.evaluate((id) => SCCore.store.get('setlists', id), id);
  const tab = (t, id) => p.evaluate(([t, id]) => SCCore.navigate(t, id), [t, id]);

  /* setlists: nothing is lost */
  await tab('perform');
  await check('an unchanged setlist never goes over what another tab saved', async () => {
    await p.click(`[data-set="${one}"]`); await wait(200);
    await p.evaluate(async ([id, s]) => { const l = await SCCore.store.get('setlists', id); l.items.push(SongLib.newSetItem(s)); l.updatedAt = Date.now(); await SCCore.store.put('setlists', l); }, [one, ids.b]);
    await p.click(`[data-set="${two}"]`); await wait(300); const n = (await getSet(one)).items.length; return n === 2 || n; });
  await check('a setlist deleted in another tab does not come back', async () => {
    const x = await mk('Gone', [ids.a]); await tab('perform'); await p.click(`[data-set="${x}"]`); await wait(200); await p.evaluate((x) => SCCore.store.del('setlists', x), x); await p.click(`[data-set="${two}"]`); await wait(300); return (await getSet(x)) === undefined; });
  await check('changes made in two tabs are both kept', async () => {
    await p.click(`[data-set="${one}"]`); await wait(200);
    await p.evaluate(async (id) => { const l = await SCCore.store.get('setlists', id); l.venue = 'Other tab hall'; l.updatedAt = Date.now() + 1; await SCCore.store.put('setlists', l); }, one);
    await p.fill('#sVenue', 'My hall'); await wait(700); const all = await p.evaluate(() => SCCore.store.all('setlists')), v = all.map((l) => l.venue);
    return (v.includes('Other tab hall') && v.includes('My hall') && /Both are kept/.test(await notice())) || v; });
  await check('a setlist that cannot be saved says so, and its changes stay on the screen', async () => {
    await p.click(`[data-set="${two}"]`); await wait(200);
    await p.evaluate(() => { window.__txn = SCCore.txn; window.__put = SCCore.store.put; SCCore.txn = (s, f) => (s.includes('setlists') ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : window.__txn(s, f)); SCCore.store.put = (s, v, k) => (s === 'setlists' ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : window.__put(s, v, k)); });
    await p.fill('#sVenue', 'Kept hall'); await wait(700); const t = await notice(); await p.evaluate(() => { SCCore.txn = window.__txn; SCCore.store.put = window.__put; });
    const said = /could not be saved/.test(t); await p.fill('#sVenue', 'Kept hall 2'); await wait(700); return (said && (await getSet(two)).venue === 'Kept hall 2') || t; });
  await check('a new setlist made in the evening has that evening’s date', async () => {
    const q = await start(); await q.clock.setFixedTime(new Date('2026-06-05T00:30:00Z')); await q.evaluate(() => SCCore.navigate('perform')); await q.click('#newSetlist'); await q.waitForTimeout(300); const d = await q.inputValue('#sDate'); await q.close(); return d === '2026-06-04' || d; });
  await check('fast typing in the add box gives each song once', async () => {
    await p.click(`[data-set="${two}"]`); await wait(150);
    return p.evaluate(async () => { const all = SCCore.store.all; let n = 0; SCCore.store.all = async (s) => { const r = await all(s); if (s === 'songs') await new Promise((x) => setTimeout(x, n++ ? 50 : 500)); return r; }; const i = document.querySelector('#sAddSearch'); for (const v of ['r', 'riv']) { i.value = v; i.dispatchEvent(new Event('input')); await new Promise((x) => setTimeout(x, 200)); } await new Promise((x) => setTimeout(x, 700)); SCCore.store.all = all; const t = [...document.querySelectorAll('#sAddResults li')].map((x) => x.textContent); i.value = ''; return (t.length === 2 && new Set(t).size === 2) || t; }); });

  /* on stage */
  const stage = async (id) => { await tab('write', id); await p.click('#wPerform'); await p.waitForFunction(() => SCCore.view === 'stage'); await wait(200); };
  const leave = async () => { await p.click('#stExit'); await p.click('#modal button:has-text("Leave")'); await wait(300); };
  await check('the length of a single song reaches the stage, for scrolling', async () => { await stage(ids.a); const d = await p.evaluate(() => SCPerform.perf.items[0].durationSec); return d === 360 || String(d); });
  await check('changing the text size keeps the place in the song', async () => { await p.evaluate(() => { const b = document.querySelector('#stChart'); b.scrollTop = b.scrollHeight / 2; }); await p.click('#stBigger'); await wait(200); const r = await p.evaluate(() => { const b = document.querySelector('#stChart'); return b.scrollTop / b.scrollHeight; }); return Math.abs(r - 0.5) < 0.05 || r; });
  await check('fast typing in Find on stage gives each song once', async () => { await p.click('#stFind'); return p.evaluate(async () => { const all = SCCore.store.all; let n = 0; SCCore.store.all = async (s) => { const r = await all(s); if (s === 'songs') await new Promise((x) => setTimeout(x, n++ ? 20 : 200)); return r; }; const i = document.querySelector('#stFindInput'); for (const v of ['r', 'ri', 'riv']) { i.value = v; i.dispatchEvent(new Event('input')); await new Promise((x) => setTimeout(x, 20)); } await new Promise((x) => setTimeout(x, 500)); SCCore.store.all = all; const t = [...document.querySelectorAll('#stFindResults li')].map((x) => x.textContent); i.value = ''; document.querySelector('#stFind').click(); return (t.length === 2 && new Set(t).size === 2) || t; }); });
  await leave();
  await check('a show whose place cannot be stored still goes to the next song', async () => {
    const s = await mk('Show', [ids.c, ids.d]); await tab('perform'); await p.click(`[data-set="${s}"]`); await wait(200); await p.click('#sStart'); await p.click('#modal button:has-text("Prepare and start")'); await p.waitForFunction(() => SCCore.view === 'stage'); await wait(200);
    await p.evaluate(() => { window.__put = SCCore.store.put; SCCore.store.put = (s, v, k) => (s === 'settings' ? Promise.reject(new Error('full')) : window.__put(s, v, k)); });
    await p.click('#stNext'); await wait(300); const t = await p.textContent('#stSong'); await p.evaluate(() => { SCCore.store.put = window.__put; }); await p.click('#stExit'); await p.click('#modal button:text-is("Leave")'); await wait(300); return t === 'Delta' || t; });
  await check('the saved stage text size is used when a show is the first thing opened', async () => { const old = await p.evaluate(() => SCCore.store.get('settings', 'chartLayout')); await put('settings', { key: 'chartLayout', value: { size: 32 } }); const q = await start(); await q.evaluate((id) => SCCore.tabs.stageSong(id), ids.b); await q.waitForTimeout(300); const n = await q.evaluate(() => SCPerform.perf.size); await q.evaluate(() => SCCore.store.del('settings', 'performance')); await q.close(); if (old) await put('settings', old); else await p.evaluate(() => SCCore.store.del('settings', 'chartLayout')); return n === 32 || n; });

  /* Write */
  await check('a song conflict has a way out', async () => {
    await tab('write', ids.c); await p.evaluate(async (id) => { const s = await SCCore.store.get('songs', id); s.draft = 'other tab words'; await SCCore.store.put('songs', s); }, ids.c);
    await p.fill('#wTitle', 'Mine'); await wait(700); await p.click('button:has-text("Drop my draft and load the saved song")'); await p.click('#modal button:has-text("Drop my draft")'); await wait(300);
    const d = await p.inputValue('#wDraft'); await tab('write', ids.b); await wait(200); return (d === 'other tab words' && (await p.inputValue('#wTitle')) === 'Bravo River') || d; });
  await check('filling in a song by import leaves it savable', async () => {
    await p.evaluate(async () => { const s = SongLib.newSong({ title: 'Fill Me', artist: 'Someone' }); s.artist = 'Someone'; await SCCore.store.put('songs', s); window.__f = s.id; }); const f = await p.evaluate(() => window.__f);
    await tab('write', f); await tab('songs'); await p.setInputFiles('#fileSongList', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('Title,Artist,Tempo\nFill Me,Someone,99\n') });
    await p.selectOption('#importPanel select[data-row]', 'fill'); await p.click('#importGo'); await wait(500);
    return p.evaluate(async () => { SCCore.lib.current.history.push({ id: 'h-x', at: 1, kind: 'note', text: 'show' }); const ok = await SCCore.lib.saveSong(true); return (ok && SCCore.lib.current.tempo === 99) || [ok, SCCore.lib.current.tempo]; }); });
  await check('a file goes to the song it was chosen for', async () => {
    await tab('write', ids.a); await p.evaluate(() => { const g = SCCore.store.get; window.__get = g; SCCore.store.get = async (s, k) => { const r = await g(s, k); if (s === 'files') await new Promise((x) => setTimeout(x, 500)); return r; }; });
    await p.setInputFiles('#wFile', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from([0x64, 0x6f, 0x6e, 0x92, 0x74]) }); await wait(80); await p.evaluate((id) => SCCore.lib.openSong(id), ids.b); await wait(1500); await p.evaluate(() => { SCCore.store.get = window.__get; });
    const n = await p.evaluate(async (i) => [(await SCCore.store.get('songs', i.a)).attachmentIds.length, (await SCCore.store.get('songs', i.b)).attachmentIds.length], ids); return (n[0] === 1 && n[1] === 0) || n; });
  await check('a list of attachments is never shown twice', async () => {
    await tab('write', ids.a); await wait(200); await p.evaluate(() => { const g = SCCore.store.get; window.__get = g; SCCore.store.get = async (s, k) => { const r = await g(s, k); if (s === 'files') await new Promise((x) => setTimeout(x, 200)); return r; }; });
    const b = p.locator('#wFiles button:has-text("when performing")'); await b.evaluate((x) => { x.click(); x.click(); }); await wait(700); await p.evaluate(() => { SCCore.store.get = window.__get; }); const n = await p.locator('#wFiles ul.files').count(); return n === 1 || n; });
  await check('a text file saved by an older Windows program reads correctly as the chart', async () => {
    await p.click('#wFiles button:has-text("Use the text as the chart")'); await p.click('#modal button:has-text("Replace the draft")'); await wait(200); const d = await p.inputValue('#wDraft'); await p.fill('#wDraft', long); await wait(600); return d === 'don’t' || d; });
  await check('a length that is not understood is not taken, and the old one stays', async () => { await p.fill('#wLength', 'three thirty'); await p.dispatchEvent('#wLength', 'change'); await wait(100); const r = [await p.inputValue('#wLength'), await p.evaluate(() => SCCore.lib.current.durationSec), await notice()]; return (r[0] === '6:00' && r[1] === 360 && /not understood/.test(r[2])) || r; });
  await check('the layout preview shows words only when that is chosen', async () => { await p.click('#wLayout'); await p.selectOption('#modal select:has(option[value="false"]:text("Words only"))', 'false'); await wait(100); const n = await p.locator('#modal .ch-chord').count(); await p.click('#modal button:has-text("Cancel")'); return n === 0 || n; });
  await check('the chord shapes follow the arrangement chosen for performance', async () => { await p.click('#wAddArr'); await p.locator('#wArrangements select[aria-label="Tuning"]').last().selectOption('dadgad'); await p.locator('#wArrangements input[name="perfArr"]').last().check(); await wait(150); const t = await p.textContent('#wShapes'); return /DADGAD/i.test(t) || t.slice(0, 120); });

  /* recordings */
  await tab('capture'); await wait(100); if (await p.evaluate(() => SCCore.view !== 'home')) await p.evaluate(() => SCCore.show('home'));
  await check('the file choosers can be reached with the keyboard', async () => { const seen = new Set(); await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); for (let i = 0; i < 90; i++) { await p.keyboard.press('Tab'); seen.add(await p.evaluate(() => document.activeElement && document.activeElement.id)); } const w = ['fileAudio', 'fileCheck', 'fileRestore'].filter((x) => !seen.has(x)); return w.length === 0 || w; });
  await p.setInputFiles('#fileAudio', MARY); await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 30000 });
  const idea = await p.evaluate(() => SongCatcher.cur.idea.id);
  const bars = () => p.evaluate(() => { const t = [...document.querySelectorAll('#sheet text[font-size="9"]')].map((x) => [x.textContent, +x.getAttribute('x')]); return t; });
  await check('the staff follows the tempo and numbers its bars correctly at two chords a bar', async () => {
    await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await p.fill('#chBpm', '80'); await p.dispatchEvent('#chBpm', 'change'); await wait(100); const a = await bars(); await p.fill('#chBpm', '120'); await p.dispatchEvent('#chBpm', 'change'); await wait(100); const b = await bars();
    if (!(a.length > 1 && b.length > 1 && b[1][1] < a[1][1] - 50)) return [a, b]; await p.selectOption('#chPer', 'half'); await wait(100); const h = await bars(); await p.selectOption('#chPer', 'bar'); if (JSON.stringify(h) !== JSON.stringify(b)) return ['half', h, b];
    await p.uncheck('#showBars'); await wait(100); const off = await bars(); await p.check('#showBars'); return off.length === 0 || off; });
  await check('changing a chord keeps the keyboard on that chord', async () => { await p.focus('#chStrip [data-seg="1"]'); await p.keyboard.press('Enter'); await wait(100); const s = await p.evaluate(() => document.activeElement && document.activeElement.dataset.seg); return s === '1' || String(s); });
  await check('the first note of an empty melody is a real button', async () => { const id = await p.evaluate(async () => { const s = structuredClone(await SCCore.store.get('ideas', SongCatcher.cur.idea.id)), a = await SCCore.store.get('audio', s.id); const notes = s.notes; s.id = 'idea-empty'; s.title = 'Empty'; s.notes = []; await SCCore.store.put('ideas', s); await SCCore.store.put('audio', a, s.id); window.__n = notes[0]; return s.id; }); await p.evaluate((id) => SCCore.openIdea(id), id); await wait(300);
    await p.evaluate(() => { SongCatcher.cur.idea.notes.push(Object.assign({}, window.__n)); document.querySelector('#showBars').click(); }); await p.evaluate(() => { const n = SongCatcher.cur.idea.notes[0]; SongCatcher.cur.sel = n.id; SongCatcher.act('check'); }); await wait(200); const t = await p.evaluate(() => { const c = document.querySelector('#melodyStrip').children[0]; return c.tagName + c.dataset.i; }); return t === 'BUTTON0' || t; });
  await check('an idea opens on a device too full to write to', async () => { await p.evaluate(async () => { await SCCore.saveNow(); SCCore.show('home'); window.__patch = SCCore.store.patch; SCCore.store.patch = () => Promise.reject(new DOMException('full', 'QuotaExceededError')); }); await p.evaluate((id) => SCCore.openIdea(id).catch(() => {}), idea); await wait(300); const v = await p.evaluate(() => { SCCore.store.patch = window.__patch; return [SCCore.view, SongCatcher.cur.idea.id]; }); return (v[0] === 'edit' && v[1] === idea) || v; });
  await check('a recording too long to decode says what to do instead of asking for a part', async () => { await p.evaluate(async () => { const s = structuredClone(await SCCore.store.get('ideas', 'idea-empty')); s.id = 'idea-long'; s.duration = 0; s.notes = []; s.analyzedAt = 0; s.analysisError = 'limit'; await SCCore.store.put('ideas', s); await SCCore.store.put('audio', { buf: new Uint8Array(2000).buffer, mime: 'audio/mp4', name: 'x.m4a' }, s.id); await SCCore.openIdea(s.id); }); await wait(300); const m = await p.textContent('#analysisMsg'); await p.evaluate(() => document.querySelector('#btnPart').click()); await wait(300); const open = await p.evaluate(() => document.querySelector('#modal').open), t = await notice(); if (open) await closeModal(); return (/too long/.test(m) && !/converting the file/i.test(m) && !open && /WAV/.test(t)) || [m, open, t]; });
  await check('a recording still being read does not start after Write is left', async () => { await p.evaluate(async ([a, i]) => { const s = await SCCore.store.get('songs', a); s.recordingIds = [i]; await SCCore.store.put('songs', s); }, [ids.d, idea]); await tab('write', ids.d); await wait(300);
    await p.evaluate(() => { window.__media.length = 0; const g = SCCore.store.get; window.__get = g; SCCore.store.get = async (s, k) => { const r = await g(s, k); if (s === 'audio') await new Promise((x) => setTimeout(x, 300)); return r; }; }); await p.click('#wRecordings button:has-text("Play")'); await tab('songs'); await wait(700); const n = await p.evaluate(() => { SCCore.store.get = window.__get; return window.__media.filter((m) => !m.paused).length; }); return n === 0 || n; });
  await check('the practice position moves on after it is used, and performing stops the recording', async () => { await tab('write', ids.d); await wait(300); await p.click('#wRecordings button:has-text("Play")'); await p.waitForFunction(() => window.__media.some((m) => !m.paused)); await p.evaluate(() => { const b = document.querySelector('.pp-bar'); b.focus(); b.value = '0.5'; b.dispatchEvent(new Event('input')); b.dispatchEvent(new Event('change')); }); await wait(900); const v = +(await p.inputValue('.pp-bar')); await p.click('#wPerform'); await p.waitForFunction(() => SCCore.view === 'stage'); await wait(200); const on = await p.evaluate(() => window.__media.filter((m) => !m.paused).length); return (v > 0.9 && on === 0) || [v, on]; });
  await check('no page errors', async () => errors.length === 0 || errors);
  await browser.close(); server.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
