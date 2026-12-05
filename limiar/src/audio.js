// Sons sintetizados na hora (sem arquivos de áudio).
let ctx = null, master = null, muted = false;
try { muted = localStorage.getItem("limiar.mute") === "1"; } catch {}

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.85;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone({ f = 440, f2, type = "sine", dur = 0.15, vol = 0.3, delay = 0, attack = 0.005 }) {
  const c = ac();
  if (!c || muted) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}
function noise({ dur = 0.2, vol = 0.3, delay = 0, freq = 1200, q = 1, type = "bandpass" }) {
  const c = ac();
  if (!c || muted) return;
  const t = c.currentTime + delay;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = buf;
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  g.gain.value = vol;
  s.connect(f).connect(g).connect(master);
  s.start(t);
}

export const sfx = {
  tap: () => tone({ f: 660, f2: 520, type: "triangle", dur: 0.06, vol: 0.12 }),
  card: () => noise({ dur: 0.12, vol: 0.18, freq: 2400, q: 0.7 }),
  place: () => { tone({ f: 120, f2: 60, type: "sine", dur: 0.18, vol: 0.4 }); noise({ dur: 0.08, vol: 0.15, freq: 800 }); },
  hit: (n = 1) => { tone({ f: 180, f2: 40, type: "square", dur: 0.18, vol: 0.18 + Math.min(n, 6) * 0.03 }); noise({ dur: 0.18, vol: 0.35, freq: 600, q: 0.8 }); },
  heal: () => [0, 0.07, 0.14].forEach((d, i) => tone({ f: 660 * [1, 1.25, 1.5][i], type: "sine", dur: 0.25, vol: 0.12, delay: d })),
  suppress: () => tone({ f: 300, f2: 90, type: "sawtooth", dur: 0.4, vol: 0.1 }),
  delay: () => tone({ f: 220, f2: 160, type: "triangle", dur: 0.25, vol: 0.15 }),
  protect: () => [0, 0.05].forEach((d) => tone({ f: 990, type: "sine", dur: 0.3, vol: 0.08, delay: d })),
  ritual: (lvl = 0) => {
    const base = [220, 196, 165][lvl];
    [1, 1.26, 1.5, 2].slice(0, 2 + lvl).forEach((m, i) => tone({ f: base * m, type: "triangle", dur: 0.9 + lvl * 0.3, vol: 0.12, delay: i * 0.06, attack: 0.05 }));
    if (lvl === 2) noise({ dur: 0.8, vol: 0.25, freq: 300, q: 0.5, type: "lowpass" });
  },
  crack: () => { noise({ dur: 0.25, vol: 0.4, freq: 3500, q: 2 }); tone({ f: 1400, f2: 300, type: "square", dur: 0.12, vol: 0.06 }); },
  defeat: () => { tone({ f: 140, f2: 35, type: "sawtooth", dur: 0.6, vol: 0.2 }); noise({ dur: 0.5, vol: 0.2, freq: 400, type: "lowpass" }); },
  turn: () => { tone({ f: 98, type: "sine", dur: 1.2, vol: 0.25, attack: 0.02 }); tone({ f: 147, type: "sine", dur: 1.0, vol: 0.12, delay: 0.05 }); },
  tick: () => tone({ f: 1200, type: "square", dur: 0.03, vol: 0.05 }),
  win: () => [262, 330, 392, 523, 659].forEach((f, i) => tone({ f, type: "triangle", dur: 0.6, vol: 0.14, delay: i * 0.1 })),
  lose: () => [220, 196, 174, 130].forEach((f, i) => tone({ f, type: "sine", dur: 0.7, vol: 0.14, delay: i * 0.18 })),
  packShake: () => noise({ dur: 0.1, vol: 0.2, freq: 900, q: 3 }),
  packTear: () => { noise({ dur: 0.35, vol: 0.45, freq: 2000, q: 0.6, type: "highpass" }); tone({ f: 80, f2: 40, dur: 0.3, vol: 0.3 }); },
  reveal: (rar) => {
    const n = { comum: 1, incomum: 2, rara: 3, lendaria: 5 }[rar] || 1;
    for (let i = 0; i < n; i++) tone({ f: 523 * [1, 1.25, 1.5, 2, 2.5][i], type: "triangle", dur: 0.5 + i * 0.1, vol: 0.12, delay: i * 0.07 });
    if (rar === "lendaria") { noise({ dur: 1.2, vol: 0.18, freq: 6000, q: 0.3, type: "highpass", delay: 0.1 }); tone({ f: 65, dur: 1.5, vol: 0.3 }); }
  },
};

export function isMuted() { return muted; }
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem("limiar.mute", v ? "1" : "0"); } catch {}
}
// No iPhone o Safari só libera o som dentro de um toque, e a chave de silencioso
// cala o áudio da página a menos que ele seja marcado como "reprodução".
export function unlockAudio() {
  try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; } catch {}
  const c = ac();
  if (!c || unlocked) return;
  try {
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(0);
    unlocked = c.state === "running";
  } catch {}
}
let unlocked = false;
export const buzz = (ms = 15) => { try { navigator.vibrate?.(ms); } catch {} };
