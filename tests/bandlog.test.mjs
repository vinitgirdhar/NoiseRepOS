// The band log: ask for it (4109), keep every line, and put everything the band gave in one text file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED, Band, cmd, decodeProbeEntry, encode, hex, READ_ONLY, WRITE } from '../testing-app/noise.js';
import { addLog, buildLogFile, pullLog } from '../testing-app/bandlog.js';
import { EMPTY, merge } from '../testing-app/store.js';

const bytes = (s) => new TextEncoder().encode(s);
const file = (name, text, flag) => encode([[1, 4097], [16, encode([[1, encode([[1, bytes(name)], [2, bytes(text)], [3, flag]])]])]]);
const fakeBand = (...replies) => ({ sent: [], async send(p) { this.sent.push(hex(p)); }, async recv() { if (replies.length) return replies.shift(); throw new Error('timeout'); } });
const LOG = 'Luna_2026-12-3_V144.txt';

test('the log request is byte-exact with the official capture and is the only new command allowed', async () => {
  assert.equal(hex(cmd.bandLog()), '08 8d 20');
  assert.deepEqual([...ALLOWED].filter((id) => !READ_ONLY.has(id)).sort((a, b) => a - b), [233, 4109]);
  const writes = [];
  const band = new Band({ [WRITE]: { writeValue: async (b) => writes.push(b) } });
  for (const id of [23, 28, 48, 115, 121, 123, 144, 221, 4098, 4105, 4108]) await assert.rejects(band.send(encode([[1, id]])), /blocked/);
  assert.equal(writes.length, 0);
});

test('pullLog joins chunks in order, takes a second file, and skips anything that is not the log', async () => {
  const band = fakeBand(file(LOG, 'one\n', 0), file('2026-12-3-2116_RRI_Data.bin.txt', 'xx', 1), Uint8Array.of(0xff),
    file(LOG, 'two\n', 1), file(LOG, 'three\n', 2), file('Luna_2026-12-4_V144.txt', 'next day\n', 2));
  const seen = [];
  assert.equal(await pullLog(band, (n) => seen.push(n)), 'one\ntwo\nthree\nnext day\n');
  assert.deepEqual(band.sent, ['08 8d 20']); // asked once
  assert.deepEqual(seen, [4, 8, 14, 23]);
  assert.equal(await pullLog(fakeBand()), ''); // nothing new since the last request
});

test('log lines pile up across pulls and survive a sync, because the band sends each line once', () => {
  const day1 = addLog(EMPTY, 'a\n');
  const synced = merge(day1, { records: [], files: [], other: [], unknown: [] });
  assert.equal(addLog(synced, 'b\n').bandLog, 'a\nb\n');
  assert.equal(day1.bandLog, 'a\n'); // not mutated
});

test('alarms show their time, state and days; bit 0 is Monday as the band log proves', () => {
  const alarm = (h, m, days, on) => encode([[1, 0], [2, encode([[1, encode([[1, h], [2, m]])], [2, days], [3, on]])]]);
  const reply = encode([[1, 220], [15, encode([[5, encode([[1, alarm(7, 30, 0x1f, 1)], [1, alarm(8, 5, 0x40, 0)], [2, 5]])]])]]);
  const { summary } = decodeProbeEntry({ id: 220, replies: [{ type: 220, hex: hex(reply) }] });
  assert.equal(summary, '2 alarm(s) / max 5: 07:30 (ON) Mon Tue Wed Thu Fri, 08:05 (OFF) Sun');
});

test('the file holds the log, alarm events, settings, raw messages and all synced data', () => {
  const history = { ...EMPTY, bandLog: '11-6 7:0:0:1 Alarm triggered: ID=0\n11-6 7:0:1:1 hourly_save\n', device: { model: 'R1', firmware: '1.4.4', serial: 'S1' },
    records: { '2|2026-12-03T00:00:00': { metric: 2, date: '2026-12-03T00:00:00', samples: [60, 0, 70] } },
    probes: { at: 'x', results: [{ id: 420, name: 'wear status', replies: [{ type: 420, tree: [[1, 420]], hex: '08 a4 03' }] }] } };
  const text = buildLogFile({ history, frames: [{ t: 0, dir: 'tx', type: 4109, hex: '08 8d 20' }], deviceName: 'Noise_REP_TEST', missing: ['settings'], now: new Date(0) });
  const part = (name) => text.split(`===== ${name} =====\n`)[1].split('\n\n=====')[0];
  assert.match(text, /Noise_REP_TEST/);
  assert.match(text, /firmware 1\.4\.4/);
  assert.match(text, /Could not read this time: settings/);
  assert.equal(part('ALARM EVENTS'), '11-6 7:0:0:1 Alarm triggered: ID=0');
  assert.match(part('SETTINGS'), /^420 wear status: .*08 a4 03/);
  assert.equal(part('BAND LOG'), history.bandLog.trimEnd());
  assert.equal(part('BLUETOOTH MESSAGES'), '1970-01-01T00:00:00.000Z tx PHONE_REQUEST_FILE_INFO_UPDATE 08 8d 20');
  assert.deepEqual(JSON.parse(part('SYNCED DATA (JSON)')).records, history.records);
  assert.doesNotMatch(buildLogFile({ history: EMPTY }), /undefined|NaN/);
});
