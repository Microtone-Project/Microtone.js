# EXS24 / Sampler measurement job — checklist

What this is for: Microtone's EXS24 converter (`exs24.py`) leaves out the filter, the LFOs, glide and more, because nobody publishes the scale of Logic's numbers. You save each setting as an `.exs` and bounce it; Claude then reads the raw values in the files against the audio and your noted readings, and writes the mappings.

## The samples (this folder)

All mono, 48 kHz, 24-bit, peak −6 dBFS, root C3 (MIDI 60) unless noted, each with its loop (the whole file) written in. If Sampler does not take the loop from the file, set it by hand: loop on, start 0, end at the last frame.

| File | What |
|---|---|
| `noise.wav` | white noise, 10 s |
| `saw-c3.wav` | band-limited saw at C3, 4 s, whole periods |
| `sine-c3.wav` | sine at C3, 4 s, whole periods |
| `step.wav` | 2 s falling ramp +0.5 → −0.5; the loop seam jumps −0.5 → +0.5 |
| `zones-a.wav` | band-limited SQUARE at C2 (root C2 = MIDI 48), 4 s: the hollow one |
| `zones-b.wav` | band-limited SAW at C3, 4 s: the bright one |

## Setup — the same for every job

- [ ] Empty project at 48 kHz, ONE software-instrument track with Sampler (or EXS24 in an older Logic Pro X: say which, and Logic's version, in `readings.txt`)
- [ ] No other plug-in; track and master fader at 0 dB, pan centre
- [ ] Bounce: **normalise OFF**, 48 kHz 24-bit WAV, real-time off
- [ ] One MIDI note C3 (MIDI 60 — Logic calls middle C "C3"), velocity 127 unless the job says, held 2 s, then 3 s of silence before the bounce ends
- [ ] Start each job from a fresh instrument (default patch); change ONLY what the job names

## Naming

For every setting: **Save the instrument** (File → Save as … `.exs`) AND **bounce**, named alike: `F-lp24-cut050.exs` / `F-lp24-cut050.wav`. The value in the name is what Logic's UI SHOWS, with its unit (`%`, `Hz`, `ms`, `dB`).

Where the UI shows a reading Claude cannot see in the file, also write it in `readings.txt`, one line per file: `F-lp24-cut050: cutoff shows 1.2 kHz`.

Put everything in `/media/torvald/Warehouse/_SOUNDFONTS/EXS24-measurements/` and tell Claude.

## Job F — filter (the big one)

Sample `noise.wav`, a single zone over the whole keyboard, root C3, looped whole.

- [ ] **F1 cutoff scale**: low-pass 24 dB, resonance 0, key tracking 0; cutoff at 0, 10, 20 … 100 % of its travel (11 files; note the displayed value of each)
- [ ] **F2 slopes and types**: cutoff 50 %, every filter type and slope Logic offers (LP 24 / 18 / 12 / 6, HP 12, BP, and the newer Sampler's extra types if any), one file each
- [ ] **F3 resonance**: LP 24 at 50 % cutoff, resonance 0, 25, 50, 75, 100 %; the same at 25 % cutoff
- [ ] **F4 key tracking**: LP 24 at 30 %, key tracking 100 %, notes C1, C3, C5 (three bounces, one `.exs`)
- [ ] **F5 velocity → cutoff**: the default routing's amount at 50 %, notes at velocity 1, 64, 127
- [ ] **F6 envelope 2 → cutoff** (the "Filter env" sweep): cutoff 10 %, ENV2 attack 0, decay about 500 ms, sustain 0, amount 50 % and 100 %
- [ ] **F7 drive**: LP 24 at 50 %, drive 0, 50, 100 %

## Job E — envelope times

No audio needed for the first part.

- [ ] ENV1 attack, decay, release and hold set to displayed values of about 1 ms, 10 ms, 100 ms, 1 s, 5 s, and each knob's maximum; one `.exs` per value (`E-attack-100ms.exs` …)
- [ ] ONE audio check: `sine-c3.wav` looped, attack 1 s, decay 1 s, sustain 50 %, release 1 s (bounce), to see each stage's SHAPE (linear or exponential, in amplitude or in dB)
- [ ] Same for ENV2 → pitch, if Logic shows its times differently

## Job V — velocity

`sine-c3.wav` looped.

- [ ] Level via Vel at its default, at 0, and at half its range; for each, notes at velocity 1, 16, 32, 64, 96, 127 in ONE bounce (half a second each, a second apart)
- [ ] The newer Sampler's velocity-curve setting, if it has one, at its extremes

## Job L — LFOs

- [ ] LFO 1 → pitch through the modulation matrix (via none), amount 100 %, sine, on `sine-c3.wav`: rate at its slowest, 1 Hz, 5 Hz, fastest (displayed values in the names)
- [ ] LFO 1 → volume and → cutoff (filter at 30 %), at 5 Hz
- [ ] Each waveform once at 2 Hz → pitch
- [ ] LFO fade / delay at 1 s, once

## Job X — loop crossfades

`step.wav`, loop on.

- [ ] Crossfade 0, 10, 50, 200 ms, both linear and equal power (8 files)
- [ ] Play to end on release, once

## Job Z — zones and groups

Two zones: `zones-a.wav` on C2…B2, root C2; `zones-b.wav` on C3…B3, root C3.

- [ ] (a) Transpose +12: does C2 now play zones-b, and at which pitch?
- [ ] (b) Tune +12: the same question
- [ ] (c) Zone pan at full left, and at half left
- [ ] (d) Zone volume −12 dB, and group volume −12 dB (are they decibels?)
- [ ] (e) Velocity crossfade. Its own layout, not the C2/C3 zones above: zone 1 `sine-c3.wav`, root C3, velocity 1–64; zone 2 `saw-c3.wav`, root C3, velocity 65–127; both over the SAME keys (C3 alone, or the whole keyboard), one group. Instrument Xfade amount 50 %: C3 at velocity 56, 64, 72 in one bounce (half a second each, a second apart). Then the same at Xfade 0 % and 100 % (`Z-e-xfade000.exs` …). In `readings.txt`: whether the layers' ranges can overlap, and whether the amount shows as a % or as velocity steps
- [ ] (f) A release-trigger group with its decay on: notes held 0.5 s and 3 s

## Job G — glide

- [ ] Mono mode, two legato notes C3 → C4, glide at 100 ms, and at 500 ms (displayed)
