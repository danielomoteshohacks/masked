import { describe, expect, it } from 'vitest';
import { maskerOffsetDb, MaskingModel, schroederSpreadingDb } from './masking';

/**
 * The model's threshold computed the slow, obvious way: every masker spread
 * over every bin with the exact spreading formula. The fast version (a
 * lookup table with integer offsets, spreading cut off where it is >110 dB
 * down) must agree to within the table's resolution.
 */
function referenceThreshold(model: MaskingModel, power: Float64Array): Float64Array {
  const binsPerCb = (hz: number) => Math.max(1, (25 + 75 * Math.pow(1 + 1.4 * (hz / 1000) ** 2, 0.69)) / (model.sampleRate / 2048));
  const maskers: { power: number; bark: number }[] = [];
  for (let b = 0; b < model.bandCount; b++) {
    const lo = model.bandStart[b];
    const hi = model.bandEnd[b];
    let energy = 0;
    let barkSum = 0;
    let logSum = 0;
    for (let k = lo; k < hi; k++) {
      energy += power[k];
      barkSum += power[k] * model.binBark[k];
      logSum += Math.log(power[k] + 1e-30);
    }
    if (hi <= lo || energy <= 1e-30) continue;
    const n = hi - lo;
    const flatnessDb = 10 * Math.log10(Math.exp(logSum / n) / (energy / n + 1e-30));
    const tonality = Math.min(1, Math.max(0, flatnessDb / -30));
    const bark = barkSum / energy;
    maskers.push({ power: energy * Math.pow(10, -maskerOffsetDb(tonality, bark) / 10), bark });
  }
  const out = new Float64Array(model.binCount);
  for (let k = 0; k < model.binCount; k++) {
    let sum = 0;
    for (const m of maskers) sum += m.power * Math.pow(10, schroederSpreadingDb(model.binBark[k] - m.bark) / 10);
    const hz = (k * model.sampleRate) / 2048;
    out[k] = Math.max(sum / binsPerCb(hz), model.athPower[k]);
  }
  return out;
}

/** Deterministic music-like spectrum: a few harmonic tones over a sloped noise floor. */
function testSpectrum(binCount: number, seed: number): Float64Array {
  const p = new Float64Array(binCount);
  let s = seed;
  for (let k = 0; k < binCount; k++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    p[k] = 1e-7 * (s / 2 ** 32) / (1 + k / 50);
  }
  for (const f0 of [7, 19, 33]) for (let h = 1; h * f0 < binCount; h++) p[h * f0] += 1e-2 / (h * h);
  return p;
}

describe('MaskingModel.computeThreshold', () => {
  for (const sampleRate of [44100, 48000]) {
    it(`matches the exact formula within 0.15 dB at ${sampleRate} Hz`, () => {
      const model = new MaskingModel(sampleRate, 2048);
      for (const seed of [1, 2, 3]) {
        const power = testSpectrum(model.binCount, seed);
        const fast = new Float64Array(model.binCount);
        model.computeThreshold(power, fast);
        const slow = referenceThreshold(model, power);
        let worst = 0;
        for (let k = 0; k < model.binCount; k++) worst = Math.max(worst, Math.abs(10 * Math.log10(fast[k] / slow[k])));
        expect(worst).toBeLessThan(0.15);
      }
    });
  }

  it('never puts the threshold below the threshold of hearing', () => {
    const model = new MaskingModel(44100, 2048);
    const out = new Float64Array(model.binCount);
    model.computeThreshold(new Float64Array(model.binCount), out);
    for (let k = 0; k < model.binCount; k++) expect(out[k]).toBe(model.athPower[k]);
  });
});
