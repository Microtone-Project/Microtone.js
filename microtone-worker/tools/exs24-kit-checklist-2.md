# EXS24 / Sampler measurement job — batch 2

The first batch settled the filter, the velocity law, the LFO shapes and the zone and group rules. What is left is smaller, and each item below changes how a real instrument sounds once converted. Same routine as before; the changes are **ready-made MIDI files** (so the timing is not yours to get right) and, for every job, **exactly what to set, what to play and how long to bounce**.

If something in a job does not exist in your Sampler, or its name differs, **skip that file and write one line about it in `readings.txt`** (`S4: no such knob; the nearest is "…"`). A skipped file costs nothing; a guessed one costs a lot.

## Same as batch 1

- Everything from `CHECKLIST.md`'s Setup and Naming sections: empty project at 48 kHz, ONE Sampler track, no other plug-in, faders at 0 dB, centre pan; bounce **normalise OFF**, 48 kHz 24-bit WAV; start every file from a **fresh instrument**; change ONLY what the job names.
- Your middle C stays C4, and the roots stay where they were in batch 1 (the samples' root set to what Sampler's keyboard calls **C3**). The MIDI files here play **MIDI note 48** (your "C3") unless a job says otherwise, so they land on the roots.
- Save the `.exs` AND the bounce, named alike: `S1-sustain-050.exs` / `S1-sustain-050.wav`. The number in the name is **what the screen shows**, with its unit. Where a knob shows something the file cannot (a percentage, dB, ms, Hz), also put it in `readings.txt`, one line per file.
- Everything in `/media/torvald/Warehouse/_SOUNDFONTS/EXS24-measurements/` again, then tell Claude.

## The MIDI files (`midi/`)

Import each into the project at bar 1, tempo 120 BPM (they carry it). Each job says which; the **bounce length** is the length of the region plus the tail, so the release fits.

| File | Notes | Bounce |
|---|---|---|
| `hold4.mid` | note 48, velocity 127, 0 – 4 s | 7 s |
| `hold2.mid` | note 48, velocity 127, 0 – 2 s | 6 s |
| `hold11.mid` | note 48, velocity 127, 0 – 11 s | 13 s |
| `keys-c1-c3-c5.mid` | notes 24, 48, 72 (your C1, C3, C5), velocity 127, at 0, 2 and 4 s, each 1.5 s | 6.5 s |
| `vel-1-64-127.mid` | note 48 at velocity 1, 64 and 127, at 0, 2 and 4 s, each 1.5 s | 6.5 s |
| `vel-1-64-127-long.mid` | note 48 at velocity 1, 64 and 127, at 0, 10 and 20 s, each 8 s (room for a slow attack) | 29 s |
| `legato-glide.mid` | note 48 at 0 – 6 s, and note 60 (your C4) at 1 – 7 s, velocity 100 (the second starts while the first is held) | 9 s |

## Job S — the amplifier's sustain, and what "decay" means (the one that matters most)

`sine-c3.wav`, one zone over the whole keyboard, looped whole. **Level via Vel at 0 dB** (so velocity cannot change the level), Envelope 1 **attack at its minimum, hold at its minimum, release at its minimum**. Play `hold4.mid`.

