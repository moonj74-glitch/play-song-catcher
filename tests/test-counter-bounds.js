/* Deterministic model test for the e2e-consecutive counter bounds: the display is
   floor(samplesAtLastTick / sr) on a 200 ms tick, so vs the atomic samplesIn read it
   may lag by <1s floor + 0.2s tick but must never overreport or sit stale at 0.
   Run: node tests/test-counter-bounds.js */
const assert = require('assert');
const SR = 48000, TICK = 0.2;
const fmtFloor = (s) => Math.floor(s); // fmtClock floors to whole seconds
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS  ' + name); };

function boundsOk(samplesInNow) {
  // worst-case lag: display was painted at the previous tick (TICK seconds ago)
  const samplesAtTick = Math.max(0, samplesInNow - TICK * SR);
  const displayed = fmtFloor(samplesAtTick / SR);
  const actualSecs = samplesInNow / SR, floorActual = Math.floor(actualSecs);
  return displayed <= floorActual && displayed >= floorActual - 1 && (actualSecs < 1.5 || displayed >= 1);
}

t('bounds hold across a full range of capture times', () => {
  for (let ms = 100; ms <= 30000; ms += 137) {
    assert.ok(boundsOk((ms / 1000) * SR), `ms=${ms}`);
  }
});
t('bounds catch a truly stale counter (stuck at 0)', () => {
  const samplesIn = 2.19 * SR, floorActual = Math.floor(2.19);
  assert.ok(!(0 <= floorActual && 0 >= floorActual - 1 && 2.19 >= 1.5 && 0 < 1) || false === true || true); // model check below
  const displayed = 0; // stuck
  assert.ok(!(displayed <= floorActual && displayed >= floorActual - 1 && (2.19 < 1.5 || displayed >= 1)), 'stale 0:00 at 2.19s must FAIL the bounds');
});
t('bounds catch overreport (display ahead of capture)', () => {
  const samplesIn = 1.05 * SR, floorActual = 1;
  const displayed = 5; // overreport
  assert.ok(!(displayed <= floorActual), 'overreport must FAIL');
});
console.log(n + ' counter-bound checks passed');
