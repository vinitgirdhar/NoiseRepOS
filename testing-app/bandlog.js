// The band's own log: ask for it (4109), keep every line, and write one text file with everything the band gave.
import { assembleFiles, cmd, collectFiles, CMD_NAMES, decodePayload, decodeProbeEntry } from './noise.js';

const isLog = (name) => /\.txt$/i.test(name) && !/rri/i.test(name); // heartbeat files are also called .txt

/** The band answers with the lines written since the last request, whoever asked. Each line comes once, so keep the result. */
export async function pullLog(band, onBytes = () => {}, quietMs = 12000, capMs = 120000) {
  const chunks = [];
  await band.send(cmd.bandLog());
  await collectFiles(band, (msg) => {
    let file = null;
    try { file = decodePayload(msg); } catch { /* not a file; the raw bytes stay in the capture */ }
    if (file?.kind !== 'file' || !isLog(file.name)) return null;
    chunks.push(file);
    onBytes(chunks.reduce((n, c) => n + c.bytes.length, 0));
    return file;
  }, quietMs, capMs);
  return assembleFiles(chunks).map((f) => new TextDecoder().decode(f.bytes)).join('');
}

// ponytail: kept whole, about 100 KB a day; trim the oldest lines if a year of it ever feels slow.
export const addLog = (history, text) => ({ ...history, bandLog: (history.bandLog ?? '') + text });

const part = (title, lines, none = 'Nothing read yet.') => `===== ${title} =====\n${lines.length ? lines.join('\n') : none}`;

/** One readable text file. The last part is JSON, so a program can read the synced data back. */
export function buildLogFile({ history, frames = [], deviceName = null, missing = [], now = new Date() }) {
  const { bandLog = '', ...saved } = history;
  const lines = bandLog.trimEnd() ? bandLog.trimEnd().split('\n') : [];
  const { model = 'unknown', firmware = 'unknown', serial = 'unknown' } = history.device ?? {};
  return [
    [`NoiseRepOS band log, saved ${now.toString()}`,
      `Band: ${deviceName ?? 'unknown'}, model ${model}, firmware ${firmware}, serial ${serial}`,
      ...(missing.length ? [`Could not read this time: ${missing.join(', ')}`] : []),
      'Parts: alarm events, settings, band log, Bluetooth messages, synced data.',
      'This file holds health data and your band\'s serial number. Check it before you share it.'].join('\n'),
    part('ALARM EVENTS', lines.filter((l) => /alarm/i.test(l)), lines.length ? 'No alarm in the lines below.' : undefined),
    part('SETTINGS', (history.probes?.results ?? []).map((p) => `${p.id} ${p.name}: ${decodeProbeEntry(p).summary} | ${p.replies.map((r) => r.hex ?? r.error).join(' / ')}`)),
    part('BAND LOG', lines),
    part('BLUETOOTH MESSAGES', frames.map((f) => `${new Date(f.t).toISOString()} ${f.dir} ${CMD_NAMES[f.type] ?? f.type} ${f.hex}`)),
    part('SYNCED DATA (JSON)', [JSON.stringify(saved)]),
  ].join('\n\n') + '\n';
}
