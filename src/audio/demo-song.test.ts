import { describe, expect, it } from 'vitest';
import { DEMO_SONG_SECONDS, DEMO_TARGET_PEAK, renderDemoSong } from './demo-song';
import { FFT } from '../engine/fft';

/** Power in a frequency band, summed over 4096-sample frames of the mono mix. */
function bandPower(left: Float32Array, right: Float32Array, rate: number, lo: number, hi: number): number {
  const n = 4096;
  const fft = new FFT(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let total = 0;
  for (let start = 0; start + n <= left.length; start += n) {
    for (let i = 0; i < n; i++) {
      re[i] = (left[start + i] + right[start + i]) / 2;
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let k = Math.ceil((lo * n) / rate); k <= Math.floor((hi * n) / rate); k++) total += re[k] ** 2 + im[k] ** 2;
  }
  return total;
}

describe('built-in demo song', () => {
  const rate = 48000;
  const started = performance.now();
  const [left, right] = renderDemoSong(rate);
  const elapsed = performance.now() - started;

  it('has the right length and peaks at the target level with no NaN', () => {
    expect(left.length).toBe(Math.ceil(DEMO_SONG_SECONDS * rate));
    expect(right.length).toBe(left.length);
    let peak = 0;
    let bad = 0;
    for (let i = 0; i < left.length; i++) {
      if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) bad++;
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    expect(bad).toBe(0);
    expect(peak).toBeCloseTo(DEMO_TARGET_PEAK, 5);
  });

  it('renders the same samples every time', () => {
    const [again] = renderDemoSong(rate);
    expect(again).toEqual(left);
  });

  it('is genuinely stereo but not out of phase', () => {
    let lr = 0;
    let ll = 0;
    let rr = 0;
    for (let i = 0; i < left.length; i++) {
      lr += left[i] * right[i];
      ll += left[i] ** 2;
      rr += right[i] ** 2;
    }
    const correlation = lr / Math.sqrt(ll * rr);
    expect(correlation).toBeGreaterThan(0.5);
    expect(correlation).toBeLessThan(0.98);
  });

  it('fills the spectrum from bass to the top octave', () => {
    const total = bandPower(left, right, rate, 20, 20000);
    const share = (lo: number, hi: number) => 10 * Math.log10(bandPower(left, right, rate, lo, hi) / total);
    // Kick and bass carry the most energy, as in most pop mixes...
    expect(share(30, 150)).toBeGreaterThan(-6);
    // ...but every region a masking model cares about has real content.
    expect(share(150, 1000)).toBeGreaterThan(-20);
    expect(share(1000, 4000)).toBeGreaterThan(-30);
    expect(share(4000, 10000)).toBeGreaterThan(-40);
    expect(share(10000, 16000)).toBeGreaterThan(-55);
  });

  it('starts and ends quietly, with no click at the loop point', () => {
    expect(Math.abs(left[0])).toBeLessThan(1e-3);
    expect(Math.abs(left[left.length - 1])).toBeLessThan(1e-6);
  });

  it('renders fast enough to start the test without a wait', () => {
    // Generous bound for slow CI machines; a laptop takes a few hundred ms.
    console.log(`demo render: ${Math.round(elapsed)} ms`);
    expect(elapsed).toBeLessThan(5000);
  });
});
