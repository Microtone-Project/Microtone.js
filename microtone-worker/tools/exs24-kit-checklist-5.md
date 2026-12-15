# EXS24 / Sampler measurement job — batch 5: the amount scales, read off the screen

Same kind of job as batch 4: nothing to play or bounce. Nine files in `probes5/`, each holding **ten** modulation-matrix rows that I wrote: **five amounts on one destination, then the same five on another**, all Velocity → target, via none. Open each in Sampler, look at the Mod Matrix and write down what every row shows. Put the answers in `readings-6.txt`.

The five amounts, stored, are `+1000, +750, +250, +100, −500` (the screen may show them as percent of something; whatever it shows). The second row of the matrix may be shown as bypassed, as before: its text still counts.

Write one line per row: the **target as shown**, then the **amount as shown with its unit**, like this:

```
E1
1 | Pan | +100.0 %
2 | Pan | +75.0 %
…
6 | Relative Volume | +48 dB
```

If a file shows odd rows (a wrong target, `Ctrl #n` where a source should be), say so and skip it.

| File | Rows 1–5 | Rows 6–10 |
|---|---|---|
| `E1-pan-relvol` | Pan | Relative Volume |
| `E2-lforate-lfofade` | LFO 1 Rate | LFO 1 Fade |
| `E3-drive-resonance` | Filter 1 Drive | Filter 1 Resonance |
| `E4-cutoff1-cutoff8` | Filter 1 Cutoff (the first entry) | Filter 1 Cutoff (the second) |
| `E5-cutoff31-glide` | Filter 1 Cutoff (the third) | Glide Time |
| `E6-env2attack-env1time` | Env 2 Attack | Env 1 Time (Amp) |
| `E7-attackcurve-hold` | Env 1 Attack Curve (`At.Cv`) | Hold |
| `E8-samplestart-startlater` | Sample Start | Sample Start Later |
| `E9-bitres-lfophase` | Bit Resolution | LFO 1 Phase |

The names in the table are what batch 4 read; if a row now shows another name, write that.

## One more thing, if you feel like it

In the matrix of any file, click a row's **target** menu and write down the first and last few entries of the list it offers, and which submenus it has (a sentence is plenty). That tells me whether the 80 numbers I probed are all of the menu.

---

Why: with the scales I can make the converter follow the pan, the relative volume, the LFOs' rate and fade, the drive and resonance, the glide (reported only; SoundFont has none), the envelope curves and the sample start; and I can tell which of the three "Filter 1 Cutoff" entries are one parameter.
