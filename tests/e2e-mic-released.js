/* The microphone is let go when the device's audio will not start (Codex, Round 6 review, 2026-12-23). Claude, Opus 5.6
   (claude-opus-5-6), 2026-12-23. A fake microphone and a made-up audio fault only (Chromium, not Safari). Its own server, on any free port. */
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(__dirname, '..', 'song-catcher');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, s) => { const rel = new URL(q.url, 'http://x').pathname, f = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel)); if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); s.end(fs.readFileSync(f)); });
let pass = 0, fail = 0;
const log = (ok, m) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + m); };
const step = async (name, fn) => { try { await fn(); } catch (e) { log(false, name + ' stopped: ' + e.message.split('\n')[0]); } };
/* Keeps every microphone track handed out, and can make the audio engine sleep for good and refuse to be rebuilt. */
const fault = () => {
  window.__tracks = []; window.__asleep = false;
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (o) => { const s = await gum(o); window.__tracks.push(...s.getTracks()); return s; };
  const Real = window.AudioContext; let made = 0;
  window.AudioContext = class extends Real {
    constructor(...a) { if (window.__asleep && made++) throw new DOMException('too many audio engines (made up)', 'NotSupportedError'); super(...a); }
    get state() { return window.__asleep ? 'suspended' : super.state; }
    createMediaStreamSource(s) { if (window.__noSource) throw new DOMException('no source (made up)', 'InvalidStateError'); return super.createMediaStreamSource(s); }
  };
};
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const URL_ = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(__dirname, 'mary.wav')}`, '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async () => { const c = await browser.newContext({ serviceWorkers: 'block', permissions: ['microphone'], viewport: { width: 390, height: 844 } }); await c.addInitScript(fault); const p = await c.newPage(); p.setDefaultTimeout(12000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept()); await p.goto(URL_); await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home'); return { c, p }; };
  const live = (p) => p.evaluate(() => window.__tracks.filter((t) => t.readyState === 'live').length);
  await step('recording', async () => {
    const { c, p } = await open();
    await p.evaluate(() => { window.__asleep = true; }); await p.click('#btnRecord');
    await p.waitForFunction(() => window.__tracks.length > 0); await p.waitForTimeout(700);
    log(await live(p) === 0, 'when the audio engine will not start, the microphone is turned off (' + await live(p) + ' still on)');
    log(/audio would not start/.test(await p.locator('#notice').innerText()) && /turned off/.test(await p.locator('#notice').innerText()), 'and the message says so');
    log(await p.evaluate(async () => SCCore.view === 'home' && !SCCore.rec.active && !SCCore.rec.starting && (await SCCore.store.all('sessions')).length === 0), 'nothing is left half started, and nothing is offered for recovery');
    await p.evaluate(() => { window.__asleep = false; }); await p.click('#btnRecord');
    await p.waitForFunction(() => parseFloat((document.querySelector('#recCaptured').textContent.match(/· 0:(\d+)/) || [])[1]) >= 2, null, { timeout: 20000 }); await p.click('#btnStop'); await p.waitForFunction(() => SCCore.view === 'edit', null, { timeout: 20000 });
    log((await p.evaluate(async () => (await SCCore.store.all('ideas')).map((i) => i.duration)))[0] >= 2, 'the next tap on Record works and is saved'); log(await live(p) === 0, 'and the microphone is off again after Stop');
    await c.close();
  });
  await step('tuner', async () => {
    const { c, p } = await open(); await p.evaluate(() => { window.__noSource = true; SCCore.tabs.tuner ? SCCore.tabs.tuner() : 0; }); if (await p.evaluate(() => SCCore.view) !== 'tuner') await p.click('#tabTuner, [data-tab="tuner"]');
    await p.click('#tStart'); await p.waitForFunction(() => window.__tracks.length > 0); await p.waitForTimeout(500);
    log(await live(p) === 0 && /tuner could not start/.test(await p.locator('#notice').innerText()), 'the tuner also turns the microphone off, and says so');
    await p.evaluate(() => { window.__noSource = false; }); await p.click('#tStart'); await p.waitForTimeout(400); log(await live(p) === 1, 'and Start works on the next tap'); await p.click('#tStop'); log(await live(p) === 0, 'Stop turns it off');
    await c.close();
  });
  log(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close(); server.close(); console.log(`${pass} passed, ${fail} failed`); if (!fail) console.log('ALL PASSED'); process.exit(fail ? 1 : 0);
})();
