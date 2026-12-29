// The day strip: what the clasp reads, how samples become stitches, and that the sample day is never real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cmd, hex, parse, Band, WRITE } from '../testing-app/noise.js';
import { lastMinute, readAt, renderStrip, sampleHistory, SAMPLE_DAY, stitches } from '../testing-app/day.js';
import { dayRecords } from '../testing-app/store.js';
import { companionCmd } from '../testing-app/sdk/ble-sdk.js';

test('stitches keep the lowest and highest reading of each slot and skip blanks', () => {
  assert.deepEqual(stitches([60, 90, 0, 255, 70, 71], 3), [{ i: 0, lo: 60, hi: 90 }, { i: 2, lo: 70, hi: 71 }]);
  assert.deepEqual(stitches([], 3), []);
  assert.deepEqual(stitches(undefined, 3), []);
});

test('readAt returns the reading under the clasp, or null when the band has none nearby', () => {
  const samples = Array(288).fill(0);
  samples[12] = 97; // 01:00
  const recs = { 4: { samples, interval_s: 300 }, 0: { channels: { steps: Array.from({ length: 24 }, (_, h) => h * 10) } } };
  assert.equal(readAt(recs, '2026-01-02', 62).spo2, 97);
  assert.equal(readAt(recs, '2026-01-02', 600).spo2, null);
  assert.equal(readAt(recs, '2026-01-02', 600).steps, 100);
  assert.equal(readAt(recs, '2026-01-02', 600).stage, null);
  assert.equal(readAt({}, '2026-01-02', 1439).hr, null);
  assert.equal(lastMinute({ 2: { samples: [0, 60, 61, 0], interval_s: 30 } }), 1);
  assert.equal(lastMinute({}), 720);
});

test('the sample day adds up and draws a full strip', () => {
  const recs = dayRecords(sampleHistory(), SAMPLE_DAY);
  const { sleep } = recs[15];
  assert.equal(sleep.deep_min + sleep.light_min + sleep.rem_min, sleep.total_min);
  assert.equal(recs[0].totals.steps, recs[0].channels.steps.reduce((a, b) => a + b, 0));
  assert.equal(readAt(recs, SAMPLE_DAY, 50).stage, 'light');
  assert.ok(readAt(recs, SAMPLE_DAY, 1100).hr > 130);
  const svg = renderStrip(recs, SAMPLE_DAY);
  assert.match(svg, /class="hr"/);
  assert.match(svg, /class="deep"/);
  assert.doesNotMatch(svg, /NaN|undefined/);
  assert.doesNotMatch(renderStrip({}, null), /NaN|undefined/);
});

test('buzz sends the same bytes as the SDK, and the app still refuses every other write', async () => {
  for (const level of ['light', 'medium', 'hard']) assert.equal(hex(cmd.buzz(level)), hex(companionCmd.setVibration(level)));
  assert.throws(() => cmd.buzz('off'), /unknown/);
  const sent = [];
  const band = new Band({ [WRITE]: { properties: {}, writeValue: async (b) => { sent.push(b); if (b[0] === 0) band.ack(1); } } });
  await band.send(cmd.buzz('hard'));
  assert.equal(parse(sent[1].subarray(2))[0].v, 233);
  sent.length = 0;
  for (const id of [23, 28, 48, 115, 121, 123, 728]) await assert.rejects(band.send(Uint8Array.from(id < 128 ? [8, id] : [8, (id & 127) | 128, id >> 7])), /blocked/);
  assert.equal(sent.length, 0);
});

test('one page: every file it needs exists, is cached for offline, and sends old /sdk/ links home', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const html = read('testing-app/index.html'), sw = read('testing-app/sw.js');
  const files = [...html.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css|svg|webmanifest))"/g)].map((m) => m[1]);
  assert.ok(files.includes('landing.js') && files.includes('app.css'));
  for (const js of ['landing.js', 'app.js']) for (const [, dep] of read(`testing-app/${js}`).matchAll(/from '\.\/([\w./-]+)'/g)) files.push(dep);
  for (const f of files) { read(`testing-app/${f}`); assert.ok(sw.includes(`'${f}'`), `${f} is missing from the offline list`); }
  for (const id of new Set([...`${read('testing-app/landing.js')}${read('testing-app/app.js')}`.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]))) {
    assert.ok(html.includes(`id="${id}"`), `#${id} is missing from the page`);
  }
  const to = JSON.parse(read('vercel.json')).redirects;
  assert.ok(to.every((r) => r.destination === '/#sdk') && to.some((r) => r.source === '/sdk'));
});
