/** Procedural Web Audio API SFX + multi-mode soundtrack (Clutterfunk / Necromorphs Attack / Funeral Taps) + optional local tracks. */

export type MusicMode = "calm" | "combat" | "funeral" | "none";

const bundledAudioFiles = import.meta.glob("../assets/audio/*.{mp3,ogg,wav,m4a}", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const customAudioMap: Partial<Record<Exclude<MusicMode, "none">, HTMLAudioElement>> = {};
for (const [path, url] of Object.entries(bundledAudioFiles)) {
  const lower = path.toLowerCase();
  const mode: Exclude<MusicMode, "none"> | null = lower.includes("combat")
    ? "combat"
    : lower.includes("funeral")
      ? "funeral"
      : lower.includes("calm")
        ? "calm"
        : null;
  if (mode && typeof Audio !== "undefined") {
    const el = new Audio(url);
    el.loop = true;
    el.volume = 0.52;
    customAudioMap[mode] = el;
  }
}

let ctx: AudioContext | null = null;
let muted = false;
let musicEnabled = true;
let musicStarted = false;
let currentMode: MusicMode = "calm";
let stepIndex = 0;
let musicTimer: number | null = null;

function syncCustomTracks(): void {
  for (const [mode, el] of Object.entries(customAudioMap)) {
    if (!el) continue;
    const shouldPlay = musicStarted && !muted && musicEnabled && currentMode === mode;
    if (shouldPlay) {
      el.volume = 0.52;
      if (el.paused) {
        el.currentTime = 0;
        void el.play().catch(() => {});
      }
    } else if (!el.paused) {
      el.pause();
    }
  }
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
  }
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

export function isAudioMuted(): boolean {
  return muted;
}

export function isMusicEnabled(): boolean {
  return musicEnabled && !muted;
}

export function toggleAudioMute(): boolean {
  muted = !muted;
  syncCustomTracks();
  return muted;
}

export function setMusicMode(mode: MusicMode): void {
  if (currentMode !== mode) {
    currentMode = mode;
    stepIndex = 0;
    syncCustomTracks();
  }
}

export function setMusicIntense(intense: boolean): void {
  setMusicMode(intense ? "combat" : "calm");
}

function playNoiseHit(c: AudioContext, now: number, dur: number, hpFreq: number, amp: number): void {
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.32));
  const src = c.createBufferSource();
  src.buffer = buf;
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = hpFreq;
  const g = c.createGain();
  g.gain.setValueAtTime(amp, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + dur);
  src.connect(hp).connect(g).connect(c.destination);
  src.start(now);
}

function playBrassNote(c: AudioContext, now: number, freq: number, dur: number, amp = 0.08): void {
  const osc1 = c.createOscillator();
  const osc2 = c.createOscillator();
  const lp = c.createBiquadFilter();
  const g = c.createGain();
  osc1.type = "triangle";
  osc2.type = "sawtooth";
  osc1.frequency.setValueAtTime(freq, now);
  osc2.frequency.setValueAtTime(freq * 1.003, now);
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(1150, now);
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(amp, now + 0.09);
  g.gain.setValueAtTime(amp * 0.85, now + Math.max(0.12, dur * 0.65));
  g.gain.exponentialRampToValueAtTime(0.001, now + dur);
  osc1.connect(lp);
  osc2.connect(lp);
  lp.connect(g).connect(c.destination);
  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + dur + 0.03);
  osc2.stop(now + dur + 0.03);
}

function playDeadSpaceStringScreech(
  c: AudioContext,
  now: number,
  freqs: readonly number[],
  glideRatio: number,
  dur: number,
): void {
  for (const f of freqs) {
    const osc = c.createOscillator();
    const bp = c.createBiquadFilter();
    const g = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, f * glideRatio), now + dur);
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(f * 1.4, now);
    bp.Q.value = 2.4;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(bp).connect(g).connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}

function playScrapeBurst(c: AudioContext, now: number, dur: number, fStart: number, fEnd: number): void {
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.45));
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(fStart, now);
  bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
  bp.Q.value = 3.2;
  const g = c.createGain();
  g.gain.setValueAtTime(0.065, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + dur);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(now);
}

