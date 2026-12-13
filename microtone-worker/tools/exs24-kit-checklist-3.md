# EXS24 / Sampler measurement job — batch 3

Batches 1 and 2 settled the filter, the envelopes, the velocity laws, the LFOs and the units. Batch 3 is what **a real instrument still does that the converter cannot yet follow**: a pitch envelope, velocity or key into the volume and the pitch, an envelope's delay and hold on the filter, a very low sustain, an LFO that fades out. Same routine as before.

If something in a job does not exist in your Sampler, or its name differs, **skip that file and write one line about it in `readings.txt`** (`P3: no such row; the nearest is "…"`). A skipped file costs nothing; a guessed one costs a lot.

## Same as batches 1 and 2

- Setup, naming, bounce settings: `CHECKLIST.md` and `CHECKLIST-2.md` (empty project at 48 kHz, ONE Sampler track, nothing else, faders 0 dB, centre pan; bounce **normalise OFF**, 48 kHz 24-bit WAV).
- **A fresh instrument for every file.** (Batch 2's K files carried a stray LFO row over from the job before; a row left behind costs more than the minute it saves.) Change ONLY what the job names, and glance at the matrix before saving: it should hold only the row the job names.
- The roots stay at what Sampler's keyboard calls **C3** (MIDI 48). Save the `.exs` AND the bounce, named alike, the number in the name **what the screen shows**, with its unit; put the same in `readings.txt`, one line per file.
- Everything in `/media/torvald/Warehouse/_SOUNDFONTS/EXS24-measurements/` again, then tell Claude.

## The MIDI files (`midi/`)

The ones from batch 2, and one new:

| File | Notes | Bounce |
|---|---|---|
| `repeat30.mid` | note 48, velocity 127, thirty times, one every 0.5 s, each 0.3 s | 16 s |

(`hold2`, `hold4`, `hold11`, `keys-c1-c3-c5`, `vel-1-64-127`, `vel-1-64-127-long` as in `CHECKLIST-2.md`.)

## Job P — a pitch envelope, and velocity and key into the pitch (the one that matters most)

`sine-c3.wav` looped, one zone over the whole keyboard, **Level via Vel at 0 dB**, Envelope 1 at its minimum except sustain at 100 %. No filter engaged, no LFO.

- [ ] **P1 Envelope 2 into the pitch**: matrix row **Env 2 → Pitch**, via none; Envelope 2 attack minimum, **decay 977 ms**, sustain **0 %**, release minimum. Amount **+50 %** (`P1-env2pitch+050`), **+100 %** (`P1-env2pitch+100`), **−25 %** (`P1-env2pitch-025`). Put what the amount field shows (cents? semitones? a percentage?) in `readings.txt`. `hold4.mid`, bounce 7 s.
- [ ] **P2 Envelope 2's attack on the pitch**: same row at **+50 %**, Envelope 2 attack **977 ms**, decay minimum, sustain **100 %**, release minimum (`P2-env2pitch-attack977`). `hold4.mid`, bounce 7 s.
- [ ] **P3 velocity into the pitch**: **Velocity → Pitch** at **+50 %** (`P3-velpitch+050`). `vel-1-64-127.mid`, bounce 6.5 s.
- [ ] **P4 key into the pitch**: **Key → Pitch** at **+50 %** (`P4-keypitch+050`). `keys-c1-c3-c5.mid`, bounce 6.5 s. If the row does not exist, say so.

## Job V — velocity and key into the volume, through the matrix

`sine-c3.wav` looped, **Level via Vel at 0 dB** (the knob's own velocity law off), nothing else.

- [ ] **V1**: row **Velocity → Volume** at **+100 %** (`V1-velvol+100`), **+50 %** (`V1-velvol+050`), **−100 %** (`V1-velvol-100`). `vel-1-64-127.mid`, bounce 6.5 s. What does the amount field show (a percentage? dB?)
- [ ] **V2**: row **Key → Volume** at **+50 %** (`V2-keyvol+050`) and **−50 %** (`V2-keyvol-050`). `keys-c1-c3-c5.mid`, bounce 6.5 s.

## Job S4 — a very low sustain, and how long the decay really takes (the question batch 2 left open)

`sine-c3.wav` looped, **Level via Vel at 0 dB**, Envelope 1 attack, hold and release at their minimum, **decay 977 ms**. Play `hold4.mid`, bounce 7 s.

- [ ] Sustain at **5 %**, **2 %**, **1 %**, **0.3 %** and **0.1 %** (or as near as the knob goes; `S4-sustain-<shown>`, five files). Put the shown value in `readings.txt` for each (percent? dB?), and tell Claude the **lowest value the knob allows**.
- [ ] **S5 the decay's own limit**: decay **9.9 s**, sustain **1 %** (`S5-decay9900-sustain001`); `hold11.mid`, bounce 13 s.

## Job E — Envelope 2's delay and hold, into the cutoff

`noise.wav`, one zone, filter **LP 24 dB Lush**, cutoff **10 %**, resonance 0, key tracking 0, **Envelope 2 → cutoff at +100 %** (batch 2's H routing). Envelope 2 at its minimum except what the job says. `hold4.mid`, bounce 7 s.

- [ ] **E1 delay**: Envelope 2 **delay 977 ms** (if the envelope has one), attack minimum, decay minimum, sustain 100 % (`E1-env2-delay977`).
- [ ] **E2 hold**: attack minimum, **hold 977 ms**, **decay 977 ms**, sustain **0 %** (`E2-env2-hold977-decay977`). If Envelope 2 has no hold, skip it and say so.
- [ ] **E3 the same on Envelope 1** (a check, not a surprise): `sine-c3.wav` looped instead, Envelope 1 **delay 977 ms**, everything else minimum, sustain 100 % (`E3-env1-delay977`), then hold **977 ms** with decay **977 ms** and sustain 0 % (`E3-env1-hold977-decay977`).

## Job M — what else velocity can move in the matrix

Open the destination menu of one matrix row and **write its entries into `readings.txt` in the menu's own order** (every one, with its submenu, if any). Then, one fresh instrument each with **one row: Velocity → <destination>**, via none, amount **+50 %** of the range (note what the field shows). For the first two, a bounce is wanted; for the rest **the `.exs` alone is enough**, named `M-<destination>`.

- [ ] **M1** `sine-c3.wav` looped, Level via Vel 0 dB, Env 1 decay **977 ms**, sustain **30 %**, the rest minimum. **Velocity → Env 1 Decay**, `vel-1-64-127.mid`, bounce 6.5 s (`M1-veldecay+050`).
- [ ] **M2** same, Env 1 **release 977 ms**, sustain 100 %, decay minimum. **Velocity → Env 1 Release**, `vel-1-64-127.mid`, bounce 9 s, since a release follows the note (`M2-velrelease+050`). The notes end 0.5 s before the next begins: if the next note's release overlaps, say so; Claude will cope.
- [ ] **M3 … Mn** (`.exs` only): every other destination that concerns an **envelope** (Env 1 Hold / Sustain / Delay, any Env 2 one) or an **LFO** (rate, depth) or the **sample** (start, end, loop), whichever the menu has. One file each.

## Job L — an LFO that fades out, and LFO 2's own controls

`sine-c3.wav` looped, **LFO 1 → pitch** through the matrix, **amount 100 %**, sine, about **2 Hz** (note what shows), no other modulation. `hold11.mid`, bounce 13 s.

- [ ] **L1 fade-out**: LFO 1's fade at **−2000 ms** (a negative fade, if the knob goes negative: the displayed value) (`L1-fade-2000ms`), and **−5000 ms** (`L1-fade-5000ms`). If a negative fade is not possible, say what the fade control offers (an "out" switch?).
- [ ] **L2 unipolar**: fade 0, the **unipolar** switch on (`L2-unipolar-sine`). Same again with waveform **square** (`L2-unipolar-square`).
- [ ] **L3 LFO 2's own controls**: does LFO 2 have a fade and a unipolar switch? If so, **LFO 2 → pitch** at 100 %, sine, 2 Hz, fade **+2000 ms** (`L3-lfo2-fade2000`), and with unipolar on (`L3-lfo2-unipolar`). If it has none, one line in `readings.txt` saying so.

## Job R — random pitch

`sine-c3.wav` looped, **Level via Vel at 0 dB**, everything else at rest. `repeat30.mid`, bounce 16 s. Wherever Sampler has a **random pitch** (the instrument's, or the zone's):

- [ ] at its **maximum** (`R4-randompitch-max`), and **about half** (`R4-randompitch-half`), with what the field shows (cents? semitones?) in `readings.txt`. If you cannot find it, **skip it and say so**.

---

When done: tell Claude. Priorities, if time is short: **P**, **V**, **S4**, **E**, **M1/M2**, then **L**; **R** changes little.
