<div align="center">

<a href="https://danielomoteshohacks.github.io/masked/"><img src="docs/readme/banner.webp" alt="Masked: can your ears beat MP3? A five-minute listening game that finds how much of a song a psychoacoustic masking model can delete before you notice." width="100%"></a>

<br>

[![Play it](https://img.shields.io/badge/Play_it-danielomoteshohacks.github.io%2Fmasked-8b5cf6?style=for-the-badge&labelColor=0d0a26)](https://danielomoteshohacks.github.io/masked/)
[![Build and deploy](https://img.shields.io/github/actions/workflow/status/danielomoteshohacks/masked/deploy.yml?branch=main&style=for-the-badge&label=build&labelColor=0d0a26)](https://github.com/danielomoteshohacks/masked/actions/workflows/deploy.yml)

![TypeScript](https://img.shields.io/badge/TypeScript-strict-e05ccf?style=flat-square&labelColor=0d0a26&logo=typescript&logoColor=white)
![Web Audio API](https://img.shields.io/badge/Web_Audio-API-e05ccf?style=flat-square&labelColor=0d0a26)
![Tests](https://img.shields.io/badge/tests-64_unit_%2B_10_browser-ff7a6b?style=flat-square&labelColor=0d0a26)
![Lighthouse](https://img.shields.io/badge/Lighthouse-98_%C2%B7_100_%C2%B7_100-ff7a6b?style=flat-square&labelColor=0d0a26)
![Frameworks](https://img.shields.io/badge/frameworks-none-8b5cf6?style=flat-square&labelColor=0d0a26)

**[Play it](https://danielomoteshohacks.github.io/masked/)** &nbsp;·&nbsp; [What it does](#what-it-does) &nbsp;·&nbsp; [The science](#the-science) &nbsp;·&nbsp; [The listening test](#the-listening-test) &nbsp;·&nbsp; [Testing](#testing) &nbsp;·&nbsp; [Run it locally](#run-it-locally)

</div>

<br>

MP3, AAC and every other perceptual codec make files small by throwing away the parts of a sound that a model of the human ear says nobody can hear. That model was built around an average listener. **Masked tests whether it holds for you**, on real music, in about five minutes, in any browser.

> [!TIP]
> Use headphones. Press **Take the 5-minute test** and the game starts on a short built-in song, so you need no file of your own. Your own MP3, WAV, M4A, FLAC or OGG works too, and it never leaves your device.

<br>

## What it does

<table>
<tr>
<td width="62%" valign="top">

### The game

You hear the same 10-second passage three times. Two are the original. One has had its masked detail removed. **Pick the odd one out.**

After each answer an adaptive staircase makes the model bolder or gentler, homing in on the exact point where you can just tell the difference. That point is your threshold, turned into a **0 to 100 Ear Score** where **50 is the listener MP3 was designed for**.

</td>
<td width="38%" valign="top">

### Studio mode

For producers and researchers.

- **Masking Map** of the whole song
- **Original / Processed / Removed** player, switched instantly and in sync
- **Removed** plays only what was taken out, with an optional +20 dB boost
- Model offset slider and passage picker
- JSON export of every answer

</td>
</tr>
<tr>
<td align="center"><img src="docs/phone.jpg" alt="The home screen and an odd-one-out question on a phone" width="100%"></td>
<td align="center"><img src="docs/masking-map.jpg" alt="Studio mode's Masking Map: gold marks what the model says nobody can hear" width="100%"></td>
</tr>
</table>

> [!NOTE]
> Masked is a listening game and a research tool, **not a medical hearing test**. It cannot tell you whether you have hearing loss.

<br>

## The science

<p align="center"><img src="docs/readme/masking-threshold.webp" alt="One frame of audio analysed by the Masked engine: a spectrum with loud tones at 250 Hz, 1 kHz and 3.5 kHz, the masking threshold curve they create, and quiet tones under that curve marked as removed" width="100%"></p>

A loud sound raises the level a quieter sound needs before you can hear it, most strongly at nearby frequencies and more upwards than downwards. This is **auditory masking**. Codecs compute the resulting **masking threshold** for every few milliseconds of audio and spend no bits on anything below it. Masked computes the same kind of threshold and deletes everything under it, so you can hear for yourself what a codec assumes you cannot.

The figure above is real output of the engine, not a sketch: one 46 ms frame of a test signal, its spectrum, the threshold the model derives from it, and which peaks it removes.

<p align="center"><img src="docs/readme/pipeline.webp" alt="The processing pipeline: decode, STFT, masking threshold per ear, keep or remove, resynthesise, loudness match" width="100%"></p>

The whole song is analysed once in a Web Worker, in chunks, with progress and cancel, so the page stays responsive. Each question then only needs its 10-second passage processed at that question's offset.

### Short-time analysis

Frames of 2048 samples with 50% overlap, using a periodic square-root Hann window for both analysis and synthesis. Overlap-add therefore returns the input exactly when nothing is removed (tested to better than −80 dB). The FFT is a hand-written radix-2 transform. Two real channels share one complex FFT and are separated afterwards by conjugate symmetry, halving the cost for stereo:

```math
A[k] = \frac{Z[k] + Z^{*}[N-k]}{2}, \qquad B[k] = \frac{Z[k] - Z^{*}[N-k]}{2i}
```

### The masking model

A simplified Johnston (1988) / MPEG-1 psychoacoustic model 1, computed per frame and per ear.

| Step | What happens |
|:--|:--|
| **Calibration** | A full-scale sine is taken to play at 96 dB SPL, the classic 16-bit assumption. The game sets your volume first to narrow the gap to reality. |
| **Critical bands** | Bins are grouped on the Bark scale (Zwicker and Terhardt, 1980). |
| **Tonality** | Spectral flatness decides how tone-like each band is. −30 dB or lower counts as fully tonal. |
| **Masker offset** | A tone masks noise only $14.5 + z$ dB below itself. Noise masks down to $5.5$ dB below. Tonality blends the two. |
| **Spreading** | The Schroeder et al. (1979) spreading function, tabulated every 0.005 Bark and cut off 110 dB down. Within 0.15 dB of the exact formula (tested). |
| **Threshold in quiet** | The threshold never drops below Terhardt's absolute threshold of hearing. |
| **Decision** | A bin is removed when it is under the threshold in **every** ear. |
| **Smoothing** | The keep/remove mask is blurred with $[1,2,1]$ in frequency and time to avoid flickering "musical noise". |

<details>
<summary><b>The formulas</b></summary>

<br>

Critical-band rate in Bark, with $f$ in Hz:

```math
z(f) = 13\arctan(0.00076\,f) + 3.5\arctan\!\left[\left(\frac{f}{7500}\right)^{2}\right]
```

Spreading, in dB, at a distance $\Delta z$ Bark from the masker:

```math
S(\Delta z) = 15.81 + 7.5\,(\Delta z + 0.474) - 17.5\sqrt{1 + (\Delta z + 0.474)^{2}}
```

Threshold in quiet, in dB SPL, with $f$ in kHz:

```math
T_q(f) = 3.64\,f^{-0.8} - 6.5\,e^{-0.6\,(f - 3.3)^{2}} + 10^{-3}\,f^{4}
```

Masker offset, in dB, for tonality $\alpha \in [0, 1]$ at band $z$:

```math
O(\alpha, z) = \alpha\,(14.5 + z) + (1 - \alpha)\,5.5
```

A bin $k$ is removed when, in every channel $c$, its power is under the threshold moved by the test's offset $\Delta$ in dB:

```math
P_c[k] < T_c[k] \cdot 10^{\Delta / 10}
```

</details>

<details>
<summary><b>Why the decision is made per ear, not on a mono mix</b></summary>

<br>

The ears hear separately. On headphones, sound crossing from one ear to the other is attenuated by roughly 40 to 60 dB, so a loud left-only sound cannot hide a quiet right-only one. A decision made on a mono mix also cancels out-of-phase stereo content and wrongly deletes it. Both cases are covered by unit tests.

</details>

### Loudness matching

Removing energy makes a version slightly quieter, and "pick the quieter one" would give the answer away. Every processed version is matched to the original's integrated loudness with **ITU-R BS.1770-4** (K-weighting, 400 ms blocks, absolute and relative gating) to within 0.01 LU, under a −0.5 dBFS peak ceiling so nothing clips.

<br>

## The listening test

| Stage | Method |
|:--|:--|
| **Volume** | You set a comfortable level on the song itself, then leave it. |
| **Headphone check** | Woods et al. (2017). Three 200 Hz tones: one 6 dB quieter, one inverted in the right ear. Pick the quietest. On headphones that is the 6 dB tone. On loudspeakers the inverted tone partly cancels in the air and sounds quieter. Five of six correct passes. |
| **Odd one out** | Three cards, one processed and two original, in random order. 20 ms raised-cosine fades are applied *before* processing, so the loop point gives nothing away. |
| **Staircase** | 2-down / 1-up (Levitt, 1971), converging on 70.7% correct. Starts at +15 dB, steps 4 dB then 2 dB after two reversals, spans −20 to +30 dB, stops after 8 reversals or 30 trials. Threshold = mean of the last 6 reversals. |
| **Statistics** | Percent correct, an exact binomial p-value against the 1/3 guessing rate, and d′ under the triangle model (Frijters, 1979; Ennis, 1993). |

<p align="center"><img src="docs/readme/ear-score.webp" alt="The Ear Score scale from 0 to 100: 50 at 0 dB is the standard model, 45 to 55 is too close to call, above 55 you beat MP3" width="100%"></p>

```math
\text{Ear Score} = \operatorname{clamp}\left(50 - 2.5\,\theta_{\text{dB}},\ 0,\ 100\right)
```

The score is linear, so equal steps in score are equal steps in hearing, and symmetric about 50, so "above 50" reads as "beat MP3". When the answers swing too much for the threshold to be trusted, the result says so.

### The built-in song

A 32-second original groove in A minor at 96 BPM: kick, snare, hats, bass, a detuned pad and a lead, with a dotted-eighth delay, a Freeverb-style reverb, glue compression and a look-ahead limiter. It is synthesised sample by sample in TypeScript from a seeded random generator, so every visitor hears the same song bit for bit. It is arranged as a fair masking test, with loud sound below 150 Hz next to quiet detail up to 16 kHz, and renders in about a second with no download and no licence.

<br>

## Testing

```bash
npm test           # 64 unit tests (Vitest)
npm run test:e2e   # 10 browser tests (Playwright, Chromium at laptop and phone sizes)
```

<table>
<tr>
<td width="50%" valign="top">

**Unit tests** cover the DSP and the maths

- FFT round trips and perfect reconstruction
- Fast spreading table against the exact formula, at 44.1 and 48 kHz
- Threshold in silence equals the threshold of hearing
- BS.1770 K-weighting coefficients, gating and matching without clipping
- Stereo: out-of-phase content kept, no masking across ears, any channel count
- Staircase, binomial and d′ statistics, headphone check
- Demo song level, spectrum, stereo width, determinism and render time

</td>
<td width="50%" valign="top">

**Browser tests** run the production build

- The page loads with no console errors and no sideways scrolling
- The whole game runs from the first click to the score
- Studio keeps the open song when a broken, silent or too-short file is chosen
- The engine recovers when its script fails to load once
- The demo still works after the connection drops

CI runs both on every push and pull request. The site is published from `main` only when everything passes.

</td>
</tr>
</table>

### Measured

| | |
|:--|:--|
| **Engine speed** | 3-minute stereo song in 2.4 s in Node, down from 5.0 s before the spreading and FFT optimisations |
| **Long songs** | A 10-minute song analysed in 28 s in the browser |
| **Page weight** | 180 KB over the network, 6 requests |
| **Slow 3G** | Start button ready in 1.9 s |
| **Lighthouse (mobile)** | Performance 98 · Accessibility 100 · Best practices 100 |
| **Accessibility** | axe-core reports no WCAG 2.1 AA violations on any screen |

<sub>Measured on a 4-core cloud machine in headless Chromium unless stated.</sub>

<br>

## Project structure

```
src/
├── engine/            DSP, run in a Web Worker
│   ├── fft.ts             radix-2 FFT
│   ├── stft.ts            windowed analysis and overlap-add, two channels per FFT
│   ├── masking.ts         Bark bands, tonality, spreading, threshold of hearing
│   ├── process.ts         per-ear decision, mask smoothing, Masking Map data
│   ├── loudness.ts        ITU-R BS.1770-4 loudness and matching
│   ├── worker.ts          chunked whole-song analysis with progress and cancel
│   └── client.ts          promise API for the worker, restarts it after a failed load
├── quiz/              staircase, statistics (binomial p, d′), Ear Score
├── check/             headphone screening (Woods et al., 2017)
├── analysis/          finds the passages where the model removes the most
├── audio/             decoding, the synced Original / Processed / Removed player, the demo song
└── ui/                game flow, Masking Map, waveform, charts, score card
e2e/                   Playwright browser tests
```

No framework. TypeScript, the Web Audio API and Vite, with three self-hosted fonts as the only runtime dependencies.

<br>

## Run it locally

```bash
git clone https://github.com/danielomoteshohacks/masked.git
cd masked
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check and build to dist/
```

Needs Node 22 or newer. Before the first browser test run: `npx playwright install chromium`.

<br>

## Limitations

- **Calibration.** The model assumes a full-scale sine plays at 96 dB SPL. Your real playback level changes what is audible near the threshold of hearing. Setting the volume first narrows this but cannot remove it.
- **A model, not a codec.** Masked removes what the model calls inaudible. It does not quantise or encode. A real encoder adds quantisation noise shaped to sit under the same kind of threshold, works to a bit budget and switches to short windows against pre-echo. What you measure here is the masking model those encoders share, not any one encoder's output.
- **A simplified model.** One frame size (no short blocks), spreading in the Bark domain without level-dependent slopes, and a simple tonality estimate.
- **Uncontrolled listening.** Headphones, room noise and attention vary. The headphone check, loudness matching and the statistics help, and the result flags answers too inconsistent to trust.

<br>

## References

1. Johnston, J. D. (1988). Transform coding of audio signals using perceptual noise criteria. *IEEE Journal on Selected Areas in Communications*, 6(2), 314–323.
2. ISO/IEC 11172-3 (1993). MPEG-1 Audio, Annex D: psychoacoustic model 1.
3. Schroeder, M. R., Atal, B. S., and Hall, J. L. (1979). Optimizing digital speech coders by exploiting masking properties of the human ear. *JASA*, 66(6), 1647–1652.
4. Terhardt, E. (1979). Calculating virtual pitch. *Hearing Research*, 1(2), 155–182.
5. Zwicker, E., and Terhardt, E. (1980). Analytical expressions for critical-band rate and critical bandwidth as a function of frequency. *JASA*, 68(5), 1523–1525.
6. ITU-R BS.1770-4 (2015). Algorithms to measure audio programme loudness and true-peak audio level.
7. Levitt, H. (1971). Transformed up-down methods in psychoacoustics. *JASA*, 49(2B), 467–477.
8. Woods, K. J. P., Siegel, M. H., Traer, J., and McDermott, J. H. (2017). Headphone screening to facilitate web-based auditory experiments. *Attention, Perception, & Psychophysics*, 79(7), 2064–2072.
9. Frijters, J. E. R. (1979). The paradox of discriminatory nondiscriminators resolved. *Chemical Senses*, 4(4), 355–358.
10. Ennis, D. M. (1993). The power of sensory discrimination methods. *Journal of Sensory Studies*, 8(4), 353–370.

<br>

<div align="center">

Built by **Daniel Olumide Omotesho**

<sub><a href="https://danielomoteshohacks.github.io/masked/">Play Masked</a></sub>

</div>
