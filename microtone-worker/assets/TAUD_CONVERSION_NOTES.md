# Taud Conversion Notes

This document describes how music in other formats becomes Taud: what maps cleanly, what has to be approximated, and where the traps are. It covers ProTracker (`.mod`), ScreamTracker 3 (`.s3m`), FastTracker 2 (`.xm`), ImpulseTracker (`.it`), Monotone (`.mon`), Standard MIDI plus SoundFont 2 (`.mid` + `.sf2`) and the SFZ instruments that reach Taud as a SoundFont, and the AdLib music of Iyagi Music Sound (`.ims` + `.bnk`) and the Korean OPL3 sequencer (`.sop`).

It is written for two audiences at once. If you are **using** a compiler, the per-format sections tell you what to expect from your file and which options change it. If you are **writing** one, they tell you which decisions are forced by the target format and which are judgement calls that the reference compilers have already made one way.

The reference compilers are `mod2taud.py`, `s3m2taud.py`, `xm2taud.py`, `it2taud.py`, `mon2taud.py`, `midi2taud.py`, `ims2taud.py` and `sop2taud.py`, sharing `taud_common.py`. Beside them stand two converters, `sfz2tsar.py` and `exs2tsar.py`, which make folders of SFZ and EXS24 instruments into Taud Sound Archives, each reading its format in its own words. Microtone runs those exact files in the browser, so what this document says about them is also what the app does.

Companion documents: the **Taud File Format Specification** defines the structures every compiler writes; the **Taud Engine Specification** defines how they sound; the **Note Effects** reference carries the per-command conversion tables for ProTracker, ScreamTracker 3, FastTracker 2 and ImpulseTracker sources.

The key words **MUST**, **SHOULD**, **MAY** and their negations are used as in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals and bold.

## Why a compiler

A module is a program for one tracker, and Taud is another machine: copying the cells across gives the right notes and the wrong song. So a program that writes Taud reads the module as a program. It follows the order list, the jumps, the breaks, the pattern loops and the row delays as the source's own tracker does, with a model of that tracker's memories and slips, and so knows what every recalled argument is, and where every pitch and volume stands, on every row and on each pass of a loop. Then it writes a song for the new machine: a cell's two effect slots shared out between the commands that need them, a loop written out row for row where Taud would go round it differently, and equal patterns stored once. A MIDI or AdLib file has events instead of rows, and there the work starts with finding the grid they were written on.

These documents call such a program a **compiler**, and what it does a conversion. A program that turns a library of *sounds* into Taud's own form — a SoundFont, a folder of SFZ or EXS24 instruments — has no song to follow, and is a **converter**.

## 1. What every conversion faces

### 1.1 The target's hard limits

