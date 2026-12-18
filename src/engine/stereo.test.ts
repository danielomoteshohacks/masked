import { describe, expect, it } from 'vitest';
import { processChannels } from './process';
import { add, sine, toneLevelDb } from './test-signals';

const SR = 44100;

function negate(x: Float32Array): Float32Array {
  return x.map((v) => -v);
}

describe('stereo decisions', () => {
  it('keeps out-of-phase content that a mono mix would cancel', () => {
    const tone = sine(2000, -20, SR, 2);
    const result = processChannels([tone, negate(tone)], SR, { offsetDb: 0 });
    expect(toneLevelDb(result.processed[0], 2000, SR)).toBeCloseTo(-20, 1);
  });

  it('keeps a quiet left-only tone that a loud right-only tone would mask in a mono mix', () => {
    const silence = new Float32Array(SR * 2);
    const left = add(silence, sine(1100, -50, SR, 2));
    const right = add(silence, sine(1000, -10, SR, 2));
    const result = processChannels([left, right], SR, { offsetDb: 0 });
    expect(toneLevelDb(result.processed[0], 1100, SR)).toBeCloseTo(-50, 1);
  });
});

describe('stereo reconstruction', () => {
  function noise(length: number, seed: number): Float32Array {
    const out = new Float32Array(length);
    let state = seed;
    for (let i = 0; i < length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      out[i] = 0.3 * (state / 2 ** 32 - 0.5);
    }
    return out;
  }

  function errorDb(reference: Float32Array, test: Float32Array): number {
    let signal = 0;
    let error = 0;
    for (let i = 0; i < reference.length; i++) {
      signal += reference[i] ** 2;
      error += (reference[i] - test[i]) ** 2;
    }
    return 10 * Math.log10(error / signal);
  }

  it('rebuilds different left and right channels exactly when nothing is removed', () => {
    // Channels are packed two to a complex FFT; this checks they separate
    // again without leaking into each other.
    const left = noise(SR + 333, 1);
    const right = add(noise(SR + 333, 2), sine(300, -6, SR, (SR + 333) / SR));
    const { processed } = processChannels([left, right], SR, { offsetDb: 0, removal: false });
    expect(errorDb(left, processed[0])).toBeLessThan(-80);
    expect(errorDb(right, processed[1])).toBeLessThan(-80);
  });

  it('handles an odd number of channels (the last one is transformed alone)', () => {
    const chans = [noise(SR, 3), noise(SR, 4), noise(SR, 5)];
    const { processed } = processChannels(chans, SR, { offsetDb: 0, removal: false });
    chans.forEach((c, i) => expect(errorDb(c, processed[i])).toBeLessThan(-80));
  });

  it('gives the same result for a mono song played as identical left and right', () => {
    const mono = add(sine(1000, -10, SR, 1), sine(1100, -50, SR, 1), noise(SR, 6));
    const one = processChannels([mono], SR, { offsetDb: 0 });
    const two = processChannels([mono, mono.slice()], SR, { offsetDb: 0 });
    expect(two.processed[0]).toEqual(two.processed[1]);
    for (let i = 0; i < mono.length; i += 101) expect(two.processed[0][i]).toBeCloseTo(one.processed[0][i], 6);
    expect(two.maskedPercent).toBeCloseTo(one.maskedPercent, 6);
  });
});
