/**
 * The built-in demo song: a short, original groove synthesised in the browser.
 *
 * Why generate it instead of shipping a file: a reviewer who clicks the link
 * must be able to take the test straight away, with nothing to download, no
 * file to find on their device and no licence question about a commercial
 * recording. All the "random" noise is seeded, so every visit hears exactly
 * the same song, bit for bit, on every browser.
 *
 * Why plain TypeScript instead of an OfflineAudioContext: an offline Web Audio
 * graph keeps every scheduled node (hundreds of filters, gains and panners
 * here) alive for the whole render, which took 5 to 7 seconds in Chromium.
 * Writing each note straight into the mix buffers costs a few hundred
 * milliseconds, runs the same in every browser and in Node, and can be unit
 * tested like the rest of the engine.
 *
 * The arrangement is chosen to be a fair masking test, not just a beep: a kick
 * and bass below 150 Hz, a snare and pad in the mids, bright hats up to 16 kHz,
 * a lead melody with vibrato, a stereo delay and a reverb tail. That gives the
 * masking model plenty of loud maskers next to quiet detail, which is exactly
 * where an MP3-style encoder has room to throw things away.
 */

const BPM = 96;
const BEAT = 60 / BPM; // 0.625 s
const BAR = 4 * BEAT; // 2.5 s
const BARS = 12; // 30 s of music
const TAIL_SECONDS = 2; // lets the reverb and delay ring out
export const DEMO_SONG_SECONDS = BARS * BAR + TAIL_SECONDS;
export const DEMO_SONG_TITLE = 'Demo track';

/** Am, F, C, G: one chord per bar, repeating every 4 bars (MIDI note numbers). */
const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [55, 60, 64],
  [55, 59, 62],
];
const BASS_ROOTS = [33, 29, 36, 31];

/** Four-bar melody as [start beat, MIDI note, length in beats], A minor pentatonic. */
const MELODY: [number, number, number][] = [
  [0, 76, 1], [1, 74, 0.5], [1.5, 72, 0.5], [2, 69, 1.5], [3.5, 72, 0.5],
  [4, 72, 1], [5, 69, 0.5], [5.5, 67, 0.5], [6, 69, 2],
  [8, 67, 1], [9, 69, 0.5], [9.5, 72, 0.5], [10, 76, 1], [11, 74, 1],
  [12, 74, 1.5], [13.5, 72, 0.5], [14, 71, 1], [15, 67, 1],
];

/** Bass rhythm within a bar: [start beat, length in beats, octave up?]. */
const BASS_PATTERN: [number, number, boolean][] = [
  [0, 0.9, false], [1.5, 0.4, false], [2, 0.9, false], [3, 0.4, false], [3.5, 0.4, true],
];

/** Peak level of the finished render (about −1 dBFS). The app adds its own headroom later. */
export const DEMO_TARGET_PEAK = 0.89;

/** −80 dB: where a decaying envelope counts as finished. */
const SILENT = 1e-4;

