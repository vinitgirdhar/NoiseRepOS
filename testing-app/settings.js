// Turns the band's answers to the read-only setting questions into plain text.
import { field, fieldAll, parseSportStatus, parseWear, sub } from './noise.js';

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // alarm repeat bits, bit 0 first
/** Decode one read-only probe entry into { supported, summary } from raw reply tree/bytes. */
export function decodeProbeEntry(probe) {
  // A running workout pushes 363 every 2 s, so the first message back is not always the answer.
  const r = probe?.replies?.find((x) => x.error || x.type == null || x.type === probe.id);
  if (!r) return { supported: false, reason: 'timeout / no reply', summary: 'no reply' };
  if (r.error) return { supported: false, reason: r.error, summary: r.error };
  const flat = JSON.stringify(r.tree || '');
  if (flat.includes('[100,1]')) return { supported: false, reason: 'NOT_SUPPORT', summary: 'NOT_SUPPORT (err 1)' };
  if (flat.includes('[100,')) return { supported: false, reason: 'error_code', summary: `status ${flat}` };

  const rawBytes = typeof r.hex === 'string' && r.hex.trim()
    ? Uint8Array.from(r.hex.trim().split(/\s+/).map((x) => parseInt(x, 16)))
    : null;
  const id = probe.id;
  if (rawBytes) {
    if (id === 33) {
      const b = sub(rawBytes, 4, 2);
      if (b) return { supported: true, summary: `${field(b, 1, '–')}% (charge=${field(b, 2, 0)})` };
    }
    if (id === 34) {
      const d = sub(rawBytes, 4);
      if (d) return { supported: true, summary: `reason=${field(d, 8, flat)}`, raw: flat };
    }
    if (id === 232) {
      const m = sub(rawBytes, 15);
      const lvl = m ? field(m, 9) : null;
      if (lvl != null) return { supported: true, summary: lvl === 3 ? 'Off' : `Level ${lvl + 1} (enum ${lvl})` };
    }
    if (id === 727) {
      const m = sub(rawBytes, 15);
      const dur = m ? field(m, 37) : null;
      if (dur != null) return { supported: true, summary: `duration=${dur} ms/units` };
    }
    if (id === 247) {
      const s = sub(rawBytes, 15, 14);
      if (s) {
        return {
          supported: true,
          summary: `double-tap=${field(s, 4, 0) ? 'ON' : 'OFF'} · brightness=${field(s, 1, '–')} · screen=${field(s, 3, '–')}s · aod=${field(s, 2, 0) ? 'ON' : 'OFF'}`,
          doubleTap: !!field(s, 4, 0),
        };
      }
    }
    if (id === 220) {
      const list = sub(rawBytes, 15, 5);
      const items = list ? fieldAll(list, 1) : [];
      const maxC = list ? field(list, 2) : null;
      const desc = items.map((it) => {
        const d = sub(it, 2);
        const tm = d ? sub(d, 1) : null;
        return tm ? `${String(field(tm, 1, 0)).padStart(2, '0')}:${String(field(tm, 2, 0)).padStart(2, '0')} (${field(d, 3, 0) ? 'ON' : 'OFF'})${WEEK.filter((_, i) => (field(d, 2, 0) >> i) & 1).map((day) => ` ${day}`).join('')}` : 'alarm';
      }).join(', ');
      return { supported: true, count: items.length, max: maxC ?? null, summary: `${items.length} alarm(s)${maxC != null ? ` / max ${maxC}` : ''}${desc ? `: ${desc}` : ''}` };
    }
    if (id === 208) {
      const w = sub(rawBytes, 15, 1);
      if (w) return { supported: true, summary: `mode=${field(w, 1, 0)} · sensitivity=${field(w, 4, '–')}` };
    }
    if (id === 356) {
      const st = parseSportStatus(rawBytes);
      if (st) return { supported: true, summary: `active=${st.is_sport_ing ? 'yes' : 'no'} · unsynced=${st.is_sport_no_sync ? 'yes' : 'no'} · dur=${st.duration_s}s` };
    }
    if (id === 752) {
      const sp = sub(rawBytes, 15, 50);
      if (sp) return { supported: true, summary: `mode=${field(sp, 1, 0) === 0 ? 'AUTO' : 'OFF'} · warn=${field(sp, 3, 0) ? 'ON' : 'OFF'} · thresh=${field(sp, 4, '–')}%` };
    }
    if (id === 72) {
      const sl = sub(rawBytes, 6, 7);
      if (sl) return { supported: true, summary: `all-day=${field(sl, 1, 0) ? 'ON' : 'OFF'}` };
    }
    if (id === 320) {
      const aw = sub(rawBytes, 6, 8);
      if (aw) return { supported: true, summary: `auto-sport=${field(aw, 1, 0) ? 'ON' : 'OFF'} · after=${field(aw, 2, '–')}s` };
    }
    if (id === 774) {
      const ad = sub(rawBytes, 15, 60);
      if (ad) return { supported: true, summary: `auto-detect=${field(ad, 1, 0) ? 'ON' : 'OFF'} · ratio=${field(ad, 4, '–')} · start=${field(ad, 2, '–')}m` };
    }
    if (id === 780) {
      const sc = sub(rawBytes, 15, 64);
      if (sc) return { supported: true, summary: `auto=${field(sc, 1, 0) ? 'ON' : 'OFF'} · minNap=${field(sc, 4, '–')}m · maxGap=${field(sc, 5, '–')}m` };
    }
    if (id === 779) {
      const ss = sub(rawBytes, 15, 63);
      if (ss) return { supported: true, summary: `sleeping=${field(ss, 1, 0) ? 'yes' : 'no'}` };
    }
    if (id === 420) {
      const worn = parseWear(rawBytes);
      if (worn !== null) return { supported: true, summary: worn ? 'worn' : 'off wrist / charging' };
    }
  }
  return { supported: true, summary: flat ? flat.slice(0, 72) : 'ok' };
}
