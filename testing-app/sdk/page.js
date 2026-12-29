// Landing page behaviour. Every byte, error and band action shown here comes from the real SDK bundle.
import { NoiseRepClient, NoiseRepTransport, WebBluetoothAdapter, companionCmd, encode, hex } from './ble-sdk.js';
import { startWeave } from './weave.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FORCE = { light: { amp: 7, ms: 160, px: 1.5, hz: 185 }, medium: { amp: 15, ms: 260, px: 4, hz: 160 }, hard: { amp: 30, ms: 430, px: 9, hz: 135 } };
const weave = startWeave($('weave'), $('dark'), calm);

// ---------- headline letters: they stretch as the buzz runs through them ----------
const letters = [...document.querySelectorAll('h1 span')].flatMap((line) => {
  line.innerHTML = [...line.textContent].map((c) => (c === ' ' ? ' ' : `<i>${c}</i>`)).join('');
  return [...line.children];
});
let shaking = 0;
function shake({ ms, px }) {
  if (calm) return;
  const t0 = performance.now(), run = ++shaking, total = ms * 2.2;
  const box = [$('clasp'), document.querySelector('.lead')];
  const frame = (now) => {
    if (run !== shaking) return;
    const p = (now - t0) / total, fade = p < 1 ? (1 - p) ** 2 : 0;
    letters.forEach((el, i) => {
      const wave = Math.sin(now * .05 - i * 1.3) * fade;
      el.style.fontVariationSettings = fade ? `'wdth' ${(100 + wave * px * 5.5).toFixed(1)}` : '';
      el.style.transform = fade ? `translateY(${(Math.cos(now * .11 + i * 2) * fade * px).toFixed(1)}px)` : '';
    });
    for (const el of box) el.style.transform = fade ? `translate(${((Math.random() - .5) * px * 2 * fade).toFixed(1)}px,${((Math.random() - .5) * px * fade).toFixed(1)}px)` : '';
    if (fade) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

let audio;
function hum({ ms, hz, px }) {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain(), end = audio.currentTime + ms / 1000;
    osc.type = 'square'; osc.frequency.value = hz;
    gain.gain.setValueAtTime(.008 + px * .003, end - .04);
    gain.gain.linearRampToValueAtTime(0, end);
    osc.connect(gain).connect(audio.destination);
    osc.start(); osc.stop(end);
  } catch { /* no audio output: the page still shakes */ }
}

const centre = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2 + scrollY]; };

// ---------- real band ----------
let client = null;
const say = (text) => { $('note').textContent = text; };
async function pair() {
  if (client) { const old = client; client = null; await old.disconnect(); $('pair').textContent = 'Connect my band'; say('Disconnected. The band is free for other apps.'); return; }
  if (!navigator.bluetooth) { say('This browser has no Bluetooth. Use Chrome or Edge, or Safari with BEACIO on iPhone.'); return; }
  $('pair').disabled = true;
  say('Pick your band. Close NoiseFit or Luna first.');
  const next = new NoiseRepClient(new WebBluetoothAdapter(), {
    onLive: (s) => { if (!client || !s.heart_rate) return; weave.setBpm(s.heart_rate); say(`Live from your wrist: ${s.heart_rate} bpm. The strap beats with you.`); },
  });
  try {
    await next.connect();
    client = next;
    await next.setLive(true);
    $('pair').textContent = 'Disconnect';
    say('Connected. The pads now buzz your wrist and save that strength on the band.');
  } catch (e) {
    client = null;
    await next.disconnect().catch(() => {}); // stop its auto-reconnect
    say(`Not connected: ${e.message}`);
  } finally { $('pair').disabled = false; }
}
$('pair').onclick = pair;

