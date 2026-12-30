// The beat files step once hung for minutes at 13 chunks: the file stopped part-way (see shared.test.mjs) and unrelated messages kept the wait alive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Band, encode, field, hex, READ, sync } from '../testing-app/noise.js';
import { pullLog } from '../testing-app/bandlog.js';
import { merge } from '../testing-app/store.js';

const enc = (s) => new TextEncoder().encode(s);
const RRI = '2026-12-30-2116_RRI_Data.bin.txt';
const chunk = (flag, name = RRI, data = new Uint8Array(7200)) => encode([[1, 4097], [16, encode([[1, encode([[1, enc(name)], [2, data], [3, flag]])]])]]);
const LIVE = encode([[1, 165], [12, encode([[4, encode([[4, 70]])]])]]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Answers every command, pushes `files` after `trigger`, then sends a live reading every 10 ms for ever. */
function chattyBand(trigger, files) {
  const q = []; let chatty = false;
  return {
    log: () => {},
    async send(p) { const t = field(p, 1); if (t !== 4109) q.push(encode([[1, t], [100, 0]])); if (t === trigger) { chatty = true; q.push(...files); } },
    async recv(ms) {
      if (q.length) return q.shift();
      if (chatty && ms > 10) { await wait(10); return LIVE; }
      await wait(ms);
      throw new Error('timeout');
    },
  };
}
const stalled = [chunk(0), ...Array.from({ length: 12 }, () => chunk(1))];

test('a file stalled at 13 chunks ends after the quiet time, however much else the band sends', async () => {
  const t0 = Date.now();
  const out = await sync(chattyBand(117, stalled), () => {}, 100, 4000);
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  assert.equal(out.files[0].chunks, 13);
  assert.equal(out.files[0].complete, false);
});

test('the band log pull has the same guard', async () => {
  const t0 = Date.now();
  assert.equal(await pullLog(chattyBand(4109, [chunk(0, 'Luna_x.txt', enc('half'))]), () => {}, 100, 4000), 'half');
  assert.ok(Date.now() - t0 < 1500);
});

test('a slow chunk is not cut off while its packets still arrive', async () => {
  const band = chattyBand(117, [chunk(0)]);
  const beat = setInterval(() => { band.lastPart = Date.now(); }, 20);
  setTimeout(() => clearInterval(beat), 400);
  const t0 = Date.now();
  await sync(band, () => {}, 100, 4000);
  assert.ok(Date.now() - t0 > 400);
});

test('health records are handed over before the file wait starts', async () => {
  const seen = [];
  await sync(chattyBand(117, stalled), (_, i) => seen.push(i.stage), 50, 500, async (part) => { seen.push('saved'); assert.deepEqual(part.files, []); });
  assert.ok(seen.indexOf('saved') > seen.lastIndexOf('records') && seen.indexOf('saved') < seen.indexOf('files'));
});

test('a file sent again from the start replaces the half that came before', async () => {
  const out = await sync(chattyBand(117, [chunk(0), chunk(1), chunk(0), chunk(1), chunk(2)]), () => {}, 50, 500);
  assert.deepEqual([out.files.length, out.files[0].chunks, out.files[0].size, out.files[0].complete], [1, 3, 21600, true]);
});

test('a lost packet is asked for again, and the message then completes', async () => {
  const writes = [];
  const band = new Band({ [READ]: { writeValue: async (b) => writes.push(hex(b)) } });
  band.resendMs = 15;
  band.onNotify(READ, Uint8Array.of(0, 0, 0, 0, 3, 0));
  band.onNotify(READ, Uint8Array.of(1, 0, 8));
  band.onNotify(READ, Uint8Array.of(3, 0, 7)); // packet 2 never came
  await wait(25);
  assert.deepEqual(writes, ['00 00 01 01', '00 00 01 05 02 00']);
  band.onNotify(READ, Uint8Array.of(2, 0, 9));
  assert.deepEqual([...await band.recv(10)], [8, 9, 7]);
  await wait(40);
  assert.equal(writes.at(-1), '00 00 01 00');
  assert.equal(writes.length, 3); // nothing more once it is whole
});

test('asking again stops after a few tries, so a dead link is left alone', async () => {
  const writes = [];
  const band = new Band({ [READ]: { writeValue: async (b) => writes.push(hex(b)) } });
  band.resendMs = 5;
  band.onNotify(READ, Uint8Array.of(0, 0, 0, 0, 2, 0));
  await wait(150);
  assert.equal(writes.filter((w) => w.startsWith('00 00 01 05')).length, 5);
});

test('beats of an unfinished file are never saved: their times would be wrong', () => {
  const file = { name: 'n_RRI', size: 3, chunks: 1, complete: false, rri: { start: 0, end: 9, beats: [[5000, 900]] } };
  assert.deepEqual(merge({ records: {}, files: {}, beats: { 1: 800 } }, { records: [], other: [], unknown: [], files: [file] }).beats, { 1: 800 });
});
