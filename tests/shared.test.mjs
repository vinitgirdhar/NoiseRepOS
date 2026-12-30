// Two apps on one band. From a real band log (2026-12-30): NoiseFit and this page both answered "got it" to every message,
// the band counted the second answer for its NEXT message, skipped it, and the heartbeat file stopped at 13 of 24 chunks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Band, decodeProbeEntry, encode, field, READ, sync, WRITE } from '../testing-app/noise.js';

const enc = (s) => new TextEncoder().encode(s);
const chunk = (i, n) => encode([[1, 4097], [16, encode([[1, encode([[1, enc('2026-12-30-2136_RRI_Data.bin.txt')], [2, new Uint8Array(600).fill(i + 1)], [3, i === 0 ? 0 : i === n - 1 ? 2 : 1]])]])]]);
const CONFIRMED = Uint8Array.of(0x08, 0x73, 0xa0, 0x06, 0); // the band's answer to a 115 this page can never send
const CHUNKS = 24;

/** A band that sends one message at a time and moves on at every "done", whoever it came from. */
function fakeBand({ otherApp, confirms = otherApp }) {
  const queue = []; let cur = null, sending = false, expect = 0, parts = [], pushes = 0;
  const band = new Band({ [READ]: { writeValue: async (b) => { setTimeout(() => ack(b), 6); } }, [WRITE]: { writeValue: async (b) => command(b) } });
  band.politeMs = 80;
  const notify = (b) => { band.onNotify(READ, Uint8Array.from(b)); if (otherApp) answer(b); };
  const next = () => { if (cur || !queue.length) return; cur = queue.shift(); sending = false; notify([0, 0, 0, 0, Math.ceil(cur.length / 242), 0]); };
  const push = (p) => { queue.push(p); setTimeout(next, 1); };
  function ack(b) {
    if (b[3] === 1 && cur && !sending) { sending = true; const m = cur; for (let i = 0; i * 242 < m.length; i++) notify([i + 1, 0, ...m.slice(i * 242, (i + 1) * 242)]); }
    if (b[3] === 0 && cur) { cur = null; next(); } // a late second "done" lands here and drops the message that just started
  }
  let left = 0;
  function answer(b) { // the other app: same rules as ours, a little faster
    if (b[0] === 0 && b[2] === 0) { left = b[4]; setTimeout(() => ack([0, 0, 1, 1]), 1); }
    else if (b[0] && --left === 0) setTimeout(() => ack([0, 0, 1, 0]), 1);
  }
  function command(b) {
    if (!b[0] && !b[1]) { expect = b[4]; parts = []; setTimeout(() => band.onNotify(WRITE, Uint8Array.of(0, 0, 1, 1)), 1); return; }
    parts.push(...b.slice(2)); if (b[0] < expect) return;
    const type = field(Uint8Array.from(parts), 1);
    push(encode([[1, type], [100, 0]]));
    if (type === 113 && confirms) push(CONFIRMED);
    if (type === 117) { pushes++; for (let i = 0; i < CHUNKS; i++) push(chunk(i, CHUNKS)); }
  }
  return { band, pushes: () => pushes };
}
const whole = (f) => [f?.chunks, f?.complete, f?.size];

test('with NoiseFit on the same band every chunk still arrives', async () => {
  const { band, pushes } = fakeBand({ otherApp: true });
  const out = await sync(band, () => {}, 400, 20000);
  assert.deepEqual(whole(out.files[0]), [CHUNKS, true, CHUNKS * 600]);
  assert.equal(pushes(), 1);
  assert.equal(out.shared, true);
});

test('another app seen only when chunks go missing: the file is asked for once more', async () => {
  const { band, pushes } = fakeBand({ otherApp: true, confirms: false });
  const out = await sync(band, () => {}, 400, 20000);
  assert.deepEqual(whole(out.files.at(-1)), [CHUNKS, true, CHUNKS * 600]);
  assert.ok(pushes() <= 2);
});

test('alone with the band nothing waits and nothing is asked twice', async () => {
  const { band, pushes } = fakeBand({ otherApp: false });
  const out = await sync(band, () => {}, 400, 20000);
  assert.deepEqual([...whole(out.files[0]), pushes(), out.shared], [CHUNKS, true, CHUNKS * 600, 1, false]);
});

test('if the other app goes quiet, this page answers the band itself', async () => {
  const { band } = fakeBand({ otherApp: false });
  band.shared = true;
  const out = await sync(band, () => {}, 400, 20000);
  assert.deepEqual(whole(out.files[0]), [CHUNKS, true, CHUNKS * 600]);
});

test('a message that starts and never comes is counted as skipped', () => {
  const band = new Band({ [READ]: { writeValue: async () => {} } });
  const start = (n) => band.onNotify(READ, Uint8Array.of(0, 0, 0, 0, n, 0));
  start(3); start(3);
  assert.equal(band.skips, 1);
  assert.equal(band.shared, true);
});

test('a file with a skipped chunk is never called complete, even with its first and last chunk', async () => {
  const { band } = fakeBand({ otherApp: true, confirms: false });
  Object.defineProperty(band, 'shared', { get: () => false, set: () => {} }); // no second try, no polite answers
  const out = await sync(band, () => {}, 400, 20000);
  assert.ok(out.files[0].chunks < CHUNKS);
  assert.equal(out.files[0].complete, false);
});

test('a workout message in front of the answer is not read as the setting', () => {
  const workout = { type: 363, tree: [[1, 363]], hex: '08 eb 02' };
  assert.match(decodeProbeEntry({ id: 730, replies: [workout, { type: 730, tree: [[1, 730], [100, 1]], hex: '08 da 05 a0 06 01' }] }).summary, /NOT_SUPPORT/);
  assert.equal(decodeProbeEntry({ id: 730, replies: [workout] }).summary, 'no reply');
});
