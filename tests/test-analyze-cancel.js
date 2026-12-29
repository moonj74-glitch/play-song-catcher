/* F4 regression: analyze() navigation cancellation must not leave the
   "Finding the notes" overlay visible, and an older task must never hide a
   newer task's overlay. Synthetic vm fixture: no browser, no real audio,
   no personal files. Run: node tests/test-analyze-cancel.js */
const assert = require('assert'), fs = require('fs'), vm = require('vm');
const SC = require('../song-catcher/detect.js');

let passed = 0;
const ok = (name) => { passed++; console.log('PASS  ' + name); };

function makeCtx() {
  const elements = {};
  const el = (sel) => elements[sel] || (elements[sel] = { style: {}, hidden: true, addEventListener() {}, appendChild() {}, setAttribute() {}, focus() {}, textContent: "" });
  const document = {
    readyState: 'loading', querySelector: el, querySelectorAll: () => [],
    addEventListener() {}, hidden: false, visibilityState: 'visible',
    body: { children: [], appendChild() {}, classList: { add() {}, remove() {}, toggle() {} } },
  };
  const ctx = {
    SC, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, DataView, Math, Date, console,
    structuredClone, setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame() {}, devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }), navigator: {}, location: { protocol: 'http:' },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    document, indexedDB: undefined, fetch: async () => { throw new Error('no network in tests'); },
  };
  ctx.window = { SongLib: {}, SC, addEventListener() {} };
  ctx.globalThis = ctx;
  return ctx;
}

// Load app.js with test hooks injected; stub the closure internals analyze() uses.
function loadApp(ctx, stubs) {
  let source = fs.readFileSync(require.resolve('../song-catcher/app.js'), 'utf8');
  source = source.replace(
    "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();",
    'window.testHooks={analyze, setCur:(e)=>{cur=e;}, getCur:()=>cur, getSerial:()=>analysisSerial, invalidateDepartedAnalysis};'
  );
  const sigs = [
    ['function notice(text, keep, actions) {', 'notice'],
    ['function changed() {', 'changed'],
    ['function renderAll() {', 'renderAll'],
    ['function pushUndo(wholeSong = false) {', 'pushUndo'],
    ['function stopPlayback() {', 'stopPlayback'],
    ['async function decodeAudio(id) {', 'decodeAudio'],
  ];
  for (const [sig, name] of sigs) {
    assert.ok(source.includes(sig), 'missing signature: ' + sig);
    source = source.replace(sig, sig + ` if (window.__stubs && window.__stubs.${name}) { return window.__stubs.${name}.apply(null, arguments); }`);
  }
  vm.runInNewContext(source, ctx);
  const noop = () => {};
  ctx.window.__stubs = Object.assign(
    { notice: noop, changed: noop, renderAll: noop, pushUndo: noop, stopPlayback: noop }, stubs);
  return ctx.window.testHooks;
}

function makeEditor(id) {
  return { idea: { id, title: 'synthetic ' + id, notes: [], cleared: [], sensitivity: 0.5, ornaments: false, analyzedAt: 0, analysisError: '' }, sel: null, undo: [], redo: [], storedRevision: 1, localRevision: 1 };
}

