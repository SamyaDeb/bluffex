"use client";
// Synthesized sound design (doc 13 §5, §7): no audio files, so nothing to license.
// Mixer: master / effects / music, plus mute; remembered between visits.

export type Sfx =
  | "deal" | "flip" | "chip" | "chips" | "turn" | "tick" | "capture" | "close" | "fold" | "check"
  | "win" | "bigwin" | "monster" | "bluff" | "void" | "levelup" | "riser" | "heartbeat" | "click" | "claim" | "neon";

interface Mix {
  muted: boolean;
  sfx: number;
  music: number;
  /** A soft tick when the live price crosses OPEN (Play the Market, Phase B). Off by default. */
  crossTick: boolean;
}

const KEY = "mh.audio";
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
// Sound is off until the player turns it on (doc 13 §6, Phase 10); their choice is remembered.
let mix: Mix = { muted: true, sfx: 0.7, music: 0, crossTick: false };
let musicTimer: ReturnType<typeof setInterval> | null = null;
/** Spectators start with sound off. Not remembered: it does not change the player's mix. */
let quiet = false;
const listeners = new Set<(m: Mix) => void>();

function loadMix() {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) mix = { ...mix, ...JSON.parse(raw) };
  } catch {
    /* defaults */
  }
}
loadMix();

function ensure() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    sfxBus.connect(master);
    musicBus.connect(master);
    master.connect(ctx.destination);
    applyMix();
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function applyMix() {
  if (!ctx || !master || !sfxBus || !musicBus) return;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(mix.muted || quiet ? 0 : 0.9, t, 0.02);
  sfxBus.gain.setTargetAtTime(mix.sfx, t, 0.02);
  musicBus.gain.setTargetAtTime(mix.music * 0.35, t, 0.05);
}

export function getMix() {
  return mix;
}

export function setMix(m: Partial<Mix>) {
  mix = { ...mix, ...m };
  try {
    localStorage.setItem(KEY, JSON.stringify(mix));
  } catch {
    /* ignore */
  }
  applyMix();
  if (mix.music > 0 && !mix.muted) startMusic();
  else stopMusic();
  listeners.forEach((l) => l(mix));
}

export function setQuiet(q: boolean) {
  quiet = q;
  applyMix();
  if (q) stopMusic();
  else if (mix.music > 0 && !mix.muted) startMusic();
}
export const isQuiet = () => quiet;

export function onMix(fn: (m: Mix) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Browsers need a user gesture before audio starts. */
export function unlockAudio() {
  ensure();
  if (mix.music > 0 && !mix.muted && !quiet) startMusic();
}

// ---------- building blocks ----------

function tone(freq: number, dur: number, opts: { type?: OscillatorType; gain?: number; at?: number; slide?: number; bus?: GainNode | null; attack?: number } = {}) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + (opts.at ?? 0);
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = opts.type ?? "sine";
  o.frequency.setValueAtTime(freq, t0);
  if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * opts.slide), t0 + dur);
  const peak = opts.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + (opts.attack ?? 0.005));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(opts.bus ?? sfxBus!);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

function noise(dur: number, opts: { gain?: number; at?: number; freq?: number; q?: number; type?: BiquadFilterType } = {}) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + (opts.at ?? 0);
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = opts.type ?? "bandpass";
  f.frequency.value = opts.freq ?? 3000;
  f.Q.value = opts.q ?? 1;
  const g = c.createGain();
  g.gain.value = opts.gain ?? 0.2;
  src.connect(f).connect(g).connect(sfxBus!);
  src.start(t0);
}

const NOTES = (root: number, steps: number[]) => steps.map((s) => root * Math.pow(2, s / 12));

// ---------- the effects ----------