function mtof(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Small seeded PRNG (mulberry32), so the demo renders identically every time. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Equal-power pan law (the one Web Audio's StereoPannerNode uses for mono input). */
function panGains(pan: number): [number, number] {
  const angle = ((pan + 1) * Math.PI) / 4;
  return [Math.cos(angle), Math.sin(angle)];
}

/** Exponential decay from 1 to −80 dB over `seconds`, after a 2 ms linear attack. */
function decay(t: number, seconds: number): number {
  if (t < 0.002) return t / 0.002;
  return Math.exp((Math.log(SILENT) * t) / seconds);
}

/**
 * Two-pole filter from the RBJ Audio EQ Cookbook (transposed direct form II).
 * `set` can be called while running, for sweeps.
 */
class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  constructor(
    private readonly type: 'lowpass' | 'highpass' | 'bandpass',
    private readonly rate: number,
    frequency: number,
    q = Math.SQRT1_2,
  ) {
    this.set(frequency, q);
  }

  set(frequency: number, q: number): void {
    const w = (2 * Math.PI * Math.min(frequency, 0.45 * this.rate)) / this.rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    let b0: number;
    let b1: number;
    let b2: number;
    if (this.type === 'lowpass') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (this.type === 'highpass') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      // Band-pass with 0 dB gain at the centre.
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    const a0 = 1 + alpha;
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/**
 * Band-limited sawtooth (PolyBLEP). A naive sawtooth folds its harmonics back
 * below Nyquist as audible inharmonic whistles, worst on the high pad notes.
 */
class Saw {
  private phase: number;

  constructor(phase: number) {
    this.phase = phase;
  }

  next(increment: number): number {
    let t = this.phase;
    let value = 2 * t - 1;
    if (t < increment) {
      t /= increment;
      value -= t + t - t * t - 1;
    } else if (t > 1 - increment) {
      t = (t - 1) / increment;
      value -= t * t + t + t + 1;
    }
    this.phase += increment;
    if (this.phase >= 1) this.phase -= 1;
    return value;
  }
}

/** The buses every part writes into, sample by sample. */
class Mix {
  readonly left: Float32Array<ArrayBuffer>;
  readonly right: Float32Array<ArrayBuffer>;
  /** Mono send to the reverb. */
  readonly reverb: Float32Array;
  /** Mono send to the delay (only the lead uses it). */
  readonly delay: Float32Array;

  constructor(readonly length: number) {
    this.left = new Float32Array(length);
    this.right = new Float32Array(length);
    this.reverb = new Float32Array(length);
    this.delay = new Float32Array(length);
  }
}

/**
 * Freeverb-style reverb (Jezar's public-domain design): eight damped comb
 * filters in parallel and four all-passes in series per side, with the right
 * side's delays offset so the two tails are decorrelated and the sound is wide.
 */
function addReverb(mix: Mix, rate: number, level: number): void {
  const scale = rate / 44100;
  const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const allpassTunings = [556, 441, 341, 225];
  const spread = 23;
  const roomSize = 0.82; // comb feedback: about a 2 s tail
  const damping = 0.3; // high frequencies die away faster, as in a real room
  const inputGain = 0.015; // Freeverb's fixed input scaling

  const outputs = [mix.left, mix.right];
  for (let side = 0; side < 2; side++) {
    const offset = side * spread;
    const combs = combTunings.map((n) => ({ buffer: new Float32Array(Math.round((n + offset) * scale)), index: 0, store: 0 }));
    const allpasses = allpassTunings.map((n) => ({ buffer: new Float32Array(Math.round((n + offset) * scale)), index: 0 }));
    const out = outputs[side];
    for (let i = 0; i < mix.length; i++) {
      const input = mix.reverb[i] * inputGain;
      let sum = 0;
      for (const comb of combs) {
        const y = comb.buffer[comb.index];
        comb.store = y * (1 - damping) + comb.store * damping;
        comb.buffer[comb.index] = input + comb.store * roomSize;
        if (++comb.index >= comb.buffer.length) comb.index = 0;
        sum += y;
      }
      for (const allpass of allpasses) {
        const buffered = allpass.buffer[allpass.index];
        allpass.buffer[allpass.index] = sum + buffered * 0.5;
        sum = buffered - sum;
        if (++allpass.index >= allpass.buffer.length) allpass.index = 0;
      }
      out[i] += sum * level;
    }
  }
}

/** Dotted-eighth feedback delay with a darkening filter in the loop, returned right of centre. */
function addDelay(mix: Mix, rate: number): void {
  const length = Math.round(0.75 * BEAT * rate);
  const line = new Float32Array(length);
  const tone = new Biquad('lowpass', rate, 3500);
  const [gl, gr] = panGains(0.45);
  const feedback = 0.3;
  const level = 0.28;
  let index = 0;
  for (let i = 0; i < mix.length; i++) {
    const echo = tone.process(line[index]);
    line[index] = mix.delay[i] + feedback * echo;
    if (++index >= length) index = 0;
    mix.left[i] += echo * level * gl;
    mix.right[i] += echo * level * gr;
    // The echoes are part of the lead, so they reach the reverb too.
    mix.reverb[i] += echo * level * 0.35;
  }
}

/**
 * Stereo-linked feed-forward compressor (threshold −14 dB, ratio 3:1, 10 ms
 * attack, 200 ms release), the glue a mastering stage would add.
 */
function compress(mix: Mix, rate: number): void {
  const threshold = -14;
  const ratio = 3;
  const attack = Math.exp(-1 / (0.01 * rate));
  const release = Math.exp(-1 / (0.2 * rate));
  let envelope = 0;
  for (let i = 0; i < mix.length; i++) {
    const level = Math.max(Math.abs(mix.left[i]), Math.abs(mix.right[i]));
    const coeff = level > envelope ? attack : release;
    envelope = coeff * envelope + (1 - coeff) * level;
    const over = 20 * Math.log10(envelope + 1e-12) - threshold;
    if (over > 0) {
      const gain = 10 ** ((-over * (1 - 1 / ratio)) / 20);
      mix.left[i] *= gain;
      mix.right[i] *= gain;
    }
  }
}

/**
 * Look-ahead peak limiter. The compressor's 10 ms attack lets the first kick
 * after a quiet stretch through untouched, and one such spike would set the
 * peak normalisation and leave the whole song quiet. Peaks are held to 12 dB
 * above the song's RMS (a usual crest factor for a finished master); the gain
 * starts falling 5 ms before each peak, so nothing is clipped, and recovers
 * over 80 ms.
 */
function limitPeaks(mix: Mix, rate: number): void {
  let energy = 0;
  for (let i = 0; i < mix.length; i++) energy += mix.left[i] ** 2 + mix.right[i] ** 2;
  const rms = Math.sqrt(energy / (2 * mix.length));
  const ceiling = rms * 10 ** (12 / 20);
  const lookahead = Math.round(0.005 * rate);
  const recover = 1 - Math.exp(-1 / (0.08 * rate));

  // The gain each sample needs on its own...
  const needed = new Float32Array(mix.length);
  for (let i = 0; i < mix.length; i++) {
    const peak = Math.max(Math.abs(mix.left[i]), Math.abs(mix.right[i]));
    needed[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // ...then, walking backwards, let the gain rise by at most 1/lookahead per
  // sample, so every reduction is reached by a ramp that starts 5 ms early.
  for (let i = mix.length - 2; i >= 0; i--) {
    needed[i] = Math.min(needed[i], needed[i + 1] + 1 / lookahead);
  }
  // Forwards: follow drops at once, recover smoothly.
  let gain = 1;
  for (let i = 0; i < mix.length; i++) {
    gain = needed[i] < gain ? needed[i] : gain + (needed[i] - gain) * recover;
    mix.left[i] *= gain;
    mix.right[i] *= gain;
  }
}

/**
 * Renders the demo song at `sampleRate` (pass the playback context's rate, so
 * no resampling is needed). Returns [left, right].
 */
export function renderDemoSong(sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const rate = sampleRate;
  const mix = new Mix(Math.ceil(DEMO_SONG_SECONDS * rate));
  const random = seeded(20260101);
  const noise = () => random() * 2 - 1;

  /** Calls `sample(t)` for each sample from `start` for `seconds`, and writes the result to the buses. */
  function write(
    start: number,
    seconds: number,
    pan: number,
    reverbSend: number,
    sample: (t: number) => number,
    delaySend = 0,
  ): void {
    const [gl, gr] = panGains(pan);
    const first = Math.round(start * rate);
    const count = Math.min(Math.round(seconds * rate), mix.length - first);
    for (let n = 0; n < count; n++) {
      const v = sample(n / rate);
      const i = first + n;
      mix.left[i] += v * gl;
      mix.right[i] += v * gr;
      mix.reverb[i] += v * reverbSend;
      mix.delay[i] += v * delaySend;
    }
  }

  // ---- Drums ------------------------------------------------------------------------
  function kick(start: number, velocity: number): void {
    // Pitch falls exponentially from 150 Hz to 45 Hz over 120 ms, then holds.
    let phase = 0;
    write(start, 0.45, 0, 0, (t) => {
      const f = 150 * (45 / 150) ** (Math.min(t, 0.12) / 0.12);
      phase += f / rate;
      return 0.9 * velocity * decay(t, 0.45) * Math.sin(2 * Math.PI * phase);
    });
    // A short filtered click gives the kick its attack on small speakers.
    const hp = new Biquad('highpass', rate, 2500);
    write(start, 0.012, 0, 0, (t) => 0.9 * 0.12 * velocity * decay(t, 0.012) * hp.process(noise()));
  }

  function snare(start: number, velocity: number): void {
    let phase = 0;
    const bp = new Biquad('bandpass', rate, 1800, 0.7);
    write(start, 0.22, 0, 0.45, (t) => {
      phase += (190 * (160 / 190) ** (Math.min(t, 0.1) / 0.1)) / rate;
      const triangle = 1 - 4 * Math.abs((phase % 1) - 0.5);
      const body = t < 0.12 ? 0.35 * decay(t, 0.12) * triangle : 0;
      return 0.55 * velocity * (body + 0.8 * decay(t, 0.22) * bp.process(noise()));
    });
  }

  function hat(start: number, velocity: number, open: boolean): void {
    const seconds = open ? 0.18 : 0.05;
    const hp = new Biquad('highpass', rate, 7000);
    write(start, seconds, 0.3, 0.1, (t) => 0.16 * velocity * decay(t, seconds) * hp.process(noise()));
  }

  // ---- Tonal parts ------------------------------------------------------------------
  function bassNote(start: number, midi: number, seconds: number): void {
    const saw = new Saw(0);
    const lp = new Biquad('lowpass', rate, 900, 2);
    const increment = mtof(midi) / rate;
    write(start, seconds, 0, 0, (t) => {
      // The filter closes from 900 Hz to 260 Hz over the note, for a plucked sound.
      // Recomputing the coefficients every 32 samples is smooth enough and cheap.
      if (Math.round(t * rate) % 32 === 0) lp.set(900 * (260 / 900) ** (t / seconds), 2);
      const gate = Math.min(1, t / 0.005, (seconds - t) / 0.03);
      return 0.32 * 0.8 * gate * lp.process(saw.next(increment));
    });
  }

  function padChord(start: number, notes: readonly number[], seconds: number): void {
    // Two voices per note, detuned by ±7 cents and panned apart, make the pad
    // wide. Each side has its own low-pass, as each panned voice did.
    const sides = [-0.6, 0.6].map((pan, side) => ({
      gains: panGains(pan),
      filter: new Biquad('lowpass', rate, 1400),
      voices: notes.map((midi) => ({
        saw: new Saw(random()),
        increment: (mtof(midi) * 2 ** ((side === 0 ? -7 : 7) / 1200)) / rate,
      })),
    }));
    const release = 0.3;
    const first = Math.round(start * rate);
    const count = Math.min(Math.round((seconds + release) * rate), mix.length - first);
    for (let n = 0; n < count; n++) {
      const t = n / rate;
      const env = Math.max(0, Math.min(t / 0.4, 1, (seconds + release - t) / (2 * release)));
      const i = first + n;
      for (const side of sides) {
        let sum = 0;
        for (const voice of side.voices) sum += voice.saw.next(voice.increment);
        const v = 0.5 * 0.06 * env * side.filter.process(sum);
        mix.left[i] += v * side.gains[0];
        mix.right[i] += v * side.gains[1];
        mix.reverb[i] += v * 0.5;
      }
    }
  }

  function leadNote(start: number, midi: number, seconds: number): void {
    const f0 = mtof(midi);
    let phase = 0;
    const release = 0.12;
    write(
      start,
      seconds + release,
      -0.2,
      0.35,
      (t) => {
        // Vibrato (5.5 Hz, up to ±12 cents) fades in after the onset, as a singer's would.
        const depth = 12 * Math.min(1, t / Math.min(0.4, seconds));
        phase += (f0 * 2 ** ((depth * Math.sin(2 * Math.PI * 5.5 * t)) / 1200)) / rate;
        const triangle = 1 - 4 * Math.abs((phase % 1) - 0.5);
        const hold = Math.max(0.15, seconds - 0.05);
        let env: number;
        if (t < 0.01) env = t / 0.01;
        else if (t < 0.15) env = 1 - (0.4 * (t - 0.01)) / 0.14;
        else if (t < hold) env = 0.6;
        else env = Math.max(0, 0.6 * (1 - (t - hold) / (seconds + release - hold)));
        return 0.2 * env * triangle;
      },
      1,
    );
  }

  // ---- Arrangement --------------------------------------------------------------------
  // Bars 1-2: pad and quiet hats. Bar 3 on: drums and bass. Bar 5 on: the lead.
  for (let bar = 0; bar < BARS; bar++) {
    const t0 = bar * BAR;
    const chord = bar % 4;
    padChord(t0, CHORDS[chord], BAR);

    for (let eighth = 0; eighth < 8; eighth++) {
      const offbeat = eighth % 2 === 1;
      const velocity = (bar < 2 ? 0.5 : 1) * (offbeat ? 0.7 : 1) * (0.85 + 0.15 * random());
      hat(t0 + eighth * 0.5 * BEAT, velocity, bar >= 2 && eighth === 7);
    }
    if (bar < 2) continue;

    kick(t0, 1);
    kick(t0 + 2 * BEAT, 0.9);
    if (bar % 2 === 1) kick(t0 + 2.75 * BEAT, 0.6);
    snare(t0 + BEAT, 1);
    snare(t0 + 3 * BEAT, 1);
    if (bar % 4 === 3) snare(t0 + 3.75 * BEAT, 0.4);

    for (const [beat, length, octave] of BASS_PATTERN) {
      bassNote(t0 + beat * BEAT, BASS_ROOTS[chord] + (octave ? 12 : 0), length * BEAT);
    }
  }
  for (let phrase = 4; phrase < BARS; phrase += 4) {
    for (const [beat, midi, length] of MELODY) {
      leadNote(phrase * BAR + beat * BEAT, midi, length * BEAT);
    }
  }

  // ---- Effects, mastering, fade and level -------------------------------------------
  addDelay(mix, rate);
  addReverb(mix, rate, 3);
  compress(mix, rate);

  // A gentle fade over the last bar and the tail, so the song does not stop dead.
  const fadeStart = Math.round((BARS - 1) * BAR * rate);
  for (let i = fadeStart; i < mix.length; i++) {
    const g = 1 - (i - fadeStart) / (mix.length - fadeStart);
    mix.left[i] *= g;
    mix.right[i] *= g;
  }

  limitPeaks(mix, rate);

  // Normalise to a fixed peak, so the demo plays at the same level everywhere.
  let peak = 0;
  for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix.left[i]), Math.abs(mix.right[i]));
  const gain = peak > 0 ? DEMO_TARGET_PEAK / peak : 0;
  for (let i = 0; i < mix.length; i++) {
    mix.left[i] *= gain;
    mix.right[i] *= gain;
  }
  return [mix.left, mix.right];
}