(async () => {
  // --- Scenario 1: navigate Home (cur=null) while analysis pending -> overlay hidden after fix
  {
    const ctx = makeCtx();
    let resolveAnalyze;
    const fakeSC = Object.create(SC);
    fakeSC.analyze = () => new Promise((res) => { resolveAnalyze = res; });
    fakeSC.mergeKeepingEdits = (n) => n;
    ctx.SC = fakeSC; ctx.window.SC = fakeSC;
    const hooks = loadApp(ctx, {
      decodeAudio: async () => ({ ch: [new Float32Array(8)], mono: new Float32Array(8), sr: 8000 }),
    });
    const editor = makeEditor('a1');
    hooks.setCur(editor);
    const p = hooks.analyze('keep');
    await new Promise((r) => setTimeout(r, 10));
    const progress = ctx.document.querySelector('#progress');
    assert.strictEqual(progress.hidden, false, 'overlay visible while pending');
    hooks.setCur(null);            // user returns Home
    resolveAnalyze({ notes: [[0, 1, 72]], line: 'x', tuningCents: 0, duration: 1 });
    await p;
    assert.strictEqual(progress.hidden, true, 'F4: overlay hidden after cancelled-by-navigation analysis');
    assert.strictEqual(editor.idea.analyzedAt, 0, 'cancelled analysis did not mark the departed editor analysed');
    ok('navigation while pending hides the Finding overlay and does not touch the departed editor');
  }

  // --- Scenario 2: older task must not hide the newer task's overlay
  {
    const ctx = makeCtx();
    const resolvers = [];
    const fakeSC = Object.create(SC);
    fakeSC.analyze = () => new Promise((res) => resolvers.push(res));
    fakeSC.mergeKeepingEdits = (n) => n;
    ctx.SC = fakeSC; ctx.window.SC = fakeSC;
    const hooks = loadApp(ctx, {
      decodeAudio: async () => ({ ch: [new Float32Array(8)], mono: new Float32Array(8), sr: 8000 }),
    });
    const edA = makeEditor('a2'), edB = makeEditor('b2');
    hooks.setCur(edA);
    const pA = hooks.analyze('keep');           // job 1
    await new Promise((r) => setTimeout(r, 5));
    hooks.setCur(edB);
    const pB = hooks.analyze('keep');           // job 2 owns the overlay
    await new Promise((r) => setTimeout(r, 5));
    const progress = ctx.document.querySelector('#progress');
    resolvers[0]({ notes: [[0, 1, 72]], line: 'x', tuningCents: 0, duration: 1 }); // older finishes first
    await pA;
    assert.strictEqual(progress.hidden, false, 'older task must NOT hide the newer task overlay');
    resolvers[1]({ notes: [[0, 1, 74]], line: 'y', tuningCents: 0, duration: 1 });
    await pB;
    assert.strictEqual(progress.hidden, true, 'newest task hides the overlay when it finishes');
    assert.strictEqual(edB.idea.analyzedAt > 0, true, 'newer editor got the result');
    ok('older cancelled task never hides the newer task overlay; newest task hides it');
  }

  // --- Scenario 3: normal successful detection unaffected
  {
    const ctx = makeCtx();
    const fakeSC = Object.create(SC);
    fakeSC.analyze = async () => ({ notes: [[0, 1, 72]], line: 'x', tuningCents: 0, duration: 1 });
    fakeSC.mergeKeepingEdits = (n) => n;
    ctx.SC = fakeSC; ctx.window.SC = fakeSC;
    let changedCalls = 0;
    const hooks = loadApp(ctx, {
      decodeAudio: async () => ({ ch: [new Float32Array(8)], mono: new Float32Array(8), sr: 8000 }),
      changed: () => { changedCalls++; },
    });
    const editor = makeEditor('c3');
    hooks.setCur(editor);
    await hooks.analyze('keep');
    const progress = ctx.document.querySelector('#progress');
    assert.strictEqual(progress.hidden, true);
    assert.strictEqual(editor.idea.analyzedAt > 0, true);
    assert.deepStrictEqual(editor.idea.notes, [[0, 1, 72]]);
    assert.strictEqual(changedCalls, 1, 'changed() still fires on success');
    ok('successful detection still updates notes, fires changed(), hides overlay');
  }

  // --- Scenario 4: successful departure (Home) immediately invalidates the departed
  // analysis and clears its overlay BEFORE the old async task settles.
  {
    const ctx = makeCtx();
    let resolveAnalyze;
    const fakeSC = Object.create(SC);
    fakeSC.analyze = () => new Promise((res) => { resolveAnalyze = res; });
    fakeSC.mergeKeepingEdits = (n) => n;
    ctx.SC = fakeSC; ctx.window.SC = fakeSC;
    const hooks = loadApp(ctx, {
      decodeAudio: async () => ({ ch: [new Float32Array(8)], mono: new Float32Array(8), sr: 8000 }),
    });
    const editor = makeEditor('d4');
    hooks.setCur(editor);
    const p = hooks.analyze('keep');
    await new Promise((r) => setTimeout(r, 10));
    const progress = ctx.document.querySelector('#progress');
    assert.strictEqual(progress.hidden, false);
    // successful navigate('capture'): cur = null + invalidate (saveNow succeeded)
    hooks.setCur(null);
    hooks.invalidateDepartedAnalysis();
    assert.strictEqual(progress.hidden, true, 'overlay cleared immediately on departure, before old task settles');
    assert.strictEqual(hooks.getSerial() > 0, true);
    const serialAtDeparture = hooks.getSerial();
    resolveAnalyze({ notes: [[0, 1, 72]], line: 'x', tuningCents: 0, duration: 1 }); // old task settles late
    await p;
    assert.strictEqual(progress.hidden, true, 'late-settling departed task did not re-show or disturb the overlay');
    assert.strictEqual(editor.idea.analyzedAt, 0, 'departed editor not marked analysed');
    assert.strictEqual(hooks.getSerial(), serialAtDeparture, 'no spurious serial bump from the departed task');
    ok('departure immediately invalidates + clears overlay; late-settling old task is inert');
  }

  // --- Scenario 5: depart, immediately reopen a different analysis; the older task
  // must not hide the newer owner's overlay; refused-save path keeps the editor.
  {
    const ctx = makeCtx();
    const resolvers = [];
    const fakeSC = Object.create(SC);
    fakeSC.analyze = () => new Promise((res) => resolvers.push(res));
    fakeSC.mergeKeepingEdits = (n) => n;
    ctx.SC = fakeSC; ctx.window.SC = fakeSC;
    const hooks = loadApp(ctx, {
      decodeAudio: async () => ({ ch: [new Float32Array(8)], mono: new Float32Array(8), sr: 8000 }),
    });
    const edA = makeEditor('e5'), edB = makeEditor('f5');
    hooks.setCur(edA);
    const pA = hooks.analyze('keep');
    await new Promise((r) => setTimeout(r, 5));
    hooks.setCur(null); hooks.invalidateDepartedAnalysis();   // depart Home
    hooks.setCur(edB);
    const pB = hooks.analyze('keep');                          // immediate second analysis
    await new Promise((r) => setTimeout(r, 5));
    const progress = ctx.document.querySelector('#progress');
    assert.strictEqual(progress.hidden, false, 'newer analysis owns the overlay');
    resolvers[0]({ notes: [[0, 1, 72]], line: 'x', tuningCents: 0, duration: 1 });
    await pA;
    assert.strictEqual(progress.hidden, false, 'older task did not hide newer overlay');
    resolvers[1]({ notes: [[0, 1, 74]], line: 'y', tuningCents: 0, duration: 1 });
    await pB;
    assert.strictEqual(progress.hidden, true);
    assert.strictEqual(edB.idea.analyzedAt > 0, true, 'second editor got its result');
    assert.strictEqual(edA.idea.analyzedAt, 0, 'departed editor untouched');
    ok('depart + immediate second analysis: older task inert, newer owner keeps overlay until done');
  }

  // --- Scenario 6 (static): refused save keeps the editor - navigate still returns
  // false BEFORE cur = null when saveNow() fails, and the transactional save logic
  // (commitEditor conflict path) is untouched by this repair.
  {
    const src = fs.readFileSync(require.resolve('../song-catcher/app.js'), 'utf8');
    assert.ok(/if \(!await saveNow\(\)\) return false; cur = null; invalidateDepartedAnalysis\(\);/.test(src),
      'navigate must keep editor on refused save (saveNow check before cur=null)');
    assert.ok(/if \(conflict\) throw new Error\('conflict'\);/.test(src), 'transactional conflict check intact');
    ok('refused save keeps editor; transactional save logic untouched');
  }

  console.log(`${passed} analyze-cancel checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
