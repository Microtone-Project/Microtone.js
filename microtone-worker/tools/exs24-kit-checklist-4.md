# EXS24 / Sampler measurement job — batch 4: read it off the screen

No bouncing, no playing, no dialling in values. Every file in `probes4/` is an instrument with ten modulation-matrix rows that I wrote; you open it in Sampler, look at the Mod Matrix and write down what it shows. About 11 files, a minute each. Put the answers in `readings-5.txt`.

If a file does not open, or shows rows that look wrong (as batch 3's first copies did), say so and skip it.

## Files D1 … D8 — the destination menu (80 stored numbers)

Each row is **Velocity → (some target)**, via none, amount stored as 500 of 1000. Row 1 to row 10 are in the order of the table below. For each row write the **target as the row shows it** (a row whose target Logic does not know shows "–", write `-`) and the **amount as it shows it, with its unit** (`+50.0 %`, `+3 dB`, `+500 ms`, `+6 st` …), one line per row, like this:

```
D1
1 | Filter 1 Cutoff | +50.0 %
2 | - | -
…
```

| File | Stored target numbers, rows 1 to 10 |
|---|---|
| `D1-targets-01to10` | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 |
| `D2-targets-11to20` | 11, 12, 13, 14, 15, 16, 17, 18, 19, 20 |
| `D3-targets-21to30` | 21 … 30 |
| `D4-targets-31to40` | 31 … 40 |
| `D5-targets-41to50` | 41 … 50 |
| `D6-targets-51to60` | 51 … 60 |
| `D7-targets-61to70` | 61 … 70 |
| `D8-targets-71to80` | 71 … 80 |

If a row's target is a **submenu entry** (it shows a longer name), write it in full. The second row is shown as bypassed (off) in every file; its text still counts.

## Files S1 … S3 — the source menu (30 stored numbers)

Each row is **(some source) → Pitch**, via none, amount 500. Write the **source as the row shows it** (`Velocity`, `Key`, `Ctrl #n`, `Env 2`, `-` …) and, if the amount's unit is cents, nothing more:

```
S1
1 | Ctrl #… 
```

| File | Stored source numbers, rows 1 to 10 |
|---|---|
| `S1-sources-m01tom10` | −1, −2, −3, … −10 |
| `S2-sources-m11tom20` | −11, −12, … −20 |
| `S3-sources-m21tom30` | −21, −22, … −30 |

(Known already, for checking: −3 is Velocity, −4 Key, −11 LFO 2, −12 LFO 1, −14 Env 2.)

---

Why: with these I can read every destination's name and unit, decide what is convertible (a decay, a release, a hold, the LFO's rate …) and then ask for one file per destination with several amounts, to read its scale, in the same way as the pitch's.