/** Starts adaptive procedural soundtrack: Clutterfunk (calm), Dead Space panic (combat), Funeral Taps (funeral). */
export function startSoundtrack(): void {
  if (musicStarted || typeof window === "undefined") return;
  const c = ensureContext();
  if (!c) return;
  musicStarted = true;
  syncCustomTracks();

  // Clutterfunk-style bouncy G-minor electro groove (64 16th-note steps @ ~148 BPM)
  const clutterBass: readonly (number | null)[] = [
    98.0, null, 49.0, 98.0, null, 98.0, 116.54, null,
    98.0, null, 87.31, 98.0, null, 73.42, 87.31, null,
    98.0, null, 49.0, 98.0, null, 116.54, 130.81, null,
    146.83, null, 130.81, 116.54, null, 98.0, 92.5, null,
    98.0, null, 49.0, 98.0, null, 98.0, 116.54, null,
    130.81, null, 116.54, 98.0, null, 87.31, 73.42, null,
    65.41, null, 65.41, 73.42, null, 87.31, 98.0, null,
    116.54, null, 98.0, 92.5, null, 73.42, 65.41, null,
  ];
  const clutterLead: readonly (number | null)[] = [
    392.0, null, 466.16, null, 587.33, null, 783.99, null,
    739.99, null, 587.33, null, 523.25, null, 466.16, null,
    392.0, null, 440.0, 466.16, 523.25, null, 587.33, null,
    622.25, null, 587.33, null, 523.25, null, 466.16, null,
    783.99, null, 698.46, null, 622.25, null, 587.33, null,
    523.25, null, 466.16, null, 440.0, null, 392.0, null,
    523.25, null, 587.33, null, 622.25, null, 698.46, null,
    739.99, null, 698.46, null, 587.33, null, 466.16, null,
  ];

  // Dead Space ("The Necromorphs Attack") 96-step aleatoric horror string/brass assault events
  const dsEvents = new Map<number, { freqs: number[]; glide: number; dur: number; scrape?: boolean; brassHit?: boolean }>([
    [0, { freqs: [880, 932.33, 1318.5], glide: 1.18, dur: 0.24, scrape: true, brassHit: true }],
    [3, { freqs: [783.99, 830.61], glide: 0.86, dur: 0.16 }],
    [7, { freqs: [987.77, 1046.5, 1480], glide: 1.12, dur: 0.2, scrape: true }],
    [14, { freqs: [659.25, 698.46, 987.77], glide: 0.82, dur: 0.26, brassHit: true }],
    [19, { freqs: [1108.73, 1174.66], glide: 1.22, dur: 0.14 }],
    [22, { freqs: [1174.66, 1244.51], glide: 0.9, dur: 0.18, scrape: true }],
    [28, { freqs: [587.33, 622.25, 880], glide: 0.78, dur: 0.3, brassHit: true }],
    [36, { freqs: [739.99, 783.99], glide: 1.28, dur: 0.17, scrape: true }],
    [40, { freqs: [830.61, 880, 1244.51], glide: 1.15, dur: 0.22 }],
    [46, { freqs: [523.25, 554.37, 783.99], glide: 0.84, dur: 0.28, brassHit: true }],
    [54, { freqs: [932.33, 987.77, 1396.91], glide: 1.2, dur: 0.16, scrape: true }],
    [57, { freqs: [1046.5, 1108.73], glide: 0.85, dur: 0.16 }],
    [60, { freqs: [1244.51, 1318.5], glide: 1.25, dur: 0.19, scrape: true }],
    [64, { freqs: [493.88, 523.25, 739.99], glide: 0.75, dur: 0.32, brassHit: true }],
    [72, { freqs: [880, 932.33], glide: 1.3, dur: 0.15 }],
    [75, { freqs: [987.77, 1046.5], glide: 1.18, dur: 0.15, scrape: true }],
    [78, { freqs: [1108.73, 1174.66, 1661.22], glide: 0.88, dur: 0.24, brassHit: true }],
    [86, { freqs: [622.25, 659.25], glide: 0.8, dur: 0.22, scrape: true }],
    [91, { freqs: [1318.5, 1396.91], glide: 1.2, dur: 0.18 }],
  ]);

  // Solemn American Funeral Taps bugle events on 224-tick grid: [stepOffset, freq, durationSec]
  const tapsNotes: ReadonlyArray<readonly [number, number, number]> = [
    [0, 392.0, 0.75], [8, 392.0, 0.75], [16, 523.25, 1.7],
    [36, 392.0, 0.75], [44, 523.25, 0.75], [52, 659.25, 1.8],
    [72, 392.0, 0.75], [80, 523.25, 0.75], [88, 659.25, 0.85],
    [98, 523.25, 0.75], [106, 659.25, 0.75], [114, 783.99, 1.9],
    [136, 659.25, 0.9], [146, 523.25, 0.9], [156, 392.0, 1.9],
    [178, 392.0, 0.75], [186, 392.0, 0.8], [194, 523.25, 2.2],
  ];

  const stepMs = 101; // ~148 BPM 16th-note pulse
  musicTimer = window.setInterval(() => {
    if (muted || !musicEnabled || !ctx || ctx.state !== "running" || currentMode === "none") return;
    if (customAudioMap[currentMode]) return; // Custom MP3 handles this mode
    const now = ctx.currentTime;
    const tick = stepIndex;
    stepIndex += 1;

    if (currentMode === "funeral") {
      const ft = tick % 224;
      for (const [offset, freq, dur] of tapsNotes) {
        if (ft === offset) {
          playBrassNote(ctx, now, freq, dur, 0.085);
          break;
        }
      }
      if (ft % 16 === 0 || ft % 16 === 6) {
        const kick = ctx.createOscillator();
        const kg = ctx.createGain();
        kick.type = "triangle";
        kick.frequency.setValueAtTime(105, now);
        kick.frequency.exponentialRampToValueAtTime(52, now + 0.14);
        kg.gain.setValueAtTime(ft % 16 === 0 ? 0.075 : 0.038, now);
        kg.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        kick.connect(kg).connect(ctx.destination);
        kick.start(now);
        kick.stop(now + 0.16);
      }
      return;
    }

    if (currentMode === "combat") {
      // Dead Space: asymmetric 96-step orchestral panic + timpani + screeching string glissandi
      const dsTick = tick % 96;
      const ev = dsEvents.get(dsTick);
      if (ev) {
        playDeadSpaceStringScreech(ctx, now, ev.freqs, ev.glide, ev.dur);
        if (ev.scrape) playScrapeBurst(ctx, now, 0.18, 1600, 4400);
        if (ev.brassHit) {
          for (const lf of [38.89, 55.0, 58.27]) {
            const osc = ctx.createOscillator();
            const lp = c.createBiquadFilter();
            const bg = c.createGain();
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(lf, now);
            lp.type = "lowpass";
            lp.frequency.setValueAtTime(340, now);
            bg.gain.setValueAtTime(0.085, now);
            bg.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
            osc.connect(lp).connect(bg).connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 0.36);
          }
        }
      }
      // Orchestral timpani panic rolls
      if (dsTick % 12 === 0 || dsTick % 12 === 2 || dsTick % 12 === 7) {
        const thud = ctx.createOscillator();
        const tg = ctx.createGain();
        thud.type = "sine";
        thud.frequency.setValueAtTime(118, now);
        thud.frequency.exponentialRampToValueAtTime(32, now + 0.14);
        tg.gain.setValueAtTime(dsTick % 12 === 0 ? 0.24 : 0.14, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        thud.connect(tg).connect(ctx.destination);
        thud.start(now);
        thud.stop(now + 0.16);
      }
      return;
    }

    // "calm" — Clutterfunk-style driving Geometry Dash groove
    const idx = tick % 64;
    if (idx % 4 === 0) {
      const kick = ctx.createOscillator();
      const kGain = ctx.createGain();
      kick.type = "sine";
      kick.frequency.setValueAtTime(155, now);
      kick.frequency.exponentialRampToValueAtTime(44, now + 0.085);
      kGain.gain.setValueAtTime(0.15, now);
      kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      kick.connect(kGain).connect(ctx.destination);
      kick.start(now);
      kick.stop(now + 0.1);
    }

    if (idx % 8 === 4) {
      playNoiseHit(ctx, now, 0.075, 1100, 0.085);
    }

    if (idx % 4 === 2) {
      playNoiseHit(ctx, now, 0.03, 5200, 0.03);
    }

    const bassFreq = clutterBass[idx];
    if (bassFreq) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const bg = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(bassFreq, now);
      filter.type = "lowpass";
      filter.Q.value = 4.2;
      filter.frequency.setValueAtTime(idx % 8 === 0 ? 1150 : 620, now);
      filter.frequency.exponentialRampToValueAtTime(190, now + 0.09);
      bg.gain.setValueAtTime(0.085, now);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(filter).connect(bg).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.105);
    }

    const leadFreq = clutterLead[idx];
    if (leadFreq) {
      const osc = ctx.createOscillator();
      const lg = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(leadFreq, now);
      lg.gain.setValueAtTime(0.028, now);
      lg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(lg).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);
    }
  }, stepMs);
}

