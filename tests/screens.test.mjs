// Every screen renders from real band data (2026-10-28 fixtures) without throwing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePayload, decodeRri } from '../noise.js';
import { model } from '../store.js';
import * as screens from '../screens.js';
import { tile } from '../ui.js';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const records = {};
for (const f of ['002_series-113-2.bin', '008_series-113-14.bin', '016_series-113-0.bin', '018_series-113-21.bin']) {
  const r = decodePayload(fx(f));
  records[`${r.metric}|${r.date}`] = r;
}
const beats = {};
for (const [t, v] of decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fx('rri_assembled.bin')).beats) beats[t / 1000] = v;
const m = model({ records, beats, files: {} }, null);

test('today / sleep / activity / trends render real numbers', () => {
  const t = screens.today(m, '2026-10-28', { heart_rate: 72, spo2: 97, stress: 30, steps: 5036 });
  assert.match(t, /73\.4/); // strain (matches Python)
  assert.match(t, /Calibrating/); // recovery needs 4 nights
  assert.match(t, /5,036|5036/); // steps tile / live strip
  const s = screens.sleep(m, '2026-10-28');
  assert.match(s, /hyp-b/); // hypnogram blocks
  const a = screens.activity(m, '2026-10-28');
  assert.match(a, /Zone 1/);
  assert.match(a, /<svg class="line"/);
  assert.match(screens.trends(m, 7), /Recovery/);
  assert.equal((screens.trends(m, 30).match(/class="bar-col"/g) || []).length, 30 * 8);
});

test('empty history renders onboarding text, not errors', () => {
  const e = model({ records: {}, beats: {}, files: {} }, null);
  assert.match(screens.today(e, e.today, null), /Connect your band/);
  assert.match(screens.sleep(e, e.today), /No sleep found/);
});

test('band-provided text is escaped', () => {
  assert.doesNotMatch(tile({ label: '<img src=x onerror=1>', value: 1, color: '#fff', series: [] }), /<img/);
});