- [ ] **S1 sustain scale**: decay at its **minimum**, sustain at 0, 10, 20 … 100 % of the knob's travel (11 files, `S1-sustain-000` … `S1-sustain-100`). Put **the number Sampler shows for the sustain** in `readings.txt` for every file (a percentage? dB?). If it shows nothing, say so; the position of the knob then counts.
- [ ] **S2 does the decay take the same time for any sustain?**: decay **977 ms** (type 1000 ms; the app rounds it), sustain at 25 %, 50 %, 75 % of the travel (`S2-decay977-sustain025` …). Same note, same bounce.
- [ ] **S3 the other end**: decay at **9 ms**, sustain 50 % (`S3-decay009-sustain050`); decay at **9.9 s** (about the knob's maximum, note what it shows), sustain 50 %, `hold11.mid`, bounce 13 s (`S3-decay-max-sustain050`).

## Job A — velocity into the attack time, through the matrix

There is no knob for this: it is a matrix row, **Velocity → Env 1 Attack**, via none. `sine-c3.wav` looped, **Level via Vel at 0 dB** (so velocity cannot change the level), Envelope 1 attack **977 ms** (type 1000; the app rounds it) with everything else at minimum, a fresh instrument each. Play `vel-1-64-127-long.mid`, bounce 29 s.

- [ ] `A1-velattack+0000ms`: the row present, amount **0 ms** (the control: the same attack at every velocity).
- [ ] `A2-velattack+1000ms`: amount **+1000 ms**.
- [ ] `A3-velattack-0500ms`: amount **−500 ms**.
- [ ] `A4-velattack+4000ms`: amount **+4000 ms**.
- [ ] In `readings.txt`, one line saying what the amount field shows for each (ms? a percentage of ±10000?), and whether the row is "Env 1 Attack" or something else on your screen. Claude reads the destination's number and how the amount is stored from the files; what the file cannot say is what you see.

## Job H — Envelope 2 into the cutoff: attack, sustain, release

`noise.wav`, one zone, filter **LP 24 dB Lush**, cutoff **10 %**, resonance 0, key tracking 0, **Envelope 2 → cutoff at +100 %** (the same routing as F6 in batch 1). Envelope 2 at its minimum except what the file says. Level via Vel at its default is fine.

- [ ] **H1 attack**: ENV2 attack **977 ms**, decay at minimum, sustain 100 %, release minimum. `hold4.mid`, bounce 7 s (`H1-env2-attack977-sustain100`).
- [ ] **H2 release**: ENV2 attack minimum, decay minimum, sustain 100 %, release **977 ms**. `hold2.mid`, bounce 6 s (`H2-env2-release977-sustain100`).
- [ ] **H3 sustain**: ENV2 attack minimum, decay **977 ms**, sustain **50 %** of the travel, release minimum. `hold4.mid`, bounce 7 s (`H3-env2-decay977-sustain050`), and again with sustain **25 %** (`H3-env2-decay977-sustain025`). Put the displayed sustain in `readings.txt`.

## Job R — LFO 1: rates, every waveform, and LFO 2

`sine-c3.wav` looped, LFO 1 → pitch through the matrix, **amount 100 %** (the same routing as L1 in batch 1), waveform **sine**, fade 0, no other modulation.

- [ ] **R1 rate table**: the rate knob at about 0.2, 0.3, 0.5, 0.7, 1.5, 3, 4, 7, 10, 15, 20 and 28 Hz **or as near as it will go**: name each file with what the screen shows (`R1-rate-0.31Hz`). If the rate is not in Hz (synced to the tempo?) say so and give the displayed value anyway. `hold11.mid`, bounce 13 s, **for every one** (slow ones need the length).
- [ ] **R2 every waveform in the LFO 1 menu**, in the menu's own order, at the rate that shows closest to **1 Hz**, one file each, **named with the menu's text** (`R2-wave-<text>`). Batch 1 had sine, triangle, saw, square, and the two random ones; the menu has others (or the same ones in another order): send **all of them**, repeats included. `hold4.mid`, bounce 7 s.
- [ ] **R3 LFO 2**: routed to pitch at 100 % through the matrix, sine, with its rate at the slowest the knob allows, at about 2 Hz, and at the fastest (3 files, `R3-lfo2-rate-<shown>`). `hold11.mid`, bounce 13 s. If the matrix has no LFO 2 as a source, say so.

## Job C — LFO 1 into the cutoff, clean this time

Batch 1's bounces were too resonant to read. `noise.wav`, filter **LP 24 dB Lush**, cutoff **50 %**, **resonance 0**, key tracking 0, drive 0, no Envelope 2 amount. LFO 1 at about **1 Hz** (note what shows), fade 0, **LFO 1 → cutoff** through the matrix, via none. `hold4.mid`, bounce 7 s.

- [ ] `C1-lfo-sine-cutoff+025`: sine, amount **+25 %**.
- [ ] `C2-lfo-square-cutoff+025`: waveform **square**, amount **+25 %** (a square gives two steady cutoffs, which is what we read).
- [ ] `C3-lfo-square-cutoff+050`, `C4-lfo-square-cutoff-025`, `C5-lfo-square-cutoff+010`: square at +50 %, −25 %, +10 %.

## Job K — key and velocity into the cutoff at other depths

`noise.wav`, filter LP 24 dB Lush, cutoff **30 %**, resonance 0.

- [ ] **K1 key tracking depth**: **Key → cutoff** through the matrix (batch 1's F4 routing) at **+50 %** and at **−100 %** (`K1-keytrack+050`, `K1-keytrack-100`). `keys-c1-c3-c5.mid`, bounce 6.5 s.
- [ ] **K2 velocity → cutoff, negative**: **Velocity → cutoff** (F5's routing) at **−50 %** (`K2-veltrack-050`), and at **+100 %** (`K2-veltrack+100`). `vel-1-64-127.mid`, bounce 6.5 s.

## Job T — plain units

`sine-c3.wav` looped, velocity 127, `hold2.mid` (bounce 6 s) unless it says otherwise. Fresh instrument each.

- [ ] **T1 instrument Volume**: the instrument's own volume knob at **−12 dB** and at **+6 dB** (`T1-volume-12dB`, `T1-volume+6dB`). Note what the screen shows.
- [ ] **T2 instrument Tune**: coarse tune **+7** semitones; fine tune **+50** cents; fine tune **−100** cents (three files, `T2-coarse+7`, `T2-fine+50`, `T2-fine-100`). If there is a single Tune knob, say what it shows and what its steps are.
- [ ] **T3 group pan**: put the zone in a group and give the **group** a pan of **−100** (full left), then **+50** (`T3-grouppan-100`, `T3-grouppan+050`). Zone pan 0.
- [ ] **T4 velocity offset**: wherever Sampler has a "Velocity Offset" (zone or instrument): Level via Vel at its default −60, offset **+30** and **−30** (`T4-veloffset+30`, `T4-veloffset-30`). `vel-1-64-127.mid`, bounce 6.5 s.
- [ ] **T5 volume key scale**: wherever Sampler scales the level by the key ("Vol Key", "Key Scale", the zone's "Scale" next to the pitch is NOT this one): at its minimum, maximum and the middle, with `keys-c1-c3-c5.mid`, bounce 6.5 s. If you cannot tell which knob it is, **skip it and say so**.

## Job G — the glide time table (two points are not a table)

`sine-c3.wav` looped, Sampler in **mono** mode with legato, glide time at **9 ms**, **98 ms** (type 100), **502 ms** (type 500), **977 ms** (type 1000), **2.0 s** and the knob's **maximum** — note what each shows; six files, `G2-glide-<shown>`. `legato-glide.mid`, bounce 9 s. (Batch 1 gave 98 ms and 502 ms; they are here again so that one reading is the whole table.)

---

When done: tell Claude. Priorities, if time is short: **S**, then **H**, **A**, **R1**, **C**; the others change little.
