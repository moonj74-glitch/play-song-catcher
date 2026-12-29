// Accessibility and touch checks on phone-sized screens, light and dark, with the synthetic test melody only.
// Runs axe-core when it is installed (npm i axe-core, or AXE_PATH=<axe.min.js>); the other checks always run.
// Automated checks are not a substitute for VoiceOver on a real iPhone.
const { chromium } = require('./pw.js');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', 'song-catcher');
let AXE = process.env.AXE_PATH || ''; if (!AXE) { try { AXE = require.resolve('axe-core/axe.min.js'); } catch (e) { AXE = ''; } }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS  ' + m); } else { fail++; console.log('FAIL  ' + m); } };
const server = http.createServer((q, r) => { const u = new URL(q.url, 'http://x').pathname; const f = path.join(ROOT, u === '/' ? 'index.html' : decodeURIComponent(u)); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)); });
const AXE_SRC = AXE ? fs.readFileSync(AXE, 'utf8') : '';
async function axe(p, label) {
  if (!AXE_SRC) return;
  const v = await p.evaluate(async (src) => {
    if (!window.axe) new Function(src).call(window);
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] });
    return r.violations.map((x) => x.id + ' x' + x.nodes.length + ' ' + x.nodes.slice(0, 4).map((n) => n.target.join(' ') + ' {' + (n.any[0] ? n.any[0].message : '') + '}').join(' ; '));
  }, AXE_SRC).catch((e) => ['axe could not run: ' + e.message]);
  ok(v.length === 0, label + ': no axe violations' + (v.length ? ' — ' + v.join(' | ') : ''));
}
// Visible controls smaller than a fingertip (44 x 44 px), measured like a phone would show them.
const small = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.height && getComputedStyle(e).visibility !== 'hidden' && (b.width < 43.5 || b.height < 43.5); }).map((e) => { const b = e.getBoundingClientRect(); return (e.id || e.textContent.trim().slice(0, 20) || e.className) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height); }), sel);
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const b = await chromium.launch();
  for (const [colorScheme, width] of [['light', 390], ['dark', 390], ['light', 320]]) {
    const ctx = await b.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme, bypassCSP: true });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); const tag = colorScheme + ' ' + width;
    await p.goto(url); await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite);
    await axe(p, tag + ' home, first visit');
    await p.setInputFiles('#fileAudio', path.join(__dirname, 'mary.wav'));
    await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 60000 });
    await axe(p, tag + ' melody editor');
    const s1 = await small(p, '[data-transpose], #transposePlay, #pPlay, #pStop, #melodyStrip button');
    ok(s1.length === 0, tag + ': whole-melody and playback controls are fingertip sized' + (s1.length ? ' — ' + s1.join(', ') : ''));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(wide <= 1, tag + ': the editor does not scroll sideways (' + wide + ')');
    // Whole-melody transpose moves every note, keeps ids and timing, and never touches the recording.
    const snap = () => p.evaluate(async () => { const i = SongCatcher.cur.idea; return { notes: i.notes.map((n) => [n.id, n.midi, n.start, n.end]), crc: i.audioCrc, sha: i.audioSha256, size: i.audioSize }; });
    const before = await snap();
    await p.locator('[data-transpose="1"]').first().tap(); const up = await snap();
    ok(JSON.stringify(up.notes) === JSON.stringify(before.notes.map((n) => [n[0], n[1] + 1, n[2], n[3]])) && up.sha === before.sha && up.crc === before.crc && up.size === before.size, tag + ': one tap moves all ' + up.notes.length + ' notes a half step; timing and recording unchanged');
    await p.locator('[data-transpose="-1"]').first().tap(); ok(JSON.stringify(await snap()) === JSON.stringify(before), tag + ': and back again exactly');
    await p.locator('#transposePlay').tap(); await p.waitForSelector('.mchip.playing', { state: 'attached', timeout: 10000 }); await axe(p, tag + ' editor while playing'); await p.locator('#pStop').tap();
    // Keyboard: every scrolling panel can be reached and Space on a button presses it.
    for (const id of ['rollScroll', 'sheetScroll', 'keysScroll', 'tabScroll', 'fretScroll']) { await p.locator('#' + id).focus(); if (await p.evaluate(() => document.activeElement.id) !== id) ok(false, tag + ': ' + id + ' cannot take focus'); }
    await p.locator('#swSummary').focus(); await p.keyboard.press('Space'); ok(await p.evaluate(() => document.activeElement.id) === 'chordCardHeading', tag + ': Space on the summary goes to the chords');
    for (const tab of ['songs', 'write', 'perform', 'tuner', 'capture']) {
      await p.locator(`#nav [data-tab="${tab}"]`).tap(); await p.waitForFunction((t) => document.querySelector(`#nav [data-tab="${t}"]`).getAttribute('aria-current') === 'page', tab, { timeout: 5000 });
      await p.waitForTimeout(250); await axe(p, tag + ' ' + tab);
      const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(w <= 1, tag + ' ' + tab + ': does not scroll sideways (' + w + ')');
      const s = await small(p, 'main button, main .button, main select, main input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), main summary'); ok(s.length === 0, tag + ' ' + tab + ': controls are fingertip sized' + (s.length ? ' — ' + s.join(', ') : ''));
    }
    const s2 = await small(p, 'nav a, nav button'); ok(s2.length === 0, tag + ': menu buttons are fingertip sized' + (s2.length ? ' — ' + s2.join(', ') : ''));
    ok(errs.length === 0, tag + ': no page errors' + (errs.length ? ' — ' + errs[0] : '')); await ctx.close();
  }
  if (!AXE_SRC) console.log('note: axe-core is not installed, so its rules were NOT run');
  await b.close(); server.close(); console.log(`${pass} passed, ${fail} failed`); if (!fail) console.log("ALL PASSED"); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
