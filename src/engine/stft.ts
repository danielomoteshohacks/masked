import { FFT } from './fft';

/** 2048 samples is about 46 ms at 44.1 kHz: long enough to resolve the ~20 Hz
 *  spacing needed to separate nearby tones, short enough that drum hits do not
 *  smear too far in time. */
export const FRAME_SIZE = 2048;
/** 50% overlap: every sample is covered by exactly two frames. */
export const HOP_SIZE = FRAME_SIZE / 2;

/**
 * Periodic sqrt-Hann window, which simplifies to |sin(pi*n/N)|.
 *
 * We window twice (once before the FFT, once after the inverse), so the
 * effective window is sqrt-Hann squared = Hann. A periodic Hann window at 50%
 * overlap sums to exactly 1, which is what makes reconstruction exact when no
 * bins are changed. Using the same window on both sides also means bins we
 * zero out fade smoothly at frame edges instead of producing clicks.
 */
export function sqrtHannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let n = 0; n < size; n++) w[n] = Math.sin((Math.PI * n) / size);
  return w;
}

/**
 * Short-time Fourier transform that works one frame at a time.
 *
 * Earlier versions kept the whole spectrogram in memory, which is fine for
 * 10 seconds but about 200 MB per channel for a five-minute song. Processing
 * frame by frame needs only the output signal and a few scratch buffers.
 */
export class Stft {
  readonly frameSize: number;
  readonly hopSize: number;
  readonly binCount: number;
  readonly window: Float64Array;
  private readonly fft: FFT;
  /**
   * Synthesis window with the weighted-overlap-add normalisation folded in:
   * w[n] / (w[n]^2 + w[n + hop]^2). Each output sample receives exactly two
   * contributions (from frames n and n +/- hop), and both see the same
   * denominator, so dividing up front equals dividing the finished sum. This
   * avoids keeping a second song-length buffer of window weights.
   */
  private readonly synthesisWindow: Float64Array;

  constructor(frameSize = FRAME_SIZE, hopSize = HOP_SIZE) {
    if (hopSize * 2 !== frameSize) throw new Error('This STFT assumes exactly 50% overlap.');
    this.frameSize = frameSize;
    this.hopSize = hopSize;
    this.binCount = frameSize / 2 + 1;
    this.window = sqrtHannWindow(frameSize);
    this.fft = new FFT(frameSize);
    this.synthesisWindow = new Float64Array(frameSize);
    for (let n = 0; n < frameSize; n++) {
      const w = this.window[n];
      const other = this.window[(n + hopSize) % frameSize];
      this.synthesisWindow[n] = w / (w * w + other * other);
    }
  }

  /**
   * Frames start one hop before the signal, so even the first and last samples
   * are covered by two overlapping frames. Without that padding the edges would
   * only get one half-window and come out attenuated.
   */
  frameCountFor(signalLength: number): number {
    if (signalLength === 0) return 0;
    return Math.floor((signalLength - 1 + this.hopSize) / this.hopSize) + 1;
  }

  frameStart(frame: number): number {
    return frame * this.hopSize - this.hopSize;
  }

  /**
   * Two real channels in one complex FFT: `a` goes in the real part and `b`
   * in the imaginary part. Every real signal has a mirror-symmetric spectrum,
   * so the two can be pulled apart again afterwards (see pairPowers), which
   * halves the number of transforms for stereo. Pass null for b to transform
   * a single channel.
   */
  forwardPair(a: ArrayLike<number>, b: ArrayLike<number> | null, frame: number, re: Float64Array, im: Float64Array): void {
    const { frameSize, window } = this;
    const start = this.frameStart(frame);
    const length = a.length;
    for (let n = 0; n < frameSize; n++) {
      const i = start + n;
      const inside = i >= 0 && i < length;
      re[n] = inside ? a[i] * window[n] : 0;
      im[n] = inside && b ? b[i] * window[n] : 0;
    }
    this.fft.transform(re, im);
  }

  /**
   * Inverse of forwardPair, after both channels' spectra were scaled by the
   * same real, mirror-symmetric gains (which keeps them separable): the real
   * part of the result is channel a, the imaginary part channel b.
   */
  inverseAddPair(re: Float64Array, im: Float64Array, frame: number, outA: Float32Array, outB: Float32Array | null): void {
    this.fft.transform(re, im, true);
    const start = this.frameStart(frame);
    const length = outA.length;
    for (let n = 0; n < this.frameSize; n++) {
      const i = start + n;
      if (i < 0 || i >= length) continue;
      const w = this.synthesisWindow[n];
      outA[i] += re[n] * w;
      if (outB) outB[i] += im[n] * w;
    }
  }
}

/**
 * Separates the power spectra of the two channels packed by forwardPair.
 * With Z = FFT(a + i*b), each channel's spectrum is
 *   A[k] = (Z[k] + conj(Z[N-k])) / 2,   B[k] = (Z[k] - conj(Z[N-k])) / (2i),
 * so only bin k and its mirror are needed. Results are |A|^2 and |B|^2 times
 * `scale`, for bins 0 to N/2.
 */
export function pairPowers(
  re: Float64Array,
  im: Float64Array,
  scale: number,
  powerA: Float64Array,
  powerB: Float64Array | null,
): void {
  const n = re.length;
  const bins = n / 2 + 1;
  for (let k = 0; k < bins; k++) {
    const m = k === 0 ? 0 : n - k;
    const sr = re[k] + re[m];
    const di = im[k] - im[m];
    powerA[k] = ((sr * sr + di * di) / 4) * scale;
    if (powerB) {
      const dr = re[k] - re[m];
      const si = im[k] + im[m];
      powerB[k] = ((si * si + dr * dr) / 4) * scale;
    }
  }
}