async function buzz(btn) {
  const level = btn.dataset.l, force = FORCE[level];
  for (const b of document.querySelectorAll('.pads button')) b.classList.toggle('on', b === btn);
  $('call').textContent = `band.buzz('${level}')`;
  $('bytes').textContent = hex(companionCmd.setVibration(level));
  weave.hit(...centre(btn), force.amp);
  shake(force); hum(force); navigator.vibrate?.(force.ms);
  if (!client) { say(`${btn.textContent}. Connect a band to feel it for real.`); return; }
  try { await client.buzz(level); say(`Sent to your wrist: ${level}.`); } catch (e) { say(`Band did not buzz: ${e.message}`); }
}
for (const b of document.querySelectorAll('.pads button')) b.onclick = () => buzz(b);

// ---------- signals: ticks per hour at the band's real sample rates ----------
$('sigs').innerHTML = [
  ['Beat-to-beat intervals', 'every second', 3600], ['Heart rate', 'every 30 s', 120], ['HRV in sleep', 'every 30 s', 120],
  ['Blood oxygen', 'every 5 min', 12], ['Skin temperature', 'every 5 min', 12], ['Breathing rate', 'every 5 min', 12],
  ['Stress', 'every 5 min', 12], ['Body battery', 'every 15 min', 4],
].map(([name, rate, n]) => `<div class="sig"><b>${name}</b><span>${rate}</span><u style="--gap:${100 / n}%"></u></div>`).join('');

// ---------- install ----------
const KITS = {
  TypeScript: ['npm install https://noiserep-os.vercel.app/sdk/noiserep-ble-sdk-1.1.0.tgz', `import { NoiseRepClient, WebBluetoothAdapter }
  from '@noiserep/ble-sdk';

const band = new NoiseRepClient(new WebBluetoothAdapter(), {
  onLive: (s) => console.log(s.heart_rate, s.steps),
});

await band.connect();       // from a click
await band.setLive(true);
const data = await band.sync();
await band.buzz('hard');`],
  Python: ['pip install "git+https://github.com/vinitgirdhar/NoiseRepOS#subdirectory=developer/sdk/python"', `# sleep, heart, steps, workouts into one file
noiserep sync --out band.json

# live heart rate for a minute
noiserep live --duration 60

# light, medium or hard
noiserep buzz --level hard`],
  'Swift beta': ['git clone https://github.com/vinitgirdhar/NoiseRepOS', `// Xcode: File > Add Package Dependencies > Add Local
// Folder: developer/sdk/ios-swift
import NoiseRepBLE

let band = NoiseRepManager()
band.onLiveSample = { print($0.heartRate ?? 0) }
band.connect()

// once connected
let data = try await band.syncHistory()
try await band.buzz(.hard)`],
};
const tabs = document.querySelector('.tabs');
tabs.innerHTML = Object.keys(KITS).map((k) => `<button role="tab" aria-controls="panel" data-k="${k}">${k}</button>`).join('');
function show(k) {
  for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.k === k));
  [$('inst').textContent, $('code').textContent] = KITS[k];
}
tabs.onclick = (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.k); };
show('TypeScript');
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('inst').textContent); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Select it'; }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500);
};

// ---------- the guard, for real: an SDK transport with 123 unlocked, and no radio behind it ----------
const askFirst = (warning) => new Promise((resolve) => {
  const dialog = $('warn');
  $('warnText').textContent = warning;
  dialog.returnValue = '';
  dialog.onclose = () => resolve(dialog.returnValue === 'delete');
  dialog.showModal();
});
const NO_BAND = 'This demo button has no band behind it, so nothing was deleted.';
$('kill').onclick = async () => {
  const noRadio = { isConnected: () => true, writeCharacteristic: async () => { throw new Error(NO_BAND); } };
  const wire = new NoiseRepTransport(noRadio, undefined, [123], askFirst);
  const bold = (textContent) => Object.assign(document.createElement('b'), { textContent });
  const lines = await wire.send(encode([[1, 123]])).catch((e) => (e.message === NO_BAND
    ? [bold('Warning accepted.'), 'Only now would the SDK send it.', bold(NO_BAND)]
    : [bold(e.name), e.message, bold('0 bytes sent.')]));
  $('out').replaceChildren(...lines.flatMap((line) => [line, document.createElement('br')]));
  weave.hit(...centre($('kill')), 22);
};
