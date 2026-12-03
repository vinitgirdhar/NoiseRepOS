// Stage-two analysis vs the Python client on the real 2026-10-28 night.
// Reference numbers come from noiserep.sleepstage / noiserep.scores on the same bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePayload, decodeRri } from '../sample-app/noise.js';
import { stageNight, summarizeNight, nightlyRhr, nightlyHrv, hrvWindows, AWAKE, LIGHT } from '../sample-app/vitals.js';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const day = new Date(2026, 9, 28).getTime();
const series = (file, stepS) => decodePayload(fx(file)).samples
  .map((v, i) => [day + i * stepS * 1000, v]).filter(([, v]) => v > 0);
const hr = series('002_series-113-2.bin', 30);
const movement = series('008_series-113-14.bin', 300);
const rri = decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fx('rri_assembled.bin'));
const beats = rri.beats.filter(([, v]) => v >= 250 && v <= 3000); // Python decode_rri_file range
const H = 3600 * 1000;

test('sleep stages match sleepstage.stage_night', () => {
  const night = stageNight(day, day + 9 * H, hr, movement, beats);
  const s = summarizeNight(day, night);
  assert.deepEqual(
    [s.total_min, s.deep_min, s.light_min, s.rem_min, s.awake_min, s.latency_min, s.efficiency, s.stages.length],
    [370, 75, 235, 60, 170, 165, 69, 15],
  );
  assert.deepEqual(s.stages.slice(0, 3).map((c) => [(c.start - day) / 60000, c.stage]),
    [[0, AWAKE], [165, LIGHT], [200, AWAKE]]);
});

test('resting HR matches scores.nightly_rhr', () => {
  assert.equal(nightlyRhr(hr, day, day + 9 * H), 50.2);
});

test('HRV windows match scores.hrv_windows / nightly_hrv', () => {
  const w = hrvWindows(beats, rri.start, rri.end);
  assert.equal(w.length, 73);
  assert.equal(Math.round(w[0][1] * 100) / 100, 108);
  assert.equal(Math.round(w[1][1] * 100) / 100, 112.01);
  assert.equal(nightlyHrv(beats, rri.start, rri.end), 137.5);
});

test('too little data gives null, never invented numbers', () => {
  assert.equal(stageNight(day, day + 30 * 60 * 1000, hr, movement), null); // < 1 h
  assert.equal(stageNight(day, day + 9 * H, [], movement), null); // no HR
  assert.equal(nightlyRhr([], day, day + H), null);
});
