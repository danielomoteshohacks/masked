# Masked

**Can your ears beat MP3?** A five-minute listening game that measures how much of a song a psychoacoustic masking model can delete before you notice, and shows you exactly what it deleted.

[![Build and deploy](https://github.com/danielomoteshohacks/masked/actions/workflows/deploy.yml/badge.svg)](https://github.com/danielomoteshohacks/masked/actions/workflows/deploy.yml)

**[Try it: danielomoteshohacks.github.io/masked](https://danielomoteshohacks.github.io/masked/)** (headphones, about five minutes, nothing to install)

<p align="center">
  <img src="docs/phone.jpg" alt="The home screen and an odd-one-out question on a phone" width="540" />
  <img src="docs/masking-map.jpg" alt="Studio mode's Masking Map: gold marks what the model says nobody can hear" width="300" />
</p>

---

## What it does

Perceptual audio codecs (MP3, AAC, Opus) save space by deleting the parts of a sound that a model of the ear says are inaudible: quiet detail hidden under louder sounds nearby in frequency and time. That model is built around an average listener. Masked asks whether it holds for *you*, on *your* music.

1. **The game.** You hear three versions of a 10 s passage. Two are the original; one has had its masked components removed. Pick the odd one out. An adaptive staircase makes the model more or less aggressive after each answer until it finds the point where you can just tell. That point, in dB relative to the standard model, is your threshold, shown as a 0 to 100 **Ear Score** (50 = exactly the average listener the model assumes).
2. **Studio mode.** For producers and researchers: a **Masking Map** of the whole song (gold = what the model calls inaudible), a synced player that switches instantly between **Original**, **Processed** and **Removed** (only what was taken out, with an optional +20 dB boost), a model offset slider, a passage picker, and a JSON export of every answer.

Everything runs in the browser. Your music is never uploaded. A short original demo song is synthesised on the device, so the test works with one click; any MP3, WAV, M4A, FLAC or OGG file under 10 minutes works too.

> This is a listening game and a research tool, **not a medical hearing test**. It cannot tell you whether you have hearing loss.

## How it works

```
 song ─► STFT ─► per-ear masking threshold ─► keep/remove mask ─► inverse STFT ─► loudness match ─► playback
         2048/1024     Bark bands, tonality,       smoothed [1,2,1]     overlap-add      ITU-R BS.1770-4
         sqrt-Hann     spreading, threshold        in time and
                       of hearing                  frequency
```

The whole song is analysed once, in a Web Worker, in chunks with progress and cancel. Each test question then only needs the 10 s passage processed at that question's offset.

### Short-time analysis

* Frames of 2048 samples with 50% overlap (1024 hop) and periodic square-root Hann windows for analysis *and* synthesis, so overlap-add gives the input back exactly when nothing is removed (tested to better than −80 dB).
* A hand-written radix-2 FFT. Channels are packed two at a time into one complex FFT and separated by conjugate symmetry, `A[k] = (Z[k] + Z*[N−k]) / 2` and `B[k] = (Z[k] − Z*[N−k]) / 2i`, which halves the transform cost for stereo.

### The masking model

A simplified Johnston (1988) / MPEG-1 psychoacoustic model 1, per frame and per channel:

1. **Calibration.** A full-scale sine is assumed to play at 96 dB SPL, the classic 16-bit assumption. The real playback level is unknowable, which is why the game asks you to set your volume first.
2. **Critical bands.** Bins are grouped on the Bark scale, `z = 13·atan(0.00076·f) + 3.5·atan((f/7500)²)` (Zwicker and Terhardt, 1980).
3. **Tonality.** Spectral flatness per band decides how tone-like it is; −30 dB or lower counts as fully tonal.
4. **Masker offset.** A tonal masker hides noise only `14.5 + z` dB below its own level; a noise-like masker hides it down to `5.5` dB below. Tonality blends the two.
5. **Spreading.** Masking spreads across frequency with the Schroeder et al. (1979) function, `15.81 + 7.5(Δz + 0.474) − 17.5·√(1 + (Δz + 0.474)²)` dB, which reaches much further upwards than downwards. It is tabulated every 0.005 Bark and cut off where it is more than 110 dB down. That is much faster than evaluating it for every pair of bins and stays within 0.15 dB of the exact formula (tested).
6. **Threshold in quiet.** The threshold never drops below Terhardt's absolute threshold of hearing, `3.64·f^−0.8 − 6.5·e^(−0.6(f−3.3)²) + 10⁻³·f⁴` dB SPL (f in kHz).
7. **Decision.** A bin is removed when its power is below `threshold × 10^(offset/10)` in **every** channel. The decision is made per ear because the ears hear separately: sound crossing from one ear to the other is attenuated by roughly 40 to 60 dB, so a loud left-only sound cannot mask a quiet right-only one. A decision on a mono mix would also cancel out-of-phase stereo content and wrongly delete it.
8. **Smoothing.** The keep/remove mask is blurred with a [1, 2, 1] kernel in frequency and in time, and each bin keeps the larger of its own value and the blurred one. This avoids the "musical noise" of isolated bins flickering on and off.

The **offset** is the one knob the game turns: 0 dB is the standard model, positive values remove more, negative values remove less.

### Loudness matching

Removing energy makes a version slightly quieter, and "the quieter one" would give the answer away. Every processed version is matched to the original's integrated loudness with ITU-R BS.1770-4 (K-weighting, 400 ms blocks, absolute and relative gating) to within 0.01 LU, under a −0.5 dBFS peak ceiling so nothing clips.

### The listening test

* **Headphone check** (Woods et al., 2017). Each trial plays three 200 Hz tones: one 6 dB quieter, and one at full level but inverted in the right ear. The task is to pick the quietest. On headphones that is clearly the 6 dB tone; on loudspeakers the inverted tone partly cancels in the air and sounds quieter, so speaker listeners pick it instead. Five of six correct passes.
* **Odd-one-out (oddity) task.** Three cards, one processed and two original, in random order. Every card loops the same passage, with 20 ms raised-cosine fades applied *before* processing so the loop point cannot give the answer away.
* **Staircase.** 2-down / 1-up (Levitt, 1971), which converges on about 70.7% correct. It starts at +15 dB (clearly audible, so the first trials teach what to listen for), steps 4 dB then 2 dB after two reversals, spans −20 to +30 dB, and stops after 8 reversals or 30 trials. The threshold is the mean of the last 6 reversals.
* **Statistics.** Percent correct, an exact one-sided binomial p-value against the 1/3 guessing rate, and d′ under the triangle (oddity) model (Frijters, 1979; Ennis, 1993), integrated numerically and inverted by bisection.
* **Ear Score** = `clamp(50 − 2.5 × threshold dB, 0, 100)`: linear, so equal steps in score are equal steps in hearing, and symmetric about 50, so "above 50" reads as "beat MP3".

### The demo song

A 32 s original groove (A minor, 96 BPM: kick, snare, hats, bass, a detuned pad, a lead with vibrato, a dotted-eighth delay, a Freeverb-style reverb, glue compression and a look-ahead limiter), synthesised sample by sample in TypeScript from a seeded random generator, so every visitor hears the same song bit for bit. It is arranged to be a fair masking test, with loud maskers below 150 Hz next to quiet detail up to 16 kHz. It renders in a few hundred milliseconds and needs no download or licence.

## Testing

```bash
npm test           # 64 unit tests (Vitest, Node)
npm run test:e2e   # 10 browser tests (Playwright, Chromium at laptop and phone sizes)
```

**Unit tests** cover the DSP and the maths: FFT round trips, window overlap and perfect reconstruction, the fast spreading table against the exact Schroeder formula at 44.1 and 48 kHz, the threshold in silence equalling the threshold of hearing, the BS.1770 K-weighting coefficients and gating, loudness matching without clipping, stereo behaviour (out-of-phase content kept, no masking across ears, any number of channels), the staircase, the binomial and d′ statistics, the headphone check, passage picking, and the demo song (level, spectrum from bass to the top octave, stereo width, determinism, render time).

**Browser tests** run the production build: the page loads with no console errors and no sideways scrolling; the whole game runs from the first click to the score; Studio mode analyses a song and keeps it when a broken, silent or too short file is chosen; the engine recovers when its script fails to load once; and the demo still works after the connection drops.

CI runs both on every push and pull request. The site is published from `main` only when everything passes.

**Measured** on a 4-core cloud machine, in headless Chromium unless stated:

| | |
|---|---|
| Engine, 3 min stereo song (Node) | 2.4 s, down from 5.0 s before the spreading and FFT optimisations |
| Whole-song analysis in the browser | 10 min song: 28 s, with the page responsive throughout |
| Page weight | 180 KB over the network, 6 requests |
| Lighthouse, mobile / desktop | Performance 98 / 100 · Accessibility 100 · Best practices 100 |
| Accessibility (axe-core, WCAG 2.1 AA) | No violations on any screen |
| Slow 3G | Start button ready in 1.9 s |

## Project structure

```
src/
  engine/        the DSP, run in a Web Worker
    fft.ts           radix-2 FFT
    stft.ts          windowed analysis and overlap-add synthesis, two channels per FFT
    masking.ts       Bark bands, tonality, spreading, threshold of hearing
    process.ts       per-ear keep/remove decision, mask smoothing, Masking Map data
    loudness.ts      ITU-R BS.1770-4 integrated loudness and matching
    worker.ts        chunked whole-song analysis with progress and cancel
    client.ts        promise API for the worker; restarts it after a failed load
  quiz/          staircase, statistics (binomial p, d′), Ear Score
  check/         headphone screening (Woods et al., 2017)
  analysis/      finds the passages where the model removes the most
  audio/         decoding, the synced Original / Processed / Removed player, the demo song
  ui/            game flow, Masking Map, waveform, charts, score card
e2e/             Playwright browser tests
```

No framework, and no runtime dependencies besides three self-hosted fonts: TypeScript, the Web Audio API and Vite.

## Run it locally

```bash
git clone https://github.com/danielomoteshohacks/masked.git
cd masked
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and build to dist/
```

Node 22 or newer. Before the first browser test run, `npx playwright install chromium`.

## Limitations

* **Calibration.** The model assumes a full-scale sine plays at 96 dB SPL. Your real playback level changes what is audible near the threshold of hearing; setting the volume first narrows this, but cannot remove it.
* **A model, not a codec.** Masked removes what the model calls inaudible; it does not quantise or encode. A real encoder adds quantisation noise shaped to sit under the same kind of threshold, works to a bit budget, and switches to short windows against pre-echo. The threshold measured here is about the masking model those encoders share, not any one encoder's output.
* **A simplified model.** One frame size (no short blocks), spreading in the Bark domain without level-dependent slopes, and a simple tonality estimate.
* **Uncontrolled listening conditions.** Headphones, room noise and attention vary. The headphone check, loudness matching and the statistics help, and the result says when the answers were too inconsistent to trust.

## References

* Johnston, J. D. (1988). Transform coding of audio signals using perceptual noise criteria. *IEEE Journal on Selected Areas in Communications*, 6(2), 314–323.
* ISO/IEC 11172-3 (1993). MPEG-1 Audio, Annex D: psychoacoustic model 1.
* Schroeder, M. R., Atal, B. S., and Hall, J. L. (1979). Optimizing digital speech coders by exploiting masking properties of the human ear. *JASA*, 66(6), 1647–1652.
* Terhardt, E. (1979). Calculating virtual pitch. *Hearing Research*, 1(2), 155–182.
* Zwicker, E., and Terhardt, E. (1980). Analytical expressions for critical-band rate and critical bandwidth as a function of frequency. *JASA*, 68(5), 1523–1525.
* ITU-R BS.1770-4 (2015). Algorithms to measure audio programme loudness and true-peak audio level.
* Levitt, H. (1971). Transformed up-down methods in psychoacoustics. *JASA*, 49(2B), 467–477.
* Woods, K. J. P., Siegel, M. H., Traer, J., and McDermott, J. H. (2017). Headphone screening to facilitate web-based auditory experiments. *Attention, Perception, & Psychophysics*, 79(7), 2064–2072.
* Frijters, J. E. R. (1979). The paradox of discriminatory nondiscriminators resolved. *Chemical Senses*, 4(4), 355–358.
* Ennis, D. M. (1993). The power of sensory discrimination methods. *Journal of Sensory Studies*, 8(4), 353–370.

## Author

Daniel Olumide Omotesho
