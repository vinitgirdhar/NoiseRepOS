// Scores vs the Python client (noiserep/scores.py) on the real 2026-10-28 HR day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePayload } from '../sample-app/noise.js';
import { hrMax, strain, sleepNeedMin, sleepDebtMin, recovery, dayScores } from '../sample-app/scores.js';

const hr = decodePayload(new Uint8Array(readFileSync(new URL('./fixtures/002_series-113-2.bin', import.meta.url))));
const bpm = hr.samples.filter((v) => v > 0);

test('HRmax + strain match scores.hr_max / scores.strain', () => {
  assert.equal(bpm.length, 2517);
  for (const [age, max, score, minutes, trimp] of [
    [null, 190, 73.4, [80.5, 38.5, 13, 0.5, 0], 198.5],
    [25, 190.5, 71.6, [75, 37.5, 13, 0, 0], 189],
    [40, 180, 85.4, [122.5, 45, 18, 5.5, 0], 288.5],
  ]) {
    const m = hrMax(age, bpm);
    assert.equal(m, max);
    assert.deepEqual(strain(bpm, m), { score, minutes, trimp });
  }
});

test('sleep need / debt match', () => {
  assert.equal(sleepNeedMin(null), 480);
  assert.equal(sleepNeedMin(16), 540);
  assert.equal(sleepDebtMin([420, 300, 480], 480), 240);
});

test('recovery matches scores.recovery and waits for 4 baseline nights', () => {
  const hist = [[80, 55], [90, 53], [85, 54], [95, 52], [70, 57]].map(([hrv, rhr]) => ({ hrv, rhr }));
  assert.equal(recovery(100, 51, null, hist), 97.8);
  assert.equal(recovery(60, 60, 80, hist), 3.9);
  assert.equal(recovery(90, 53, null, hist.slice(0, 3)), null);
  assert.equal(recovery(null, 55, 70, hist), 43.7);
});

test('dayScores on one real day: strain yes, recovery calibrating', () => {
  const history = { records: { [`${hr.metric}|${hr.date}`]: hr }, beats: {} };
  const s = dayScores(history, '2026-10-28');
  assert.equal(s.strain.score, 73.4);
  assert.equal(s.recovery, null);
  assert.equal(s.baselineNights, 0);
  assert.ok(s.night.sleep);
});
