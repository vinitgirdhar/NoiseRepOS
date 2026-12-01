// Home + detail pages render from real band data (2026-10-28 fixtures) without throwing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePayload, decodeRri } from '../noise.js';
import { model, band } from '../store.js';
import * as screens from '../screens.js';
import { capsule, trendCard } from '../ui.js';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const records = {};
for (const f of ['002_series-113-2.bin', '008_series-113-14.bin', '016_series-113-0.bin', '018_series-113-21.bin']) {
  const r = decodePayload(fx(f));
  records[`${r.metric}|${r.date}`] = r;
}
const beats = {};
for (const [t, v] of decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fx('rri_assembled.bin')).beats) beats[t / 1000] = v;
const m = model({ records, beats, files: {} }, null);
const DAY = '2026-10-28';

test('home renders rings, health monitor and timeline from real data', () => {
  const h = screens.home(m, DAY, { name: 'Vinit', live: null, connected: false });
  assert.match(h, /Good (morning|afternoon|evening), Vinit!/);
  assert.match(h, />73</); // strain ring (73.4 matches Python)
  assert.match(h, /Building your baseline/); // recovery needs 4 nights
  assert.equal((h.match(/class="cap card"/g) || []).length, 6);
  assert.match(h, /Primary sleep/);
});

test('detail pages list their trend cards', () => {
  assert.equal((screens.detail('recovery', m, DAY).match(/class="tcard card"/g) || []).length, 6);
  assert.equal((screens.detail('strain', m, DAY).match(/class="tcard card"/g) || []).length, 5);
  const s = screens.detail('sleep', m, DAY);
  assert.equal((s.match(/class="tcard card"/g) || []).length, 6);
  assert.match(s, /class="hyp"/);
});

test('empty history: onboarding copy, no crashes', () => {
  const e = model({ records: {}, beats: {}, files: {} }, null);
  assert.match(screens.home(e, e.today, { connected: false }), /first sync/);
  assert.match(screens.detail('sleep', e, e.today), /No sleep found/);
});

test('normal band: personal after 4 days, typical before, none for unknown', () => {
  assert.deepEqual(band([60, 62, 58, 61], 'rhr').source, 'personal');
  assert.deepEqual(band([60], 'rhr'), { lo: 40, hi: 80, source: 'typical' });
  assert.equal(band([], 'hrv').lo, null);
});

test('user and band text is escaped', () => {
  assert.doesNotMatch(screens.home(m, DAY, { name: '<img src=x>', connected: false }), /<img src=x>/);
  assert.doesNotMatch(trendCard({ ic: 'heart', label: '<b>x</b>', value: 1, unit: '', st: { state: 'none' }, points: [], color: '#fff' }), /<b>x<\/b>/);
  assert.match(capsule({ value: null, unit: 'ms', ic: 'pulse', st: { state: 'none' } }), /–/);
});