| Resource | Limit | What happens when you exceed it |
|---|---|---|
| Sample pool | 256 MiB total (8 MiB, doubled as the samples need) | Every sample is resampled down globally ([§1.2](#1-2-samples)) |
| One sample | 65 535 bytes | That sample alone is resampled further |
| Directly addressable instruments | 255 (`$01`…`$FF`) | Conversion fails, or instruments are dropped |
| Auxiliary instruments | 768 (`$100`…`$3FF`) | Reachable only as Metainstrument entries (layers, or a rack's operators) |
| Lanes | 32, or 64 with `xHDR` | Excess lanes are dropped |
| Pattern rows | 64 | Longer patterns are split ([§1.4](#1-4-patterns-are-single-lane)) |
| Patterns | 32 767 | Practically bounded by `patterns × lanes` |
| Cues | 8192, or 4096 in 64-lane mode | — |
| Ixmp patches per instrument | Unbounded, but rectangles **MUST NOT** overlap | — |

The pattern budget is the one that bites first on wide modules, because a Taud pattern holds one lane: a 20-lane module with 64 source patterns needs 1280 Taud patterns before deduplication. The reference compilers treat `patterns × lanes > 4095` as a hard error for the ≤ 20-lane formats.

### 1.2 Samples

Taud samples are **unsigned 8-bit**, so every source needs depth conversion:

- 16-bit signed → take the high byte and add 128.
- 8-bit signed → XOR with `$80`.
- 8-bit unsigned → pass through.

Stereo sources are stored **split**, not interleaved: the whole left channel followed by the whole right, which matches the on-disk layout IT, S3M and XM already use. A compiler that keeps stereo emits two pool spans joined by an Ixmp `s` patch; one that does not downmixes to mono.

**Pool overflow** is handled in two passes, and the order matters:

1. The samples are laid into the smallest pool of 8, 16, 32, 64, 128 or 256 MiB that holds them. If their sum exceeds 256 MiB, **every** sample is resampled down by the same ratio, and each instrument's sampling-rate field is adjusted by the same ratio so pitch is preserved. This costs bandwidth song-wide, which is why options that shrink the pool are worth taking before the overflow does it for you.
2. Any individual sample still over the 65 535-byte cap is then resampled further on its own.

Both passes invalidate sample-offset effect arguments (`O`), so those **MUST** be rescaled by the same ratio — per instrument slot when the second pass resampled only some samples. A compiler that resamples but forgets the offsets will start long samples in the wrong place, which usually sounds like a drum loop losing its downbeat.

Whatever resamples a looped sample, the loop **MUST** keep its length in time. A loop is a whole number of frames, so scaling its two ends and rounding each separately moves the pitch of everything it sustains, by up to a frame in a loop that may be a dozen frames long — most of a semitone on a single-cycle synth wave. Round the loop's *length* once, take that sample's ratio from it (new length over old), and derive the stored sampling rate and the loop start from that ratio. Derive the rate from the ratio the resampler actually applied, too, never from the output length over the input length: truncating the output to whole frames makes that quotient smaller than the true ratio, and leaves every short sample a little flat.

**What stands behind a loop's end is heard.** The engine's default interpolation reads two frames past the playhead ([Engine Spec §8.3](TAUD_ENGINE_SPEC.md#8-3-interpolation)), and behind a loop's last frame that is whatever the sample holds there, not the loop's beginning. A file may have silence at another level behind its loops, or the end of a recording, and then every time round is a click. The trackers see to it themselves: ScreamTracker 3 copies the beginning of the loop in behind its end as it loads a song (st3play `load.c`, a port of its source). So must a compiler: the two frames behind a loop's end are its first two, or for a ping-pong loop its last two, last first, and a sample that ends with its loop grows by them. Not where the loop is left again, as Impulse Tracker's sustain loop is at the key-off: there the frames behind it are played. A MOD needs none, since its song plays by the Amiga's hold, which reads one frame.

### 1.3 Pitch

Every source pitch becomes a 65536-TET pitch anchored at C4 = `$50000`, rounded to the nearest step — a half rounding up, as the editor's own tables round:

| Source | Conversion |
|---|---|
| ProTracker period | `round($50000 + 65536 × log2(428 ÷ period))` |
| Semitone index *n* relative to C4 | `round($50000 + n × 65536 ÷ 12)` |
| Frequency *f* Hz | `round($50000 + 65536 × log2(f ÷ 261.6255653))` |

The cell holds the pitch's note word (the pitch ÷ 16, its top sixteen bits) and its fine nibble (the four bits below), [File Format §5.1](TAUD_FILE_FORMAT.md#note-words).

Per-sample tuning offsets — XM's `relative note` and `finetune`, IT's C5 speed, SoundFont's `originalPitch` and `pitchCorrection` — are baked into the instrument's **sampling rate at C4** field, or into its signed **sample detune** field, rather than being pushed into every note. That keeps the pattern readable and lets a retune operate on musical pitches.

**A rate past 65535 Hz goes down by octaves.** The rate field is sixteen bits, and trackers' samples often need more: a sample recorded two octaves up, or at 96 kHz. Halve the rate until it fits, and put the octaves back in the sample detune (4096 each). Cut off at 65535, such a sample plays flat, by two octaves at 256 kHz.

**The song's tuning is the tracker's.** Taud plays a sample at its own rate on C4 in a song tuned to concert pitch, C9 @ 8372.02 Hz, and scales every rate by the song's tuning. A tracker that reads an 8363 Hz sample at `R` Hz on its C-4 is therefore tuned to C9 @ `8372.02 × R ÷ 8363` Hz:

| Source | `R` | C9 |
|---|---|---|
| FastTracker 2, Impulse Tracker | 8363 | 8372.02 Hz |
| ScreamTracker 3 | 14317056 ÷ 1712 | 8371.78 Hz |
| ProTracker, PAL Amiga | 3546895 ÷ 428 | 8296.07 Hz |

Do not write C9 @ 8363 Hz, the format's default. The rate a sample's own pitch is written against is not the frequency C9 sounds at, and declaring it so counts the difference twice: every conversion before 5.5.0 did, and played 1.87 cents flat of its tracker (measured on a held note recorded in ProTracker's clone, Impulse Tracker and FastTracker 2). MIDI, AdLib and MONOTONE songs name their pitches in hertz and declare A4 @ 440 Hz.

Slide arguments count in note-word units, sixteen steps each — one semitone is ≈ 341.33 of them and one cent ≈ 3.41 — so they generally need scaling; each format's section gives its factor.

### 1.4 Patterns are single-lane

This is the structural difference that shapes every compiler. A source pattern of *R* rows × *C* channels becomes *C* Taud patterns of *R* rows, and the cue that plays them names all *C* at once.

Consequences:

- **Row counts other than 64** need the cue's LEN instruction (`rows − 1` in the low six bits). A pattern longer than 64 rows is split into ⌊rows ÷ 64⌋ full cues plus a remainder cue carrying LEN.
- **Splitting renumbers the order list**, so every `B` (position jump) and `C` (pattern break) target **MUST** be remapped to the new cue indices.
- **A pattern loop (`S $Bx`) that straddles a split boundary cannot work**, because the loop is per-cue; nor can a break to a row past 63, or a `C` out of the first cue of a split pattern, which would land in its second. `it2taud` and `xm2taud` write such a song's rows out (below).
- **Deduplication pays for itself.** Identical patterns collapse to one copy with a remap table; on a typical module most single-lane patterns are empty and fold into one.
- **Number the patterns lane by lane** once the cue sheet is final (`taud_common.renumber_patterns_lane_major`, the same order Microtone's *Renumber patterns* gives): lane 1's patterns in cue order from `0000`, each next lane from the next multiple of `0010` — of `0100` after a lane of more than 16 — falling back to `0010` steps, then to none, when the numbers would run out.
- **A blank pattern becomes the no-pattern sentinel — only where that sounds the same.** A blank row still *ends* whatever the lane's previous row left running (an effect, a volume or panning column slide); an empty slot skips the lane and lets it run on. So a slot is emptied only when every row that can be the lane's last one before that cue — through the cue flow, `B` jumps and `C` breaks, and any empty slots between — leaves nothing running, and a pattern holding a ditto (`7`) is never trusted to.

### 1.5 The cue sheet

A converted song's cue sheet needs three things right:

- **HALT goes on the last active cue**, not in an empty cue appended after it. Appending leaves a silent 64-row gap before playback stops.
- **A partial final bar uses HALT AT** *x* rather than plain HALT, so the song ends at its own length.
- **Trailing empty cues are trimmed** — a cue is empty only when every lane word is the no-pattern sentinel *and* both instruction words are NOP.

Looping is a cue **JMP** back to the loop-start cue, replacing that cue's HALT. When the loop start is mid-cue, an in-pattern `B` (plus `C` for the row) does the job instead.

**Several jumps on one row are resolved before conversion.** When one row carries more than one position jump or pattern break, Taud lets the lowest lane win each ([Note Effects](TAUD_NOTE_EFFECTS.md)), where the trackers read them left to right with rules of their own: in ProTracker and FastTracker 2 the last `Bxx` sets the order and resets the break row to 0, so the row comes from whichever of the last `Bxx` and the last `Dxx` stands further right; in Scream Tracker 3 and Impulse Tracker the last `Bxx` and the last `Cxx` each win on their own. The compilers keep the one jump and the one break the tracker obeys and blank the rest, so the engine has a single command of each kind to read.

**A song whose jumps Taud would follow otherwise is laid out.** More than one row can be read two ways: a pattern loop on two channels at once, a row delay inside a loop, a loop start left over from an earlier pattern, a break in the last order, a loop or break across the seam of a pattern longer than 64 rows. So `mod2taud`, `s3m2taud`, `xm2taud` and `it2taud` walk every song twice, by its tracker's rules and by Taud's. Where the two walks are the same — nearly every song — the patterns stay as they are. Where they part, the rows are written out in the order the tracker plays them, each unbroken stretch a cue of its own length, with the jumps, breaks and loops taken out and one jump at the end back to where the song comes round. (A song in too many stretches has its cues filled up, 64 rows each; one that plays 65536 rows without coming round is cut there.) A break in the last order to a row past the first goes on there in the first order, and the song goes round from that row (where that is all the two walks differ in, a `B` $0000` beside the `C` says it, and nothing is laid out); one to the first row is the song's end.

**A walk has come round only where everything is as it was**: not the order and the row alone, but every channel's loop start and count, and whatever else the tracker carries over. A row played once with a loop running and once without one is two places. That is also what tells a loop that never ends from one that is only long. Two `E61` on one row, one of them still counting from before a break, start each other again for ever: that comes round, and becomes a song that repeats there.

The rules below are held against the original programs with random modules (`tools/flowfuzz.py`; the answers are in `test/fixtures/rowflow.json`): ProTracker's own code, Scream Tracker 3.21, FastTracker 2.09 and Impulse Tracker 2.14.

ProTracker's rules (1.1A to 2.3D, which agree): a loop's start and count belong to the channel and nothing clears them, at a new pattern or a new round of the song. A break leaves a running loop running, to go on where the song next meets it. Beside an `EEx` a jump or break is made at once, and the row it leads to is spent on the repeats that are left, never heard. A pattern loop on a delayed row counts at every repeat. `F00` stops the song on its row, whose notes ring on. A `Bxx` counts in seven bits (`B80` is `B00`), and one past the end goes to the first order. (ProTracker 1.0C is alone: its `E60` takes the row the editor's cursor is on, and its `F00` does nothing. A module does not say which version wrote it.) A MOD of more than four channels is FastTracker 2's, and is played by its rules, the header's restart order included.

Scream Tracker 3's (`ST3.EXE` cs:4457, cs:3DC9, cs:3DEA, cs:43EA) know ONE pattern loop, the song's. Its start is forgotten at a new pattern, its count is not: a loop carried into another pattern counts on and jumps nowhere. A loop that is over starts the next on the row after it. A jump or break waits while a loop runs. **Every repeat of a delayed row runs the row's commands again**, so a break beside an `SEx` leaves the next pattern as well, and the one after it, a pattern for every repeat. A `Cxx` that is no decimal number or is past row 63 is no break at all. `BFF` stops the song where the pattern ends, an `S00` recalls the channel's last parameter, `SBx` and `SEx` included, and a channel that is switched off runs nothing.

Impulse Tracker's rules (`IT_MUSIC.ASM` `UpdateData`, `IT_M_EFF.INC` `InitCommandB`, `C`, `SBx`, `SEx`) differ from the others': a pattern loop belongs to its channel and neither its start nor its count is forgotten at a new pattern; a loop that is over starts the next on the row after it, even one past the pattern's end, which leaves the pattern; and a row's commands act from left to right, so a loop overrules the jump or break on its left, a break on its right waits for the last time round, and a jump on its right is taken at once. A jump to a `+++` goes on past it, and one past the end of the list goes round to the first order. An `S00` recalls the channel's last `S`, a loop or delay too. A cell whose instrument has no sample for its note is skipped with its command, a jump as well ([§5.8](#5-8-rows-impulse-tracker-reads-its-own-way)). **A muted channel's commands are obeyed** like any other's ([§5.1](#5-1-channels-lanes)).

FastTracker 2's (`FT2.EXE` 2.09, read and run; `ft2_replayer.c` `getNextPos`) turn on one variable: the row a pattern loop goes back to and the row a break names are the same one, and only a new pattern empties it. So **a pattern played after a loop starts at the row the loop did**, the song's next round included, unless a break or a jump stands in between: `D00` on the pattern's last row is the usual cure. Musicians know it as the **E60 bug**, though an `E60` alone does nothing to the next pattern, whatever MilkyTracker's manual says of it: it takes an `E6x` that has gone back to it. A loop's start and count belong to its channel and outlive the pattern. A jump, break or loop beside an `EEx` is made at once: the row it leads to is held for the repeats that are left, and never heard. A row past the pattern's end is played once, and empty. The last order's break, and a `Bxx` past the end of the list, go on at the song's restart position. `F00` holds its row for good, unless a speed further right replaces it. An `S0` in the volume column runs the effect beside it a second time on what is left of it, which makes `Dxy` a break to row `y`, and `ED0` one to row 0.

**An order may name a pattern the file has not got.** Scream Tracker 3, FastTracker 2 and Impulse Tracker play 64 blank rows there, over which the last notes ring, and so does the song made of it.

**What stands in rows the song never plays** (behind a break, mostly) is kept, but never in the way: the memories of the effects are followed along the rows that are heard, and the others are read after them.

### 1.6 Effect memory

Most trackers back their effects with per-effect or shared memory: re-issuing a command with a `$00` argument recalls the last non-zero one. Taud has memory too, but **its cohorts are narrower than ST3's or IT's**, so a naive pass-through changes which value gets recalled.

The reference compilers therefore **resolve recalls eagerly**: they walk the song in play order, per lane, tracking the source's own memory model, and substitute the concrete value before encoding. A pattern reached from several order entries is the trap: the value its `$00` recalls depends on what was played before it, which can differ from one visit to the next. So `mod2taud`, `s3m2taud` and `it2taud` give **every order position its own copy** of its pattern before any of these walks, resolve each copy where it is played, and then merge the copies that came out identical (the pattern deduplication every compiler already runs). A song whose shared patterns recall the same values everywhere — nearly every real module — converts exactly as it would have without the copies; one that does not gets each visit right. A compiler that resolves recalls in place on the shared pattern instead gets every visit after the first one wrong whenever the memory differed, and **SHOULD** at least say so.

The same goes for anything else a walk decides from what came before: `it2taud` drops a porta row's instrument byte only when it names the instrument the channel already holds, and `s3m2taud` gives an AdLib row the instrument it inherits from the previous pattern — both per position.

**`mod2taud` and `s3m2taud` play the song.** Resolving the recalls is not enough for the older trackers, whose replayers keep more than parameters: where a period has slid to, what a glide was after, where in the sample a note began, a volume loaded under a note that sounds on. These two compilers carry a model of the tracker's channel for every lane, go through the song in the order it is played, and write into each cell what Taud's lane needs to be where the channel is — so a cell says what is heard, not what was typed. A module that relies on none of this comes out much as it reads.

### 1.7 Volume and pan columns

Every compiler writes the pattern cell of [File Format §5.1](TAUD_FILE_FORMAT.md#5-1-the-pattern-cell), never the legacy one: pitches to the 65536-TET step, a volume column of a selector and a whole byte, a panning column of a selector and a nine-bit azimuth, and a second effect. FINE with value 0 is the canonical **no-op** in both columns (selector byte `$33`). Two conventions follow:

- On a row that triggers a note but carries no explicit source volume, emit a **SET** with the instrument's default volume. Otherwise the lane's prior volume persists into the fresh note, which is almost never what the source meant.
- On every other row, emit the FINE-0 no-op so the column does not disturb running state.

A source volume crosses at the resolution it has. The trackers play their 0…64 as `v ÷ 64` of full — ProTracker's Paula `volume ÷ 64`, FastTracker 2's `outVol ÷ 64`, Schism's `vol << 2` on 0…256 for ScreamTracker and ImpulseTracker — so 63 is a shade under 64 at the source, and it is `round(v × 255 ÷ 64)` here: 64 is 255, 32 is 128. A per-tick slide of `x` on that scale is `4x` — the engine's own scaling of the effect column's nibble slides, so a column slide and a `D` of one speed agree — and a fine slide likewise. A pan of 0…255 is the azimuth as it stands (0 left, 128 the centre, 255 right), a pan of 0…64 `round(p × 255 ÷ 64)`. The lane volume `M`, which sets a level, takes the same 0…255 a note volume does, and instrument volume envelopes are 8-bit ([File Format §7.2](TAUD_FILE_FORMAT.md#7-2-envelopes)), 0…64 crossing as a volume does.

Effects that only set lane volume or panning (`M`, `N`, `X`, `P` in ST3 terms) **SHOULD** be folded into these columns, which frees the effect slots for something that genuinely needs them. A cell has two, and a compiler puts a second simultaneous command into the second rather than drop it — a volume-column command beside an effect (XM, IT), a lane pan beside a pitch slide (SOP), a lane volume or a tempo change on a row whose first slot is taken (MIDI, IMS). One rule constrains the order: only the first slot's `G` or `L` keeps a row from retriggering, so a tone portamento always takes slot 1, and the effect it displaces moves to slot 2 — the trackers' own order, the volume column first.

### 1.8 Subsongs

Modules do not carry a subsong table; subsongs emerge from the order list's flow graph. The shared detector takes the lowest unvisited non-terminator order as the next subsong's entry point, walks forward reachability through fall-through and `Bxx` targets, marks everything reached as visited, and repeats.

The subtlety is fall-through: it is treated as **dead** when the pattern at that order carries a `Bxx` on its absolute last row and no pattern break that leaves it sooner, which is every tracker's idiom for "the song ends here, loop back". Without that rule, subsongs separated only by `Bxx` terminators — with no explicit `$FF` marker — merge into one. In practice this finds 4 subsongs in `WHEN.s3m` (which does use `$FF` separators) and 8 in `Insaniq2.it` (which does not).

Each detected subsong becomes one entry in the Taud song table.

### 1.9 Project Data

Everything that is naming or presentation rides in Project Data: instrument names (`INam`), sample names (`SNam`), pattern names (`pNam`), the project name and message (`PNam`, `PMsg`), and per-song metadata including the display notation and beat divisions (`sMet`).

**`Ixmp` also lives there**, and it is not cosmetic. Omitting Project Data — every compiler has a `--no-project-data` flag — collapses each instrument to its single canonical sample, silently discarding keyboard maps, velocity layers, per-sample envelopes and stereo pairs. Use the flag for size experiments, not for output you intend to listen to.

### 1.10 Compression

Each compressed payload picks its own codec: the compilers compress with gzip and zstd and keep whichever came out smaller, and every Taud reader sniffs the magic. Under Pyodide the `zstandard` package is absent, so the browser falls back to gzip — which every reader accepts, at a modest size cost.

### 1.11 Vibrato shapes

Every tracker picks its oscillator's shape with an effect (`E4x` / `E7x`, `S3x` / `S4x`), and the four disagree about which way each shape goes and where it starts: ProTracker, FastTracker 2 and Scream Tracker 3 bend the pitch DOWN first, Impulse Tracker and Taud up. Taud has every shape they use — the sine, both ramps and the two-sided square, each from the start or half a cycle on (`$80` in the low byte), the one-sided squares (`$9` up only, `$A` down only) and random — and [Note Effects, `S $3xyy`](TAUD_NOTE_EFFECTS.md#s-3xyy-vibrato-lfo-waveform) tables each tracker's against them.

A shape set once is not enough: a play started after the row that set it would hear Taud's default. So **every vibrato row carries the shape in force on its lane**, as an `S $3xyy` in the second effect column, worked out by walking the song in play order (each cue its own copy of its pattern). Impulse Tracker's default sine is Taud's, so an IT conversion writes it only where the shape is something else. Tremolo and panbrello shapes are converted where they are set and not repeated, but for an IT conversion's, which must say that no note starts them over, and the ramp of ProTracker's and FastTracker 2's tremolo, which changes from row to row ([§4.8](#4-8-rows-fasttracker-2-reads-its-own-way)).

The trackers restart their oscillators at different moments, and only one is carried: Taud restarts at each note unless the shape says to keep the phase (`$4`…`$7`, `$C`…`$E`).

### 1.12 The first tick of a row, and rows played twice

Taud keeps Impulse Tracker's rule for what acts on a row's first tick, whatever the song came from ([Note Effects §5](TAUD_NOTE_EFFECTS.md#5-rows-ticks-patterns-cues), [Engine Spec §2.2](TAUD_ENGINE_SPEC.md#2-2-order-of-events)). All four trackers start their slides, glides and arpeggios on the second tick, and so does Taud. They part over the rest, and there a compiler closes what it can:

| | ProTracker | ScreamTracker 3 | FastTracker 2 | Impulse Tracker, Taud | In the conversion |
|---|---|---|---|---|---|
| Vibrato, tremolo | rest | rest | rest | run | The speed byte times `(n − 1) ÷ n` for a row of `n` ticks: the same ground in a row |
| — the pitch meanwhile | back to the note | holds | holds | — | Nothing: by design |
| Tremor | — | runs | rests | runs | Nothing: by design |
| Volume slide by 15 | rests | runs | rests | runs | In the volume column, whose slide rests |
| Retrigger beside a note | from the note | its own count | counts the note's tick | from the note | The interval that comes nearest ([§2.3](#2-3-effects), [§3.3](#3-3-numeric-quirks), [§4.8](#4-8-rows-fasttracker-2-reads-its-own-way)) |

Under Old Effects, Impulse Tracker's own vibrato and tremolo rest there as well, and are scaled the same way.

**By design** means the difference is known, small, and stays: the oscillator stands a step or two further along its cycle than the source's, and a FastTracker 2 tremor that is one tick on and one off lands on other ticks. Bending the engine to each format's rule would give it four sets of rules, and Taud's lineage is Impulse Tracker's.

**There are two deliberate exceptions.** The first: `Q` starts a sample again that has already run out, as ProTracker's and FastTracker 2's retriggers do and Impulse Tracker's does not. A compiler can leave out a strike the source would not make; it cannot write the several strikes of a roll into one cell. So here the Impulse Tracker compiler is the one that has to act ([§5.8](#5-8-rows-impulse-tracker-reads-its-own-way)), and a new compiler must ask of its source: does a retrigger start a sample that has ended?

The second: a struck note starts the lane's **vibrato** over, whether or not the row has one, so a vibrato that comes in later sets out from the note's own pitch. ProTracker and ScreamTracker 3 do the same, and FastTracker 2 at an instrument number. Impulse Tracker starts its over only at a note with `H` or `U` beside it; after another note the next vibrato goes on where the last one stopped (its source, and heard in a recording of 2.14; OpenMPT and Schism Tracker start it over at every note, as Taud does). The Impulse Tracker compiler **could** write that with the form of `S $3x` that keeps the phase, and does not, on purpose: the speed and depth are the same, and a new note is expected to begin with nothing left of the vibrato before it. Its **tremolo** and **panbrello** no note starts over, and those are carried ([§5.7](#5-7-effects)).

**A row delay** plays the row again. ScreamTracker 3 and Impulse Tracker begin each repeat by the first tick's rules, as Taud does; ProTracker and FastTracker 2 run the per-tick effects there, so `A04` at speed 6 with one repeat takes 5 + 6 steps. The compilers write the step that makes the row's total the same. Fine slides are taken on every repeat by ProTracker, ScreamTracker 3 and Impulse Tracker's effect column, and once by FastTracker 2 and Impulse Tracker's volume column — in Taud, on every repeat in the effect column and once in the volume and panning columns, so each goes where it is taken as often as in the source.

### 1.13 The digits of a retrigger

`Qxy` (ScreamTracker 3, Impulse Tracker) and `Rxy` (FastTracker 2, MilkyTracker) strike the note again every `y` ticks and change its volume by `x` each time. They agree on what most values of `x` do, and not on what an empty digit means:

| Tracker | `x` = 0 | `x` = 8 | `y` = 0 | What it remembers |
|---|---|---|---|---|
| ProTracker `E9x` | there is no volume part: `x` is the interval | – | `E90` does nothing | nothing |
| ScreamTracker 3 `Qxy` | no change | no change | strikes nothing | the whole parameter, for `Q00` alone, in the one memory all of the channel's effects share |
| **FastTracker 2 `Rxy`** | **the last `x`** | no change | the last `y` | **each digit by itself** |
| Impulse Tracker `Qxy` | no change | no change | strikes on **every tick** | the whole parameter, for `Q00` alone, in a memory of `Q`'s own |
| MilkyTracker `Rxy` | the last `x` | no change | the last `y` | each digit by itself, after FastTracker 2 |
| **Taud `Q $xy00`** | no change | no change | the command does nothing, and is not remembered | the whole argument, for `Q $0000` alone, in a memory of `Q`'s own |

**FastTracker 2 is the odd one, and Taud keeps the rule of ScreamTracker 3 and Impulse Tracker.** In FastTracker 2, `R12` and then `R02` goes on taking the volume down by 1 a strike, and only `R8y` leaves it alone. Its own manual says otherwise (0 "None", 8 "Unused") and is wrong; MilkyTracker's says it as it is. On a channel that has had no `Rxy` yet, `x` = 0 changes nothing.

Reading `x` = 0 as a recall in Taud would break every `Q02` of the other two formats, so the difference is closed in the compilers:

- **From FastTracker 2**, a compiler **MUST** write both digits out as they are remembered. A song can lean on it heavily: in one that was checked, 88 of the 112 `Rxy` are `R0y`.
- **From Impulse Tracker**, a `y` of 0, and a `Q00` with nothing to recall, become a `y` of 1.
- **From ScreamTracker 3**, a `y` of 0 is left as it is, since Taud's does the same.

What `x` does to the volume, at each strike:

| `x` | ScreamTracker 3 | FastTracker 2 | Impulse Tracker, Taud |
|---|---|---|---|
| 1 2 3 4 5 | −1 −2 −4 −8 −16 | the same | the same |
| 6 | × 10 ÷ 16 | × 11 ÷ 16, as a half, an eighth and a sixteenth, each rounded down | × 2 ÷ 3 |
| 7 | × 1 ÷ 2 | the same | the same |
| 9 A B C D | +1 +2 +4 +8 +16 | the same | the same |
| E F | × 3 ÷ 2, × 2 | the same | the same |
| No higher than | 63 | 64 | 64; Taud 255 |

(Taud counts volumes to 255, and each amount added there is four of its steps.)

**FastTracker 2 puts a volume in the volume column back at every strike.** Beside one, `x` changes nothing, though it is remembered. At speed 6, `v32` with `R12` stays at 32 for the whole row, and an `R02` on the next row takes it down to 29. A compiler writes 0 for `x` there.

**A roll must leave the right volume behind it.** Taud's `Q` cannot always make as many strikes as the source ([§3.3](#3-3-numeric-quirks), [§4.8](#4-8-rows-fasttracker-2-reads-its-own-way)), and an `x` of 6 is another fraction in each tracker. The strikes are soon over, but the volume they end at lasts until something sets it: at speed 6, `R72` on a note at volume 48 leaves 6 in FastTracker 2 and 12 in Taud, twice the level. So the compilers from ScreamTracker 3 and FastTracker 2 follow the channel's volume and the lane's side by side. Where the two part, the next row with room in its volume column says where the tracker stands. A fine slide on that row is added into the value, and in an XM a slide in the volume column moves to the effect column. A row in a pattern loop says it only if the volume is the same each time round.

These rules were taken from the trackers themselves: FastTracker 2.09, ScreamTracker 3.21 and Impulse Tracker 2.14 were run and their volumes or strikes recorded, and ProTracker's was read in the programs of 1.0C, 1.1A, 1.1B and 2.3D. MilkyTracker's are from its source and its manual.

## 2. ProTracker — `.mod`

ProTracker is the simplest source and the one whose *emulation* details matter most, because so much of its sound is the Amiga hardware rather than the notes.

### 2.1 Global setup

The compiler sets two global behaviour flags: **Amiga period tone mode** and **Amiga 500 interpolation**. Together those give period-space pitch slides, zero-order-hold sampling and the post-mix 4.4 kHz low-pass — the reason a converted MOD sounds like a MOD rather than like a clean 32 kHz sampler.

`E00` / `E01` (filter on/off) map to `S $00` / `S $01`, which the engine honours only in the Amiga interpolation modes.

**Two kinds of module.** A file ProTracker itself could have made — four channels, one of its own signatures (`M.K.`, `M!K!`, `M&K!`, `FLT4`, `N.T.`) and every note one of its 36 — is played by ProTracker's replayer, period limits and habits included, after pt2-clone. Any other came from a later tracker, which kept the format and not the habits: its notes are read as named, its slides have no limits, its `$00` recalls are plain memories and a delayed note past its row moves to the next. What follows is about the first kind unless it says otherwise.

**The clock is the PAL Amiga's.** A sample at period 428 is read at `3546895 ÷ 428` = 8287.1 Hz, so the song is tuned to C9 @ 8296.07 Hz ([§1.3](#1-3-pitch)); the samples' rates stay written against the usual 8363. (Until 5.5.0 a conversion declared C9 @ 8363 Hz, 14 cents higher.) OpenMPT and most players of today play modules so.

**Tempo and speed** are ProTracker's: `Fxx` below `$20` a speed, from there up a tempo. A tempo counts from the tick after the one it is read on (it goes into the latch of a timer that is running), so the row's first tick still has the old one. `S $D100` beside the `T` says so. It holds back all of its cell, so the pair goes in a cell with nothing else in it, the command's own or another channel's on the row; with none free, the tempo comes on the row itself. At one tick a row it is written on the next row. The song's own tempo is 125 BPM, ProTracker's for its first tick, whatever the first row says; a module from a later tracker keeps its first row's as the song's.

### 2.2 Pitch and slides

Periods convert against ProTracker's period 428 for C4. Because the song runs in Amiga period mode, coarse `1xx` and `2xx` slide arguments are periods in Taud too and pass through **unscaled**; so do the fine slides (`E1x`, `E2x`).

**ProTracker's periods stop at 113 and 856.** Taud's go on, so a slide that runs into a limit is written as the slide that ends there on the row's last tick, and one that starts at a limit is not written at all.

**A tone portamento (`3xx`) is a period slide, and Taud's `G` is not.** `G` measures note-word units even in Amiga mode, and what a period is worth in those depends on the pitch: `4096 ÷ ln 2 ÷ period` of them. (The `round(arg × 64 ÷ 3)` this compiler used to write is right at period 277 alone; an octave lower it glides twice as fast as it should.) The compiler works out for every row where the glide ends and writes the speed that gets there on the same tick. A glide that is stopped short, by a row without `3xx`, is paused on that row by `Z $D000`, since Taud's `G` otherwise goes on; a later `300` goes on with it, to the note as written.

**A tone portamento inside a pattern loop** is one cell and several passes, each from another pitch, so each wants another speed of `G`, and one may stop short where the next arrives. The compiler plays all the passes. Where none of them gets to its note, the glide is written as the period slide it is, `E` or `F` with the module's own speed, which is right on every pass and ends with its row; that goes for all the rows that glide on into one another or for none. Elsewhere the cell gets the note and the speed that bring the lane nearest to ProTracker's channel over all the passes, and where one stops short, the row after it pauses the glide (`Z $D000`), which does nothing on a pass that has arrived. Scream Tracker 3, Impulse Tracker with Amiga slides and FastTracker 2 with Amiga frequencies are converted the same way.

**So is a vibrato's depth**: `4xy` swings `255 × y ÷ 128` periods to each side, which is more of a pitch the higher the note. It becomes the depth byte that swings as far at the row's own period.

**The finetune.** Each sample's is baked into its instrument's sampling rate, so notes stay clean. `E5x` **replaces** it, for as long as the channel keeps that sample number, and its nibble is signed: 0 is no finetune, 8…15 are −8…−1. Taud's `S $2x00` is **added** to the instrument's and counts from 8, so a note under `E5x` takes the difference, and where that is no `S $2x00` the note itself is moved.

**Arpeggio** nibbles are semitones, and Taud's extended form holds them to a third of a cent: `J $aaaa` with `: $bbbb` in the second slot, each `round(semitones × 4096 ÷ 12)`. An offset of 0 there recalls the last one and is written as 1.

**A vibrato wider than `H`'s 1.5 semitones** (depths from 5 on, on ProTracker's highest notes) is written as a wide one: a quarter of the depth, with bit 6 in the `S $3xyy` that goes beside every vibrato anyway. The next ordinary vibrato's `S $3xyy` ends it. FastTracker 2's depths 13 to 15 need it on every note, and so do Impulse Tracker's deepest under Old Effects or in both columns at once.

**Oscillators rest on a row's first tick**, and Taud's do not ([§1.12](#1-12-the-first-tick-of-a-row-and-rows-played-twice)). A speed nibble is `17 × x` ([§1.11](#1-11-vibrato-shapes)), times the share of the row's ticks on which ProTracker's moves: `17 × x × 5 ÷ 6` at speed 6.

### 2.3 Effects

Full ProTracker dispatch per the Note Effects conversion table, with these folds:

| Source | Becomes |
|---|---|
| `0xy` (arpeggio) | `J` with `:`, both effect slots |
| `Cxx` (set volume) | Volume column SET |
| `Axy` (volume slide) | Effect-column `D` with the acting nibble; by 15, or under a row delay, the volume column's slide |
| `EAx` / `EBx` (fine volume slide) | Volume column; `D` under a row delay |
| `8xx`, `E8x` (panning) | Pan column |
| `5xy` (porta + volume slide) | `L`, the acting nibble, where the glide goes on at the speed of the last `G`; else a `G` with the slide in the volume column |
| `6xy` (vibrato + volume slide) | `K`, likewise beside `H` |
| `9xx` (sample offset) | `O` — see below |
| `E5x` (finetune) | The note, or `S $2x00` ([§2.2](#2-2-pitch-and-slides)) |
| `E9x` (retrigger) | `Q`, or a note — see below |
| `Dxx` (pattern break) | `C`, BCD-decoded |
| `E0x` (LED filter) | `S $0x` |
| `EC0` (note cut at tick 0) | Volume column SET 0 |

`EC0` is not `S $C000`. ProTracker cuts at tick 0 — the note is silent from its first sample and the channel stays at volume 0, so a note struck next without a sample number is silent too — while `S $C0` is ScreamTracker's, which the engine ignores. The compiler writes the volume the cut leaves behind, a volume column SET to 0; `ECx` for `x` from 1 up stays `S $Cx00`.

**ProTracker's volume slide is not ScreamTracker's.** `Axy` slides up by `x` whenever `x` is set and down by `y` otherwise, and an `$F` nibble is simply a speed of 15 — ProTracker's fine slides are `EAx` and `EBx`. Taud's D took its forms from ScreamTracker's and Impulse Tracker's `Dxy`, where `DFy` and `DxF` are fine slides, a byte with both nibbles set slides neither way, and a slide by 15 acts on the row's first tick as well, so passing the byte across verbatim turns `A35` into silence and gives `A0F` a step too many. The compiler keeps only the nibble that acts: `A35` → `D $3000`, and a slide by 15 becomes the volume column's, which rests on the first tick (a ProTracker cell holds one effect, so the column is always free). `5xy` and `6xy` keep the acting nibble the same way, as `L` and `K` or beside a bare `G` or `H`; with both nibbles set those let **down** win where ProTracker lets up win. FastTracker 2 reads `Axy`, `5xy` and `6xy` as ProTracker does and `xm2taud` maps them alike, except that an XM cell may already hold a volume-column command, and then a slide by 15 falls back to `D` by 14.

**`9xx` moves the start and leaves it moved.** ProTracker advances the channel's own sample pointer, so a note struck later without a sample number starts there too, a second `9xx` moves on from there, and a note beside `9xx` has it move twice: once before it is struck, once after, for the next. Past the sample's end one word is read and then the loop, if there is one. The compiler follows the pointer and writes the offset each note really starts at.

**`E9x` strikes on every tick it divides**, the row's first included unless a note is struck there, and starts over in every row; `Q` counts on from one row to the next, and starts over at a note beside it. A row's first strike is therefore written as a note (delayed by `S $Dx00` where it is not on the first tick), and the rest as `Q $0x00`.

**A sample number alone swaps the sample**, but only when the hardware has finished with the old one: at the end of its loop, or of its run. Its volume counts at once. `Z $D111` says exactly that of a lane ([Note Effects](TAUD_NOTE_EFFECTS.md#z-d11x-instrument-numbers-wait-for-the-loop-s-end)), so the compiler writes it once on a channel that swaps, in the first cell with a free slot, and leaves the numbers as they stand. It still follows what the Amiga reads, since a finetune of its own moves the pitch the lane stands at. Two cases are struck as a note from the new sample's loop, on the tick the swap falls on: a channel with no free slot before its first swap, and a note on an empty sample slot, which leaves Taud no voice to go on with.

**A retrigger after `9xx`** may have to start part-way in on a later tick, where `O` does nothing. Such a note names a copy of the instrument that starts there.

**A sample's default volume of 0 is a volume**, not "unstated": it becomes Default Note Volume 1, which the engine rounds to note volume 0, because DNV 0 is the sentinel for "full" (an Ixmp patch's for "inherit"). The ScreamTracker, FastTracker 2 and ImpulseTracker compilers do the same.

**Recalls are resolved where they are played** ([§1.6](#1-6-effect-memory)): a pattern played after two different vibratos recalls each in its place.

**A row delay beside a break** (`EEx` with `Dxx`) makes ProTracker step one row too many: the pattern after is entered a row further down, and the compiler adds that row. Of several `EEx` on one row the last counts, `EE0` included.

**What stays approximate**: an arpeggio that passes the top of ProTracker's table wraps round to a low note, where Taud's goes on up, as Impulse Tracker's does.

### 2.4 `E $Fx` — one slot, two effects

`E $Fx` is the one ProTracker command whose *meaning* depends on which ProTracker wrote the file, and nothing in the file says which.

- **ProTracker 1.0C — Funk Repeat.** Adds one whole loop length to the channel's repeat pointer each step, writes it into the audio hardware's loop register, and snaps back to the real loop start when the next block would not fit inside the sample. The loop hops through the body of the sample; the sample data is never touched. Taud's `Z $F0yy`, which steps on a row's later ticks, as the tracker does.
- **ProTracker 1.1B onwards — Invert Loop.** Advances a cursor one byte through the loop each step and one's-complements the sample byte it lands on, in place. The loop degrades into a buzz; the sample data is permanently modified. Taud's `S $F0yy`, which keeps the tracker's clock and cursor: it steps on a row's later ticks, and starts over at a sample number, not at a note ([Note Effects](TAUD_NOTE_EFFECTS.md)).

The two share ProTracker's handler, its speed nibble, its accumulator and its speed table, and in ProTracker's sources they share every name (`mt_FunkIt`, `mt_FunkTable`, `n_funkoffset`) — 1.1B replaced one routine body and left everything around it, including the now-dead sample-length field that only Funk Repeat had read. That is why the two are so widely conflated, and why a source listing labelled "funk" is no evidence of which effect it implements.

**What a compiler must do.** `mod2taud.py` emits `S $F0yy` with `yy = funk_table[x]`, and a compiler **SHOULD** do the same. It is not a coin toss: the scene settled on Invert Loop within a year, every player from PT 2.x onward implements only that, and a module carrying `E $Fx` today was overwhelmingly written and checked against it. A compiler **MUST NOT** try to detect the author's intent — there is no version field, no flag, and no reliable heuristic. Offer `Z $F0yy` as a **user-selected** compatibility mode for modules known to predate 1.1B, and nothing else.

**Which release changed.** 1.0C and 1.1A have Funk Repeat and 1.1B has Invert Loop, all three read from the programs themselves. (1.1A's playroutine source is damaged exactly where the routine sat, but its program holds 1.0C's routine unchanged.) 1.1B's changelog says so as well: "Funk Repeat changed to Invert Loop". So the change is 1.1B's, and a module of 1.1A vintage or earlier is the case where `Z $F0yy` is the honest import.

**If you convert to Funk Repeat, check the loop first.** The effect needs room: a loop occupying the tail of its sample cannot hop anywhere and is silent, and a loop as long as its sample is silent for the same reason. That is faithful behaviour, not a conversion fault, but it means `Z $F0yy` on a module whose samples all loop to the end will do nothing at all — in which case the module was written for Invert Loop anyway, which is the useful signal in the other direction.

### 2.5 Back to ProTracker

Microtone also writes `.mod` (the File tab's *Export .MOD…*, `src/convert/modexport.js`). The exporter is `mod2taud.py` read backwards, so a module that was imported comes back out as the same music: every table above runs in reverse, and the test suite pins a module through import and export to the byte. A song written in Taud goes the same way, on conditions. A glide is written as `3xx` on every row it goes on over, since ProTracker's stops with its command, or as `5xy` over a volume slide; a row whose one effect is taken is made good after the glide should have arrived. `E` and `F` count periods of the written note, where a module's period is the sample's tuning and any octaves the export moved it by as well, so `1xx`, `2xx`, `E1x`, `E2x`, `3xx` and `4xy`'s depth are scaled to the module's; what does not come to whole periods is carried into the lane's next slide.

**What a module cannot hold stops the export.** The song needs Amiga period tone mode, at most four lanes with music on them (lanes 1–4 keep their places; music on later lanes closes up), at most 128 cues and 31 instruments, and a tuning within 3 cents of concert pitch, A4 @ 440 Hz — which every other tracker's, C4 @ 262 Hz and the old C9 @ 8363 Hz are — or of the PAL Amiga's C9 @ 8296.07 Hz, at which modules are imported. Every effect needs a ProTracker counterpart: `M`, `N`, `V`, `W`, `P`, `I`, `U`, `Y`, the sample modifications, filters, ditherers, spatial commands and the tempo slide have none. Layered metainstruments, FM racks and formant instruments are refused; OPL and PSG instruments are not, because they can be **bounced** — one note, held at the pitch the song plays the instrument at most, rendered through the engine beside a full-scale reference sample under the song's own settings, so the bounce keeps its level in the mix. A bounce that is still sounding after two seconds loops over its last whole cycles; one that has died away is trimmed.

**A speed over 31, or a tempo outside 32…255.** ProTracker's `Fxx` holds both, a speed below `$20` and a tempo from there up. A song that goes past either has every speed and every BPM multiplied by one ratio, so that its rows last as long as they did: speed 18 at 375 BPM becomes 6 at 125. Its per-tick arguments and note delays are scaled with them, to the nearest of the new ticks. Where the speed has no ticks to give, rows are folded together as well (404 at speed 3 becomes 202 at 3, two rows in one), and what the second held gets a note delay. A note its lane cannot keep goes to a channel that is free then, and there are only four, so of the ways there are the exporter takes the one that loses the fewest notes and commands; a row of a single tick, on which nothing slides, can be that one. Only a song whose speeds or tempi lie too far apart for one ratio is refused.

**Effect memories are resolved, not translated.** Taud's private recalls (`E`/`F`, `D`, `J`, `K`, `L`, `Q`) are replaced by the argument they recall, in cue order, because ProTracker either has no memory for those effects (`1xx`, `2xx`, `Axy`, `0xy`) or keeps it differently. Only the recalls ProTracker shares — `3xx`, `4xy`, `7xy`, `9xx` — stay `00`. A Taud volume slide with both nibbles set slides **down**, a ProTracker one **up**, so only the down nibble crosses.

**The order the rows play in.** Taud's `B`, `C`, `S $Bx` and `S $Ex` have a tracker's words and not all of its rules ([§1.5](#1-5-the-cue-sheet)), so the same commands can lead somewhere else in the module. In Taud a pattern loop belongs to its cue, one without an `S $B000` goes back to the cue's top, the first jump, break and row delay of a row count, and a delayed row is played out before a break beside it. In ProTracker a loop's start and count outlive the pattern, the last jump, break and delay count, and a break beside an `EEx` skips a row. The exporter therefore walks the module by ProTracker's rules and the song by Taud's (`src/convert/playorder.js`), and where the two part it first **mends** the song: every loop without a start gets an `E60` on its pattern's first row, and a break the song ends on becomes `D00`, since a module goes on in its first order at the row the break names. Where that is not enough, or would cost another command its place, the song is **laid out**: its rows written in the order they play, an order for every run of them, with no jump, break or loop left but the one back to where the song goes round. A delayed row that a short pattern would end on is written as the row and as many more that strike nothing, for the skipped row's sake. The export says when it has done this. It cannot where 128 full patterns do not hold the rows; then the module keeps the song's own commands, and the export says that it plays in another order.

**The way back to the start.** The `Fxx` of the starting speed and tempo stand in the first row of the first order, since a module has no other place for them. A Taud song that goes round goes on at the speed and tempo it has come to; the module would take the starting ones again. So where the two differ, the first cue is written once more after the last, without them, and every jump to the start leads there: one order more, and nothing else changes. (A pattern loop back to that first row, with a change of speed inside it, takes a song laid out.) With all 128 orders taken, the export says that the module goes back to its first speed.

**One command per row.** A module cell has one effect; a Taud cell has an effect, a volume column and a panning column. A volume-column slide beside a continuing tone portamento or vibrato becomes `5xy` or `6xy` again, the shape `mod2taud` split it from; any other clash keeps the effect column and drops the column command, and a second effect is dropped too, with two exceptions. A speed, a tempo, a jump or a row delay beside another effect goes to another channel of its row, and where none has room the effect ProTracker misses least gives way. A pattern loop does too, its `E60` and `E6x` together, since every channel loops by itself; one that begins and ends on the same row, two commands in one cell, becomes the row delay that lasts as long. And a struck note's delay (`S $Dx00`) stands before any other effect of its cell, since the note would be out of time without it. A key-off or cut with a delay, and the end `S $D0ny` puts to a note, become `ECx`. A volume SET crosses back as `round(v × 64 ÷ 255)` — the exact inverse of the import's — so an imported module's volumes come out as they went in. The row-0 pans `mod2taud` writes are the hardware's L-R-R-L and are not written back. Cue instructions become pattern commands on the cue's last row (a shortened cue `D00`, a jump `Bxx`), the song's starting speed and tempo become `Fxx` on the first row, each in the first free effect slot, or in place of the effect missed least.

**Pitch.** Each instrument's sampling rate and detune split into a finetune nibble, whole semitones and a remainder under a sixteenth of a semitone. A song whose every note lies within 7 cents of the 12-tone grid — which takes in ProTracker's own table, up to 6 cents off it — writes ProTracker's periods, the semitones moving the note and the remainder dropped. Any other song is **microtonal** and writes the nearest integer period to each note; ProTracker plays those, but its editor and many other trackers do not expect them, which the export says. A sample whose notes would need periods outside 113…856, or which exceeds 128 KB, is resampled by whole octaves first. A ping-pong loop is unrolled into a forward one.

## 3. ScreamTracker 3 — `.s3m`

### 3.1 Instrument indexing

S3M instrument numbers are 1-based on disk and in cells, and Taud's cell instrument byte preserves that: 0 means "no instrument change", 1…255 select a slot. The compiler passes the raw byte through with no subtract-1, writes the instrument bin at `index × 64`, and leaves slot 0 empty.

AdLib instruments become OPL instruments ([§3.5](#3-5-adlib-instruments)).

### 3.2 Shared-memory recall

ST3 keeps **one parameter a channel**. Every non-zero parameter byte goes into it — a jump's, a speed's, even that of a cell with no command letter — and a `$00` on `D`, `E`, `F`, `I`, `J`, `K`, `L`, `Q`, `R` or `S` reads it back, whatever it was put there for. `H` and `U` have a memory of their own, each nibble by itself, and `G` another; `O` remembers its offset. The compiler keeps all of these while it plays the song ([§1.6](#1-6-effect-memory)) and writes out what is recalled.

**Who saved the file matters.** The format was kept by trackers that kept few of ST3's habits, so the compiler reads the header's version word — and tells ModPlug Tracker, which called itself ScreamTracker 3.20, by the header words it left empty — before it applies any of these:

| Only in | What |
|---|---|
| ScreamTracker 3.00 files, and any with header flag `$40` | `D` slides on a row's first tick too; never `K` or `L` |
| ScreamTracker files | `K` and `L` have no fine slides: with `xF` or `Fx` for a parameter they do nothing at all, the vibrato or the glide included (read in 3.21's own code; OpenMPT and st3play let the motion go on); no period is longer than 32767; retriggers do not key an AdLib channel on again; no volume-column panning, `S6x`, `SFx` or tempo slides |
| ScreamTracker 3.20 files | `S2x` is heard from the next note on |
| ScreamTracker files after 3.01, and OpenMPT's from 1.31 | A glide on an AdLib channel is heard a row late |
| Any with header flag `$01` | Vibrato twice as deep |
| Any with header flag `$10` | Periods from 453 to 3424, the Amiga's |

**ST3 has no linear slides.** Every S3M slides in periods. Header flag bit 6 (`$40`) is "ST3.00 volume slides", which ModPlug Tracker and OpenMPT set in every S3M they save; read as a linear-slide flag, it turned such a file's slides into semitone fractions. Schism ignores the flags word altogether.

### 3.3 Numeric quirks

- **`Cxx` is BCD on disk.** `$10` means decimal row 10, not hex row 16. Decode as `(byte >> 4) × 10 + (byte & $F)`; anything decoding to 64 or above, or with a digit past 9, is no break at all (`ST3.EXE` cs:3DEA). (IT's `Cxx` is plain binary — the two formats differ here and mixing them up shifts every pattern break.)
- **ST3's period is a quarter of ProTracker's**, and holds the sample's rate as well. `E`, `F` and `G` move four of them a tick for each of their argument, `EFx` / `FFx` four on the first tick and `EEx` / `FEx` one. `E` and `F` keep the argument, a period of Taud's; the quarters are written on the row where they add up to a whole one. For a sample not recorded at 8363 Hz a tick is no whole number of Taud's periods either, and a step rounded once is wrong on every tick: what the row's steps leave over is a fine slide in the cell's other slot (`F $0024` with `F $F001`, 73 periods in two ticks where ScreamTracker 3 moves 72.8). So the pitch is no more than half a period out where the slot is free. `G` is converted from the pitch, as ProTracker's is ([§2.2](#2-2-pitch-and-slides)).
- **`G` never forgets its target**: it is the last note named, and a `G` after other slides goes back to it.
- **`J` starts from the last note named**, not from where slides have taken the channel, and leaves the pitch where its last tick had it. Only a row with no effect, or with `D`, puts the pitch back; until then the next command starts from the arpeggio's note, and the compiler puts the lane there.
- **A period of nothing stops the note.** `F` can slide a pitch to period 0, and the channel is silent until the next note: `S $Cx00`, or a note cut.
- **`H` and `U` swing by periods** — `255 × depth ÷ 32` of ST3's, a quarter of that for `U` — and rest on a row's first tick, both converted as ProTracker's are. A speed of 0 is the last one again, and a depth of 0 is none (read in ST3.EXE 3.21, cs:4057, and heard in a recording of it). OpenMPT and Schism recall the depth as well, so a file they saved is converted that way.
- **`R` is half as deep as the nibble-repeat makes it**: `255 × y ÷ 128` of the 64 volume steps to each side, where Taud's repeated nibble gives `17 × y × 127 ÷ 512` — so the depth byte is about `8 × y`.
- **Tremor `Ixy` is one nibble per byte**: ScreamTracker plays `x + 1` ticks on and `y + 1` off, which is what Taud's `I $0x0y` plays.
- **`O` past a loop's end wraps round the loop**; past the end of a sample without one there is no note. A retrigger beside `O` starts from the sample's beginning.
- **`Q`'s counter goes on over notes**, stands still on a row with another command and starts again on a row with none or with `D`. Taud's counts down, starts over at a note beside it, and strikes at once where it stands at 0. The compiler follows both and writes the interval that strikes on ST3's ticks. Where Taud's would come too early, the last note before it is given a `Q` of its own that is too long to strike and only sets the count going; failing that, the first strike is written as a note. After `^^^` or `SCx` there is nothing to strike until an instrument number or a note comes. `SCx` and `SDx` count down in the same byte, so a row with either leaves the count at 0, or at what the row was too short for (ST3.EXE, `[si+2E]`; st3play keeps three counters).
- **A retrigger's volume** is ScreamTracker's afterwards, said by the next row where Taud's `Q` left another ([§1.13](#1-13-the-digits-of-a-retrigger)).
- **`SCx` stops the voice and leaves the channel's volume alone.** Taud's note cut takes the volume to 0, so the next note without an instrument number is given the channel's own.
- **`SD0`, and a delay past the row's end, play nothing.** `SC0` and `SE0` do nothing.
- **A row's commands are read in ST3's channel order** — L1…L8, then R1…R8, by the header's settings and not by the columns. The last `A`, `T`, `B` and `C` count, and the **first** `SEx`. The compiler keeps those and drops the others.
- **Global volume, `V` and note volumes are 0…$40** and cross as `round(v × 255 ÷ 64)`. A `V` above `$40` does nothing. A header volume of 0 is full in files older than ScreamTracker 3.20 and silence from then on.
- **Tempo** is a raw decimal BPM; Taud's byte is biased −25. It is kept as written, which is how ST3 plays it on a Sound Blaster; on a Gravis its tick comes from the PC's timer in whole hertz, 19 at the least, so nothing there is slower than 47.5 BPM. A `T` below `$20` does nothing in ST3 and is a tempo slide in later trackers' files. The compiler also scans row 0 of the order list's first pattern for `A` and `T` and prefers those over the header defaults, because that is where trackers actually put the intended tempo.
- **The header's master volume** sets the mixing volume: `$30` is this compiler's 180, others in proportion, and a mono song is 8 ÷ 11 of a stereo one. A file saved with a Gravis Ultrasound — its samples' memory addresses are still in it — plays at `$30` whatever the header says, since that card did its own mixing.
- **Not ST3's at all**: `M`, `N`, `P`, `W`, `X` and `Y`, the volume column's panning (`128`…`192`), `S6x` and `SFx`. OpenMPT and Schism write them, and they convert as they do from Impulse Tracker — but `X` counts to `$80`, hard right, and `$A4` is surround, which becomes the centre ([§3.4](#3-4-default-panning)).

### 3.4 Default panning

A channel's own place comes from the header, in this order: the **panning table**, where the header says it has one (byte `$35` is `$FC`) and the channel's entry has bit 5 set — its nibble, repeated; else ST3's own places, 3 of 15 for the left channels (`$33`) and 12 of 15 for the right (`$CC`). A **mono** song — bit 7 of the master volume clear — has every channel in the centre, table or no table, and so has an AdLib channel.

**Everything that moves a channel writes the panning column**: `S8x` and `X` a SET, `P` the column's slides (four of its 0…255 steps for each of `P`'s, which counts in 64ths; where a slide passes an edge the next row states it), the volume column's panning a SET. Taud **adds** the lane's own pan (`S $80xx`, `P`) to the column's, where the tracker has one place for both, so a conversion that used the two together put `S8C` in the middle. The first row of every cue says again where the channel stands, for playback started there.

### 3.5 AdLib instruments

An S3M instrument of type 2 is an **AdLib melody instrument**: twelve register bytes for one two-operator channel of a YM3812, where a sample instrument has its sample. It becomes an **OPL instrument** — Metainstrument type 8 ([File Format §7.8](TAUD_FILE_FORMAT.md)) — which the engine plays as the chip plays it ([Engine Spec §5.5.2](TAUD_ENGINE_SPEC.md)), so the registers go across bit for bit and nothing is compiled. The AdLib **drum** types 3…7 stay silent, as they are in ST3 and in OpenMPT.

ST3 is long gone from any machine that would play it, so **OpenMPT is the reference** here, and `openmpt123` the oracle every number below was checked against:

- **The patch** is bytes `$10…$1B`: the modulator then the carrier for registers `$20`, `$40`, `$60`, `$80` and `$E0`, then `$C0`. The wave selects keep all three bits, because OpenMPT runs the chip in OPL3 mode.
- **Pitch** comes from the instrument's C2SPD, which becomes the OPL instrument's rate: at 8363 the note C-4 sounds concert middle C, which is OpenMPT's mapping. A C2SPD of 0 reads as 8363, one below 1024 as 1024, and an ST3 file's AdLib C2SPD keeps only its low 16 bits.
- **Volume is total level, not gain.** OpenMPT turns the 0…64 volume into the carrier's attenuation, `63 − (63 − TL)·(v′ + 1) ÷ 64` with `v′` the volume scaled to 0…63 — so volume 32 is 23 dB down rather than 6, and volume 0 is 47 dB down rather than silence. The default volume and every volume SET are converted on that curve. A volume **slide** stays a linear slide, which is where the conversion is approximate; and the volume column is eight linear bits, so a level quieter than about −48 dB has no step of its own.
- **`^^^` keys the channel off.** OpenMPT: "OPL voices are not cut but enter the release portion of their envelope". On a sample it is still the cut it always was.
- **An AdLib channel starts centred**, whatever the panning table says, as OpenMPT reads an ST3 file.
- **Loudness against the samples** is OpenMPT's own calibration — its `m_nVSTiVolume` of 36 for an S3M, "as loud as in DOSBox and a real SoundBlaster 16". There a full-volume AdLib sine sits 5.40 dB under a full-scale square sample, both centred; converted and rendered here it sat 2.98 dB under, so every OPL instrument carries another 2.4 dB of attenuation in its record.

### 3.6 Vibrato and tremolo shapes

From 8bitbubsy's st3play, a port of ST3.21's own replayer ([§1.11](#1-11-vibrato-shapes) for the method):

- **The vibrato is added to the period**, so in pitch it is turned over: `S30` the sine down first (`S $3080`), `S31` the ramp down from the crest (`S $3100`), `S32` a square DOWN only — below the note for half a cycle, on it for the other (`S $3A00`) — and `S33` random.
- **The tremolo is added to the volume**, so it is NOT turned over: `S40` the sine up first (`S $4000`), `S41` a ramp UP from the trough (`S $4800`), `S42` a square UP only (`S $4900`), `S43` random. Until 2026-12-09 `S4x` passed through as it stood, so `S41` played a ramp down and `S42` a two-sided square.
- **A note restarts the counter, always** — `S34`…`S37` included. What those four change is another restart: a row carrying any effect but `D`, `H`, `U`, `K` or `R` marks the counter to restart at the next vibrato or tremolo read, and `S34`…`S37` ignore the mark. Taud has no such restart, so `S34`…`S37` convert as `S30`…`S33` (Taud's restarting forms); until 2026-12-09 they became Taud's keep-the-phase forms, which a note does not restart.
- **Approximate**: ST3's random is its sine read at a counter that jumps by a random 0…30 each tick; its ramp sits on the middle line for its first step; and `H`, `U` and `R` step ONE counter between them, so a tremolo moves the vibrato's phase. None of the three is carried.

### 3.7 What stays approximate

- **A slide's step glides over its tick** ([Engine Spec §8.8](TAUD_ENGINE_SPEC.md)), where ST3 jumps, **and a fine slide is drawn out over its row**. Under a row delay that repeats it, the steps become a line.
- **Nothing sounds below C0.** For a sample at 8363 Hz ST3's longest period lies three semitones under that, a later tracker's fifteen.

## 4. FastTracker 2 — `.xm`

### 4.1 Multi-sample instruments

XM instruments carry a 96-key sample map. `xm2taud` materialises **one Taud instrument slot per (XM instrument, sample) pair** and picks the slot from the triggering note's keymap entry.

That is a different choice from `it2taud`, which uses Ixmp patches to keep one Taud instrument per source instrument. XM could be retrofitted the same way to conserve slots; it has not been, because no real XM file has yet hit the 255-slot cap. If you are converting a bank-heavy XM that does, this is the knob to turn.

### 4.2 Pattern length

- ≤ 64 rows → one cue, with the LEN instruction when the count is under 64 and no instruction when it is exactly 64.
- > 64 rows → ⌊rows ÷ 64⌋ full cues plus, when there is a remainder, a final cue carrying LEN for the leftover rows. A loop across the seam, or a break out of the first part, has the song written out in the order it plays (§1.5).

### 4.3 Tuning

XM combines a per-sample `relative note` (signed semitones) with a `finetune` in 1/128-semitone units, of which FastTracker 2 uses sixteenths of a semitone, rounded down (`finetune >> 3`). Both are baked into the instrument's sampling rate:

```
semitones = relative_note + (finetune >> 3) ÷ 16
c2spd     = max(1, round(8363 × 2 ^ (semitones ÷ 12)))
```

so an XM "C-4" row sounds correct when the Taud note is also C4. The finetune of a sample recorded at 44100 Hz is −28, which FastTracker 2 plays as −32: three cents lower (period 2768 in `FT2.EXE` 2.09, not 2766).

**`E5x`** sets the channel's finetune, in place of the sample's, for the note beside it and for the portamenti after that until another note is struck. So it is the written note's own pitch, `2x − 16` sixteenths of a semitone less the sample's, and no effect: `S $2x00`'s table is ScreamTracker 3's, up to 8 cents from it. Without a note, or beside a tone portamento, `E5x` does nothing.

### 4.4 Envelopes and fadeout

XM volume (0…64) and panning (0…64, with 32 as centre) envelopes both convert to Taud's 0…255 — the volume envelope as an 8-bit one ([File Format §7.2](TAUD_FILE_FORMAT.md#7-2-envelopes)). XM's single-point sustain becomes a SUSTAIN word with equal start and end; XM's envelope loop becomes the LOOP word.

**The loop laps a tick sooner than Taud's.** FastTracker 2 goes back to the loop's start on the very tick it reaches the end, so a lap is `end − start` ticks; Taud and Impulse Tracker give each of the two nodes a tick, one more. A node put in a tick before the end, at the value the envelope has there, is where the converted loop ends. Three cases go by FastTracker 2's order of work (`FT2.EXE` 2.09 traced, and ft2-clone's `updateVolPanAutoVib`):

- a loop from a node to itself is none: the envelope goes on;
- a sustain point on the loop's end does not hold: the loop runs while the key is held, which is a SUSTAIN range, and the envelope goes on from there once it is up;
- a sustain point behind the loop's end is never reached, and goes.

A key-off that comes on the very tick such a loop goes round finds FastTracker 2 at the loop's end, which it then leaves; Taud has gone back already. The compiler puts the envelopes at the end beside it (`Z $DFxx`).

**An envelope that ends at 0 does not end the note** in FastTracker 2: it goes on unheard, and an instrument number brings it back where it has got to, or a portamento where that has taken it. Taud's note would be over. Where a song does this, the instrument's envelope is given a loop on its last point, which holds it there.

**A node must come on its tick.** Taud's envelope times are steps of a minifloat, and the playhead gives a node's value on the first tick at or past it, so a node rounded to the nearest step and landing a hair late is a whole tick late. The compilers from XM and IT choose each time so that the node falls on its tick or less than one before it, and carry what it is early by to the next.

**Fadeout needs rescaling and this is a common mistake.** FT2's per-tick decrement is `stored ÷ 32768` of unit volume; Taud's is `stored ÷ 1024`. Divide by 32, rounding to nearest:

```
taud_fadeout = min((xm_fadeout + 16) ÷ 32, $0FFF)
```

XM values 1…15 round to Taud 0 — those originals ran over eleven minutes at 50 Hz and were effectively "no fade" anyway. XM 32 becomes Taud 1 (≈ 20 s). MilkyTracker writes 32767 to encode its "cut" slider, which becomes Taud 1024, a one-tick cut.

An envelope's LOOP word gets the wrap bit only when the XM envelope has a loop. The wrap bit with a loop of zero length holds the envelope at its first point, so an envelope with neither loop nor sustain that carried it never moved past node 0 — an instrument that should fade out on its envelope rang at its first level instead.

Auto-vibrato: XM's rate becomes Taud's "speed" and both it and the depth take the same ×4 into the 0…255 bytes that IT's `Vis` and `Vid` take — an XM depth of 15 and an IT `Vid` of 15 sound the same ±25 cents, so the two formats share one scale. Sweep passes through. The waveform is translated (until 2026-12-09 it was copied, so a square played Taud's ramp down, a ramp down a square and a ramp up random): FastTracker 2's sine (0) and square (1, two-sided, up first) are Taud's 0 and 2, and its two ramps (2 down, 3 up) both start from the middle, Taud's ramps half a cycle on (byte 186 bit 7). The rate byte (188) stays 0: that field is IT's ramp acceleration, XM has no equivalent, and a value there would turn FT2's "sweep 0 = full depth at once" into a ramp thousands of ticks long.

### 4.5 Panning

FastTracker 2 starts every channel centred and takes each note's pan from its sample's panning (`triggerInstrument`): there is no Amiga-style left/right default, and an XM's lanes are converted centred, with no row-0 pan. The sample's pan goes into the instrument's default pan, and the pan LOOP word's `p` bit is always set so that it is applied on every note. A pan envelope then moves the pan from there — additively in Taud, where FastTracker 2 scales the envelope by the room left on the near side. So each point is written as what it adds to the sample's own pan, through the law below; under a pan the pattern sets elsewhere the two differ towards the edges.

FastTracker 2's pan law is a square root — `sqrt((256 − p) ÷ 256)` left, `sqrt(p ÷ 256)` right — where Taud's is a sine and cosine. Both keep the power constant, so every pan the compiler SETS (a sample's default pan, `8xx`, the volume column's `Cx`, an instrument number's reset) goes through the pan whose angle has the same tangent, `512 ÷ π × atan(√p ÷ √(256 − p))`. That gives FastTracker 2's two gains exactly: `$80` stays `$80`, and `$FF` — which FastTracker 2 leaves at −24 dB on the left — becomes 246. A slide still moves in FastTracker 2's units, so it bends a little near the edges.

### 4.6 NNA

XM has no New Note Action — every new note unconditionally retriggers the channel. Converted instruments therefore get NNA = Note Cut, which reproduces that. Do not "improve" this to Note Fade: it changes the arrangement of any XM that relies on retrigger cutting a ringing note.

### 4.7 Effects

Full XM dispatch per the Note Effects conversion table. Volume-column commands fold into the Taud volume column when they can, occupy the main effect slot when it is free, and take the second effect when it is not (§1.7: a tone portamento takes the main slot and moves the effect beside it to the second) — the same policy `it2taud` uses. `E5x` (set finetune) is the note's own pitch ([§4.3](#4-3-tuning)). `EC0` is the same case as in ProTracker (§2.3) and becomes a volume column SET to 0. A cell with a volume command in both of its columns has rules of its own ([§4.8](#4-8-rows-fasttracker-2-reads-its-own-way)). Position jump and pattern break are remapped to Taud cue indices after any pattern splitting. `Axy`, `5xy` and `6xy` keep only the slide nibble that acts, as in ProTracker (§2.3), with the one fallback that section describes for a row whose volume column is taken.

**Arpeggio.** FastTracker 2 counts a row's ticks **down**, so where the speed divides by 3 `0xy` plays the note, `y`, then `x`, and the compiler writes the two in that order. At other speeds the round starts elsewhere — note, note, `y`, `x` at 4 — which `J` cannot say: it counts from the row's first tick, as Impulse Tracker's does. `x`, `y` comes nearest, each of the three sounding on as many ticks as in FastTracker 2. Above speed 16 FastTracker 2 reads past the end of its table; that is not kept. The offsets are exact, `J $aaaa` with `: $bbbb`, where both effect slots are free. They count from the nearest note, not from where a slide has left the channel (`relocateTon`), and no higher than the 96th note, which a sample's relative note takes others past; an offset that would come out below the note cannot be written, since Taud's arpeggio, like Impulse Tracker's, only goes up.

**Slides keep to FastTracker 2's pitch.** Its unit is 1/64 semitone, 5⅓ of Taud's note-word units, so a long run of `101` or `E11` rounded one by one drifts, by a tenth of a semitone in fifty rows. The compiler follows the period and writes each step so that the lane is where the channel is. In an Amiga song a tone portamento moves periods too, and a row's `G` is the way it goes there, and a vibrato's depth is that many periods at the pitch the row stands at, as for ProTracker ([§2.2](#2-2-pitch-and-slides)).

**Vibrato** swings `255 × y ÷ 32` of FastTracker 2's periods to each side, in a linear song 1/64 semitone each: 21.3 of H's depth for each of `y`, not the repeated nibble's 17. Speeds are scaled as ProTracker's ([§1.12](#1-12-the-first-tick-of-a-row-and-rows-played-twice)). FastTracker 2 keeps one speed and one depth a channel: `4xy` sets each nibble by itself, the volume column's `Bx` the depth and its `Ax` the speed — and `Ax` alone starts no vibrato, where Taud's `H` with a depth of 0 recalls the last one and does. So the compiler follows FastTracker 2's memory and writes both values out. A vibrato in both columns steps the oscillator twice a tick, which is written as twice the speed.

**A glide stops with its command**, and Taud's goes on by itself: the row after one that stops short pauses it with `Z $D000`, as for Impulse Tracker ([§5.7](#5-7-effects)).

**Global volume** is 0…64: `Gxx` is `V` at four times `xx`, and `Hxy` is `W` at four times the nibble that acts, up before down, `$F` a speed like any other. What passes `W`'s 15 goes to lanes with no effect on that row, for each lane's `W` counts; where there are not enough of them the slide is slower than FastTracker 2's.

`Kxx` (delayed key-off) carries no note-column entry of its own in XM — it acts on whatever is already sounding — so it cannot become `S $Dx00` on a `NOTE_KEYOFF` sentinel the way a note-column key-off can; that path fires the key-off at `$x` and leaves nothing else to defer. Instead it becomes `S $D00xx` (`x`=0, `n`=0 note off, `y`=`xx` clamped to the 4-bit range, i.e. `min(xx, $F)`, never a truncating mask — `K10` must land on `y=$F`, not silently become a no-op at `y=0`) and the row's own note column is left empty, letting the engine's follow-up-action mechanism apply the note-off to the sounding voice at the right tick. `K00` (arg 0) has no follow-up window to defer into — `S $D`'s action never arms when `$y` is zero — so it still forces an immediate `NOTE_KEYOFF` instead. On an instrument without a volume envelope a key-off also mutes the note (below); for a delayed `Kxx` that mute is `S $Cy00` in the second effect slot, Taud's note cut being exactly a volume of 0 with the sample running on.

That quirk — a key-off on an instrument without a volume envelope cuts the volume to 0 — follows FastTracker 2's order of work on a row (`getNewNote`): the key-off comes first, then an instrument number resets the volume to the sample's, then the volume column and `Cxx` apply. So the compiler zeroes the volume only on a key-off row with no instrument number and no volume SET; with either, the note keeps sounding at the volume the row gives it.

### 4.8 Rows FastTracker 2 reads its own way

The compiler walks the song in play order, one copy of each pattern per order position, and rewrites what FastTracker 2 would read differently from Taud before it encodes a cell:

- **Effect memories.** FastTracker 2 gives `1xx`, `2xx`, `E1x`, `E2x`, `EAx`, `EBx`, `X1x`, `X2x`, `Hxy`, `Pxy` and `Txy` a memory each, and shares one between `Axy`, `5xy` and `6xy`; Taud's memories are grouped otherwise (`E` and `F` share one). Every recall is replaced by the value it recalls, nibble by nibble for `Rxy`, and a recall with nothing to recall is dropped. `9xx` remembers its offset only when a note is struck.
- **Slide sizes.** `E1x` moves the period by `x × 4` (the size of a tick of `1xx`), `X1x` by `x`; in a linear song they are `E $F000` plus `x × 64 ÷ 3` and plus `x × 16 ÷ 3`. In an Amiga song FastTracker 2 moves the period the **sample** plays at, relative note and finetune included, in quarters of ProTracker's; Taud's `E` and `F` count whole periods of the written note. So a slide is `x × 2 ^ ((relative note + finetune) ÷ 12)` of Taud's periods, five times `x` for a sample at relative note 28, and what rounding leaves over goes into the next one (`X1x`, a quarter period, waits until there is a whole one).
- **The volume column's pan** `Cx` sets `x × 16`. `Pxy` slides right when `x` is set, else left — never both.
- **An instrument number alone** puts back the volume and pan of the sample the last note played (0 before any note), and names that sample, not the new instrument's. It also starts the envelopes over and lifts a key-off: `Z $DF00` beside it, where an envelope moves.
- **A note without an instrument number** starts nothing over: the volume, the envelopes, a key-off and its fade all go on under it, even when the last number named another instrument and the note switches to it. It carries `Z $DFFF` where any of that can be heard. Only a note beside `EDx` starts the envelopes over without a number.
- **`Lxx`** puts the envelopes at tick `xx`, `Z $DFxx`. The panning envelope moves only where the *volume* envelope has a sustain point (a slip in FastTracker 2); where it would not, and there is no volume envelope, the command goes.
- **A silent voice.** A tone portamento strikes nothing: on a lane that has played no note, or whose one-shot sample has run out, its note and the portamento go, where Taud's `G` would start the lane. A `9xx` past the sample's or its loop's end stops the voice: a note cut. A voice faded out, or at the end of an envelope that ends at 0, is silent but not over in FastTracker 2. One of the second kind is held in Taud as well ([§4.4](#4-4-envelopes-and-fadeout)); a faded one is over there, so a note without a number is left out, and an instrument number strikes the note again, at the pitch it has glided to and, with `O`, at the frame it has got to. The compiler follows each voice's pitch, sample and envelope for this.
- **Notes off the scale.** A note whose pitch, with the sample's relative note, leaves C-0…B-9 strikes nothing and what sounds goes on; one that comes to the step just below C-0 is struck at the pitch of the note before it.
- **The panning envelope never leaves a sustain point it reached before the key-off** (FastTracker 2 winds it on only when it is switched off). `S $7900` beside the key-off stops it there. A note let go before the point is reached, or on that very tick, passes it, as in Taud; where the key-off comes later in the row that reaches it, the next row says so.
- **`EEx`.** Of several pattern delays on one row the rightmost wins, and a rightmost `EE0` cancels the others. The row's slides are written to make FastTracker 2's total, and its fine slides once ([§1.12](#1-12-the-first-tick-of-a-row-and-rows-played-twice)).
- **Retriggers.** `E9x` strikes on the ticks `x` divides but the row's first. `Rxy` counts from row to row, from the last instrument number, and counts the tick a note is struck on; a row's first tick counts only where the volume column leaves 0 behind (nothing in it, a volume of 0, a pan of 0). Taud's `Q` does neither, so the compiler follows both counts and writes the interval that comes nearest, as for ScreamTracker 3 ([§3.3](#3-3-numeric-quirks)). `R82` beside a note strikes on ticks 1, 3 and 5 in FastTracker 2 and on 2 and 4 in Taud; the volume a roll ends at is made up for on the next row, and `x` = 0 is the last `x` ([§1.13](#1-13-the-digits-of-a-retrigger)). A note delay and a strike of `E9x` put the count back to 0 as an instrument number does. `Rxy` starts the sample alone again, as `Q` does; `E9x` starts the instrument, its envelopes and fade too, so an instrument the song plays under `E9x` (and never under `Rxy`) gets the flag that has its retriggers follow the New Note Action. After an `ECx`, which only puts the volume at 0, `Rxy` goes on striking, and is heard where it or the volume column brings the volume back; Taud's `Q` strikes no note that has been cut, and that stays.
- **The pan stops at its edges**, 0 and 255. Taud's note axis runs on past them, and would have to come all the way back, so the first row after a slide that reached one says where the pan stands.
- **`X6x`**, ModPlug's fine pattern delay (OpenMPT plays it in XM; FastTracker 2 ignores it), becomes `S $6x00`.
- **Re-strikes.** `E90` strikes the lane's last note at once, and a note delay `ED1`…`EDF` with no note strikes it at the delayed tick: in both FastTracker 2 calls its trigger with note 0, which means the last note. The compiler writes that note into the cell (and drops the `E90`, which Taud would read as a recall of `Q`). `ED0` does nothing.
- **A delayed key-off** (`EDx` beside a key-off) lets nothing go: FastTracker 2 starts the instrument over right after it. It keeps its delay when the row names an instrument; otherwise on an instrument without a volume envelope it becomes `S $Cx00` (the mute is all it does), and with an envelope `Z $DF00` beside `S $Dx00`, which holds it back to its tick. A `Cx` in its volume column is not heard.
- **The volume column beside `EDx`** slides from the row's second tick on, through the delay, and a fine slide there is not run at all; Taud's waits for the note. So a slide is written as the sum it comes to in the ticks after the note, less what an instrument number resets.
- **Two volume commands in one cell** both count. FastTracker 2 runs the volume column and then the effect, on the first tick and on every later one, and stops the volume at 0 and 64 after each. Taud's cell has one volume column, so what the first tick does is added up there: `v40` beside `EB1` is 63 of 64 (the column counts in hexadecimal), `v20` beside `C10` is 16, two fine slides are their sum. A slide beside it goes to the effect column: the column's slide down by 7 beside `C20` is a SET to 128 and `D $0700`, and `5xy` stays `L` beside a volume. Two slides one way are one slide of both steps. Of two that pull apart, `D` takes the volume column's and Taud's volume column the effect's, because Taud runs `D` first. A key-off comes before both, with the 0 it cuts to or the volume its instrument number puts back. Three things stay approximate: a slide by 15 that has to be a `D` is one by 14 (§2.3), a row delay leaves the nearest step, and a slide up beside `ECx` ends its row a step high, which the next row puts right.
- **Tone portamento.** `3xx` and the volume column's `Mx` share one speed (`Mx` sets `x × 16`). With both on one row — or `Mx` beside `5xy` — FastTracker 2 takes `Mx`'s speed, ignores `3xx`'s and slides twice a tick: `M2 3FF` plays as `M4` alone. The compiler writes that doubled speed out as `G`, with `5xy`'s volume slide after it as `D`, and writes the speed out again on a later recall that Taud's `G` memory would get wrong. FastTracker 2 keeps the target too once it is reached, and which way it lay: a later `300` goes back to it, in one step where the channel has slid below. Taud's lane has forgotten it, so the row names it again.
- **Tremor** `Txy` is `I $0x0y`: `x + 1` ticks on, `y + 1` off. FastTracker 2 does not run tremor on a row's first tick, so its gate falls differently from Taud's; that stays ([§1.12](#1-12-the-first-tick-of-a-row-and-rows-played-twice)).
- **The `E` sub-commands** `E3x` (glissando) becomes `S $1x00`, and the waveforms `E4x` / `E7x` `S $3x00` / `S $4x00`: FastTracker 2 has no random shape, so its `$3` is a square (`$2`). Its vibrato bends the pitch DOWN first, Taud's up, so every FastTracker 2 vibrato shape is Taud's half a cycle on: `E40`…`E42` become `S $3080`…`S $3280` (`E44`…`E46` `S $3480`…`S $3680`), and the shape rides beside every vibrato ([§1.11](#1-11-vibrato-shapes)). The tremolo moves the volume and is not turned over. Its ramp (`E71`) climbs from the volume for half its cycle and falls from it for the other, both backwards while the vibrato's position is past half its own cycle, a slip FastTracker 2 has from ProTracker. Each half is one of Taud's two ramps, so the compiler follows both positions and writes `S $4880` or `S $4100` beside each `7xy`, whichever comes nearer over the row; `mod2taud` does the same. The depth is `16 × y`.

## 5. ImpulseTracker — `.it`

IT is the richest source and maps onto Taud most directly, because most of Taud's instrument model exists to carry IT semantics.

### 5.1 Channels → lanes

The compiler takes every non-muted source channel up to the last one in use, so IT channel *n* stays lane *n* through an unused channel between two used ones; unused channels after the last are dropped. 32 or fewer stay in the default layout, 33…64 switch the file to **64-lane mode** (the `xHDR` flag), and only a song exceeding 64 active channels is capped. A lane is "muted" when its pan byte has bit 7 set or reads `$C0`, and "in use" when any cell on it is non-empty, the volume column included. Impulse Tracker mutes the notes of a channel and not its commands, so a muted channel that holds one of the whole song's (`A`, `B`, `C`, `T`, `V`, `W`, `S6x`, `SBx`, `SEx`) stays a lane, with its commands alone.

### 5.2 Instruments and Ixmp

Each IT instrument becomes **one** Taud instrument, whose base record carries the C5 canonical sample, plus an Ixmp patch list covering every keyboard cell the base record cannot play: one that maps to a different sample, or one whose note column plays another note. Patch rectangles are contiguous runs of keyboard cells with the same sample and the same transposition, which guarantees the no-overlap rule because the keyboard map is itself a partition.

**The keyboard table starts at `IMPI+$40`**, straight after the MIDI bank word (ITTECH.TXT; Schism `fmt/iti.c`). Read four bytes late, every key split lands two keys low and keys 118–119 take the volume envelope's flags and node count as note/sample pairs — a phantom sample on the topmost keys of every instrument with an envelope.

**The note column transposes the key.** Each table entry is a (note, sample) pair, and the note is the pitch the key plays: an instrument may play every key one up, or pin a whole range to one note. Taud has no per-key note map, so the transposition rides the patch's sample detune (`(note − key) × 4096/12`), which the engine adds to the trigger note (its fraction of a unit goes in the patch's rate); a note outside 0…119 maps the key to itself, as Schism loads it.

Per-patch fields mirror what the base record would have stored for that sample — loop points and mode, default volume and pan, auto-vibrato — so a patched note behaves exactly as a base-record note on the same sample would.

**Default pan: the instrument's wins, and its "use" bit is inverted.** An instrument's `DfP` (`IMPI+$19`) is used when bit 7 is **clear**; a sample's (`IMPS+$2F`) when bit 7 is **set**. When the instrument's is used it overrides every sample's (Schism `csf_set_instrument_panning`), so it goes into the base record and the patches leave the pan to it; otherwise each sample's own pan rides its patch, and the canonical sample's the base record. Either way the base record's pan is applied only under the pan LOOP word's `p` bit, which must be set — byte 177 alone does nothing. One case does not carry: a sample with no pan of its own, under a base record whose canonical sample has one, plays the canonical sample's pan, since a patch cannot say "no default pan".

**Envelope node positions are ticks**, and a tick lasts 2.5 ÷ BPM seconds. Taud's envelopes are timed in seconds, so they are converted at the BPM the song starts at — row 0's `T` where it sets one, not the header's initial tempo, which a song that opens with its own `T` never plays at.

Volume, panning and pitch-or-filter envelopes convert natively, with up to 25 nodes, both sustain and loop regions, and the `P` presence bit set whenever nodes are emitted. A pitch envelope counts half semitones in Impulse Tracker and eighths from `$80` in Taud, so a node `v` is `128 + 4 × v`, exact but for IT's highest, +32, which is an eighth of a semitone past Taud's top. Auto-vibrato, fadeout, pitch-pan centre and separation, default pan, volume and pan swing, and initial filter cutoff and resonance all forward to their instrument fields. OpenMPT's OPL samples become OPL instruments ([§5.9](#5-9-opl-samples)).

**Sample headers may share a data block** (two headers pointing at one set of sample data, the C-5 speed being all that differs): such samples are pooled once, as long as their data is still the same after resampling.

IT2.14/IT2.15 **compressed samples** are decoded during conversion. The compression flag is per sample (bit 2 of the sample's `cvt` byte), *not* global via the file's `cwt` — reading it globally mis-decodes mixed files.

**Two loops: a loop list.** A sample with only a regular loop, or only a sustain loop (loop mode bit 2), is written in the instrument's own loop fields. A sample with both gets a loop list as well ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)): the sustain loop, held only, then the regular loop, after release only, each with its own direction. That is what Impulse Tracker plays: the sustain loop while the key is held, and at the key-off the regular loop, even when the playhead is already past it (it is wrapped in by the loop's length). The loop fields still hold one of the two, for a player that does not read the list: the regular loop when it contains the sustain loop, so a released note does not stop dead, else the sustain loop, so a held one keeps its sound.

**Stereo samples are kept by default**: the two channels become two pool spans joined by an Ixmp `s` patch. Because a base record cannot express a stereo sample, a stereo canonical sample is treated as non-canonical and gets patches over its own keyboard runs. Downmixing to mono is available as an option.

### 5.3 Sample-mode files

An IT file that does not set the "use instruments" flag has no instrument records at all — pattern cells name samples directly. Such a file gets one Taud instrument per sample, and every field that only an IT instrument could have fills in with its neutral value: no envelopes, no fadeout, no pitch-pan, filter off.

The fields an IT **sample** carries in its own right still convert: its default volume, its default pan (`IMPS+$2F`, when the sample's own use-panning bit is set) and its auto-vibrato.

**`Vir` = 0 means the sample has no auto-vibrato**, however deep its `Vid`. IT's rate field is the only thing that lifts the depth accumulator off zero, so a sample that names a speed and a depth but leaves the rate at zero is silent in IT and in OpenMPT. Taud reads a record with both ramp fields at zero as full depth from the first tick — the FT2 convention, and the one the instrument editor needs — so the conversion carries that silence as a depth of 0 rather than as the rate it came from.

**New Note Action is the one field where "neutral" is not zero.** Sample mode has no NNA: a new note replaces whatever the lane was playing, exactly as in `.mod`, `.s3m` and `.xm`. Converted samples therefore get NNA = Note Cut, so no ghost is spawned. Note Off — the value the field's zero encodes — would keep a ghost running per trigger, and with no volume envelope and a fadeout of zero it would never stop ringing.

### 5.4 Pattern splitting

IT patterns may exceed 64 rows, and are split into ⌈rows ÷ 64⌉ consecutive Taud patterns. `B` and `C` targets are remapped onto the new cue indices. A song with an `S $Bx` loop across such a seam, or a break out of the first part of a split pattern, is written out in the order it plays (§1.5), since a Taud loop cannot span cues.

### 5.5 Note delays past the row

IT triggers a note delay *during* the current row, so a delay of `x` ticks with `x ≥ speed` never lands — the note is silently lost. The compiler relocates such a note to the next row with `delay = x − speed`, but only when that next row on the same lane is empty. This recovers notes that IT itself would have dropped, which is a deliberate deviation in favour of the music.

### 5.6 Portamento eats the instrument byte

IT does not reset an instrument's envelopes when a row carries a note, an instrument number **and** a tone portamento. With Compatible Gxx off — the ordinary case — such a row never reaches the envelope reset at all, so the envelopes carry on from the previous note whether or not the instrument's Carry flag is set. Schism's own comment on the surrounding conditions is "experimentally determined… seems like it's just a total mess"; OpenMPT carries the quirk as `kITPortamentoInstrument` / `kITEnvelopeReset` and was still correcting corners of it in 1.32.11.

The Taud engine deliberately does not reproduce it: an instrument byte on a portamento row re-attacks the four playheads (TAUD_ENGINE_SPEC §5.2), which is FastTracker's rule and the one a tracker musician can predict. Envelope carry is spelled out instead, in the LOOP word's `c` bit, where it is a property of the instrument rather than an accident of the row.

So the compiler resolves it at conversion time: **a note tied by `G` or `L` that names the instrument the lane is already holding is written without the instrument byte**, which is what an IT author's ear expects and how the passage would be written by hand. The byte is dropped only when it names the *same* instrument — that is precisely the case where IT reloads nothing, so nothing else goes with it. A portamento row naming a *different* instrument keeps its byte: there IT does swap the sample and clear the key-off, and the Taud re-attack is much the closer of the two readings.

The volume-column `Gx` counts as a portamento here whenever it will actually reach the pattern, in either of the cell's two effect slots. Where both are taken it is dropped, the row is not tied in the output, and it keeps its instrument byte.

**Under Compatible Gxx** the envelopes do start over beside a portamento (`InitCommandG18`), as Taud has it, and the byte stays. In a sample-mode file with Compatible Gxx there are no envelopes, and Impulse Tracker keeps the sample that sounds whatever number stands there: every such byte goes.

### 5.7 Effects

A–Z dispatch per the Note Effects reference, with the IT-specific readings:

| Command | Reading |
|---|---|
| `Cxx` | **Binary**, not BCD as in ST3 |
| `V` | IT 0…128, scaled ×2 to Taud 0…255 |
| `Wxy` | Global volume slide, at twice the nibble: a step of 1 in 128 is two of Taud's. What passes `W`'s 15 (a fall by `W08` or more) is a second `W` on a lane with no effect on that row, for each lane's counts; a song with no lane to spare gets one. `WFF` is a fine slide down in IT and up in Taud |
| `X` | Full 8-bit IT panning |
| `Hxy`, `Uxy` | Vibrato: the speed nibble-repeated, the depth `10.75 × y`, rounded — IT's swings `y ÷ 16` of a semitone to each side (`U` a quarter of that, as Taud's), and twice it under Old Effects. Both nibbles are always written out (below) |
| `Jxy` | `J $aaaa` with `: $bbbb`, exact, where both effect slots are free ([§2.2](#2-2-pitch-and-slides)) |
| `Yxy` | Panbrello: a quarter of the vibrato's pace, speed `17 × x ÷ 4`, and `2 × y` of the pan's 64 to each side, depth `8 × y`; with the random shape the speed is `x` itself, the ticks a value is held. `S5x` goes beside it, always in the form that keeps the phase over a new note (`S $5400`): no note restarts IT's. An `S5x` by itself does (IT_M_EFF.INC `InitCommandS5x`), and is written in the form that starts over (`S $5000`) |
| `Rxy` | Tremolo: the speed nibble-repeated, the depth `8 × y`. `S4x` goes beside it, always in the form that keeps the phase over a new note (`S $4400`): no note starts Impulse Tracker's over. Impulse Tracker's swings `2 × y` of its 64 volume steps to each side, with Old Effects or without, and a repeated nibble would be twice that |
| `Pxy` | Pan slide, in 64ths: the panning column's slide at `4 × x` or `4 × y` (below) |
| `Ixy` | Tremor, one nibble per byte. Under Old Effects IT plays `x + 1` ticks on and `y + 1` off, `I $0x0y`; otherwise `x` and `y` ticks (a zero still one), so one comes off each non-zero nibble. On 1 / off 1 is then `I $0000` — Taud's recall — and plays one tick each only while the lane's tremor memory is empty |
| `Z` | MIDI macro — the filter messages become `5` and `6` (below); anything else is dropped |
| `S6x` | Fine pattern delay, forwarded directly |
| `SAx` | High sample offset — **dropped** |
| `S7x` | NNA, past-note and envelope toggles; the IT sub-codes match Taud one-to-one |

**Fine and extra-fine pitch slides differ by four.** A coarse `E $xx` moves by `xx` units of 1/16 semitone (or of a period); the fine form `E $Fx` moves by the same unit `x` times, once per row; the extra-fine `E $Ex` by a **quarter** of it (Schism `fx_fine_portamento_*` passes `param × 4` where `fx_extra_fine_portamento_*` passes `param`). In linear-slide songs that is 64/3 and 16/3 Taud units for each, rounded so that a run of them stays in tune (*With linear slides*, below). In Amiga-slide songs the fine form is `x` periods and an extra-fine slide a quarter of one, in the sample's own periods (below), which Taud's whole-period argument cannot always hold, so the quarters are summed per lane in play order and a whole period written on the row the sum reaches it — a lane drifting by `E $E1` every other row keeps its drift. A note not tied by a portamento resets the pitch, and the sum with it.

**`Zxx` and the filter.** A `Zxx` runs a MIDI macro: `Z00`…`Z7F` the channel's parametered macro (chosen by `SFx`, `SF0` by default), `Z80`…`ZFF` a fixed one. The macros come from the song's embedded MIDI configuration when the header's special flag bit 3 says it has one, otherwise from Impulse Tracker's defaults (`SF0` = `F0F000z`, the cutoff; `Z80`…`Z8F` the resonance in steps of 8). The compiler evaluates each macro — hex digits, and the letters `z` (the parameter), `c` (the MIDI channel), `h` (the host channel), `n` (the last note) and `o` (the last offset), tracked per channel in play order — and keeps Impulse Tracker's internal filter messages: `F0 F0 00 vv` sets the cutoff, `F0 F0 01 vv` the resonance, and becomes `5 $xx00` / `6 $xx00` with `xx` = `vv × 2`. A macro that sets both writes the second into the second effect slot.

**No filter** is cutoff 127 with no resonance, and only a struck note takes a filter off: `Z7F` beside a note is `5 $FF00`, and on a note that sounds it changes nothing until the next (recorded in Impulse Tracker 2.14, whose filters play only under the *MMX, Filtered* mixing of Shift-F5). An instrument whose initial cutoff is 127 with no resonance has none either, nor has a note whose filter envelope starts at its top; one that comes back up to the top keeps the filter of the step before. The engine does that by itself. Impulse Tracker keeps the two values for each channel, where a struck note loads its instrument's own if it has them; Taud keeps them for the instrument. So the compiler follows the channel, and a struck note that its instrument would filter otherwise says so, where it has a free slot. Two channels that play one instrument through different filters stay an approximation.

A macro that sends anything else to a MIDI device is dropped: a song drives no external devices. So is a macro using a letter that reads playback state (`u`, `v`, `x`, `y`, `m`, `a`, `b`, `p`): its value cannot be known when converting. Both are counted in the compiler's report. Taud's `5` and `6` set the cutoff and resonance of the instrument, where IT's act on one channel; two channels playing one instrument through different filters share the last one written.

`T $00`…`T $1F` slide the tempo; only `T $20` and up set it, so a slide on row 0 is not the song's starting BPM.

**`Pxy` slides the channel's one pan**, so it is written where the pan is, in the panning column, at four of its 0…255 steps for each of `P`'s. `Px0` goes left and `P0x` right on every tick but the row's first, `PxF` and `PFx` once on the first; with two other nibbles Impulse Tracker does nothing, and nor does the conversion. The slide stops at IT's edges, 0 and 64: a row that would pass one ends there, and the next row states the edge as a SET. A pan set on the row of a slide is one SET, at the place the two reach together. A surround channel ignores `P`.

Memory cohorts are resolved eagerly: `D`, `K` and `L` share one; `E`, `F` and `G` share one too, the volume column's `e`, `f` and `g` with them, unless the header's flag bit 5 (*Compatible Gxx*) is **set**: then `G` and `g` have their own. (Impulse Tracker's `InitCommandG`, OpenMPT and Schism Tracker agree; `ITTECH.TXT` says the reverse.) An `L` whose `G` memory an `E` or `F` has changed is written as the `G` with its slide as `D`. So is a `D` beside a `g` whose speed is not the one Taud's `G` remembers. Volume-column pitch-slide, tone-portamento and vibrato sub-commands move to the main effect slot when it is free and to the second effect when it is not (§1.7). A volume-column tone portamento shares its memory with the effect column's `G` (a `g0` carries on at the speed that last set), so the move comes first and the recall is resolved with the rest. Old Effects changes none of this: `E00`, `F00` and `J00` recall under it too (Impulse Tracker reads the flag for `H`, `I`, `O`, `R` and `U` alone).

**A slide in both columns** goes by one value twice. Under `E` or `F` the effect's parameter is written last, and the volume column's `e` or `f` slides by it as well: `e9` beside `E02` is `E02` twice, `f9` beside it nothing. A `g` beside `G` is the `g` twice.

**With linear slides**, a unit of Impulse Tracker's coarse slide is 21⅓ of Taud's, so written as `round(x × 64/3)` on every row a long slide drifts: `E $01` by a cent in ten ticks. And Impulse Tracker keeps the frequency itself, in whole hertz. Up to 2.14 patch 3 it multiplies it by a table and drops the fraction on every tick (`PitchSlideUpLinear`, `PitchSlideDownLinear`), so slides down go further and slides up less far, the more so the lower the note: recorded there, 200 ticks of `E $01` from C-5 on a sample at 8363 Hz go 1279 cents down instead of 1250, and 80 down and 80 up again from C-2 end 159 cents flat. A few of the table's entries are misprints, and heard: `E $E7` slides as far as `E $E3`, `F $23` 76 cents short in four ticks. The released source, which marks its files 2.17, rounds, and so does OpenMPT. So the compiler plays each channel in whole hertz, by the tables where the file is Impulse Tracker's own from before 2.17 (a version number of its kind, and the editing time it saves in the header since 2.07; other programs that only say 2.14 leave that empty), and each `E` and `F` gets the step that ends its row nearest to that, what one leaves over made up by the next. Tone portamentos keep the module's speed while they are within 5 cents of Impulse Tracker's, arrive on the row its do, and end where its do if they stop short. A row in a pattern loop is one cell for all its passes and keeps the plain step; the rows after the loop make up for it. `E $E0` and `E $F0` slide nothing.

**With Amiga slides**, Impulse Tracker slides the frequency the sample plays at: `f × K ÷ (K ∓ x × f)`, `K` = 1712 × 8363, `x` in quarter periods (`PitchSlideUpAmiga`). A period is then the sample's C5Speed as much as the note's, and a slide goes further the higher the sample was recorded, five times as far at 44100 Hz as at 8363. Taud's `E` and `F` count periods of the written note, its `G` and `H` pitch. So the compiler plays each channel in periods, C5Speed ÷ 8363 and the key map's transposition included, and writes what brings the lane to the same place: `E` and `F` scaled, with a fine slide beside them for what rounding leaves over, as for ScreamTracker 3 ([§3.3](#3-3-numeric-quirks)), or without room for one carried to the next; `G` from where the glide is, as for ProTracker ([§2.2](#2-2-pitch-and-slides)); the depth of `H` and `U` from the pitch the row starts at. Slides under half a period (`EE1`) gather until they make one. The samples' own auto-vibrato is linear in both modes.

**A glide stops with its command** in Impulse Tracker, and Taud's goes on by itself. So where a run of `G` or `L` ends before the glide is there, the row after it pauses the glide with `Z $D000`, and the notes stay as written (`stop_short_glides`, which follows the pitch through the finished patterns). A row in a pattern loop is one cell and several passes, and a glide that stops short on the first pass may arrive on the next, where the pause does nothing. A row whose two effects are both taken, or that holds a note delay, has no room for the pause. There the last row of the glide takes the pitch it ends on as its note, and a later `G` without a note names the real one again; a last row with an instrument number and no note, or a `Q`, is left as it is, since a note there would do more than aim the glide.

**One vibrato memory.** Impulse Tracker keeps one speed and one depth a channel for `H`, `U`, `K` and the volume column's `h`, and the depth is the swing itself (`4 × y` of an `H` or `h`, `y` of a `U`): a `U00` after an `H` bends as far as the `H`, and a `K` after a `U` as little as the `U`. Taud's `H` and `U` share the byte, which each reads in its own scale, and `K` reads it as `H` does. So the compiler follows Impulse Tracker's memory and writes speed and depth out on every vibrato. `K` stays `K` where Taud's memory holds just that; elsewhere it is the vibrato with its slide as `D` in the second slot, and so is a `D` beside an `h`. Under Old Effects `H` and `U` swing twice as far and the column's `h` does not (`InitVolumeEffectH`; OpenMPT and Schism Tracker double all three).

**A vibrato in both columns** runs twice a tick in Impulse Tracker: the oscillator takes two steps, both bends are heard, and the depth of both is the column's unless that is 0. Two steps `s` of a sine add up to one halfway between them, `2 cos(s ÷ 2)` times as deep, so it is written as one vibrato at twice the speed and that depth.

Global and mixing volume are IT's 0…128, scaled by 255/128 and rounded.

### 5.8 Rows Impulse Tracker reads its own way

The compiler walks the song in play order, one copy of each pattern per order position, keeping each channel's last note, instrument and pan and a clock (ticks from `A`, `T`, `SEx` and `S6x`; tempo slides and jumps aside), and rewrites what Impulse Tracker would read differently from Taud. The reference is OpenMPT's player, and Schism Tracker's reading of Impulse Tracker where the two agree.

- **A key that maps to nothing.** In instrument mode, a cell with a note or an instrument number that comes to no sample is skipped whole: note, instrument, volume column and effect, global effects included (IT_MUSIC.ASM `PreInitCommand`). The note is the cell's, else the channel's last, C-0 at the start; the instrument is the last number written in the channel, whether or not anything played by it. A number naming no instrument is a blank one to Impulse Tracker, whose keys all map to nothing, so it stops the notes after it as well, until another number. A note in a channel where no number has been written yet strikes nothing, and the rest of its cell still runs. A key that names a sample with no data plays a one-frame silent patch, rather than falling through to the base record's sample.
- **An instrument number alone** strikes the last note again when it names another instrument (in sample mode, another sample), or when the channel's note was cut or has stopped by itself: a sample without a loop played to its end, or a volume envelope ending at 0 run out. Taud's instrument byte alone never strikes, so the note is written in. A number naming the instrument the channel already holds, on a note still sounding, only resets the volume: the compiler writes its sample's volume instead of the byte. In Taud the byte would look the patch up again at the note's slid pitch, and beside a tone portamento it would re-attack the envelopes, which Impulse Tracker does only with Compatible Gxx: that is the one case the byte stays.
- **With Old Effects, an instrument number starts the instrument over** on the note that sounds, alone or beside a note-off, which it lifts again: `Z $DF00`. Beside a note-off it does so whichever instrument it names; another's envelopes would then play on the old sample, which Taud cannot say, so the old ones start over and the number is the next note's. Beside a tone portamento it is Compatible Gxx that does this, and Old Effects does not (`IT_M_EFF.INC` `InitNoCommand1`, `InitCommandG18`).
- **Beside a tone portamento an instrument number puts the volume back** to the sample's own, before the cell's volume column acts (`InitCommandG2`). The compiler leaves the number out there ([§5.6](#5-6-portamento-eats-the-instrument-byte)), so it writes that volume in its place.
- **`Oxx`** acts only on a row with a note or an instrument number, and not while the channel's last note is a note-off, cut or fade (`InitCommandO`). Taud's `O` moves whatever sounds, so any other goes; it still sets the memory `O00` recalls.
- **Beside `SDx` the whole cell waits**, the volume column included. Taud's does too, so what is there stays, and a vibrato sounds on the delayed tick as Impulse Tracker's does; a slide or a glide that has no tick left after the delay goes.
- **C-0** is the sentinel word 0 in Taud, so a cell holds it as the note word `$0020`, 9 cents sharp. A keyboard zone that is this key's alone has its detune lowered by as much.
- **After a note-off, cut or fade.** Without Old Effects, an instrument number beside `===`, `^^^` or `~~~`, or alone after one, sets only the volume of the sample it maps the last real note to; Taud's byte would also lift the key-off. The number is remembered, and the next note without one plays it.
- **A tone portamento onto a stopped note** (cut, or stopped by itself) strikes the note: `G` goes, and `L` becomes its `D`.
- **A tone portamento onto another sample.** Without Compatible Gxx, a portamento beside an instrument number whose note maps to another sample of the instrument switches to that sample (without a number the old one glides on), where a Taud glide stays on the sounding note's patch. Such a row carries `Z $D100`, which takes the new sample from its start at the rate the old one was playing at, and glides on from there. Its volume-column glide moves to the effect column to make room. Where the row has no slot left, it is struck as a note instead, with `S $7000` beside it to cut what the New Note Action would leave.
- **`Q` on a channel that has stopped** strikes nothing: Impulse Tracker turns a channel off when its sample ends. Taud's `Q` starts such a sample again — a deliberate departure from Impulse Tracker's rule ([§1.12](#1-12-the-first-tick-of-a-row-and-rows-played-twice)) — so there it is left out. The compiler follows `Q`'s count, and leaves it out of a row whose first strike would find the sample over; a sample that ends between two strikes of one row is still struck again.
- **`Q` with a `y` of 0** strikes on every tick, and so does a `Q00` that has nothing to recall: Impulse Tracker loads the count with 0 and takes one off before it looks (`IT_M_EFF.INC` `CommandQ`, and heard in a recording of 2.14). It is `Q $x100`, since Taud's `Q $x000` does nothing ([§1.13](#1-13-the-digits-of-a-retrigger)).
- **`SCx` cuts the note**, where Taud's `S $Cx00` is ScreamTracker's mute that a later volume brings back. It becomes `S $D01x`, a cut `x` ticks in (`SC0` cuts on tick 1). Beside a note and a volume-column tone portamento it cuts nothing, and is dropped.
- **Fine `K` and `L`.** Impulse Tracker's `K` and `L` slide the volume as `D` does, fine slides included. Taud's have no fine slide, so a fine one is written as the motion's continuation (`H $0000` / `G $0000`) with the slide as `D` in the second slot.
- **`SD0` under a pattern delay.** Impulse Tracker strikes a delayed note again on each repetition of the row, `SD0`'s on each one's first tick; Taud's `S $D000` is no delay at all, and strikes once. It becomes `S $D100`: struck every time, a tick late.
- **`V81`…`VFF`** are out of range and change nothing in Impulse Tracker, so they are dropped.
- **Initial channel volumes** below 64 become an `M` on the first row each channel plays: Taud has no starting lane volume.
- **The fade-out starts where the volume envelope ends**, not at the key-off, when that envelope has no regular loop; and one that ends above 0 starts it with or without a key-off (`UpdateVolumeEnvelope`; recorded in Impulse Tracker 2.14). Taud fades from the key-off unless the instrument says otherwise, so every instrument with a volume envelope says it: bit 5 of byte 173 ([Engine Spec §7.6](TAUD_ENGINE_SPEC.md#7-6-when-the-fade-out-begins)). It holds for the notes a New Note Action lets go as well, which no command in a pattern reaches. Until 2026-12-24 the compiler wrote `Z $E000` and `Z $Exxx` around each key-off instead, and those notes lost their release. Exported to `.it`, an instrument **without** the bit gets a regular loop on its envelope's last node, which makes Impulse Tracker fade it from the key-off.
- **An `L` with nothing in the glide's memory** (no `E`, `F` or `G` yet on the channel) still glides, downwards and at a speed of 0: the direction is set only where there is a speed (`InitCommandG`). So a target above the note is found passed at once and jumped to, on the row's second tick, and one below is never reached. The first is written as a `G` fast enough for one tick, the volume slide beside it as `D`; the second as the volume slide alone, its note left out. (With linear slides the second sinks by 1 Hz a tick, which is left out.)
- **A key played as another key** (the keyboard table's note column) is a patch with a detune: exactly from the pitch a cell holds for the one to the pitch it holds for the other, the fraction of a step in the rate, whose whole hertz alone would be a tenth of a cent out.
- **One pan per channel.** Impulse Tracker keeps a channel pan (the header's, then `X`, `S8x` and the volume column's pan) and gives each struck note its sample's or instrument's default pan when it has one, else the channel pan. Taud adds a note's offset to the lane's direction and keeps it across a trigger. As for XM, the lanes stay centred: every IT pan is a pan-column SET, and a struck note without a default pan gets the channel pan written in when the lane holds another. A sample's hard-right pan is written as `$FE`, since a patch's `$FF` means "no pan of its own".
- **Pitch-pan separation** is the engine's own, in IT's units: each struck note is offset by `(note − centre) × separation ÷ 2`, and the next note starts again from where the lane stands. What differs is a pan written while a shifted note sounds: IT's `X`, `S8x` and volume-column pan replace the voice's pan, offset and all, while Taud keeps the note's offset on top of a SET. Such a pan is written less the sounding note's offset (clamped to $00…$FF, so a hard pan against the offset lands a little short). A surround channel's notes take no offset in IT, so theirs are written less it too.
- **Ping-pong loops** last `2L − 1` frames in Impulse Tracker's software mixer, not `2L`: a loop of 16 frames sounds 55 cents sharp. A loop shorter than 1024 frames is written out as the forward loop it is, there and back; from there on the difference is under a cent. Its Gravis driver does not do this.
- **Surround** (`S91`, or a header pan of 100) plays at the centre and ignores the channel's pan, as libopenmpt renders it. `Y` on a surround channel is dropped, and a struck note whose instrument has a pan envelope gets `S $7900` (pan envelope off). Pan swing is the instrument's in Taud, so one that swings and is played on such a channel gets a copy at the end of the bank, without swing or pan envelope and named *(surround)*, for the notes struck there. `X`, `S8x`, `S90` and the volume column's pan end it.

### 5.9 OPL samples

Impulse Tracker never had AdLib instruments, but OpenMPT stores its own OPL instruments in IT-structured files (`.mptm`, and an `.it` it has loaded one into) as an ordinary sample header whose `cvt` byte is `$40`, the "sample data" being the same twelve register bytes as an S3M AdLib instrument ([§3.5](#3-5-adlib-instruments)). Each becomes an OPL instrument and keeps the IT instrument around it — its envelopes, NNA, fadeout and the rest. Everything §3.5 says holds, with these differences:

- **The curve goes everywhere OpenMPT multiplies a volume in**: the default volume, a volume SET, the sample's and the instrument's global volume, and the volume envelope's nodes. Slides, fadeout and the song's own volumes stay linear.
- **The filter cutoff is the modulator's level.** OpenMPT reads an instrument's cutoff as "modulator intensity for FM instruments": a set, enabled cutoff is folded into the modulator's total level on the same curve and the instrument's own filter is opened. A pitch/filter envelope in filter mode drove the modulator the same way and has nothing to drive here, so it is dropped rather than turned into a filter sweep.
- **There is no keyboard map**: an instrument whose sample is OPL plays it on every note.
- **No extra attenuation.** OpenMPT plays an IT-structured file's OPL at its `VSTV` song setting, 48 unless the file says otherwise, where an S3M gets 36; a full-volume OPL sine sits 2.90 dB under a full-scale square sample there and 2.98 dB under it converted. A file that sets its own `VSTV` is not read.

### 5.10 Back to Impulse Tracker

Microtone also writes `.it` (the File tab's *Export .IT…*, `src/convert/itexport.js`). The Taud instrument record began as IT's, so the exporter is mostly `it2taud.py` read backwards, rounding included: a project exported, imported and exported again comes out as the same bytes from the second export on, and the test suite pins that (the first export may write a pan differently: the import turns every channel pan into a pan-column SET, [§5.8](#5-8-rows-impulse-tracker-reads-its-own-way)). A module that was imported comes back as the same music, less what §5.1–5.8 already changed on the way in (recalls resolved, a portamento's instrument byte dropped, the instrument and sample global volumes folded into one, long samples resampled, muted channels gone) — and a sample's two loops come back as one: the exporter writes the instrument's own loop fields and does not read the loop list.

**Glides.** Taud's tone portamento goes on over rows without a `G`; IT's does not. So the exporter follows each lane's pitch and writes the command on every row a glide is still under way: `Gxx` where the effect column is free, `Lxy` over a volume slide, and beside any other command the volume column's `g0` (the speed IT remembers) or one of `g1`…`g9` that is the speed. A `G` with a command in the second effect slot goes the same way. A row with no room is made good after the glide should have arrived; where the next note comes first, the export says so. A target off the semitones that a row just reaches is a stop of the kind the import writes, and is left out, or put a semitone further.

**Only two things stop the export**: the surround file format, and tone mode 2 (linear frequency), which IT does not have. Linear and Amiga tone modes become IT's linear-slides flag. Past those, the format's own numbers: 255 orders, 240 patterns (Schism Tracker's and OpenMPT's limit; Impulse Tracker's own is 200, which the export warns of), 255 instruments and 255 samples.

**Lanes are channels**, one to one: IT has 64. A channel after the last one the song writes into keeps the default pan, since the compiler drops it (a subsong of a project whose other songs use more lanes). A cue is an order and a pattern of its own row count (32…64, a shorter one ending with a break); identical ones are shared. A cue's jump becomes `Bxx` on its last row, in the first free effect slot, and the song ends at its first halt, unless a jump leads past it. A pan-column SET on a lane's first row is the channel's pan: it goes into the header and comes off the row. A SET that restates the pan the channel already holds is not written, since IT keeps a channel's pan from note to note. Under a pitch-pan separation, Taud offsets a note from its note axis and IT from the channel's pan, and IT's pan replaces the sounding voice's offset and all: a SET is written as `X` (or a volume-column pan) plus the sounding note's offset, and a note struck while the channel's pan still carries an earlier offset gets the pan it should sound at.

**Microtones.** An IT note is a whole semitone; a sample's C-5 speed is the only pitch a file can choose freely. Every note is therefore split into the nearest key and the **fraction** left over, and the fraction is folded into the C-5 speed of a copy of the sample header — the copies point at one set of sample data. An instrument's keyboard maps each key to its own sample, so one IT instrument holds one fraction per key; a key the song plays at two fractions makes a second instrument, the commonest fraction staying on the first. A fraction within 1.5 units (the rounding of a 12-tone note) is none. A tone portamento keeps its sample, so its target key is the one whose pitch the sounding instrument reaches nearest. A tuning within 3 cents of C9 @ 8363 Hz (the compiler's declaration; A4 @ 440 and C4 @ 262 are within it) is IT's own; any other multiplies every C-5 speed by its ratio.

**Instruments.** NNA (release becomes note off), DCT/DCA (the *lane* check type becomes *instrument*), fadeout, pitch-pan (the same units, clamped to IT's ±32), swings, global volume, auto-vibrato and default pan (only when the pan envelope's `p` bit enables it) map onto their IT fields. Envelope times are seconds in Taud and ticks in IT: each segment is rounded to ticks at the song's starting tempo. A pitch envelope's nodes are rounded to IT's half semitones. IT has one pitch-or-filter envelope: when a record has both, the filter one is kept. A SoundFont-mode filter becomes IT's cutoff by frequency (IT's cutoff `c` is `110 × 2^(c/24 + 1/4)` Hz) and its resonance by decibels (IT's `r` is `r × 24/128` dB); an initial attenuation becomes the sample's global volume. Where Ixmp zones carry their own envelopes, fadeout or filter, the zone the song plays most supplies them. A key the song plays sounds its own zone; any other its own zone too when that costs no new sample or there is room, else its nearest played neighbour's.

**Volume layers.** IT has no velocity axis. An Ixmp list split by volume becomes one IT instrument per band the song plays — the axis cut wherever a patch's range starts or ends, adjacent bands that choose the same patch for every key merged — and each note takes the band its volume falls in (the volume column's SET, else the instrument's default, else the lane's last). When the instruments would pass Impulse Tracker's 99, every instrument plays its loudest band.

**Rendering.** Layered metainstruments, FM racks, formant instruments and the OPL and PSG chips are bounced as for `.mod` (§2.5): once per octave the song plays them in (at most eight), once per key for a percussion instrument, as 16-bit samples on a keyboard map. Each is bounced with the project's key maps loaded and at a note **and volume** the song actually plays, the one nearest the octave's middle, then scaled back up by the inverse of the level it was played at (the module applies the note's volume again): a SoundFont preset converted for one song keeps only the zones that song plays, at the volumes it plays them, and sounds nothing anywhere else. If that note is silent the next candidate is tried; a bounce that stays silent is reported. The bounce carries the envelopes, so the IT instrument has none; one that sustains fades out over 16 ticks after its release unless the record has a fadeout of its own.

**Running out of numbers.** A song that needs more than 255 samples or instruments is exported again, coarser each time: first the instruments the song never plays stay behind (they come along otherwise, numbered as they were, when every instrument keeps its number), then every volume layer plays its loudest, then fractions are rounded to 2, 5, 10, 25 cents and finally a semitone.

**A tempo over 255.** Impulse Tracker's ends there, Taud's at 1048. A song that goes faster (by more than half a per cent: 256 is written as 255) has every speed and every BPM multiplied by one ratio, so that its rows last as long as they did: 280 BPM at speed 14 becomes 240 at 12. Its per-tick arguments and note delays are scaled with them, to the nearest of the longer ticks. Where the speed has no ticks to give, rows are folded together as well: 404 at speed 3 becomes 202 at 3 with two rows in one, what the second held a note delay in it, and a note its lane cannot keep in a free channel. Of the ways there are, the exporter takes the one that loses the fewest notes, then the one that folds the fewest rows. A folded row that has to last a different number of ticks than its neighbours, such as the last of a pattern of odd length, gets an `Axx` of its own.

**The order the rows play in** is kept as for `.mod` ([§2.5](#2-5-back-to-protracker)), by Impulse Tracker's rules: a loop's start and count outlive the pattern, a loop that is over starts the next on the row after it, a loop overrules a jump or break on a channel before it, and the last jump counts. A loop without a start gets an `SB0` on its pattern's first row. A row delay of 0 is written as it stands (`SE0`), because in both programs the first delay of a row is the row's. No row is skipped beside a delay. A cue of fewer than 32 rows is a pattern of 32, the fewest Impulse Tracker's own editor makes, with a `C00` on the row it ends on: Impulse Tracker's play screen shows the rows around the current one, up to 23 of them, and reading them out of a shorter pattern it writes over its own program and can crash. So such a cue comes back from the module as one of 32 rows with a break in it. Impulse Tracker skips a cell whole, its command too, when its instrument has no sample for the note; a jump, a break, a loop, a row delay, a speed, a tempo or a global volume in one goes to another channel.

**One effect a row.** An effect alone in a cell is the row's effect, whichever slot it stands in. A note delay keeps the slot, since the note's time hangs on it: a channel's pan or an `M` beside it goes to the row before, where no note is struck and there is room. A speed, a tempo, a jump, a row delay or a pattern loop (its `SB0` and `SBx` together) beside another effect goes to another channel. What ends a note some ticks after it is struck (`S $D00y`, `S $D03y`) is written on the next row.

**Effects** are §5.7 in reverse. Taud's `D`, `K` and `L` keep private memories where IT's three share one, so their recalls are resolved in cue order; the others' memories agree and their `00` stays. A coarse `E`/`F` slide in linear mode is `round(x × 3/64)`, never 0; a fine one is IT's fine form (`EFx`, a sixteenth of a semitone) when it is a whole number of them and the extra-fine form (`EEx`) otherwise. `S $80xx` is `S8x` when its byte is nibble-repeated, else `Xxx`; `S $D01x` (a cut `x` ticks in) is `SCx`; `T` keeps its slide forms; `V` and `W` halve; a `K` after a `U` becomes an `H` with the slide in the volume column, since IT's would bend a quarter as far; recalls of `E`, `F` and `G` are written out, since IT keeps one memory for the three; in a song with Amiga slides `E`, `F`, `G`, `H` and `U` are counted in the periods of each sample's C5Speed; `H`'s and `U`'s depth is `byte ÷ 10.75`, `R`'s and `Y`'s an eighth of Taud's byte and `P`, from the column or the lane, a quarter of its step, at least 1; `M` is `round(v × 64 ÷ 255)` of its 0…255, the inverse of the import's; `O` is the nearest `$100` bytes, but never `O00` for a real offset, which IT reads as a recall. An instrument with no sample on any key leaves its default pan unused. A volume slide past the column's 9 takes the effect column when it is free. The volume column holds a volume or a pan: with both, the pan becomes `Xxx`, and with an effect as well it is dropped. A fast fade becomes a note cut. With no IT counterpart — sample modifications, filters, bitcrushers, overdrive, `S $2x`, `S $Axxx`, `S $Fxxx`, the spatial commands — an effect is left out, and counted.

## 6. Monotone — `.mon`

Monotone is Calvin "Trixter" French's tracker for the PC speaker, Tandy and TI-99 SN76489. It has no user-defined instruments — the only instrument is the beeper — 1…12 lanes, 64 rows per pattern, ProTracker-flavoured 2-byte cells, and eight effects: `0`, `1`, `2`, `3`, `4`, `B`, `D`, `F`.

### 6.1 The instrument

The compiler synthesises a single instrument: a 32-byte, 50 %-duty square wave at offset 0 of the pool, looping forward, with a sampling rate of 8372 Hz so C4 sounds at 261.6 Hz. Its instrument global volume is set to `$A0` for headroom (a square wave is loud), its default note volume to full, its filter off, and its NNA to Note Cut. Every Monotone lane plays this one instrument.

### 6.2 Pitch and slides

Monotone note value 1 is A0, so C4 sits at value 40 and its pitch is `round($50000 + (value − 40) × 65536 ÷ 12)`. Value `$7F` is a note cut.

The interesting decision is the slides. Monotone's `1xx`, `2xx` and `3xx` are **Hz per tick** — its player literally adds the argument to a frequency. Rather than rescale them into note-word units and accumulate drift, the compiler emits them verbatim and turns on Taud's **linear-frequency tone mode**, so the engine performs exactly the same arithmetic the original player did. Interpolation is set to none, matching a square-wave source.

### 6.3 Effects

| Monotone | Taud |
|---|---|
| `0xy` arpeggio (two 3-bit nibbles) | `J`, through the semitone table |
| `1xx` / `2xx` slide up/down | `F` / `E` in Hz per tick |
| `3xx` tone portamento | `G` in Hz per tick |
| `4xy` vibrato (3-bit speed and depth) | `H`, each nibble scaled ×36 into a byte |
| `Bxx` position jump | `B` |
| `Dxx` pattern break | `C` |
| `Fxx` set speed | `A` (an argument of 0 is invalid in Monotone and becomes a no-op) |

## 7. MIDI and SoundFont 2 — `.mid` + `.sf2`

This is the least mechanical conversion: MIDI has no patterns, no rows and no lanes, and a SoundFont is a sampler bank rather than a tracker instrument list. Almost everything here is a judgement call.

### 7.1 The rhythmic grid

MIDI time is continuous; Taud time is rows and ticks. The compiler chooses **rows per beat** and **ticks per row** together, from the tempo map, the time signatures and an analysis of which onset subdivisions the song actually uses. The chosen `rpb × speed` fine-ticks per beat must represent the finest subdivision in use, keep every tempo inside the 25…1048 BPM register, and stay near the proven 24-fine-ticks-per-beat grid — so plain 4/4 at 120 BPM still comes out as the familiar speed 6, 4 rows per beat.

Pinning either axis on the command line auto-fits the other; pinning both overrides the analysis entirely.

As a final step, a bend- or polyphony-heavy song with fewer than 8 rows per beat has its `rpb` doubled and its `speed` halved (leaving tempo and `F` unchanged), up to 8. The extra rows give key-offs, choke events, portamento and lane-volume effects distinct rows to land on, so fewer are lost to same-row collisions — a cell has two effect slots, and a busy row can still fill both.

Sub-row timing is then carried by `S $Dx00` note delays. A delay holds back its whole cell, so a tempo change goes on a lane whose note is not late, and a lane volume beside a late note comes with that note.

**The declared tempo may not describe the events at all.** Some MIDIs are internally consistent but written on a grid that is not the file's quarter note: the beat is 1.2 or 1.35 quarters long, so bar lines fall mid-phrase, rows-per-beat means nothing, and every analysis above measures against the wrong unit. It happens whenever the tick clock is really a fixed rate — a tempo of 60 at 240 PPQ is 240 ticks per *second*, not a musical tempo — and whenever a part was typed in against the wrong project tempo. The repair is a **rescale, not a rewrite**: multiply every event tick *and* every tempo by one factor `r`. Wall-clock timing is then preserved exactly, since each tick is `r` times shorter and there are `r` times as many of them; no note moves relative to any other; and choosing `r` so that the music's own beat becomes one quarter note leaves the file declaring the tempo it actually plays at. A compiler **MUST NOT** snap anything as part of this — quantisation is the separate, later step below, and the two compose.

`r` has two possible sources and a compiler needs both. The operator's own figure, `r = wanted ÷ declared`, is the only thing that can help a file whose grid is *fine* and whose tempo number alone is wrong, because that fault leaves no trace whatsoever in the event positions. Otherwise the beat is inferred from the onsets: cluster near-simultaneous note-ons so that a spread chord counts once and carries its size as accent weight, take candidate periods from a harmonic comb over the inter-onset-interval histogram, then sharpen each candidate into an exact period by maximising the onset train's **phase coherence** — the length of the weighted mean unit vector at that period, 1 for a perfect grid and 0 for none. Coherence is the right statistic because it needs neither a tolerance nor a phase guess: a least-squares fit over a long song locks onto a period a hundredth of a percent out and then reports the accumulated drift as if the music itself were ragged.

What no timing analysis can settle is the **metrical level**. A stream of eighths at 162 BPM and one of sixteenths at 81 are the same set of onsets. The beat is some whole number of grid units, and choosing which number is a judgement: weigh how ordinary the resulting tempo is, how far it moves the file from what it declares, and whether onset weight really does cluster on that level. A compiler **SHOULD** report the reading it chose together with the alternatives, and **MUST** offer the operator's override. Two refusals are required as well. When the ratio comes out at 1 the file is already on its own grid and **MUST** be left exactly as it was — a realignment offered by default is worthless if it perturbs healthy files. When coherence is low the onsets are not a mis-tempoed grid but no grid at all, which is what a rubato performance looks like, and a compiler **MUST NOT** invent a beat for it.

**Nothing is quantised unless the operator asks.** A MIDI that was *played* rather than stepped in carries its performance in exactly those sub-row delays, and a compiler that tidied them away by default would be discarding the take. An opt-in quantiser snaps notes onto a beat subdivision — the one the onsets already use, the row grid, or a named fraction — and its strength dial says how far each end moves, so a light setting tightens sloppy playing while leaving a deliberate push or drag audible.

**Both ends are snapped, not just the onset.** Moving the onset alone leaves every release exactly as ragged as it was played, so the sub-row delays this was meant to clear up survive on the key-offs. A quantised note therefore lasts a whole number of grid steps — with one floor: a note shorter than half a step has both ends land on the same grid point, and it **MUST** keep the shortest length the grid can hold rather than being stretched to a full step, or every drum hit and grace note in the file becomes a sixteenth.

That floor is the only thing that can leave an overlap **shorter than one step** behind, because everything else now sits on the grid and overlaps by whole steps. Within one channel and one key such an overlap is impossible in the source — nothing strikes one key twice at once — so a compiler **SHOULD** resolve it: shorten the earlier note to the later one's onset, or, when both landed on the same grid point, drop it, since two strikes collapsed onto one instant are one strike. The same test **MUST NOT** be applied across different keys of one lane: a kick sounding under a hi-hat overlaps in exactly that way and is not an accident. Quantising runs after the grid has been chosen, because the picker reads the raw onsets and must see the timing the performance was aiming at rather than one this pass has already imposed. A compiler offering this **SHOULD** warn that it erases swing, flams and grace notes along with the mistakes.

Tempo changes become `T $xx00`, or one of the extended forms `T $FFxx` … `T $FCxx` above 280 BPM. MIDI channel volume and expression (CC7 × CC11) become `M $xx00` lane-volume effects, deliberately **not** volume-column writes: the volume column is the velocity axis that selects Ixmp patches, and driving it from CC7 would change which sample plays. Like velocity ([§7.4](#7-4-soundfont-presets-to-taud-instruments)), each controller reaches the level through the SoundFont's default 960 cB concave curve, so the lane volume is (CC7 ÷ 127)² × (CC11 ÷ 127)², not the plain product: CC7 at its default of 100 is `M $9E00` (158 of 255), not `M $C900`. When the first effect slot is taken, the lane volume takes the second rather than wait a row.

Cues break at every time-signature change, and each section is packed into whole-bar cues — the largest multiple of its bar length that fits in 64 rows — so a tracker's beat highlighting lines up with the music.

### 7.2 Pitch bend

Bends **MUST** be preserved as far as the format allows, and Taud's 65536-TET grid allows a lot.

- A note starting under a non-zero bend triggers **directly at the bent pitch**; MIDI can start a note already bent, and a tracker cannot, so the trigger encodes the shifted pitch exactly.
- Movement during a note becomes linear segments: one row each, carrying the exact target note plus a tone portamento (`G`) sized to arrive by the row's end.
- Jittery curves are simplified against a cents threshold (default 4 cents).
- RPN 0,0 **pitch-bend-range** messages are honoured — a compiler that assumes ±2 semitones will render wide-bend songs wrong by a factor.
- Bend values are computed as floats from the full 14-bit word, so MIDIs that only drive the MSB work transparently.

### 7.3 Note-off idioms

MIDI has two: a real note-off message, and a note-on with velocity 0. **Both** become Taud key-off.

Percussion-channel key-offs are **dropped by default**, because GM percussion ignores note-off and emitting them chops one-shot drum tails. An option re-enables them for kits that genuinely sustain.

**A note too short for the grid must not disappear.** A note only a handful of MIDI ticks long lands on the very fine tick it started on, and a zero-length note has nothing to convert; dropping it is the obvious thing to do and it is wrong. The idiom this destroys is percussion: because GM drums ignore note-off, a sequencer writes each hit as the shortest note it can — one or two ticks — so a whole kit can vanish from a converted song. It is phase-dependent too, since the tick-to-fine-tick conversion rounds: the same short note survives or dies depending on which tick it starts on. A compiler **MUST** therefore hold any note the source gave a duration to at least one fine tick, and **MAY** drop only a note the source itself wrote as zero-length — a note-on and a note-off on the same tick, which is an artefact rather than a performance. One fine tick is enough for both kinds of part: a drum keeps its trigger and, having no key-off, rings its sample out in full, while a melodic note's key-off rounds up to the next row along with every other sub-row note.

### 7.4 SoundFont presets to Taud instruments

Each preset's zones are partitioned into the fewest mutually **disjoint** layers (default cap 4, and about 93 % of big-bank presets fit in 4, 98 % in 5). Each layer becomes one ordinary Taud instrument with its zones as Ixmp patches.

**Velocity is not volume.** A patch's volume range selects on the trigger's note volume, and the engine plays that same number as linear amplitude. A SoundFont velocity is neither: the player turns it into attenuation through a modulator — by default 960 cB on a concave curve, which works out to −40·log₁₀(velocity ÷ 127) dB, amplitude (velocity ÷ 127)² — that a bank may override per instrument and add to per preset. GeneralUser GS re-scales it on nearly every instrument, usually to 800 cB, and to 0 on its velocity-insensitive patches. Rounding velocity linearly onto 0…63 gets both halves wrong: a velocity-64 note plays 6 dB too loud, and a tracker volume of 32 — half amplitude — selects the velocity-64 layer, which the SoundFont plays 12 dB down.

A compiler **MUST** therefore resolve each zone's velocity curve by the SoundFont specification's own precedence (SoundFont 2.04 §9.5.1) — the default modulator first, an identical instrument modulator replacing its amount, an identical preset modulator adding to it, and at either level a local zone's modulator replacing an identical one in the global zone — and map velocity through that curve. Two modulators are identical when their source, destination, amount source and transform agree. A note is written at the volume its velocity plays at, relative to the loudest velocity, rounded in decibels; a zone's volume range is every note volume whose velocity lies in the zone's range. Built that way, velocity-adjacent zones meet without gap or overlap, and a note selects the zone the SoundFont would.

**Velocity can move the filter too.** A bank's note-on-velocity modulators aimed at the cutoff — `initialFilterFc` and `modEnvToFilterFc`, generators 8 and 11 — are resolved by the same precedence and added to each velocity band's cutoff. The specification's own default velocity-to-cutoff modulator (§8.4.2, −2400 cents) is **not** applied: the specification itself calls it an approximation of the AWE32, and applied to every bank it darkens the soft notes of each one that was not voiced for it. A bank that writes a modulator of that shape still gets it.

**One curve per key.** A trigger has one volume for every layer it reaches, so every zone sounding at a key must sit on the same curve, or the layers would disagree about which velocity a volume stands for — GeneralUser GS's snare lays a 529 cB zone over a 900 cB one in each of its velocity bands. The key takes the curve that covers most of its velocity range. A layer on a different curve makes up the difference in its initial attenuation — a boost, where its curve is flatter — split into velocity bands when that difference varies by more than about 1 dB across its range. A curve too flat to tell a key's velocity layers apart, or one that grows quieter as velocity rises, gives way to the default curve.

**The zones' six-bit axis has a floor.** A note volume is 0…255, but a patch's volume range is 0…63 and selects on `volume >> 2`, so each note is written at its velocity's level kept inside the step its zone was cut on — four times the resolution, the same zone. Step 1 is −36 dB, so on the default curve every velocity below 19 plays there, where the SoundFont would play it as low as −84 dB. A zone whose whole velocity range sits in that region, a sliver a few velocities wide, has no note volume to select it and is dropped.

A preset needing more than one layer becomes a **Layered Metainstrument** (type 0 — the family's other kind, the type-4 FM Rack, is never produced by a conversion): the note references the meta slot and the engine fans out one voice per matching layer. This is what makes SoundFont's simultaneous layering and detune stacks actually sound; before Metainstruments existed, overlapping zones had to be dropped. Single-layer presets stay plain instruments. Layer sub-instruments are allocated in the **auxiliary bin**, so they do not consume the 255 directly-addressable slots.

By default the full zone map is kept as Ixmp patches, so imported instruments stay playable across the whole keyboard rather than only where this song happened to play them. Trimming to triggered patches is available for the smallest file — and is worth using when the untrimmed pool overflows 256 MiB, since that overflow resamples *every* sample and costs quality song-wide — and a smaller pool makes a smaller project.

Stereo SF2 samples are mixed to mono by default; an option keeps them as genuine stereo pairs at double the pool cost.

**An LFO on the pitch becomes auto-vibrato.** A zone's `vibLfoToPitch` (generator 6), or where that is unset its `modLfoToPitch` (5), with that LFO's frequency and delay (24 and 23, or 22 and 21), every one of them added from the instrument and the preset zone (SoundFont 2.04 §8.1.2, §8.5), becomes the auto-vibrato of the record or of the patch whose zone it is ([Engine Specification §6.1](TAUD_ENGINE_SPEC.md#6-1-auto-vibrato)): depth cents × 2.55 (255 is ±1 semitone), speed hz × 2560 ÷ BPM (a cycle every 1024 ÷ speed ticks), the sine. The LFO's triangle is the specification's (§9.1.6), from zero upward first; the sine is the nearest the engine has, and the depth's sign — which way the first swing goes — is dropped. A **delay** holds a SoundFont LFO at zero and then starts it at full depth; the sweep, the only time an auto-vibrato has, brings the depth in over the same time instead. An LFO **deeper than a semitone** is a sound effect rather than a vibrato — GeneralUser GS's *808 Tom* drops an octave on the first swing of a 0.5 Hz LFO — which a one-semitone wobble the other way would only misrepresent, so it is left out. The modulators that deepen a vibrato from a controller — the default ones, channel pressure and CC 1 (§8.4.3, §8.4.4) — are not followed: a note plays with the wheel at rest. The amplitude and filter targets of the modulation LFO have no counterpart and are left out. The speed and the sweep count ticks, so they are right at the tempo the bank is built for, as the fadeouts are ([§7.5](#7-5-the-adsr-mapping)); a sound archive keeps the rate and the delay as times and fits them to each song it is imported into ([Sound Archive §7.7](TAUD_SOUND_ARCHIVE.md#7-7-ivbt-vibrato-times)). At a slow tempo a fast vibrato is held to speed 255 — 12.5 Hz at 125 BPM, 6 Hz at 60.

SoundFont's **`keynum`** generator — a zone that overrides the played key, so it always sounds one pitch — has a home in the target now: a type-0 layer's **fixed-pitch** flag ([File Format §7.5](TAUD_FILE_FORMAT.md#7-5-metainstrument-type-0-layered-instruments)) says exactly that, with the layer's detune field carrying the absolute note. The compiler does **not** read it yet, so a `keynum` zone imports as an ordinary pitched layer and plays that part of the patch transposed by whatever key strikes it. It is worth knowing which way the error runs: too high up the keyboard, and audible mostly on the fixed clicks and thumps such zones are used for.

**Far-loop samples** get special treatment. A looped sample whose loop point sits past the 65 535-frame cap even at 32 kHz — multi-second sustain instruments in large banks — would otherwise force the whole sample to be resampled down until it fits, muffling it. By default such a sample instead gets a *synthesised* loop at 32 kHz plus a 10-second decay: the genuine sustain loop is traded for full bandwidth. An option restores the real loop and accepts the muffling.

**A sound archive fits at import, by the same rules.** A [Taud Sound Archive](TAUD_SOUND_ARCHIVE.md) keeps a soundfont's samples whole — every frame, at their own rate, 8- or 16-bit — and an instrument imported from it is fitted then: the 65 535-frame cap per sample, the far-loop treatment above (always the synthesised loop), and the pool pass over everything imported at once, into the room the project has left ([Sound Archive §9.4](TAUD_SOUND_ARCHIVE.md#9-4-fitting-the-samples)). The fit is one set of rules written twice, once for a conversion and once for an import, and the two give the same bytes; a program imported at a tempo is the preset converted at that tempo.

### 7.5 The ADSR mapping

This is the part most likely to be got wrong, because SoundFont's release is not a tracker envelope stage.

The SF2 volume envelope's **delay, attack, hold and decay** become Taud volume-envelope nodes, with a sustain region held while the key is on. There is **no release leg in the envelope**. Instead, the SF2 *release segment* becomes the **Volume Fadeout**, with NNA = Note Fade: on key-off the voice holds at its sustain node and fades to silence over the release time.

**A delay and attack that end within the first tick start at the peak.** The engine walks a volume envelope once per tick, first on the tick after the trigger, and spreads each step over the tick that follows (TAUD_ENGINE_SPEC §7.2), so a node at 0 is heard as a whole silent tick and then at least a tick of rise — 42 ms to full level at 120 BPM for a piano whose SF2 attack is 8 ms, where the SoundFont's attack rises linearly in amplitude over the attack time itself (SoundFont 2.04 §8.1.2, generator 34) and is at full level in 9. Below one tick the instant onset is the nearer of the two shapes the engine can draw, and its own note-start ramp keeps it from clicking; at or above a tick the delay and attack legs are kept. The tick is the bank's tempo's (2.5 / BPM seconds), so the same soundfont can come out either way at different tempos. A sound archive is built at its reference tempo, 125 BPM, and keeps its envelopes as they came out there ([Sound Archive §7.4](TAUD_SOUND_ARCHIVE.md#7-4-ifdt-fade-times)).

Because Taud's fadeout is linear in amplitude while a SoundFont's release is linear in decibels — a constant fall in dB, 100 dB over the release time from full scale (§8.1.2, generator 38) — the release time is scaled to the release's *perceived* length rather than copied. Per-layer Ixmp patches carry their own fadeout when their release differs from the canonical zone's.

Fadeout steps encode seconds **per song tick**, and the tick rate is proportional to BPM. A bank built for one tempo therefore has slightly wrong release times at another — which is why batch mode targets the mean of its songs' initial tempos, and why a tempo-independent override exists.

SF2 `initialAttenuation` is a per-zone static gain, and it goes into the dedicated **initial-attenuation octet** — the base record's for the canonical zone, a patch's own for any zone that differs — not into the volume envelope, where a heavily attenuated zone would be left with a peak of 3 and a tail of 0. It multiplies with the note volume, so velocity layers differ in level as well as in ADSR shape; it cannot live in the patch's default note volume, which an explicit volume column overrides at trigger time. The EMU hardware the banks are voiced on applies the generator at 0.4 of its nominal centibels — a fact of the hardware, not of the specification, which the players that aim to sound like it follow — and a compiler **MUST** scale it the same way, or every attenuated instrument comes out too quiet against the rest. The same octet carries a minority layer's velocity correction ([§7.4](#7-4-soundfont-presets-to-taud-instruments)).

Melodic instruments get the **key lift** flag, so key-off behaves like a MIDI key release: the volume envelope jumps straight to its sustain end and the release plays at once, instead of ringing on through the remaining pre-sustain nodes like a depressed sustain pedal.

### 7.6 Polyphony

Polyphony rides on New Note Actions, which is what makes MIDI-shaped music fit a tracker at all. Every instrument, drum kits included, gets **NNA = Note Fade**: a lane becomes reusable the moment its note releases, and the release tail moves to a background ghost that dies over its own release time.

The lane budget defaults to 32. A song exceeding it releases the oldest pedal-held or soonest-ending note **early** rather than cutting it. Raising the budget above 32 opts into 64-lane Taud mode, but only takes effect if the song actually allocates 33 or more lanes.

SF2 **exclusiveClass** (generator 57) is honoured on the percussion channel: a new note in a class chokes any ringing note of the same class in the same preset — the specification scopes a class to "the entire preset", so after a kit change the old kit's notes ring on. The choke is emitted as the fast note-fade sentinel (`$0004`, ≈ 0.3 s) at the next same-class onset. Without it, long percussion tails wash over the whole beat — an open hi-hat ringing through the closed one that should have stopped it.

### 7.7 Looping

A MIDI that carries its own loop markers is **always** made to loop at those points, regardless of any command-line loop flag. Recognised conventions, case-insensitive, first occurrence winning, in priority order:

1. Text or copyright meta-events beginning with `loops` (start) and `loope` (end).
2. CC 116 (start) and CC 117 (end).
3. CC 110 (start) and CC 111 (end).
4. CC 111 alone as a loop **start**, with the loop end at End-of-Track.

A missing loop end defaults to End-of-Track. The loop is realised as a cue **JMP** when it spans complete full-length cues from a cue boundary; otherwise as an in-pattern `B` (plus `C` for the row when the loop start is mid-cue) on the last looped row. Cues after the loop end are dropped.

Whole-song looping rounds its loop end **up to the next bar line** by default, so the seam stays on the beat and usually lands on a full cue — that is, a clean JMP. Bar rounding never applies to explicit MIDI loop markers, which loop verbatim.

### 7.8 Batch mode and split output

Pointing the compiler at a **directory** compiles every MIDI in it against one SoundFont into the split format: a single shared `.tsii` holding the bank for all the songs, plus one `.tpif` per MIDI carrying just that song's patterns.

The shared bank spans the **union** of every song's instruments, so the 256 MiB pool and the 255-slot budget are shared too, and overflow degrades exactly as in single-file mode. A `.tsii` plus its `.tpif` combine to precisely the `.taud` that a single-file conversion of the same MIDI would have produced — which is the property the conversion tests pin.

### 7.9 SFZ instruments

An SFZ instrument is a plain-text `.sfz` file whose regions name sample files beside it. A folder of them becomes one Taud Sound Archive ([§10](TAUD_SOUND_ARCHIVE.md#10-producing-an-archive)), a program per instrument named by its path under the folder. The converter reads the instruments in SFZ's own words — the headers and what they pass down, which regions a note plays — and only at the last step makes each region a note plays into the archive's instruments, straight from its opcodes: nothing passes through SoundFont 2 on the way, so none of its limits apply. Each opcode means what the SFZ format says it means (sfzformat.com); where the format leaves a player its own reading, the converter takes ARIA's (Sforzando), the player most SFZ libraries are made for.

**One articulation per program.** A program answers a key and a velocity, so the parts of an SFZ instrument that answer anything more are chosen between, or kept another way:

- A keyswitched instrument (`sw_last`) becomes one program per switch, named by its `sw_label` (else the switch's note), the default switch first.
- A round robin (`seq_position`) and a random layer (`lorand`, `hirand`) are kept: each turn of a round robin, and each stretch of a random layer's range between two regions' bounds, is built as an instrument of its own and merged into the program as overlapping keyboard-map patches that take turns, in order or at random. Nothing a turn plays is lost: where a turn plays nothing, it plays a silent rest, so a two-turn cycle with only its first region sounds every other note; round robins of different lengths on one key turn on their common cycle; and a random layer's chances follow the widths of its `lorand`…`hirand` stretches (a quarter and three quarters: one sample listed once, the other three times). Ranges that miss each other by a slip are made to meet: a stretch at most 0.01 wide with no region of its own — a gap where nothing plays, as `hirand=0.500` beside `lorand=0.501`, or an overlap where both neighbours do, as `hirand=0.501` beside `lorand=0.500` — is left out and its chance shared among the others, and the report says so. Taken literally it would be a 0.1 % chance of a silent or a doubled note (sfzformat.com warns of the gap), which a turn listed even once beside the others would make about one note in seventeen. A narrow stretch with a region of its own is a rare variant and stays. A wider stretch no region covers is a rest with its own chance, left out only where that chance is nearer none than one listing; a sounding stretch is always listed at least once. At most sixteen turns are kept; a random layer inside a round robin is left out.
- Release regions (`trigger=release`, `trigger=release_key`) become the program's **release instrument** ([File Format §9.22](TAUD_FILE_FORMAT.md#9-22-irel-release-triggers)): the instrument's release regions (under the same key switch) built as an instrument of their own, named after it with "(release)", in the auxiliary bin, which the engine sounds as a note is let go, at its pitch and its volume ([Engine Spec §5.10](TAUD_ENGINE_SPEC.md#5-10-release-triggers)). `release_key` sets the release's KEY flag (it sounds as the key lifts, the sustain pedal notwithstanding), `rt_decay` its decay (decibels a second held, kept to a sixteenth), `rt_dead=on` its LIVE flag (no release after a note already silent). A release keeps its first round robin and its random layer at 0. Where an instrument's release regions disagree, `release_key` wins, the largest `rt_decay` and `rt_dead=on`, and the report says so.
- Legato regions (`trigger=legato`), regions under a held key switch (`sw_down`, `sw_previous`) and regions for another MIDI channel or a bent pitch are left out; a `trigger=first` region plays as an ordinary one.
- A region a controller holds off at its initial value (`locc`/`hicc`/`lohdcc`/`hihdcc`; `lochanaft`/`hichanaft` and `lopolyaft`/`hipolyaft` against 0), or that a controller's move sounds (`on_locc`/`on_hicc` …), is not played but **kept**: it becomes one of the program's controller layers ([Sound Archive §7.10](TAUD_SOUND_ARCHIVE.md#7-10-ictl-controller-layers)), its samples and its words in the archive, and an import that takes the program in with its controllers plays it ([Sound Archive §9.7](TAUD_SOUND_ARCHIVE.md#9-7-controllers)). Its conditions are rounded inward to whole controller values; its own opcodes stay exact in its `ISrc` entry.
- A controller stands where the instrument's `<control>` header sets it (`set_ccN`), else at 0, and every `*_ccN` / `*_onccN` modulation is evaluated there. What the modulation wheel, breath, aftertouch, the foot and the sustain pedal move from there on is compiled at import, from the `ISrc` entry ([Sound Archive §9.7](TAUD_SOUND_ARCHIVE.md#9-7-controllers)).

**A region's level along the velocities is its own curve.** `volume`, the ARIA group, master and global volumes and `amplitude` add up to a region's level, in decibels; a positive one is a boost, up to the 24 dB a patch can carry. The velocity's law — velocity tracking (`amp_veltrack`), a velocity curve (`amp_velcurve_N`) and any velocity crossfade (`xfin_lovel`…`xfout_hivel`) multiplied together — is the zone's velocity curve, which is how loud each velocity plays it; the program's notes take their volumes along it ([§7.4](#7-4-soundfont-presets-to-taud-instruments)'s note-volume axis), so a note sounds at the level SFZ gives it and selects the layer its velocity selects. At 100 %, `amp_veltrack` is (velocity ÷ 127)² of amplitude, −40·log₁₀(velocity ÷ 127) dB. Between 0 and 100 % the amount is a blend in AMPLITUDE, as sfizz plays it (the SFZ reference defines only 0 and 100): with c the velocity curve — `amp_velcurve_N`'s points, linear between them, else (velocity ÷ 127)² — and t the amount ÷ 100, the gain is 1 − t·(1 − c), or |t|·(1 − c) for a negative amount. So 50 % plays the quietest note about 6 dB down, not half of the full curve's 84; the amount scales a velocity curve too, and 0 ignores it. Where a crossfade leaves a region silent, its velocity range ends.

**What a patch cannot follow is cut into bands.** A patch has one level across its keys, and one envelope and one tuning across its velocities. So a region whose level moves along the keys (`amp_keytrack`, key crossfades `xfin_lokey`…`xfout_hikey`), or whose envelope times or tuning move with velocity (`ampeg_vel2*`, `pitch_veltrack`), becomes a run of zones, each a band of its range with the value at its middle, cut where the level moves by about 1.5 dB, a time by about a quarter of itself or the tuning by 8 cents, eight bands at most. `xf_velcurve` and `xf_keycurve` are honoured: `power`, the default, is an equal-power fade, `gain` a linear one.

**Envelope times.** An SFZ attack rises linearly in amplitude, as Taud's does, and is kept. An SFZ decay or release time is how long ARIA's exponential fall takes to drop the level by 69.5 dB (8 nepers); the converter counts a fall by its time for 100 dB, so a decay or release time is multiplied by 100 ÷ 69.49. `ampeg_sustain`, a percentage of amplitude, becomes decibels below the peak, and a region's own `delay` joins the envelope's. A `one_shot` region plays through its release: its release is so long a note-off barely touches it.

**Pitch, filter and modulation.** `pitch_keycenter` is the key the region sounds unshifted at; `transpose` and `tune` are cents added to it; `pitch_keytrack` is cents a key (a negative one is held at 0). A low-pass filter (`fil_type` of any `lpf_*`) is the patch's filter: `cutoff` in hertz, `resonance` in decibels, `fil_veltrack` cents at velocity 127 (velocity bands carry it); other filter types are left out. The pitch LFO becomes auto-vibrato ([§7.4](#7-4-soundfont-presets-to-taud-instruments)) at its depth, rate and delay; the amplitude and filter LFOs have nothing to carry them and are left out. The filter envelope, or else the pitch envelope, becomes the patch's modulation envelope — one for both, so a pitch envelope beside a filter envelope of another shape is left out. `group` and `off_by` become choke classes.

**Loop crossfades.** `loop_crossfade` (seconds; sfizz and OpenMPT read it, and a zone's loop is crossfaded into the frames before its start) becomes the crossfade of the program's `ILup` entry ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)), in frames at the sample's rate, at most 65535; the sample itself is not touched. `loop_crossfade_curve` is this converter's own opcode: `gain` (the default, a linear fade) or `power` (equal power). A loop that is `loop_sustain` is a *held only* loop; a reversed sample's, a backward and an alternating loop's are left out.

**Samples.** A sample is read from a WAV, AIFF, FLAC or Ogg Vorbis file — the file's contents decide, not its name. WAV is PCM at 8, 16, 24 or 32 bits, or floating point; AIFF and AIFF-C are PCM at any width up to 32 bits (read at the width of the bytes that hold it, as the format left-justifies), in either byte order, or floating point; FLAC is any FLAC stream; Ogg Vorbis is decoded by the converter's own decoder, within a rounding of the reference decoder's. Each carries its loop and unity note when the `.sfz` does not give them: a WAV's `smpl` chunk, an AIFF's sustain loop and base note (the `INST` chunk, its markers sitting between frames), and in a FLAC file the `smpl` chunk, or the AIFF chunks, of the file it was encoded from when the encoder kept them (`flac --keep-foreign-metadata`). An Ogg file has none. A stereo file is one zone that plays both channels, `pan` and `position` moving it (a `width` other than 100 % is reported and played at full width); a file of more than two channels keeps its first two. Samples of more than 16 bits and floating-point samples are rounded to 16 bits. A sample several instruments name is stored once. Paths are matched as Windows would match them — either slash, any case — and `#include`, `#define` and `default_path` are followed. Other files — MP3, Opus, AIFF-C compressed by a codec — are not read: the regions that name one are left out, and the report says so. A file whose header reads but whose audio does not (a FLAC that fails its MD5 check, a file cut short) keeps its regions, plays silence, and is named in the report.

**Random volume and pan.** A Taud instrument can be "a little louder or softer each note": its volume and pan **swing** draw a level and a pan at every note (record bytes 174 and 181; [Engine Specification §4.3](TAUD_ENGINE_SPEC.md#4-3-instrument-scope-scalars)). `amp_random` and `pan_random` become them. ARIA reads `amp_random` as 0…+x dB (sfzformat.com), the swing as ±s around the level, linear in amplitude (the voice × 1 + b ÷ 255): so the region is raised x ÷ 2 dB, and the swing is 255 × (10^(x÷40) − 1), which reaches +x ÷ 2 dB and a little below −x ÷ 2. The engine lets no swing go past the instrument's full volume, so the instrument's volume (byte 171) steps back by that x ÷ 2 dB and every attenuation is raised by it: the level is the same, with room above. A swing of 255 is the most there is, about 12 dB of `amp_random`; more is held there. `pan_random` (ARIA's; the reference does not say which way it reads) is taken as ±x % around the region's pan, × 1.275 into the pan's 0…255. The swing belongs to the instrument, not to a region, so an instrument whose regions ask for different amounts takes the largest, and the report says so.

**The source is kept.** Each zone keeps the region it was made from — its opcodes after its headers' inheritance, as text — in the program's source zones ([Sound Archive §7.9](TAUD_SOUND_ARCHIVE.md#7-9-isrc-source-zones)), for what a later engine can do that today's cannot.

What is left out — opcodes with nothing to carry them (`eq*`, `pitch_random`, LFO fades among them), and the regions above — is listed in the report, which the archive keeps as its comment.

### 7.10 EXS24 instruments

An EXS24 instrument — Logic's sampler, called Sampler since Logic Pro 10.5 — is a binary `.exs` file whose zones name sample files kept elsewhere. Apple has never published the format; the layout the converter reads is that of ConvertWithMoss's reader, checked on the instruments of three free libraries, and the value scales are measured: instruments saved from Logic Pro 12.4 with one setting changed at a time, played through test samples (noise, a saw, a sine, a step) and bounced, were compared with the bytes saved. Where a law below is called approximate, one or two points were measured and the curve through them is a fit. A folder of them becomes one Taud Sound Archive, a program per instrument (per key switch of one), as a folder of SFZ instruments does ([§7.9](#7-9-sfz-instruments)); the converter reads each `.exs` into its own zones, groups and parameters, and only at the last step makes each zone into the archive's instruments, straight from Logic's own numbers — not through SFZ, nor SoundFont 2. Where an EXS24 instrument and an SFZ one mean the same thing (a velocity curve, an envelope, bands where a patch cannot follow), the two are built alike.

**Samples are found by name.** An `.exs` names each sample by its file name and the folder it was in on its author's computer, a path that leads nowhere on another. The converter looks for the file name anywhere under the folder being converted, without regard to case; of several files of that name, the one whose folders end most like the recorded folder; failing the name, the same name with another audio extension. A zone whose sample is not found is left out, and when no sample is found at all the conversion stops and names the folders the samples were recorded in — some EXS24 libraries are published without their samples.

**A zone.** Its key and velocity ranges, root key, coarse and fine tuning, volume (decibels) and pan (±100 a full side; a balance, which leaves the near side as it is and lowers the far one, 6 dB at half) carry over; a zone with Pitch off plays at its root on every key. Its start and end, and its loop's, are frame positions whose ends are EXCLUSIVE (no zone in the libraries checked ends past its sample, thousands exactly at its length). A loop that plays to the end on release is held until the key is let go, any other loops on; backward and alternating loops are reported and play forward. A one-shot zone without a loop plays through its release; a reversed zone plays reversed. A zone with no sample is silent in Logic and left out. A stereo sample is one zone of both channels. Each zone keeps its block and its group's, as the file has them, in the program's source zones ([Sound Archive §7.9](TAUD_SOUND_ARCHIVE.md#7-9-isrc-source-zones)).

**A group is what the zones in it share.** Its volume and pan add to its zones'; its velocity and key ranges narrow theirs (0 meaning no limit), and a zone wholly outside them is left out; a muted group is left out. Its exclusive group number becomes a choke class. A release-trigger group's zones are the program's release instrument, sounded at a key's release; with its decay on, they fade by 20 dB in the group's Time to silence, from full level, whatever the length of the key press. Groups selected by round robin take turns in the order of their positions, as an SFZ round robin's do (§7.9); a group selected by a note is a key switch, a program of its own named with the group's name; a group selected by a controller plays when that controller's resting value, 0, lies in its range, and is otherwise kept as one of the program's controller layers ([Sound Archive §7.10](TAUD_SOUND_ARCHIVE.md#7-10-ictl-controller-layers)), which an import that takes the program in with its controllers plays: its controller number and range as its block gives them. Groups selected by pitch bend, MIDI channel, articulation or tempo are left out. A group's envelope offsets add to the instrument's envelope. A group's **velocity crossfade** (its Xfade amount, in velocity steps, and a curve) lets each velocity layer sound beyond its range by that amount, the neighbour fading in over it: gain 1 − d ÷ amount (Linear Gain) or its square root (Equal Power), d the distance outside the layer's own range — part of the zone's velocity curve. The Linear dB curve falls by about 47 dB over the amount; it is played as a linear fade a quarter as wide and reported. Off crossfades nothing.

**A loop's crossfade** is stored per zone in milliseconds, with a switch between a linear and an equal-power curve, and mixes the frames before the loop's start into the loop's end so that its jump back is seamless: the loop's tail at weight 1 − w and those frames at w, w rising across the crossfade, as measured (the equal-power curve is the usual sine-and-cosine pair). A forward loop's becomes the crossfade of the program's `ILup` entry ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)) in frames at the sample's rate: the sample stays as recorded and the engine mixes the seam. A loop that plays on to the end on release is a *held only* loop there.

**The instrument's parameters.** Master volume adds to every zone's level. Tune (semitones and cents) moves the pitch alone; Transpose, which the manual says "not only affects the pitch, but also moves the zones", shifts the incoming note, as measured. Envelope 1 is the amplifier, Envelope 2 the filter's; their times, 0…127, are 10 × (v ÷ 127)⁴ seconds (delay, attack at the top and at the bottom velocity, hold, decay, release); the two attack bytes (hi and lo velocity of the older file) are one attack in Logic 12, and the lower is taken. The attack is a straight line in amplitude. The sustain is the level (v ÷ 127)² of amplitude (the percentage the screen shows), held to the whole decibel, rounded down (127 is 0 dB, 90 is −7, 63 is −13, 40 is −21), and never below −40 dB (a sustain of 0 alone goes on falling). The decay is a straight line in decibels that arrives at the sustain in its own time, so a deeper sustain falls faster; a sustain of 0 falls 20 dB in the time, as the release does, and the fall goes on at that rate; a sustain deeper than 20 dB is reached at that same rate, not within the time (the decay of 977 ms to a sustain of 1 % takes 1.9 s, and a decay of 10 s falls 2 dB a second). A decay of 0 puts the level at the sustain at once. The release falls 20 dB in its time, and goes on falling at that rate. Velocity into the attack is a matrix row, Velocity → Env 1 Attack: it adds the amount's time at velocity 127, in proportion to the velocity — the amount (−1000…1000) is 10 s × (amount ÷ 1000)⁴, signed; Env 1's delay, hold, decay and release are rows of the same kind and the same scale (each reads 625 ms at +500 on the screen; the sign and the proportion are the attack's, not measured on them separately). A patch has one envelope, so a zone whose times follow velocity is cut into velocity bands, each with its middle velocity's times. A **velocity offset** is added to the velocity (1…127) before Level via Vel's law; it is applied to the level only. A **volume key scale** of *a* dB makes the level rise *a* ÷ 60 dB a key from key 60, in key bands.

**Level via Vel** is a depth in decibels (−2 × the parameter, 30 dB at the default −60, up to 48), which is the level below the top velocity's. Between, the gain is linear in decibels along a curved velocity, 0 dB at 127: the **Amp Velocity Curve** (−20…20, default −10) bends the velocity as ln(1 + a·v ÷ 127) ÷ ln(1 + a), a = (1 + |c| ÷ 10)² − 1 for a negative curve (within 0.02 of the measured), the inverse of that for a positive one, and straight at 0. This, with velocity into the volume and a group's velocity crossfade, is the zone's velocity curve, which the program's notes take their volumes along; a depth of 0 is a flat one.

**The filter** is measured as a cascade of equal one-pole low-pass sections, the number of which the model chooses: the LP 6 dB models one, LP 12 dB two, LP 18 dB three, LP 24 dB four (the default, Lush; the other flavours — Creamy, Gritty, Sharp, Edgy, Fat — differ from it by a few decibels at most and are read alike). The cutoff knob (0…1000, the percentage × 10) is the corner of each section, 20 × 1000^(knob ÷ 1000) hertz — 20 Hz to 20 kHz; the converted cutoff is the whole cascade's −3 dB point, that corner × √(2^(1 ÷ n) − 1) (1, 0.644, 0.510, 0.435). The passband sits at 0 dB. **Resonance** (0…1000) is feedback around the four sections, k = 0.006 × the knob, held just under the self-oscillation at 4 (3.93), so that its peak at the corner stands (1 + k) ÷ (4 − k) above the passband, in decibels. High-pass, band-pass, band-reject and peak models, and the drive, which only adds gain (+8.5 dB at 50 %), are reported. In the modulation matrix, the key tracks the cutoff by amount × (key − 60) ÷ 64 of the knob's whole travel (a tracking of 100 % moves it 1.87 octaves an octave), baked at each zone's middle key; velocity moves it by amount × velocity ÷ 127 of that travel (at 100 %, ten octaves); Envelope 2 moves it, at its depth, by the same travel, as the patch's modulation envelope: linear in position throughout (its release too: the whole travel in its time, so a release from the sustain takes the sustain's share of it), its sustain the percentage (v ÷ 127)² of the travel, and its decay the time to reach it, which is 1.095 times the time the scale gives (the amplifier's is not stretched), so scaled to the time to fall the whole way. **The matrix's other rows that move the sound**: Envelope 2 into the pitch is the amount in cents (the stored amount x, 0…1, is not linear in them: 1200·x ÷ (12 − 11·x) cents, landing on a whole number of semitones when within 2 % of one, so 0.5 is 92 ¢, 0.9 is 514 ¢, 0.921 is 600 ¢ and 1 is 1200 ¢), over the same envelope as the filter's; velocity into the pitch is that many cents at velocity 127, in proportion, cut into velocity bands of tuning; key into the pitch is the amount × key ÷ 127 from key 0, never relative to the root (that many cents more a key, and its share at the zone's root as a tune); velocity into the volume makes the gain 1 + amount × velocity ÷ 127 (+50 % is +3.5 dB at 127), part of the velocity curve. LFO 1 and LFO 2 into the cutoff swing it by ± the amount of the same travel, both depths signed, a negative amount starting the swing downward; a patch has nothing to carry that, and it is reported.

**LFO 1** and **LFO 2** (the same rate scale; LFO 2 has no fade, and its source is −11) into the pitch swing ± amount × 1200 cents, which becomes auto-vibrato; into the volume they swing the gain by 1 ± amount, which a patch has nothing to carry, and it is reported. The rate parameter (35…127) was read off the screen at seventeen points — 35 is 0.12 Hz, 43 is 0.2, 59 is 0.51, 71 is 0.989, 83 is 2.0, 99 is 5.15, 110 is 9.7, 122 is 20, 127 is 35.0 — an octave in twelve steps up to 122, steeper after, and is interpolated between them on a logarithmic scale. The waveform menu holds six (0 triangle, 1 saw, 3 square, 5 random, 6 smooth random, 7 sine), each bipolar or, with a switch, unipolar. A fade-in brings the depth up as the square of the time over the fade, which the auto-vibrato's delay stands for at 70 % of it. Waveforms other than the sine and the triangle (the saw, the square, the two random ones), unipolar LFOs and fade-outs are played as the bipolar sine and reported.

**What a controller would change** is played at the controller's rest — the matrix rows whose source or via is the modulation wheel, aftertouch or another controller with it at 0 — and the instrument's own blocks, the parameters among them, travel whole in the archive as its program's own source words ([Sound Archive §7.9](TAUD_SOUND_ARCHIVE.md#7-9-isrc-source-zones)), where an import that takes the program in with its controllers reads the rows of an LFO into the pitch ([Sound Archive §9.7](TAUD_SOUND_ARCHIVE.md#9-7-controllers)).

What is left out is listed in the report: the other filter types and drive, an LFO on the volume or the cutoff, glide (a straight line in hertz over its time; the parameter 3, 23, 70, 93, 112 and 127 is 10 ms, 98, 502, 995, 2021 and 5000), random pitch, random sample selection, key into the volume, linear-decibel velocity crossfades (approximated), the crossfades of backward and alternating loops and loop tuning.

## 8. AdLib and Iyagi Music Sound — `.ims` + `.bnk`

**Iyagi Music Sound** is the music format of *Iyagi*, the Korean BBS terminal of the early 1990s: an AdLib `.rol` score converted to a MIDI-shaped event stream at 240 ticks per beat, played on a YM3812 (OPL2). Two things make it unlike every other source here. The song **names** its instruments instead of storing them, so a companion `.bnk` bank is not optional — without one nothing sounds. And its instruments are not samples at all but **two-operator FM patches** for a YM3812, so its output has no samples either: every instrument is an **OPL instrument**, Metainstrument type 8, which the engine plays as the chip does.

### 8.1 The grid comes from the delta times

ROL was a step sequencer, and the converter that turned it into an event stream only rescaled the clock — so the **greatest common divisor of every delta time IS the composer's original tick**, and `240 ÷ gcd` is the rows per beat. Every GCD observed across 1128 reference songs divides 240, so the grid is exact and no event is quantised away. Header byte 50 states the same number outright in the 59 files that set it, and it agrees with the GCD in all of them; it is a cross-check, not a shortcut, because the other 1069 leave it zero.

Speed and BPM are then one equation with a free parameter — a row lasts `speed × 2.5 ÷ BPM` seconds — and the parameter is spent on **the BPM the song declares**: with four rows a beat its own tempo at speed 6, with eight at speed 3, with twelve at speed 2. Where the rows a beat do not divide 24, the speed is the one whose BPM comes nearest the declared tempo. Two things come first. The row must last what the song's row lasts, to within 0.1 %. And the BPM should stay within 32…255, the range trackers have always had. Nothing here needs a short tick. The bends of §8.6 are fine slides, which fire on tick 0, and the chip's own envelopes run at its own 49 716 Hz in the engine. Over the reference corpus 89 % of songs keep their declared BPM. The rest are mostly tempi the multipliers of a tempo event leave fractional, and those land on the nearest BPM that keeps time. A tempo change re-solves the same equation and writes `A` and `T` on two lanes of the same row.

### 8.2 An OPL patch is an OPL instrument

Each patch the song names is written as a type-8 Metainstrument ([File Format §7.8](TAUD_FILE_FORMAT.md)): an ordinary instrument record with the patch's registers where its sample would be, which the engine runs as the chip runs them — its log-sine and exponential tables, its envelope generator, key scaling, feedback, the tremolo and vibrato LFOs and the rhythm drums' phase equations, at the chip's own 49 716 Hz ([Engine Spec §5.5.2](TAUD_ENGINE_SPEC.md)). So nothing is compiled; the registers are written down.

| OPL | Taud |
|---|---|
| a patch's operator and connection registers | the record's OPL block, bit for bit |
| a rhythm-mode drum | the instrument's kind — §8.4 |
| channel volume | the volume column, on the driver's decibel curve — §8.5 |
| key-on and key-off | a note and a key-off |
| `am`, `vib`, `ksl`, `ksr`, feedback, wave select | the chip's own, run by the engine |

**Every instrument gets NNA = Note Cut**, which on an OPL instrument means what a retrigger means on the chip: the next note keys the **same** channel on again, its envelopes carried on from wherever they had got to rather than started from silence. Any other NNA would leave a ghost of the old note ringing beside the new one, which an OPL channel cannot do — it is monophonic.

**The release is the chip's.** A key-off switches each operator's envelope to its release rate wherever it had got to, attack and decay included, which is what made a release so hard to carry when the patch had to be compiled into something else. Until 2026-10-14 this conversion built an FM rack out of single-cycle samples for every patch, and with it went a list of approximations — the modulation index, the feedback scale, release as a fadeout, key scaling as pitch bands, auto-vibrato standing in for the chip's LFO. All of them are gone. Against the IMS Archive player over 43 corpus songs the envelope of a conversion now correlates at 0.993 on average; on `000-TEMA` the rack conversion's level was 1.87 dB off and its waveform correlation 0.66, and the OPL instruments' are 0.25 dB and 0.957.

Two readings follow the hardware rather than the application manual (Engine Spec §5.5.2): **key scale rate** reads the F-number's top bit unless the note-select switch says otherwise, and **key scale level**'s two gentler settings keep the fraction the chip keeps. The IMS Archive player took the same two readings on 2026-10-14, so the engine and the player now agree to the bit.

### 8.3 A drum is twice as loud as the same operator on a melodic channel

In rhythm mode the chip sums channels 6, 7 and 8 into its accumulator **twice over**, so the five drums sit 6 dB above where their operators would sit on a melodic channel. The engine does that itself for an OPL instrument whose kind is a drum, so a compiler writes nothing for it — and must not compensate for it either. It is worth knowing that this one claim is **second-hand**: every emulator that implements it reports it as verified against a real YM3812, but the application manual documents the drums only as tonal advice and says nothing about the mix.

### 8.4 Rhythm mode

`soundMode == 1` puts five drums on channels 6…10, and each becomes an OPL instrument of its own kind: the **bass drum** a two-operator channel, the **tom** one plain operator, and the **snare**, **cymbal** and **hi-hat** one operator each whose phase is built, as the chip builds it, out of single bits of two phase accumulators XORed against its noise generator. The second accumulator belongs to a **partner**: the hi-hat's operator for the snare and the cymbal, the cymbal's for the hi-hat. The partner is another channel of the chip, so the instrument records what the drum needs of it: its multiplier, taken from the patch the partner's own drum plays, and its channel's pitch against the drum's own.

The pitches follow the driver. It tunes channel 8 — tom and cymbal — to the tom's note and channel 7 — hi-hat and snare — seven semitones above it, so the compiler walks the song in event order and writes each drum's note from the tom note in force when it was struck: the cymbal at the tom's pitch, the snare and hi-hat seven semitones up, and every partner seven semitones away, up or down. What it does not follow is a drum already sounding when a later tom note moves its channel: on the chip that drum is retuned under its own feet, and here it keeps the pitch it was struck at.

### 8.5 Volume is logarithmic

`An vv`, and the velocity byte of a note-on, both set **channel** volume 0…127 — and AdLib's volume is not a linear gain. The driver scales the operator's 6-bit *amplitude*, which is a 0.75 dB-per-step logarithmic quantity, so volume 64 is 23 dB down and not 6. Converting it as if it were linear makes every fade in the format arrive far too late and far too suddenly. The exact curve depends on the operator's own total level, so the compiler tracks which patch is on the lane and writes the resulting gain into the **volume column** — leaving the effect column free for the pitch bends, which need it far more. The engine applies an OPL instrument's volume as attenuation on the operators that reach the output, which is what the driver did, so what reaches the chip is the level the driver wrote, to the nearest of the column's 256 steps.

### 8.6 Bends are the loss

IMS uses 2.6 million pitch-bend events across the reference corpus. They are not an ornament: they are how the format writes portamento and vibrato. They are followed here with **fine pitch slides** (`E`/`F` with a `$F` high nibble), which fire once on tick 0 — so the pitch is exact at every row boundary and what is lost is the shape in between. On the usual 8-to-12-rows-a-beat grid that is a bend updated every 20 to 60 ms, which reads as portamento correctly and flattens a fast vibrato.

### 8.7 Everything else

- **Tuning is A4 at 440 Hz and the notation index is 12-TET**, which the engine reads as an exact identity — nothing is scaled at playback. The chip's own middle C is 261.719 Hz, six tenths of a cent above concert, but that is inside the F-number's rounding: the engine re-derives the F-number from the sounding frequency, and a concert-pitch note lands on the one the AdLib driver wrote.
- **A cue is a whole number of bars.** A pattern holds 64 rows and 64 is not a multiple of every bar this format produces — 12 rows a beat in 4/4 is 48, which would leave every cue straddling a bar line. A cue therefore plays the largest power-of-two count of bars that fits in a pattern, said with the `LEN` instruction (and `halt at x` on the last cue, which is one instruction rather than two sharing a cue's two words). Only a bar longer than a pattern falls back to the full 64.
- **Mixing volume is 90**, which puts one converted voice at exactly the 0.249 of full scale a single full operator reached on the chip's 16-bit DAC. Matching the headroom is what keeps a song's dynamics where they were. A drum reaches twice that (§8.3).
- **Titles are 2-byte Johab Korean** and are decoded and written as the project name, through the `\uHHHH` escape convention names ride. The title is the only attribution these files carry and it usually holds the artist as well, so it is kept whole.
- **A patch change while a note sounds takes effect at once**, as on the chip, where the driver rewrites the keyed channel's registers and the release then runs at the new patch's rates. The compiler writes an instrument byte with no note over the ringing note, which swaps the patch into the sounding channel, and restates the volume, whose curve depends on the new patch.
- **An unresolved patch name is a silent slot with the name preserved**, never a failed conversion. Resolution is most-specific-first and case-INSENSITIVE: exact matching resolves 29 % of the corpus's references and case-folded matching 99.95 %.

## 9. The Korean OPL3 sequencer — `.sop`

`.sop` is the song format of **Note 1.0 Beta 2**, a Korean OPL3 sequencer by 이호범 (© 1995, 1997), found in the same BBS collections as the `.ims` files of §8 and sharing nothing with them but the chip family. Its magic, `sopepos`, is the author's HiTEL user ID. The structure below is `SOP_FORMAT.en.md` in the [iyagimusic-js](https://github.com/curioustorvald/IyagiMusic.js) repository, checked there against the corpus and corrected against a disassembly of `NOTE.EXE` itself.

**Note's own player is the reference.** It wrote every file, and its authors listened through it, so where the format leaves playback open the compiler does what Note does — SOP_FORMAT §8, with the one exception in §8.1 there: bit 7 of the channel mode is the editor's disable switch, and two files were saved with solo on, so it is ignored.

Three things make it easier to convert than its `.ims` sibling:

- it **carries** its instruments rather than naming them, so there is no bank file and no patch can go missing
- its tick grid is the composer's own, so there is nothing to recover
- a note carries its own **length**, so there is no note-off to pair up

and one thing makes it harder: it is a **YMF262** format. Twenty tracks, stereo panning, eight wave shapes, and instruments that may be four operators rather than two. Taud has room for all of it, so — unlike playing the same file on an OPL2, where 298 of the 336 reference files ask for more melodic voices than the chip has — nothing here is a reduction.

Everything in §8.2 (an OPL patch is an OPL instrument), §8.3 and §8.4 (the rhythm drums) and §8.5 (volume is logarithmic) applies unchanged: the two formats share one instrument writer. One flag differs: Note keeps every F-number between 343 and 685, an octave block lower than the AdLib driver picks for the same note, and key scale rate and level read the block — so every SOP instrument sets the OPL instrument's **low F-number range** switch, and is as bright and as quick as Note made it. What follows is the rest of what differs.

### 9.1 One file tick is one row, and one track is one lane

An `.ims` is a ROL score rescaled onto a 240-tick MIDI grid and has to have the composer's row grid recovered from the greatest common divisor of its delta times. A SOP was written on a tracker's own grid and says so: header `tickBeat` — 4, 6, 8, 12 or 16 — already **is** its rows a beat, and a 4/4 bar of the commonest value is 32 rows, half a pattern. Taking the GCD as well would be wrong twice over: it is 1 in 335 of the 336 reference files, so it buys nothing, and in the one file where it is not it would flatten a twelve-rows-a-beat grid to four and leave nowhere to write between the notes.

Tracks map the same way. The format has twenty of them because a YMF262 in rhythm mode offers fifteen melodic voices plus five percussion ones, and Taud has thirty-two lanes — so track is lane, one to one, with nothing allocated, shared or stolen, which is also how Note plays it. A track Note does not sound is not written: a **mode-0** track is the silent upper half of a four-operator pair, whose events are kept from before the pair was joined, and without rhythm mode tracks 9 and 10 are no channel at all. Trailing tracks with nothing to play are left out.

Speed and BPM are solved as in §8.1, for the same reasons: the BPM is the song's own wherever the row allows (a SOP's tempo is what Note's timer makes of it, 120.04 for 120, and lands on 120). 37 of the 40 reference SOPs keep their declared tempo.

### 9.2 A four-operator instrument stays four operators

A type-0 instrument is two operator pairs, and on a YMF262 two channels are joined to play all four as one voice. It becomes a four-operator OPL instrument. The two halves each keep their own `CNT` bit, as the instrument's two channels' connections, which pick among the chip's four published connections (the YMF262 data sheet, catalogue 4MF262A6, p. 13):

```
  0,0   1 → 2 → 3 → 4          0,1   1 → 2, and 3 → 4
  1,0   1, and 2 → 3 → 4       1,1   1, and 2 → 3, and 4
```

Feedback belongs to operator 1 alone, because operator 3 is fed by the chain rather than by itself; the slave half's feedback has nowhere to act and the chip ignores it too.

61 of the 336 reference files carry four-operator instruments. **Only a mode-1 track plays one as four operators**, because Note joins a pair when the channel-mode table says so and never because of the instrument: a type-0 instrument on any other track plays its first pair alone, as it does in Note (30 tracks in 7 files). The reverse — a two-operator instrument on a mode-1 track — leaves the pair joined in Note, with operators 3 and 4 still holding the previous instrument; an instrument cannot carry another's operators over, so it plays as two operators. That is 1163 notes, 1140 of them in `4OPDANCE.SOP`.

### 9.3 Panning moves the lane

A SOP sets panning per track and it survives every note after it, which is the per-**lane** axis — so it is written as `S $80xx` and not into the panning column, whose SET is the per-note one. The format's three values are 0 = right, 1 = middle, 2 = left, and the chip's stereo switches really are hard, so `$FF`, `$80` and `$00` are the honest reading of them.

They are not equal in power, though. A centred channel is at full level on **both** outputs and a hard-panned one on one, so the centre carries twice the power; Taud's pan law spends equal energy at every position. A hard-panned lane therefore gives the 3 dB back through its volume column.

Any other value Note writes into the chip's 0xC0 register as it stands, which clears both stereo switches and silences the channel until the next valid pan. Five events in the corpus do it; in `V_1.SOP` it is the whole of track 19. The compiler silences the lane through the **volume column** — every volume it writes is 0 until a valid pan comes — so the effect column is not spent on it. What such a value also does to the channel's feedback bits, until its next instrument, the OPL instrument does not follow.

A pitch slide takes the effect column ahead of panning on a row that wants both, because a late pitch is heard and a late pan barely is. Whichever loses is retried on the next row — an empty one, if need be — since the compiler re-derives both from the state it has actually written. A tempo change outranks a pan in the same way: it needs some lane's effect column on its row, and on a row where every lane is panning — the opening row of most files — the pan moves to that lane's next free row rather than the tempo being lost.

### 9.4 Pitch, length, tempo and global volume

**Pitch** is an unsigned byte about a centre of 100, one semitone either way, and it is followed with fine pitch slides exactly as §8.6 describes. The pitches themselves are Note's, not the AdLib driver's: Note shifts the value right by two and reads a table of 25 rows a semitone, so a bend moves in 1/25 of a semitone, and its semitones are a shade wider than equal temperament. That table is the Ad Lib driver's integer recipe run at 25 steps, and it reproduces every entry of the one inside `NOTE.EXE`; middle C is anchored at concert C4 as in §8.7, and every other note keeps its distance from it on Note's table. Notes above SOP pitch 107 sound as 107, as they do in Note. In rhythm mode only the bass drum follows pitch events.

**A note's length is its own**, so a key-off is written where the length runs out. **A note that starts while the track's previous one still sounds is a slur**: Note moves the pitch and does not strike again, and the manual draws it as a feature. It is written as a fine slide on the sounding note, which lands on tick 0 as Note's does — or, for a leap of an octave or more, as the note with `G $FFFF`, which reaches it on the next tick without re-triggering. An overlapping drum hit makes no sound at all. A note that starts exactly where the last one ends is struck. 133 575 note pairs in 284 of 347 files overlap. The release itself is still the instrument's Volume Fadeout (§8.2), not anything in the pattern.

**The control track is a disjoint code space** carrying tempo and global volume. Tempo is playhead-scope, so it goes on whichever lane has its effect column free that row; it is a BPM outright, not the multiplier an `.ims` tempo event is. **Global volume** is how a SOP fades a whole song at once, and Note applies it the way it applies a track's volume: it scales every channel's 0…127 volume, which the driver then turns into total level. So it is no linear gain either, and it is not written as one — each lane's volume column carries `volume × global ÷ 127` on the curve of §8.5, and the header's global volume stays at full.

The two code spaces are disjoint in the format but not in Note's reader, which reads every code 1…8 on every track. One file outside the corpus, `MUSIC1.SOP`, has a tempo of 161 on track 0 under the control track's 157 — a reader that keeps the spaces apart refuses the whole file, and HTS plays nothing. The compiler reads it as Note does and plays it as Note's player does (SOP_FORMAT §4.3): a tempo on a sequenced track is ignored, so `MUSIC1.SOP` plays at 157, and a global volume there is honoured like the control track's, the one at tick 0 joining the song header. A code outside 1…8 is still refused, because Note would read no value for it and the walk would lose its alignment.

A tempo already in force at tick 0 goes into the **song header** rather than into a cell — 325 of the 336 files set a tempo or a global volume at tick 0. Writing it as a cell as well would only fight the twenty panning commands the tracks themselves put on row 0. `basicTempo` is not the tempo: Note writes 120 into it and never reads it, and a song with no tempo at tick 0 starts at 120.

Every tempo is the one **Note's timer** actually ran: 4 × bpm interrupts a second, one tick every 240 ÷ `tickBeat` of them, with the divisor rounded down — so 120 is 120.04 — and a rate under 19 Hz left at the timer's 18.2 Hz default, so tempos 2…4 play at about 4.55 (`4OPDANCE.SOP` asks for them).

### 9.5 Everything else

- **The credits are real attribution and are kept.** §6 of the format: an instrument record of type 12 is an empty slot of the editor's 128-slot instrument box, and the scene typed the song's scrolling credits into them, 19 columns a line. They are the composer's own — unlike an `.iss` lyric file's four name fields, which hold tool defaults far more often than people — so they become the project message (`PMsg`), whole. (A deleted instrument also becomes type 12 with its name kept, so the odd line is an instrument's name rather than a credit.)
- **Instrument indices count comments too.** The index an event 6 carries is into the whole table, credits included; that reading reproduces the format's own rhythm-slot diagonal exactly (62 508 bass-drum selections on track 6, 90 036 hi-hat ones on track 10) where indexing the playable records alone does not.
- **A bad instrument index changes nothing, never a failure.** 324 selections across 7 files name an instrument past the end of the table — one asks for index 119 out of 20 — and rather more land on a credits line. In Note either one loads nothing, so the instrument already on the track keeps playing, and that is what the compiler does.
- **A track that never selects an instrument gets slot 0**, Note's default. `ST-BGM.SOP` needs it: 4878 notes and not a single instrument-select event. Slot 0 holds an instrument in every file that relies on it; where it did not, the first instrument that yields a patch would stand in.
- **A track starts at volume 96**, Note's default, not the driver's 127 — 12 dB down. 254 tracks in 46 files play notes before their first volume event.
- **The hi-hat's and tom's feedback nibble is kept, and not heard.** Note writes byte 5's low four bits to those two drums' channels (they are the modulator slots), and ignores it on the snare and cymbal. In rhythm mode the chip itself gives the operators of channels 7 and 8 no modulation input at all, feedback included, so it does nothing on the hardware either.
- **Wave selects run 0…7**, not 0…3: the YMF262's four extra shapes, which the engine plays — they are the same quarter sine read differently.
- **Mixing volume is 54, not §8.7's 90.** That number puts one converted voice at exactly the level one chip voice had, which is right for an `.ims`'s eleven — a SOP has twenty, each exactly as loud, and at 90 a conversion runs a median 7.1 dB hot and clips. The player solved the same problem by measurement and backs a YMF262 off to 0.42 of full scale against a YM3812's 0.7; carrying that ratio across gives 90 × 0.42 ÷ 0.7. Measured over twenty seconds each of twelve reference files against the library's own YMF262 rendering: at 90, seven of the twelve clip and the worst loses 1.45 % of its samples to the clamp; at 54 the worst is 0.005 %. Since the instruments became OPL instruments the conversion follows the library's rendering closely enough to say so in one number: 54 is the library at a gain of 0.6, within a few tenths of a decibel, over fourteen corpus files.
- **Tuning and the whole-bars cue** are §8.7's, unchanged.
- **The "special event"** (§4.2 code 1) is passed over. It is a sync marker the manual says is for driving other programs from the music, and Note's own player ignores it. Seven occurrences in the whole corpus.

### 9.6 Version 0.2 — four tracks of recorded samples

Four `.sop` files say version **0.2**: the music of the game *개미맨*, kept in its `MUSIC.DAT` and played by the game's own sound system — written by Note's author, but not Note (SOP_FORMAT §10). The format is version 0.1 with four more tracks: `nTracks` is 24, tracks 20…23 have channel mode 3 and play on the game's sample mixer, and the instrument table gains **type 11**, a PCM record carrying its own signed 8-bit samples inline. In a version-0.1 file type 11 is still refused: its record length is in the record, so a guess would misread every record after it.

The game's player is the reference for these four files, as Note's is for the rest, and the compiler follows it the way the library does (SOP_FORMAT §10.6, §10.7):

- **A WAV track is a lane, and a sample an ordinary instrument**: one-shot, no envelope, New Note Action cut, sharing the slot numbering with the OPL instruments. The signed bytes become Taud's unsigned ones by the same XOR the game applies for its Sound Blaster.
- **Note 24 plays the recording as it was made.** The instrument stores the file's rate and is detuned up three octaves, so note 24 — C1 on the grid — sounds at the recorded rate and every note keeps its own name. Pitch is equal temperament, as the library plays it; the game reads a hand-rounded period table within a fraction of a percent of it. Pitch events bend in twelfths of a semitone and stop at a semitone either way.
- **A note's length is how long its sample plays**: where the note ends the lane gets a note cut, not a key-off, because the game's note-off stops the voice and a sample has no release to play. A note that starts while the last one sounds slurs, as on the FM tracks.
- **Selecting a slot that holds no sample silences the track** until a sample is selected again — the opposite of an FM track, where a bad selection changes nothing. Every known WAV track selects FM slot 0 at tick 0.
- **Volume is linear**: `(v >> 1) + 1` of 64, onto the column's 0…255, so 0 is quiet rather than silent. A full-scale sample is as loud as one full-level operator, which is the library's choice; on `op.sop` the converted samples alone come within 0.4 dB (RMS) of the library's rendering of the same, and every hit lands within 10 ms of it. The balance between the two is left where it is: on `op.sop` the FM runs 5.8 dB hot against the samples, so there they sit that much lower against it than the library plays them.
- **Panning is about 64.** On an FM track the game turns it into Note's three switches — below 64 is right, 64 the middle, above 64 left — and read the version-0.1 way every one of those 64s is an invalid value that silences its lane, which is how these files came out before the compiler knew the version. On a WAV track it is a gradual balance, the other way round, and goes to `S $80xx` doubled.
- **Tempo is the game's clock**, not Note's: it counts the timer to the tick, so a tempo plays as written on average — 110 is 110.001 — and never faster than the game's 35 Hz interrupt.

## 10. Verifying a conversion

Some practical checks, roughly in order of how much they catch per minute spent:

- **Play it against the reference engine, not only your own.** Bit-exact agreement between engines is the format's conformance bar, and a compiler bug often shows up as an engine disagreement first.
- **Check the first and last bars.** Cue HALT placement, partial final bars and loop seams all fail at the ends, where a quick listen through the middle will not notice.
- **Check a mid-song tempo or time-signature change.** Grid choice, cue breaking and `T` emission all meet there.
- **Check a note that starts bent, and a note that bends across a bar line** (MIDI), or **a slide that crosses a pattern boundary** (modules). Effect memory and recall resolution show up here.
- **Check an instrument with a keyboard split.** If Ixmp went missing — a stray `--no-project-data`, or a reader that ignores Project Data — every split instrument collapses to one sample, and it is obvious once you know to listen for it.
- **Check the loudest passage.** Pool overflow resampling, mixing-volume headroom and clipping all surface at peak polyphony.