export function play(name: Sfx) {
  if (typeof window === "undefined" || mix.muted || quiet) return;
  if (!ensure()) return;
  switch (name) {
    case "deal":
      noise(0.09, { freq: 5000, q: 0.7, gain: 0.25 });
      break;
    case "flip":
      noise(0.05, { freq: 7000, q: 1.5, gain: 0.2 });
      tone(1400, 0.06, { type: "triangle", gain: 0.05 });
      break;
    case "chip":
      tone(3200, 0.05, { type: "square", gain: 0.04 });
      tone(2400, 0.07, { type: "triangle", gain: 0.06, at: 0.02 });
      break;
    case "chips":
      for (let i = 0; i < 5; i++) tone(2200 + Math.random() * 1400, 0.05, { type: "triangle", gain: 0.05, at: i * 0.035 });
      break;
    case "check":
      tone(500, 0.04, { type: "triangle", gain: 0.12 });
      tone(500, 0.04, { type: "triangle", gain: 0.1, at: 0.09 });
      break;
    case "fold":
      noise(0.25, { freq: 1200, q: 0.5, gain: 0.12, type: "lowpass" });
      break;
    case "turn":
      tone(880, 0.12, { type: "sine", gain: 0.18 });
      tone(1318.5, 0.22, { type: "sine", gain: 0.16, at: 0.1 });
      break;
    case "tick":
      tone(1800, 0.03, { type: "square", gain: 0.05 });
      break;
    case "heartbeat":
      tone(60, 0.12, { type: "sine", gain: 0.5, slide: 0.6 });
      tone(55, 0.14, { type: "sine", gain: 0.4, at: 0.16, slide: 0.6 });
      break;
    case "riser":
      tone(200, 1.2, { type: "sawtooth", gain: 0.04, slide: 4, attack: 0.6 });
      break;
    case "capture":
      tone(70, 0.35, { type: "sine", gain: 0.6, slide: 0.5 });
      tone(2600, 0.3, { type: "sine", gain: 0.06, at: 0.02 });
      noise(0.12, { freq: 300, gain: 0.25, type: "lowpass" });
      break;
    case "close":
      tone(55, 0.6, { type: "sine", gain: 0.8, slide: 0.45 });
      NOTES(440, [0, 4, 7, 12]).forEach((f) => tone(f, 0.9, { type: "triangle", gain: 0.05, at: 0.05, attack: 0.05 }));
      noise(0.2, { freq: 250, gain: 0.35, type: "lowpass" });
      break;
    case "win":
      NOTES(523.25, [0, 4, 7, 12]).forEach((f, i) => tone(f, 0.25, { type: "triangle", gain: 0.12, at: i * 0.08 }));
      break;
    case "bigwin":
      NOTES(523.25, [0, 4, 7, 12, 16, 19, 24]).forEach((f, i) => tone(f, 0.3, { type: "square", gain: 0.05, at: i * 0.07 }));
      tone(130.8, 0.9, { type: "sawtooth", gain: 0.06, attack: 0.05 });
      break;
    case "monster":
      [0, 0.45].forEach((d) => NOTES(392, [0, 4, 7, 12, 16, 19, 24]).forEach((f, i) => tone(f, 0.35, { type: "square", gain: 0.05, at: d + i * 0.06 })));
      tone(98, 1.6, { type: "sawtooth", gain: 0.08, attack: 0.1 });
      for (let i = 0; i < 18; i++) tone(2400 + Math.random() * 2000, 0.06, { type: "triangle", gain: 0.03, at: 0.3 + i * 0.07 });
      break;
    case "bluff":
      NOTES(311, [0, 3, 7, 10]).forEach((f, i) => tone(f, 0.3, { type: "triangle", gain: 0.1, at: i * 0.09 }));
      break;
    case "void":
      tone(220, 0.9, { type: "sawtooth", gain: 0.06, slide: 0.25 });
      break;
    case "levelup":
      NOTES(659.25, [0, 4, 7, 12, 16]).forEach((f, i) => tone(f, 0.4, { type: "triangle", gain: 0.12, at: i * 0.09 }));
      tone(1318.5, 1.0, { type: "sine", gain: 0.08, at: 0.45, attack: 0.05 });
      break;
    case "claim":
      NOTES(783.99, [0, 7, 12]).forEach((f, i) => tone(f, 0.2, { type: "triangle", gain: 0.12, at: i * 0.06 }));
      break;
    case "click":
      tone(1200, 0.03, { type: "triangle", gain: 0.06 });
      break;
    case "neon":
      noise(0.5, { freq: 120, q: 8, gain: 0.08 });
      tone(120, 0.5, { type: "sawtooth", gain: 0.02 });
      break;
  }
}

/** Optional low synthwave loop (off by default). */
function startMusic() {
  const c = ensure();
  if (!c || musicTimer) return;
  const roots = [110, 87.31, 130.81, 98];
  let bar = 0;
  const playBar = () => {
    const r = roots[bar % roots.length];
    for (let i = 0; i < 8; i++) {
      const f = r * [2, 3, 4, 3, 2.5, 3, 4, 6][i];
      tone(f, 0.22, { type: "triangle", gain: 0.05, at: i * 0.25, bus: musicBus });
    }
    tone(r, 1.9, { type: "sawtooth", gain: 0.035, bus: musicBus, attack: 0.2 });
    bar++;
  };
  playBar();
  musicTimer = setInterval(playBar, 2000);
}

function stopMusic() {
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = null;
}

/** The OPEN-cross tick: only when the player turned it on (and sound is on). */
export function playCrossTick() {
  if (mix.crossTick) play("tick");
}

export function vibrate(pattern: number | number[]) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* not supported */
    }
  }
}
