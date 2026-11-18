/*
 * The interface sounds are synthesised with WebAudio instead of shipped as files: every clip is
 * a few sine or triangle partials in the 180-700 Hz range with a soft attack, so nothing sounds
 * like a notification, and the palette cannot drift out of its limits without a visible edit
 * here. `hover` fires far more often than anything else and is tuned to be barely audible.
 */
export type SoundName =
  | "hover"
  | "click"
  | "success"
  | "error"
  | "open"
  | "close"
  | "online"
  | "offline"
  | "complete";

const MAX_DURATION_MS = 200;
const MASTER_GAIN = 0.5;
const SAMPLE_RATE = 44100;

interface Partial_ {
  freq: number;
  type: OscillatorType;
  /** Seconds from the clip start. */
  at: number;
  /** Weight within the clip; the sum is normalised. */
  level: number;
}

interface SoundSpec {
  durationMs: number;
  /** Never 0: a zero attack is audible as a tick. */
  attackMs: number;
  gain: number;
  partials: Partial_[];
}

/** Rising intervals mean success, falling ones mean failure or loss. */
const SOUND_SPECS: Record<SoundName, SoundSpec> = {
  hover: {
    durationMs: 45,
    attackMs: 4,
    gain: 0.05,
    partials: [{ freq: 520, type: "sine", at: 0, level: 1 }],
  },
  click: {
    durationMs: 70,
    attackMs: 4,
    gain: 0.22,
    partials: [
      { freq: 320, type: "sine", at: 0, level: 1 },
      { freq: 640, type: "sine", at: 0, level: 0.25 },
    ],
  },
  success: {
    durationMs: 180,
    attackMs: 6,
    gain: 0.26,
    partials: [
      { freq: 440, type: "sine", at: 0, level: 1 },
      { freq: 660, type: "sine", at: 0.07, level: 0.9 },
    ],
  },
  error: {
    durationMs: 190,
    attackMs: 5,
    gain: 0.24,
    partials: [
      { freq: 300, type: "triangle", at: 0, level: 1 },
      { freq: 240, type: "triangle", at: 0.08, level: 0.85 },
    ],
  },
  open: {
    durationMs: 120,
    attackMs: 8,
    gain: 0.16,
    partials: [{ freq: 380, type: "sine", at: 0, level: 1 }],
  },
  close: {
    durationMs: 110,
    attackMs: 6,
    gain: 0.14,
    partials: [{ freq: 260, type: "sine", at: 0, level: 1 }],
  },
  online: {
    durationMs: 200,
    attackMs: 6,
    gain: 0.3,
    partials: [
      { freq: 392, type: "sine", at: 0, level: 1 },
      { freq: 523, type: "sine", at: 0.06, level: 0.95 },
      { freq: 659, type: "sine", at: 0.12, level: 0.8 },
    ],
  },
  offline: {
    durationMs: 170,
    attackMs: 8,
    gain: 0.18,
    partials: [
      { freq: 330, type: "sine", at: 0, level: 1 },
      { freq: 247, type: "sine", at: 0.07, level: 0.8 },
    ],
  },
  complete: {
    durationMs: 160,
    attackMs: 6,
    gain: 0.22,
    partials: [
      { freq: 466, type: "sine", at: 0, level: 1 },
      { freq: 622, type: "sine", at: 0.06, level: 0.85 },
    ],
  },
};

for (const [name, spec] of Object.entries(SOUND_SPECS)) {
  if (spec.durationMs > MAX_DURATION_MS)
    throw new Error(
      `Sound "${name}" is ${String(spec.durationMs)} ms, over the ${String(MAX_DURATION_MS)} ms limit.`,
    );
  if (spec.attackMs <= 0)
    throw new Error(`Sound "${name}" needs a non-zero attack.`);
}

const SOUND_NAMES = Object.keys(SOUND_SPECS) as SoundName[];

/** Renders a clip once, offline, so playing it later only starts a buffer source. */
async function renderClip(spec: SoundSpec): Promise<AudioBuffer> {
  const length = Math.ceil((spec.durationMs / 1000) * SAMPLE_RATE);
  const context = new OfflineAudioContext(1, length, SAMPLE_RATE);

  const master = context.createGain();
  master.gain.value = spec.gain;
  master.connect(context.destination);

  const totalLevel = spec.partials.reduce((sum, p) => sum + p.level, 0);
  const end = spec.durationMs / 1000;
  const attack = spec.attackMs / 1000;

  for (const partial of spec.partials) {
    const oscillator = context.createOscillator();
    oscillator.type = partial.type;
    oscillator.frequency.value = partial.freq;

    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, partial.at);
    envelope.gain.linearRampToValueAtTime(
      partial.level / totalLevel,
      partial.at + attack,
    );
    // An exponential ramp cannot reach zero; 0.0001 is 80 dB down.
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(partial.at);
    oscillator.stop(end);
  }

  return context.startRendering();
}

/**
 * One engine per document. An `AudioContext` needs a user gesture before it may run, so nothing
 * is built until `unlock` is called from one.
 */
export class SoundEngine {
  private context: AudioContext | null = null;
  private readonly buffers = new Map<SoundName, AudioBuffer>();
  private rendering: Promise<void> | null = null;

  get ready(): boolean {
    return this.context !== null && this.buffers.size === SOUND_NAMES.length;
  }

  /** Returns false when WebAudio is unavailable; the launcher works silent. */
  async unlock(): Promise<boolean> {
    if (this.rendering) {
      await this.rendering;
      return this.ready;
    }

    this.rendering = (async () => {
      const context = new AudioContext();
      this.context = context;
      if (context.state === "suspended") await context.resume();
      const rendered = await Promise.all(
        SOUND_NAMES.map((name) => renderClip(SOUND_SPECS[name])),
      );
      SOUND_NAMES.forEach((name, index) => {
        this.buffers.set(name, rendered[index]);
      });
    })();

    try {
      await this.rendering;
      return true;
    } catch {
      this.context = null;
      this.buffers.clear();
      this.rendering = null;
      return false;
    }
  }

  /** Does nothing before `unlock`, so callers never check availability. */
  play(name: SoundName) {
    const { context } = this;
    const buffer = this.buffers.get(name);
    if (!context || !buffer) return;

    // The context can fall back to suspended after the OS reclaims audio.
    if (context.state === "suspended") void context.resume();
    if (context.state !== "running") return;

    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = MASTER_GAIN;
    source.connect(gain);
    gain.connect(context.destination);
    source.start();
  }

  async dispose() {
    const { context } = this;
    this.context = null;
    this.buffers.clear();
    this.rendering = null;
    if (context && context.state !== "closed") await context.close();
  }
}
