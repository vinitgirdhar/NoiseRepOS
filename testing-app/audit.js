// Cross-checks NoiseFit Firmware v1.4.5 release notes & BLE capabilities against
// the verified v1.4.4 baseline (captured logs, hardware probes, and fixtures).
import { decodeProbeEntry } from './noise.js';
import { activeMinutes, dayRecords, daysOf, sampleStats } from './store.js';

export const BASELINE_FW = '1.4.4';
export const TARGET_FW = '1.4.5';

/** Map probe array by command ID with decoded status/summary. */
export function indexProbes(probesResult) {
  const map = {};
  for (const p of probesResult?.results || []) {
    map[p.id] = { id: p.id, name: p.name, ...decodeProbeEntry(p) };
  }
  return map;
}

/** Build the complete 1.4.4 vs 1.4.5 firmware audit from synced history, probes, live sample, and session stats. */
export function buildFirmwareAudit(history, { live = null, day = null, session = {} } = {}) {
  const fw = history?.device?.firmware || null;
  const isTarget = fw ? fw.localeCompare(TARGET_FW, undefined, { numeric: true }) >= 0 : false;
  const activeDay = day || daysOf(history)[0] || null;
  const recs = activeDay ? dayRecords(history, activeDay) : {};
  const hasSync = Object.keys(history?.records || {}).length > 0;
  const probeMap = indexProbes(history?.probes);
  const hasProbes = Object.keys(probeMap).length > 0;
  const files = Object.values(history?.files || {});
  const indexMetrics = [...new Set((history?.index || []).map((r) => r.metric))];
  const sportIds = history?.sportIds || [];

  const act = recs[0];
  const hrRec = recs[2];
  const spo2Rec = recs[4];
  const moveRec = recs[14];
  const sleepRec = recs[15];
  const hsRec = recs[17];
  const woRec = recs[20];
  const bbRec = recs[21];

  const hrStats = sampleStats(hrRec?.samples, 255);
  const spo2Stats = sampleStats(spo2Rec?.samples, 255);
  const bbStats = sampleStats(bbRec?.samples, 255);
  const actMin = activeMinutes(moveRec);

  const newlySupported = [34, 70, 422, 498, 730].filter((id) => probeMap[id]?.supported);
  const rriComplete = files.length ? files.every((f) => f.complete !== false) : null;

  const items = [
    {
      id: 'health_calorie_energy',
      title: 'Health, Calorie & Energy Tracking',
      promise: 'Improved health, calorie and energy tracking',
      cmds: '32 · 165 · 113 (0, 2, 14, 17, 21, 22)',
      baseline144: 'Metric 2 emitted 255 (0xFF) sentinels (363/2880 slots in fixture); 165 split calories (f2), oura_cal (f14), active_cal (f15); Body Battery (21) 96/day; Health Score (17).',
      liveCheck: hasSync || live
        ? [
            act?.totals ? `Daily: ${act.totals.steps ?? '–'} steps, ${act.totals.calories ?? '–'} kcal (${act.totals.active_calories ?? '–'} active)` : null,
            hrStats ? `HR: ${hrStats.count}/${hrStats.total} valid (rhr ${hrRec?.resting_hr ?? '–'})` : null,
            hsRec ? `Health score: ${hsRec.health_score ?? '–'}` : null,
            bbStats ? `Body Battery: ${bbStats.count}/${bbStats.total} pts (latest ${bbStats.latest}%)` : null,
            actMin != null ? `Active: ${actMin} min` : null,
            live ? `Live 165: ${live.calories ?? '–'} kcal, ${live.active_calories ?? '–'} active` : null,
          ].filter(Boolean).join(' · ')
        : 'Sync band or start Live stream to verify calorie, HR, and Body Battery output.',
      status: hasSync || live ? 'verified' : 'pending',
    },
    {
      id: 'spo2_reliability',
      title: 'SpO2 Measurement & Reliability',
      promise: 'Enhanced SpO2 measurement and reliability',
      cmds: '113 (4) · 165 (f5) · 752 · 498',
      baseline144: '1.4.4 firmware logs showed 316/2,055 (15.4%) SPO2_data=0 failed reads & 338 low-Qi (<=2) hrs_stop 11 aborts; 752 was off/90%; 498 returned NOT_SUPPORT.',
      liveCheck: hasSync || hasProbes || live?.spo2 != null
        ? [
            spo2Stats ? `Metric 4: ${spo2Stats.count}/${spo2Stats.total} valid (${Math.round((spo2Stats.count / Math.max(1, spo2Stats.total)) * 100)}%, avg ${spo2Stats.avg}%, min ${spo2Stats.min}%)` : (hasSync ? 'Metric 4: 0 valid readings' : null),
            live?.spo2 != null ? `Live SpO2: ${live.spo2}%` : null,
            probeMap[752] ? `752: ${probeMap[752].summary}` : null,
            probeMap[498] ? `498: ${probeMap[498].summary}` : null,
          ].filter(Boolean).join(' · ')
        : 'Run Sync + Audit Probes to measure SpO2 valid rate & check cmd 752 / 498.',
      status: newlySupported.includes(498)
        ? 'changed'
        : spo2Stats && spo2Stats.count > 0
          ? 'verified'
          : (hasProbes || hasSync ? 'checked' : 'pending'),
    },
    {
      id: 'auto_exercise',
      title: 'Automatic Exercise Detection',
      promise: 'Improved automatic exercise detection and tracking',
      cmds: '320 · 774 · 110 · 126 · 113 (20)',
      baseline144: '320 ON (5 min), 774 walk/run/cycle/elliptical/row (5 min, ratio 80), 110 empty, tp 251 auto-detect logged.',
      liveCheck: hasProbes || woRec
        ? [
            probeMap[320] ? `320: ${probeMap[320].summary}` : null,
            probeMap[774] ? `774: ${probeMap[774].summary}` : null,
            probeMap[110] ? `110: ${probeMap[110].summary}` : null,
            probeMap[126] ? `126: ${probeMap[126].summary}` : null,
            woRec ? `Auto workouts: ${woRec.workouts?.length ?? 0}` : null,
          ].filter(Boolean).join(' · ')
        : 'Run Audit Probes to read cmd 320, 774, 110, and 126 on the band.',
      status: hasProbes ? 'verified' : 'pending',
    },
    {
      id: 'exercise_sync_completion',
      title: 'Exercise Recording & Sync',
      promise: 'Fixed exercise recording, completion and synchronisation issues',
      cmds: '356 · 96 · 117 · 32 (f7)',
      baseline144: '1.4.4 logs showed 86 cmd 119 requests vs 84 cmd 121 confirms and post-workout ZHD sync retries; 356 tracked active/unsynced state.',
      liveCheck: hasProbes || hasSync
        ? [
            probeMap[356] ? `356: ${probeMap[356].summary}` : null,
            probeMap[96] ? `96: ${probeMap[96].summary}` : null,
            `117 queue: ${sportIds.length} record(s) (${sportIds.filter((e) => e.kind === 'points').length} 0x88, ${sportIds.filter((e) => e.kind === 'report').length} 0x89)`,
            history?.device?.sports_icon_protocol != null ? `sports_icon_proto=${history.device.sports_icon_protocol}` : null,
          ].filter(Boolean).join(' · ')
        : 'Run Sync + Audit Probes to inspect cmd 356 state & cmd 117 workout queue.',
      status: hasProbes || hasSync ? 'verified' : 'pending',
    },
    {
      id: 'sleep_tracking_sync',
      title: 'Sleep Tracking & Data Sync',
      promise: 'Improved sleep tracking and data synchronisation',
      cmds: '112 · 113 (15, 16, 27) · 72 · 779 · 780 · 422 · 489 · 4097',
      baseline144: '1.4.4 logs had 225 sleep saves vs 251 fusion non-sleep resets; Metric 15 omitted from 112 index; 422 NOT_SUPPORT; 4097 RRI needed cap guard.',
      liveCheck: hasSync || hasProbes
        ? [
            indexMetrics.length ? `112 index includes 15: ${indexMetrics.includes(15) ? 'YES (new vs 1.4.4)' : 'no'}` : null,
            sleepRec?.sleep ? `Sleep: ${sleepRec.sleep.total_min}m (eff ${sleepRec.sleep.efficiency ?? '–'}%, ${sleepRec.sleep.stages?.length ?? 0} stages)` : (sleepRec ? 'Sleep: empty on band' : null),
            files.length ? `4097 RRI: ${files.length} file(s), ${rriComplete ? '100% complete' : 'partial'}` : null,
            probeMap[780] ? `780: ${probeMap[780].summary}` : null,
            probeMap[422] ? `422: ${probeMap[422].summary}` : null,
          ].filter(Boolean).join(' · ')
        : 'Run Sync + Audit Probes to test 112 index, Metric 15, RRI 4097 completeness & 422.',
      status: indexMetrics.includes(15) || newlySupported.includes(422)
        ? 'changed'
        : rriComplete === false
          ? 'warning'
          : (hasSync || hasProbes ? 'verified' : 'pending'),
    },
    {
      id: 'alarm_vibration_double_tap',
      title: 'Alarm Vibration & Double-Tap',
      promise: 'Enhanced alarm vibration and double-tap response',
      cmds: '220 · 232 · 727 · 247 · 208',
      baseline144: '1.4.4 logs showed Alarm manager (max 5), 15–30s alarm cycles, cmd 221 retried 18x; 232=Level 3; 247 (double_click) & 727 (vib_time) unprobed.',
      liveCheck: hasProbes
        ? [
            probeMap[220] ? `Alarms (220): ${probeMap[220].summary}` : null,
            probeMap[232] ? `Vib (232): ${probeMap[232].summary}` : null,
            probeMap[727] ? `Vib time (727): ${probeMap[727].summary}` : null,
            probeMap[247] ? `Screen/Tap (247): ${probeMap[247].summary}` : null,
            probeMap[208] ? `Wrist (208): ${probeMap[208].summary}` : null,
          ].filter(Boolean).join(' · ')
        : 'Run Audit Probes to read live alarm list (220), vibration (232/727), and double-tap (247).',
      status: hasProbes ? 'verified' : 'pending',
    },
    {
      id: 'stability_ble_reliability',
      title: 'Device Stability & BLE Reliability',
      promise: 'Improved overall device stability and reliability',
      cmds: '32 · 33 · 34 · 250 · 766 · 768 · BLE Transport',
      baseline144: '1.4.4 logs recorded 596 DmDevReset & 587 disconnects (553 0x8 timeout); 34, 70, 422, 498, 730 returned NOT_SUPPORT.',
      liveCheck: fw || hasProbes || session.frames
        ? [
            fw ? `FW: ${fw} (${isTarget ? 'updated to >= 1.4.5' : 'older than 1.4.5'})` : null,
            history?.device?.last_disconnect_reason != null ? `32 disconnect_reason=${history.device.last_disconnect_reason}` : null,
            probeMap[34] ? `34: ${probeMap[34].summary}` : null,
            newlySupported.length ? `Newly supported vs 1.4.4: [${newlySupported.join(', ')}]` : (hasProbes ? '34/70/422/498/730 status unchanged' : null),
            session.frames ? `Session: ${session.frames} frames, ${session.errors ?? 0} error(s)` : null,
          ].filter(Boolean).join(' · ')
        : 'Connect & run Sync + Audit Probes to read live firmware version and disconnect diagnostics.',
      status: newlySupported.length || isTarget ? 'changed' : (fw ? 'verified' : 'pending'),
    },
  ];

  const appNotes = {
    android: 'All NoiseFit Android versions can install 1.4.5 OTA.',
    ios: 'NoiseFit iOS >= 5.5.2 required (updates OTA bootloader/cmd 144 + 6f04 packaging and new firmware settings sync).',
    newlySupported,
    probeCount: Object.keys(probeMap).length,
    supportedProbeCount: Object.values(probeMap).filter((p) => p.supported).length,
  };

  return {
    baselineFw: BASELINE_FW,
    liveFw: fw,
    updatedTo145: isTarget,
    activeDay,
    counts: {
      verified: items.filter((i) => i.status === 'verified').length,
      changed: items.filter((i) => i.status === 'changed').length,
      warning: items.filter((i) => i.status === 'warning').length,
      pending: items.filter((i) => i.status === 'pending').length,
    },
    items,
    appNotes,
    probeList: Object.values(probeMap),
  };
}
