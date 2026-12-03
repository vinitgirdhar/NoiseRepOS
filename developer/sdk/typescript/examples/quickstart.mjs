// Runnable offline demo decoding real Noise REP hardware fixtures with the TypeScript SDK.
import { readFileSync } from 'node:fs';
import {
  cmd,
  decodePayload,
  decodeRri,
  dayScores,
  hex,
  parseAdvertisingServiceData,
  summarizeHeartRate,
} from '../src/index.ts';

const fixture = (name) =>
  new Uint8Array(readFileSync(new URL(`../../../tests/fixtures/${name}`, import.meta.url)));

console.log('1. Exact command frames:');
console.log('   GET_DEVICE_INFO        :', hex(cmd.deviceInfo()));
console.log('   GET_FITNESS_TYPE_ID_LIST:', hex(cmd.dataIndex()));
console.log('   LIVE_START (164)       :', hex(cmd.liveStart()));
console.log('   WEAR_QUERY (420)       :', hex(cmd.wearQuery()));

const advSample = Uint8Array.from([0, 0, 0, 0, 0, 0, 0x10, 0x27, 1, 4, 4]);
console.log('\n2. Parsed 0xFE78 service data:', parseAdvertisingServiceData(advSample));

const index = decodePayload(fixture('001_index.bin'));
const hr = decodePayload(fixture('002_series-113-2.bin'));
const daily = decodePayload(fixture('016_series-113-0.bin'));
const move = decodePayload(fixture('008_series-113-14.bin'));
const rri = decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fixture('rri_assembled.bin'));

console.log('\n3. Decoded real fixtures:');
console.log('   Data index records :', index.kind === 'index' ? index.records.length : 0);
console.log('   Daily steps total  :', daily.kind === 'fitness' ? daily.totals?.steps : null);
console.log('   HR summary (255 ok):', hr.kind === 'fitness' ? summarizeHeartRate(hr.samples || []) : null);
console.log('   RRI beats extracted:', rri?.beats.length ?? 0);

const history = {
  records: {
    [`2|${hr.date}`]: hr,
    [`14|${move.date}`]: move,
    [`0|${daily.date}`]: daily,
  },
  beats: Object.fromEntries((rri?.beats || []).map(([t, v]) => [t / 1000, v])),
};
const scores = dayScores(history, '2026-10-28');
console.log('\n4. Computed Readiness / Strain / Vitals:', {
  day: scores.day,
  strainScore: scores.strain?.score,
  restingHr: scores.night.rhr,
  nightlyHrv: scores.night.hrv,
  estimatedSleepMin: scores.night.sleep?.total_min,
});