export function stopSoundtrack(): void {
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
  musicStarted = false;
  syncCustomTracks();
}

export function playSwitchSound(on: boolean): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(on ? 240 : 190, now);
  osc.frequency.exponentialRampToValueAtTime(on ? 520 : 110, now + 0.07);
  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.085);
}

export function playSparkSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const bufferSize = Math.floor(c.sampleRate * 0.14);
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
  }
  const src = c.createBufferSource();
  src.buffer = buffer;

  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(2200, now);
  filter.Q.value = 1.6;

  const gain = c.createGain();
  gain.gain.setValueAtTime(0.22, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

  src.connect(filter).connect(gain).connect(c.destination);
  src.start(now);
}

export function playExplosionSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;

  const osc = c.createOscillator();
  const oscGain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(120, now);
  osc.frequency.exponentialRampToValueAtTime(28, now + 0.45);
  oscGain.gain.setValueAtTime(0.38, now);
  oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
  osc.connect(oscGain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.52);

  const bufferSize = Math.floor(c.sampleRate * 0.55);
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.3));
  }
  const noise = c.createBufferSource();
  noise.buffer = buffer;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(650, now);
  lp.frequency.exponentialRampToValueAtTime(110, now + 0.5);
  const nGain = c.createGain();
  nGain.gain.setValueAtTime(0.3, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
  noise.connect(lp).connect(nGain).connect(c.destination);
  noise.start(now);
}

