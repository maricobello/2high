// Sons e música sintetizados na hora (sem arquivos de áudio).
let ctx = null, master = null, sfxBus = null, musicBus = null, muted = false, musicOn = true;
try { muted = localStorage.getItem("limiar.mute") === "1"; musicOn = localStorage.getItem("limiar.music") !== "0"; } catch {}

function ac() {
  if (ctx && ctx.state === "closed") ctx = null;
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 1; sfxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = musicOn ? 0.32 : 0; musicBus.connect(master);
  }
  // Safari usa "interrupted" depois de trocar de app ou bloquear a tela
  if (ctx.state !== "running") ctx.resume().catch(() => {});
  return ctx;
}
function tone({ f = 440, f2, type = "sine", dur = 0.15, vol = 0.3, delay = 0, attack = 0.005, bus, at, cutoff }) {
  const c = ac();
  if (!c || (muted && !bus)) return;
  const t = at ?? c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  if (cutoff) { const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = cutoff; lp.Q.value = 2; o.connect(lp).connect(g); } else o.connect(g);
  g.connect(bus || sfxBus);
  o.start(t);
  o.stop(t + dur + 0.05);
}
let noiseBuf = null;
function noise({ dur = 0.2, vol = 0.3, delay = 0, freq = 1200, q = 1, type = "bandpass", bus, at }) {
  const c = ac();
  if (!c || (muted && !bus)) return;
  const t = at ?? c.currentTime + delay;
  if (!noiseBuf) { noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const buf = noiseBuf;
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = buf;
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  g.gain.value = vol;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(bus || sfxBus);
  s.start(t, Math.random() * Math.max(0, 1.9 - dur), dur + 0.05);
}

export const sfx = {
  // impacto da carta ao virar: mais forte, mais grave e mais pesado
  impact: (p = 2) => {
    const k = Math.min(p, 12) / 12;
    tone({ f: 200 - k * 120, f2: 38, type: "sine", dur: 0.25 + k * 0.35, vol: 0.45 + k * 0.35 });
    noise({ dur: 0.12 + k * 0.25, vol: 0.25 + k * 0.3, freq: 500 + k * 300, q: 0.6, type: "lowpass" });
    if (p >= 7) { tone({ f: 55, type: "sawtooth", dur: 0.6, vol: 0.18, cutoff: 300 }); noise({ dur: 0.9, vol: 0.15, freq: 5000, type: "highpass", delay: 0.02 }); }
  },
  whoosh: () => noise({ dur: 0.22, vol: 0.22, freq: 1800, q: 0.5 }),
  swing: (up = true) => [0, 0.06, 0.12].forEach((d, i) => tone({ f: (up ? [523, 659, 784] : [392, 330, 262])[i], type: "square", dur: 0.12, vol: 0.06, delay: d, cutoff: 2400 })),
  lead: () => { [0, 0.08, 0.16, 0.24].forEach((d, i) => tone({ f: [392, 494, 587, 784][i], type: "triangle", dur: 0.3, vol: 0.13, delay: d })); noise({ dur: 0.4, vol: 0.12, freq: 6000, type: "highpass", delay: 0.2 }); },
  lost: () => [0, 0.1].forEach((d, i) => tone({ f: [330, 247][i], f2: [300, 220][i], type: "sawtooth", dur: 0.28, vol: 0.08, delay: d, cutoff: 1400 })),
  drum: (i = 0) => { tone({ f: 90 + i * 25, f2: 45, dur: 0.35, vol: 0.55 }); noise({ dur: 0.25, vol: 0.3, freq: 300, type: "lowpass" }); },
  xp: (i = 0) => tone({ f: 880 * Math.pow(1.06, i), type: "square", dur: 0.05, vol: 0.05, cutoff: 3000 }),
  levelUp: () => { [523, 659, 784, 1047, 1319].forEach((f, i) => tone({ f, type: "triangle", dur: 0.5, vol: 0.13, delay: i * 0.07 })); noise({ dur: 1, vol: 0.12, freq: 7000, type: "highpass", delay: 0.3 }); },
  coin: () => [0, 0.07].forEach((d, i) => tone({ f: [988, 1319][i], type: "square", dur: 0.12, vol: 0.06, delay: d, cutoff: 4000 })),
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
export function isMusicOn() { return musicOn; }
export function setMusicOn(v) {
  musicOn = v;
  try { localStorage.setItem("limiar.music", v ? "1" : "0"); } catch {}
  if (musicBus && ctx) musicBus.gain.setTargetAtTime(v ? 0.32 : 0, ctx.currentTime, 0.2);
  if (v) music.play(music.mood || "menu");
}

// ---------------------------------------------------------------- música
// Sequenciador simples: baixo, acordes, arpejo e bateria em lá menor.
// Climas: "menu" (calmo), "battle" (com bateria) e "final" (mais rápido e intenso).
const N = (m) => 440 * Math.pow(2, (m - 69) / 12);
const PROG = [[57, 60, 64], [53, 57, 60], [50, 53, 57], [52, 56, 59]]; // Am F Dm E
const MOODS = {
  menu: { bpm: 84, drums: 0, arp: 2, cut: 1400 },
  battle: { bpm: 104, drums: 1, arp: 4, cut: 2200 },
  final: { bpm: 118, drums: 2, arp: 4, cut: 3600 },
};
export const music = {
  mood: null, timer: 0, step: 0, next: 0,
  play(mood = "menu") {
    this.mood = mood;
    if (!musicOn) return;
    const c = ac();
    if (!c) return;
    if (this.timer) return;
    this.next = c.currentTime + 0.1;
    this.timer = setInterval(() => this.tick(), 30);
  },
  stop() { clearInterval(this.timer); this.timer = 0; },
  tick() {
    const c = ctx;
    if (!c || !musicOn || document.hidden) return;
    if (c.state !== "running") return;
    const m = MOODS[this.mood] || MOODS.menu;
    const sp = 60 / m.bpm / 4; // semicolcheia
    if (this.next < c.currentTime - 0.2) this.next = c.currentTime + 0.05;
    while (this.next < c.currentTime + 0.15) {
      this.note(this.step, this.next, m, sp);
      this.next += sp;
      this.step = (this.step + 1) % 64;
    }
  },
  note(st, t, m, sp) {
    const bar = Math.floor(st / 16), b = st % 16;
    const ch = PROG[bar];
    const bus = musicBus;
    if (b === 0) ch.forEach((n) => [0, 7].forEach((det) => tone({ f: N(n) * (1 + det / 1200), type: "sawtooth", dur: sp * 16, vol: 0.035, attack: 0.4, at: t, bus, cutoff: m.cut * 0.5 })));
    if (b % 4 === 0 || (m.drums && b === 10)) tone({ f: N(ch[0] - 24), type: "sawtooth", dur: sp * (b % 4 === 0 ? 3 : 2), vol: 0.13, attack: 0.01, at: t, bus, cutoff: 500 });
    const every = 16 / (m.arp * 2);
    if (b % every === 0) {
      const seq = [0, 1, 2, 1, 2, 0, 1, 2];
      const n = ch[seq[(b / every) % seq.length]] + (b >= 8 ? 12 : 12);
      tone({ f: N(n), type: "square", dur: sp * 1.6, vol: 0.035, at: t, bus, cutoff: m.cut });
    }
    if (m.drums) {
      if (b % 8 === 0) tone({ f: 150, f2: 42, dur: 0.22, vol: 0.5, at: t, bus });
      if (b === 4 || b === 12) noise({ dur: 0.14, vol: 0.18, freq: 1800, q: 0.8, at: t, bus });
      if (b % (m.drums > 1 ? 1 : 2) === 0) noise({ dur: 0.035, vol: m.drums > 1 ? 0.07 : 0.06, freq: 8000, type: "highpass", at: t, bus });
      if (m.drums > 1 && b % 4 === 2) tone({ f: 150, f2: 42, dur: 0.16, vol: 0.3, at: t, bus });
    }
  },
};

// Um <audio> silencioso tocando em loop mantém o iPhone em modo "reprodução":
// assim o som sai mesmo com a chave de silencioso ligada.
let silentEl = null;
function silentWav() {
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
// No iPhone o Safari só libera o som dentro de um toque. Chamado em todo toque: barato.
export function unlockAudio() {
  try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; } catch {}
  const c = ac();
  if (!c) return;
  try {
    if (!silentEl) {
      silentEl = document.createElement("audio");
      silentEl.src = silentWav();
      silentEl.loop = true;
      silentEl.setAttribute("playsinline", "");
      silentEl.volume = 0.01;
    }
    if (silentEl.paused) silentEl.play().catch(() => {});
    if (c.state !== "running") {
      const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
      s.buffer = b; s.connect(c.destination); s.start(0);
    }
  } catch {}
  if (music.mood && musicOn && !music.timer) music.play(music.mood);
}
document.addEventListener("visibilitychange", () => {
  if (!ctx) return;
  if (document.hidden) { ctx.suspend?.().catch(() => {}); silentEl?.pause(); }
  else ctx.resume().catch(() => {});
});
export const buzz = (ms = 15) => { try { navigator.vibrate?.(ms); } catch {} };
