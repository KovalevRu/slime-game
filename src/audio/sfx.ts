/** Procedural Web Audio API SFX + calm ambient soundtrack + optional local calm track. */

export type MusicMode = "calm" | "none";

const bundledAudioFiles = import.meta.glob("../assets/audio/*.{mp3,ogg,wav,m4a}", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const customCalmAudio: HTMLAudioElement | null = (() => {
  for (const [path, url] of Object.entries(bundledAudioFiles)) {
    if (path.toLowerCase().includes("calm") && typeof Audio !== "undefined") {
      const el = new Audio(url);
      el.loop = true;
      el.volume = 0.4;
      return el;
    }
  }
  return null;
})();

let ctx: AudioContext | null = null;
let muted = false;
let musicEnabled = true;
let musicStarted = false;
let currentMode: MusicMode = "calm";
let stepIndex = 0;
let musicTimer: number | null = null;

function syncCustomTracks(): void {
  if (!customCalmAudio) return;
  const shouldPlay = musicStarted && !muted && musicEnabled && currentMode === "calm";
  if (shouldPlay) {
    customCalmAudio.volume = 0.4;
    if (customCalmAudio.paused) {
      customCalmAudio.currentTime = 0;
      void customCalmAudio.play().catch(() => {});
    }
  } else if (!customCalmAudio.paused) {
    customCalmAudio.pause();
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

/** Starts soft ambient background audio when user interacts with the dispatcher UI. */
export function startSoundtrack(): void {
  if (musicStarted || typeof window === "undefined") return;
  const c = ensureContext();
  if (!c) return;
  musicStarted = true;
  syncCustomTracks();

  // Gentle G-minor ambient arpeggio (low volume, calm dispatcher atmosphere)
  const padNotes: readonly (number | null)[] = [
    196.0, null, null, 233.08, null, null, 293.66, null,
    261.63, null, null, 233.08, null, null, 196.0, null,
    174.61, null, null, 220.0, null, null, 261.63, null,
    233.08, null, null, 196.0, null, null, 174.61, null,
  ];

  musicTimer = window.setInterval(() => {
    if (muted || !musicEnabled || !ctx || ctx.state !== "running" || currentMode === "none") return;
    if (customCalmAudio) return;
    const now = ctx.currentTime;
    const freq = padNotes[stepIndex % padNotes.length];
    stepIndex += 1;
    if (!freq) return;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(620, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    osc.connect(lp).connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.7);
  }, 280);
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
  gain.gain.setValueAtTime(0.14, now);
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
  const bufferSize = Math.floor(c.sampleRate * 0.1);
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
  }
  const src = c.createBufferSource();
  src.buffer = buffer;

  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1800, now);
  filter.Q.value = 1.6;

  const gain = c.createGain();
  gain.gain.setValueAtTime(0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

  src.connect(filter).connect(gain).connect(c.destination);
  src.start(now);
}

export function playEngineProbeSound(wear: number): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  const freq = 140 + Math.max(0, wear - 0.18) * 520;
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.1, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.2);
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
    gain.gain.setValueAtTime(0.11, now + idx * 0.08);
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
    gain.gain.setValueAtTime(0.1, now + idx * 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.26);
    osc.connect(gain).connect(c.destination);
    osc.start(now + idx * 0.07);
    osc.stop(now + idx * 0.07 + 0.28);
  });
}

export function playExplosionSound(): void {
  if (muted) return;
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const dur = 0.45;
  const bufSize = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, bufSize, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufSize; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.28));
  }
  const src = c.createBufferSource();
  src.buffer = buf;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(340, now);
  lp.frequency.exponentialRampToValueAtTime(70, now + dur);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.28, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  src.connect(lp).connect(gain).connect(c.destination);
  src.start(now);
}