export function playScreamSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sawtooth";
  const base = 620 + Math.random() * 220;
  osc.frequency.setValueAtTime(base, now);
  osc.frequency.linearRampToValueAtTime(base * 1.25, now + 0.08);
  osc.frequency.exponentialRampToValueAtTime(220, now + 0.36);

  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(1100, now);
  bp.Q.value = 3.0;

  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
  osc.connect(bp).connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.4);
}

export function playSwordSlashSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const len = Math.floor(c.sampleRate * 0.11);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
  const src = c.createBufferSource();
  src.buffer = buf;

  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(1400, now);
  bp.frequency.exponentialRampToValueAtTime(420, now + 0.1);

  const g = c.createGain();
  g.gain.setValueAtTime(0.2, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(now);
}

export function playBugHitSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(240, now);
  osc.frequency.exponentialRampToValueAtTime(68, now + 0.09);
  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.11);
}

export function playPickupSwordSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  [523.25, 659.25, 1046.5].forEach((freq, i) => {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.055);
    g.gain.setValueAtTime(0.14, now + i * 0.055);
    g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.22);
    osc.connect(g).connect(c.destination);
    osc.start(now + i * 0.055);
    osc.stop(now + i * 0.055 + 0.24);
  });
}

export function playEngineProbeSound(wear: number): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  const freq = 120 + Math.max(0, wear - 0.18) * 650;
  osc.type = wear > 0.3 ? "sawtooth" : "triangle";
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.11, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.24);
}

export function playCraftSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  [440, 587].forEach((freq, idx) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + idx * 0.08);
    gain.gain.setValueAtTime(0.12, now + idx * 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.18);
    osc.connect(gain).connect(c.destination);
    osc.start(now + idx * 0.08);
    osc.stop(now + idx * 0.08 + 0.2);
  });
}

export function playSuccessSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  [392, 493.88, 587.33, 783.99].forEach((freq, idx) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + idx * 0.07);
    gain.gain.setValueAtTime(0.11, now + idx * 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.28);
    osc.connect(gain).connect(c.destination);
    osc.start(now + idx * 0.07);
    osc.stop(now + idx * 0.07 + 0.3);
  });
}
