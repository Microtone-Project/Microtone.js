# Taud Tracker Effect Command Reference

Taud is a tracker-style music format derived from ScreamTracker 3's pattern command set, extended to 16-bit effect arguments and a 65536-tone equal-temperament pitch grid. This document defines every effect command a Taud engine **MUST** implement. Each command entry has three parts: a plain explanation for composers, compatibility notes for converting patterns from ScreamTracker 3 (ST3), ImpulseTracker (IT), FastTracker 2 (FT2) or ProTracker (PT), and implementation details for engine writers. The program that turns such a pattern into Taud is called a **compiler** here ([Conversion Notes](TAUD_CONVERSION_NOTES.md#why-a-compiler)).

## Conformance language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY**, and **OPTIONAL** in this document are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals and bold. Lowercase uses of these words carry their ordinary English meaning and impose no normative requirement.

In short:

- **MUST** / **MUST NOT** / **REQUIRED** / **SHALL** / **SHALL NOT** — absolute requirements / prohibitions. A conforming implementation **SHALL** observe every such rule; an implementation that violates one is non-conforming.
- **SHOULD** / **SHOULD NOT** / **RECOMMENDED** / **NOT RECOMMENDED** — strong guidance. An implementation **MAY** deviate in particular circumstances, but the full implications **MUST** be understood and weighed before doing so.
- **MAY** / **OPTIONAL** — truly optional. Implementations that include the feature and implementations that omit it are equally conforming, and each **MUST** be prepared to interoperate with the other (with reduced functionality where the optional feature is the means of interoperation).

The "Plain" paragraph of each effect description is non-normative tutorial text; the **Compatibility** and **Implementation** paragraphs carry the normative requirements, expressed through the keywords above.

All hexadecimal numbers are prepended with a `$` (dollar sign).

## 0. Tracker terminologies

This manual extensively uses "tracker lingo" that may not sound intuitive to the modern DAW users. This section covers some of the tracker lingo to get the concepts better understood for those who have never used trackers.

* **Pattern.** A rectangular block of rows × lanes, conceptually similar to a MIDI clip in a DAW but on a strict grid: at most one note event per row per lane. Patterns have a fixed row count (typically 64), and the entire song is assembled by sequencing patterns rather than by placing clips on a continuous timeline.

* **Cue list** (also called *order list* in other trackers). The song-level playlist of pattern indices that defines playback order. The same pattern can appear in many cue slots — editing the pattern updates every occurrence. There is no continuous timeline; the song's runtime is whatever the cue list yields, navigated by effects B (jump) and C (break). Some trackers use one cue slot that spans the entire lanes; Taud uses per-lane cues.

* **Lane.** A vertical column within every pattern, fixed in count for the whole song (closer in spirit to a mixer channel than a DAW track); other trackers call it a *channel* or a *voice*. Each lane plays at most one note at a time; chords need multiple lanes. Lanes persist their state — volume, pan, vibrato phase, filter — across pattern boundaries.

* **Row.** One horizontal slot within a pattern, at most one note event per lane. A row's duration is `speed × tick_duration` — see Speed and Tempo below.

* **Ticks.** A row spans several ticks dictated by a "tick rate". All note effects happen on those ticks while playing. Some effects (notably sliding effects, excluding fine slides) require more than one tick for operation, and **MUST NOT** be applied when the tick rate is set to 1.

* **Speed vs. Tempo.** Two independent timing knobs. **Speed** (effect A) is the number of ticks per row; **tempo** (effect T) sets the duration of one tick, conventionally expressed as BPM. To slow the song globally without changing how often per-tick effects update, lower the tempo. To give per-tick effects more iterations per row (denser vibrato, longer slides per row), raise the speed. The default is speed 6, tempo $64 → 125 BPM → 50 Hz tick rate → 120 ms per row.

* **Effect column.** Each cell can carry two effect commands (each an opcode + 16-bit argument, the second applied after the first) that fire on its row. Unlike a DAW automation lane, effects are inline with the notes — there is no continuous curve, only discrete per-row events that compose with the engine's tick loop.

* **Volume column / panning column.** Two extra mini-lanes per cell, each carrying its own selector (set / slide-up / slide-down / fine-slide) and value — a whole byte of volume, a direction for panning. They run alongside the main effect column, so a single cell can carry both a main effect *and* a volume-column slide.

* **Effect memory / recall.** Most effects remember their last non-zero argument; re-issuing the same effect with `$0000` recalls and re-applies it. This is how trackers express "continue that slide" without re-typing the rate every row. Each effect has either a private memory slot or shares one with a small cohort of related effects (see §6).

* **Fine slides** are basically "relatively set something" operations. They apply delta on the first tick of the row only.

* **Instruments vs. samples.** Notes don't reference a sample directly — they reference an **instrument**, which wraps a sample with envelopes (volume / pan / pitch), a default note volume, an NNA (New Note Action; see below), and a fadeout setting. The same sample can be wrapped by several instruments with different envelopes, much like a sampler patch in a DAW.

* **Sample loops.** Held notes don't work the way a DAW sustain pedal does. The sample itself contains a loop region (loop_start..loop_end) that the playhead replays endlessly until the note is released or cut — "sustain" comes from the sample data, not from a held key.

* **Key-off, note cut, note fade.** Three distinct ways a note ends. **Note cut** (`^^^` or `S $Cx`) silences instantly. **Key-off** (`===` or an NNA = Key-off) releases the sustain loop and lets the volume envelope's release segment play out, then fades. **Note fade** keeps the sustain loop running but begins the fadeout decay — for soft tail-offs that still sound sustained.

* **NNA — New Note Action.** What happens to a still-playing note when a fresh note arrives on the same lane. There are five: Cut (drop the old voice), Continue (let it ring through), Key-off (release it), Note Fade (begin fadeout), and Release (release it the way a MIDI key release does, starting the envelope's release stage at once). The displaced voice becomes a background *ghost* voice — still audible but no longer addressable from the pattern. This is the tracker's substitute for polyphony across DAW MIDI clips. The five are exclusive: Release is an action in its own right, not a modifier on the other four.

* **Portamento.** Automatic pitch glide toward a target note (effect G). A row carrying both a note *and* a G does **not** re-trigger the sample; instead the note becomes the target and the already-sounding sample slides into it. Distinct from generic pitch slides (E/F), which move pitch by a fixed amount per tick with no target.

* **Vibrato / tremolo / panbrello.** Per-lane LFOs applied to pitch (H, U), volume (R), and panning (Y) respectively. Each has independent speed, depth, and waveform. These are not DAW automation envelopes — they're cyclic modulators, more like a synth's LFO knob.

* **Arpeggio.** A chip tune staple: rapidly cycle one lane between three pitches across consecutive ticks to fake a chord on a single voice (effect J). At the default 50 Hz tick rate the cycle is fast enough to perceive as a chord rather than three separate notes.

* **Sample offset.** Start sample playback partway into the sample data rather than at byte 0 (effect O). Common uses: trigger a long sample mid-attack to skip a slow onset, or pick a different drum hit from a multi-sample bank.

* **Pattern jump / break / loop.** Three flow-control tools without a direct DAW analog. **B** jumps to a cue index; **C** breaks out of the current pattern into a specific row of the *next* one in the cue list; **`S $Bx`** sets a per-lane loop point and repeats the bracketed range a fixed number of times. They operate on the cue list, not on a timeline. This pattern-wise flow control (including delays. see below) applies to the entire lanes; there will be no divergence where one lane loops but other lanes don't.

* **Pattern delay / fine pattern delay.** **`S $Ex`** repeats the current row N additional times (notes don't re-trigger across repetitions, but tick-0 events do); **`S $6x`** extends the current row by N additional ticks without repeating it. Together they let composers stretch row timing locally without touching global speed or tempo.

* **Volume fadeout.** A linear per-tick volume decay applied after key-off (or NNA Note-Fade). For sustained instruments whose volume envelope holds non-zero forever, the fadeout is the *only* mechanism that eventually retires the voice — without a stored fadeout, key-off lets such voices ring indefinitely.

* **Metainstrument, and its two kinds.** An instrument slot that names *other instruments* instead of holding a sample of its own. **Metainstrument** is the family; a record's type nibble says which kind it is, and there are two: a **Layered** metainstrument (type 0) sounds every entry that the trigger falls inside, in parallel, one voice each; an **FM Rack** (type 4) reads the same entries as FM **operators** and an algorithm packed after them wires those into each other, so the whole rack is **one voice**. Both are one note on one lane, which is why the rules below that begin *"Metainstruments."* apply to either kind: where they say *layer children*, they mean the child voices a meta spawns — a stack's further layers, a rack's further operators. Where a rule is one kind's alone it says so. See [File Format §7.4](TAUD_FILE_FORMAT.md#7-4-metainstrument-records) and [Engine Spec §5.5](TAUD_ENGINE_SPEC.md#5-5-metainstruments).

## 1. Sound device

- **Bit depth:** 8-bit unsigned throughout, including the final mixdown. Conforming implementations **MUST** deliver 8-bit unsigned samples at the output stage.
- **Sample rate:** 32000 Hz, the TSVM Audio Adapter's rate and the reference rate every sample count in this document is quoted against. A host **MAY** instead run the engine at its own output rate — the browser implementation renders 48 kHz — provided everything rate-derived is recomputed from it and the music lands on the same rows at the same times; see the Engine Spec §1.3 for the exhaustive list.
- **Output channels:** strictly stereo; the mix bus **MUST** always produce a two-channel frame, even for mono-source samples.

Internal accumulators **MAY** widen to 16 or 32 bits during mixing and effect computation, but stored samples and final output **MUST** be 8-bit.

## 2. Pitch system — 65536-TET

One octave spans **65536 pitch steps** (`$10000` exactly), and `$50000` is C4. A 12-TET semitone therefore equals **65536 ÷ 12 ≈ 5461.33 steps**, which is not an integer; this irrationality is a deliberate consequence of choosing a microtonal native grid.

A pattern cell writes a pitch as its **note word** — the top sixteen bits, the pitch ÷ 16: `$5000` is C4 and `$1000` an octave — and its fine nibble the four bits below it (a legacy-format cell, File Format §5.2, has the word alone). Every argument in this document that moves a pitch counts in **note-word units**, sixteen steps each, so the arguments keep their sixteen bits and still reach every interval a song needs. Implementations **MUST** keep a lane's pitch to the step — the low four bits are part of the note — and **MUST** convert it to playback rate using

```
playback_rate = reference_rate × 2 ^ (pitch_steps / 65536)
```

The pseudocode below writes a lane's pitch as `pitch`, in note-word units with its low bits as a fraction (C4 = `$5000`), as the arguments are.

Commonly used intervals, in steps and in the note-word units an argument takes; the hex is rounded to the nearest integer.

| Interval | Steps (exact) | Note-word units (exact) | Argument (rounded) |
|---|---|---|---|
| Octave | 65536 | 4096 | $1000 |
| Perfect fifth (7 ST) | 38229.33 | 2389.33 | $0955 |
| Tritone (6 ST) | 32768 | 2048 | $0800 |
| Major third (4 ST) | 21845.33 | 1365.33 | $0555 |
| Minor third (3 ST) | 16384 | 1024 | $0400 |
| 1 semitone | 5461.33 | 341.33 | $0155 |
| 1/8 semitone (1 finetune) | 682.67 | 42.67 | $002B |
| 1/16 semitone | 341.33 | 21.33 | $0015 |
| 1/64 semitone | 85.33 | 5.33 | $0005 |
| 1 cent (1/100 semitone) | 54.61 | 3.41 | $0003 |

## 3. Volume system

Per-note and per-lane volume runs from **$00 (silent) to $FF (full)** — `VOL_MAX` below. Global volume (effect V) runs 0..$FF as well; it lets the mix bus scale the summed lane output without disturbing individual note volumes. Conforming engines **MUST** implement the per-frame mix chain per lane as

```
mix = sample × note_vol × channel_vol × global_vol >> normalisation_shift
```

with saturation applied before the 8-bit stereo output. Internal accumulators **MAY** widen during this computation (see §1), but the saturating clip to the 8-bit range **MUST** be performed at the boundary.

`note_vol` and `channel_vol` are **two independent multiplicative axes** mirroring IT's `chan->volume` and `chan->global_volume`:

- **`note_vol`** is the per-note axis. It is reset on every note re-trigger to the instrument's Default Note Volume (instrument-record byte 196). It is the target of the volume column (selectors 0 / 1 / 2 / 3), the D / K / L volume slides, and the Q retrigger volume modifier. It survives across rows until the next re-trigger.
- **`channel_vol`** is the per-lane axis. It is **not** reset by note re-triggers — once set, it persists through any number of fresh notes on that lane. It is the target of M (set) and N (slide) only.

The engine carries a third per-tick value, `row_vol`, which is the mixer-facing volume for the current tick. At every row boundary `row_vol` rebases to `note_vol`; per-tick modulators (tremolo R, tremor I) write `row_vol` only, so their effect dies cleanly at row end. Per-note slides (D, K, L, vol-col) write **both** `note_vol` and `row_vol` so the per-note baseline carries forward.

The volume column and `M` write a whole level in those units. The effect column's volume slides keep their nibble-sized arguments — `D`, `K`, `L`, `N`, the `Q` retrigger modifiers and the `R` tremolo — and the engine multiplies each step they take by **`VOL_STEP` = 4**, so `D $0100` lowers the volume by 4 of 255 a tick, the pace a tracker's 1 of 64 had.

**The legacy format.** A song in the legacy format ([File Format §5.2](TAUD_FILE_FORMAT.md#5-2-legacy-format-the-8-byte-cell)) has six-bit volumes: there `VOL_MAX` is `$3F` and `VOL_STEP` is 1, so every command below moves by its argument as written and clips at `$3F`.

Because the two axes are independent, an `M $FF00` (set lane volume to full) issued after a `0.$08` (vol-col SET = 8) leaves the per-note volume untouched at 8 — the lane keeps playing quietly. Conversely, an `N` slide can fade out a lane's overall level while a vol-col SET on a fresh trigger sets the per-note baseline at full.

## 4. Panning system

Panning has **the same two axes as volume, in the same places**, and a conforming engine **MUST** keep them as two registers:

- **`note_pan`** is the per-note axis: where the NOTE sits. It is a **signed offset**, neutral at zero, and it is the target of everything an INSTRUMENT says about panning — its Default Pan (record byte 177, gated by the pan envelope's `p` bit) and an Ixmp patch's per-zone Default Pan ([file format §9.11](TAUD_FILE_FORMAT.md)) — together with all four selectors of the **panning column**. Pitch-Pan Separation is not on it: like the pan swing, it is the struck note's own offset, added at the mixer and gone at the next note. Like `note_vol` it survives across rows; unlike `note_vol` it is re-seeded only by a trigger that actually carries an instrument-level pan, so a panning-column SET stands until an instrument overrides it or the column speaks again.
- **`channel_pan`** is the per-lane axis: where the PART sits. It is an absolute position — a byte in a stereo song, a 9-bit angle (plus an elevation) in a surround one — and it is the target of **S $80xx, P, X, 4 and Z only**. An instrument **MUST NOT** write it, and a note re-trigger never resets it.

The mixer adds them, then the pan law applies to the sum:

```
position = channel_pan + note_pan + (pan_env − $80) + random_pan_swing + pitch_pan_offset
```

clamped to `$00..$FF` in a stereo song and wrapped round the circle in a surround one.

**Why two axes.** An instrument whose panning changes with pitch — an Ixmp bank with a per-zone pan, the usual shape of an SF2 import — is a spatial ARRANGEMENT, not a position. Putting the arrangement on the note axis means a lane pan **rotates** it as a whole (`S $8040` swings the entire zone-panned keyboard 64 units left, and each zone keeps its own place within it) instead of flattening it into one spot that the next note immediately overwrites. This is the same rule that already governs a multi-channel sample, whose channels are placed at ITU angles **relative to the source's own direction** (see "Spatial panning effects"): the arrangement is relative, the lane's direction is absolute.

**The rule is general, and it nests.** Stated once: *a pan command places a sound's CENTRE, and everything sounding within it keeps its offset from that centre.* For a single voice the centre is the voice, so a note-pan SET simply places it and a zone pan is replaced outright. For a **metainstrument** several voices sound at once, and a command cannot place them all at one point without destroying what it is placing — so the SET places the meta's centre (layer 0, as it already does for detune) and every layer keeps its distance. A conforming engine **MUST** therefore hold a layer's own default position as a distance from layer 0's rather than as an absolute place; a layer that declares none rides at zero offset. A single-layer meta and a plain instrument are the degenerate case of this and behave exactly as the paragraph above describes — and so is an **FM Rack**, however many operators it holds: a rack is one signal sitting where the lane sits, so its operators carry no position of their own ([Engine Spec §5.5.1](TAUD_ENGINE_SPEC.md)).

**And what overrides what.** Because the panning column writes the note axis, a column SET is the way to say "this note goes HERE, never mind the zone" — it replaces the instrument's seed for that note, exactly as a volume-column SET replaces the instrument's Default Note Volume. `S $80xx` cannot do that job and no longer tries to: it moves the lane, and the note keeps its offset within it.

**Bit-identity across surround models.** A song whose *summed* position stays on the front arc renders identically whichever surround model it declares. Past the arc the models genuinely differ, because their pan spaces do: a stereo song's is the segment `$00..$FF` and saturates, a surround song's is a circle and turns (the stereo monitor then folds the rear position back onto the front arc).

**Compatibility.** A file that never writes the note axis renders exactly as it did under the single-register engines, since the axis is neutral at zero and the sum degenerates to `channel_pan`. Songs converted from IT / XM / S3M are unaffected in the common case for the same reason: their instrument pans and pan-column writes both land on the note axis, and `channel_pan` stays at its `$80` default unless the song uses S $80xx or P. Where a song uses *both*, the two now COMPOSE where a single register would have had the later write clobber the earlier one.

## 5. Rows, ticks, patterns, cues

A pattern is a rectangular grid of rows and lanes; each cell holds one note event. Playback divides each row into `speed` ticks (effect A); tempo (effect T) sets the duration of one tick. At 125 BPM and speed 6, one row takes 120 ms and one tick 20 ms. Songs play patterns in a cue sequence; effects B and C navigate this sequence.

**The first tick of a row is special.** The row's events happen there — the note, the columns' SETs, the one-shot (*fine*) forms of the slides — and what moves by steps starts on the tick after it. The classic trackers agree on that much and on little else. Taud keeps **Impulse Tracker's** rule, whatever tracker a song came from:

| On the row's first tick | Effects |
|---|---|
| Rest: `speed − 1` steps a row, none at a speed of 1 | `D`, `E`, `F`, `G`, `N`, `P`, `W`, `Z`, `T $00xy`, the slides of `K` and `L`, the columns' slides |
| Act, once | every fine slide, and every SET |
| Run on, `speed` steps a row | `H`, `U`, `R`, `Y`, the vibrato of `K`, `I`, `Q` |
| Both: `speed` steps a row | a volume slide by 15, up or down: `D $F000`, `D $0F00`, and `K` and `L` alike |
| The note itself | `J` |

ProTracker and FastTracker 2 rest the oscillators, the tremor and the slide by 15 there, and ScreamTracker 3 the oscillators. A compiler scales an oscillator's speed to match ([H](#h-xxyy-vibrato-with-speed-xx-and-depth-yy)) and writes a slide by 15 in the volume column; the rest is an accepted difference.

Impulse Tracker's rule holds for how `Q` counts and for what `S $Ex00` repeats as well. There are **two deliberate exceptions**. `Q` starts a sample again that has already run out, where Impulse Tracker's strikes nothing ([Q](#q-xy00-retrigger-note-every-y-ticks-with-volume-modifier-x)). And every struck note starts the vibrato over, so that one which comes in later sets out from the note's own pitch; Impulse Tracker's starts over only at a note with a vibrato beside it.

## 6. Default parameters at song start

| Parameter | Value |
|---|---|
| Speed | $06 (6 ticks/row) |
| Tempo byte | $64 (125 BPM; see effect T for the $19 offset) |
| Global volume | $80 (mid-scale) |
| Lane volume | `VOL_MAX` (full) |
| Note volume | `VOL_MAX` (full; reseeded from instrument's Default Note Volume on every re-trigger) |
| Lane pan (all lanes) | $80 (centre) |
| Note pan | $00 offset (neutral; reseeded from the instrument's Default Pan or its Ixmp zone's on a re-trigger that carries one) |
| cue index | $0000 |
| Controllers (modulation, breath, aftertouch, foot pedal, sustain pedal) | Not set: each rests where the instrument says, at 0 for nearly all |

## 7. Effect memory groups

Most effects recall their last non-zero argument when re-issued with $0000. Unlike ST3, which shares one memory slot across most effects, Taud groups memories into four cohorts plus private slots:

- **E and F share one slot** (pitch slide down and up). Issuing E $0000 recalls the last E-or-F argument and re-applies it as a down-slide; F $0000 does the same as an up-slide.
- **G has its own slot** (tone portamento).
- **H and U share one slot** (vibrato speed and depth are jointly recalled; the last-written values persist across both commands).
- **R has its own slot** (tremolo).

Every other memory-carrying effect (D, I, J, K, L, N, O, P, Q, and others) has a private slot.

**Effects without recall (literal zero).** A few effects do *not* recall on $0000 — the argument **MUST** be taken at face value. **M** (set lane volume), **V** (set global volume), and the volume- / panning-column SET selectors all behave this way: writing `M $0000` or `V $0000` is a literal "set to silence", not a memory recall. Compilers lifting from source trackers that *do* share memory (notably ST3, where the `$00` argument may cohabit with D/E/F/etc.'s shared slot) **MUST** eagerly resolve the recall to an explicit value before emitting, since the Taud engine takes M / V arguments verbatim.

## 8. Opcode and argument format

Opcodes are single base-36 digits (0-9, then A-Z); arguments are 16-bit hexadecimal values prefixed with `$`. A cell is notated `OPCODE $HHLL` where HH is the high byte and LL is the low byte. Where an effect partitions its argument into sub-fields (for instance, H's speed and depth), the split is spelled out in the command description.

The base-36 space (`$00`…`$23`) is fully assigned. An effect introduced after it filled lives in a second, ASCII-symbol space instead: on-disk opcode bytes `$A0`…`$FE` decode as `opcode − $80`, the effect's own ASCII character — the controller commands `!`, `#`, `$`, `%`, `@` and `^` are `$A1`, `$A3`, `$A4`, `$A5`, `$C0` and `$DE`; the envelope position `/` is `$AF`; `:` is `$3A`, so its on-disk opcode is `$BA`; and the lower-case letters `a`…`z` (`$E1`…`$FA`) are the [articulations](#a-xxxx-z-xxxx-play-the-note-through-articulation-a-z) a project makes for itself. An editor renders such an opcode as that character, exactly as it renders a base-36 opcode as its digit or letter; nothing else about the format changes.

# The effects

## A $xx00 — Set tick speed to $xx

**Plain.** Sets how many ticks each row contains. Lower values make rows shorter and per-tick effects (slides, vibrato) develop faster; higher values stretch the row and give effects more iterations.

**Compatibility.** ST3 `Axx` maps one-to-one: Taud `A $xx00`. ST3 `A00` is a no-op; Taud `A $0000` is likewise ignored. ProTracker `Fxx` with `xx < $20` maps to Taud `A $xx00`; `Fxx` with `xx ≥ $20` maps to T instead (see T).

**Implementation.** If the high byte is non-zero, the engine **MUST** write it to `ticks_per_row`; the low byte is reserved and **MUST** be zero. The change takes effect from the row on which the A command appears. There is no memory for A.

## B $xxyy — Jump to cue $xxyy

**Plain.** Finishes the current row, then continues playback at row 0 of the pattern at cue position $xxyy. Use this to create song-level jumps, loops, or branching structures.

**Compatibility.** ST3 `Bxx` jumps to an 8-bit cue and maps to Taud `B $00xx`. The extended 16-bit range means Taud songs **MAY** have up to $10000 cue entries.

**Implementation.** On the last tick of the current row, the engine **MUST** set the next cue index to the argument and the next row to 0. If the argument exceeds the song length, the engine **MUST** wrap to the song's defined restart position (cue $0000 by default). Jumps **SHOULD** be detected by a visited `(cue, row)` set so that pathological loops do not prevent song-length computation, though they **MUST NOT** interrupt actual playback. There is no memory for B.

**Simultaneous B and C on the same row.** If a B command appears in the same row as a C command (on any lane), both **MUST** fire: B chooses the cue, C chooses the row within that cue. If the two commands appear on different lanes, lane priority is **ascending lane index** — the lowest-numbered lane carrying either effect wins its parameter. If both appear on the same lane row (only possible if one is a volume-column equivalent), the effect column **MUST** take precedence.

## C $xxyy — Break pattern to row $xxyy

**Plain.** Finishes the current row, then skips ahead to row $xxyy of the **next** pattern in the cue sequence.

**Compatibility.** ST3 stores `Cxx` as **BCD** (so on-disk `$10` means decimal row 10); Taud stores the argument as plain binary. When converting from ST3, a compiler **MUST** decode with `row = (byte >> 4) × 10 + (byte & $0F)`. Valid ST3 source bytes are those representing decimal 0..63; out-of-range BCD bytes **SHOULD** clamp to row 0 on import. When exporting back to ST3, an exporter **MUST** encode with `byte = ((row / 10) << 4) | (row % 10)`, clamped at row 63.

**Implementation.** On the last tick of the current row, the engine **MUST** advance the cue index by 1 (or honour a co-occurring B), then set the next row to the argument. If the argument exceeds the destination pattern's row count, the engine **MUST** start the destination pattern at row 0. There is no memory for C.

## D $xy00 — Volume slide (multiple forms)

D's 16-bit argument encodes four mutually exclusive modes using the top nibble and the following byte. It runs beside whatever the cell's other effect slot holds: a pitch slide (`E`, `F`) and a `D` in one cell both act. Of two `D`s, or of an `E` and an `F`, the coarse slide in the second slot is the one that runs. **All forms operate on `note_vol`** (the per-note axis described in §3, analog of IT `chan->volume`) and clip to `$00..VOL_MAX` after each step; each step is the argument's nibble × `VOL_STEP` (§3). The slid value persists into following rows until the next re-trigger; `channel_vol` is **not** touched by D — for the per-lane axis, use N.

### D $0y00 — Volume slide down by $y per non-first tick

**Plain.** Each tick after tick 0, `note_vol` decreases by $y × `VOL_STEP`. **A slide by $F decreases on tick 0 as well**, as in ST3 and IT. A D $0400 at speed 8 reduces volume by $70 over the row ($1C in a legacy song).

**Compatibility.** ST3 and IT `D0y` (volume slide down) map to Taud `D $0y00`, `D0F` included. ProTracker's and FT2's `A0F` rests on tick 0: write the volume column's slide. ST3's volumes run 0…$40, which a compiler writes as `round(v × 255 ÷ 64)` — ST3's full $40 is Taud's full $FF — while the slide's nibble is copied as it is: `VOL_STEP` keeps its pace.

**Implementation.** On ticks > 0, and on tick 0 when $y is $F, subtract the low nibble of the high byte × `VOL_STEP` from `note_vol`; clamp at $00; mirror `row_vol = note_vol`. Memory is private to D and is keyed on the full original byte (so D $0000 recalls whatever form last ran).

### D $x000 — Volume slide up by $x per non-first tick

**Plain.** Each tick after tick 0, `note_vol` increases by $x × `VOL_STEP`. Capped at `VOL_MAX`. **A slide by $F increases on tick 0 as well**, as in ST3 and IT.

**Compatibility.** ST3 and IT `Dx0` (volume slide up) map to Taud `D $x000`, `DF0` included.

**Implementation.** On ticks > 0, and on tick 0 when $x is $F, add the high nibble of the high byte × `VOL_STEP` to `note_vol`; clamp at `VOL_MAX`; mirror `row_vol = note_vol`.

### D $Fy00 — Fine volume slide down by $y on tick 0

**Plain.** Applies a one-shot `note_vol` reduction of $y × `VOL_STEP` on tick 0 only. Independent of speed. A D $FF00 behaves as a fine slide up by $F (so a request for "down by F" is reinterpreted; see below).

**Compatibility.** ST3 `DFy` maps directly. The $FF edge case is preserved: ST3 treats `DFF` as fine slide up by $F rather than fine slide down by $F, and Taud follows suit.

**Implementation.** On tick 0 only, subtract the low nibble of the high byte × `VOL_STEP` from `note_vol`; mirror `row_vol = note_vol`. If the high byte is $FF, treat as fine-slide-up by $F. ($F0 is no fine slide but the slide up by $F above.)

### D $xF00 — Fine volume slide up by $x on tick 0

**Plain.** One-shot `note_vol` increase of $x × `VOL_STEP` on tick 0 only.

**Compatibility.** ST3 `DxF` maps directly. The cap is `VOL_MAX`.

**Implementation.** On tick 0 only, add the high nibble × `VOL_STEP` to `note_vol`; clamp at `VOL_MAX`; mirror `row_vol = note_vol`.

## E $xxxx — Pitch slide down by $xxxx

**Plain.** Lowers the lane's pitch by the argument per tick. The coarse argument has **three distinct interpretations** chosen by the song-table `ff` field (effect `1`, bits 1-2):

- **Linear mode** (`ff = 0`, default): the argument is in note-word units, subtracted directly from the stored pitch. `E $0155` (`$1550` steps) ≈ one semitone per tick.
- **Amiga (cycle-based) mode** (`ff = 1`): the argument is a **raw ProTracker/ST3 period unit count** — the same byte the original tracker stored on disk, *unscaled*. The engine converts the lane's stored pitch back to an Amiga period, subtracts the argument from that period directly, then converts the result back to a pitch, rounded to the nearest step (65536 to the octave). `E $0001` therefore corresponds to PT `201` and produces the characteristic non-linear pitch drift of ProTracker-style slides (lower pitches drift more slowly in semitone terms than higher pitches).
- **Linear-frequency mode** (`ff = 2`): the argument is **Hz/tick** at A4 = 440 Hz / C4 ≈ 261.6256 Hz reference. The engine converts the stored pitch to audible frequency, subtracts the argument from that frequency, then converts the result back to a pitch, rounded to the nearest step (65536 to the octave). `E $0010` is the verbatim Monotone `210` (drop 16 Hz/tick); the slide produces a constant *frequency* delta per tick, so the perceived semitone drop is larger at low pitches and smaller at high pitches — exactly Monotone's tracker semantics.

Because Amiga period units (and Monotone Hz/tick) fit in a single byte (PT/ST3 max value $FF, MONOTONE max $3F), the coarse range never approaches the $F000 fine-slide marker, so the same argument-format selector still distinguishes coarse from fine across all three modes. **Fine slides (`E $Fxxx`) follow the same mode-selection rule as coarse**: linear mode reads the low 12 bits as note-word units, Amiga mode reads them as raw tracker period units, and linear-frequency mode reads them as Hz. A coarse slide uses the full value range; a fine slide applies only once per row.

Coarse and fine modes are distinguished by the high nibble of the argument:

- `E $0001..$EFFF` — coarse slide: subtracts the full argument from pitch each tick after tick 0. A slide of $0155 drops pitch by one semitone per tick.
- `E $F000..$FFFF` — fine slide: on tick 0 only, subtracts `arg & $0FFF` from pitch. Every effect that reads the pitch sees it moved at once, but what you hear glides there across the row, so a row of fine slides sounds as one smooth bend rather than a staircase; on the row that strikes a note, on a one-tick row and under an arpeggio or glissando it is heard at once ([Engine Spec §8.8](TAUD_ENGINE_SPEC.md#8-8-the-pitch-glide)).
- `E $0000` — recalls the last E-or-F argument and applies it as a down-slide, preserving the original form (coarse or fine).

**Compatibility.** Taud's storage depends on the song-table mode flag:

- **ST3 / PT song** (Amiga periods → Taud `ff = 1`). ST3 has no linear slides: S3M header flag bit 6 (`$40`) is "ST3.00 volume slides", not a slide mode, and every S3M slides in periods.
  - ST3 `Exx` coarse (where `xx < $E0`) / PT `2xx` → Taud `E $00xx` **verbatim**, with no `× 64/3` scaling. The engine reads the stored byte as Amiga period units and applies it in period space, recovering the original tracker's exact period-step count.
  - ST3 `EFx` fine / PT `E2x` → Taud `E $F00x` **verbatim** (raw period-unit nibble in the low 4 bits): the fine form moves by the coarse unit, once per row. The engine performs the fine slide in Amiga period space, mirroring the coarse arithmetic.
  - ST3 `EEx` extra-fine moves by a **quarter** of that unit (ST3 runs its fine and extra-fine slides through the same arithmetic as IT, below), which the whole-period argument cannot hold: compilers **SHOULD** sum the quarters per lane in play order and write `E $F00n` on the row where the sum is nearest a whole period (nothing on the others), restarting the sum at every note not tied by a portamento.
  - **The trackers' limits are not Taud's.** ProTracker's periods stop at 113 and 856, ST3's at 64 and 32767 (in its own quarters), and a slide that runs into one stays there. A compiler **SHOULD** write the slide that ends where the tracker's does.

- **Impulse Tracker song** (`linear_slides` set → `ff = 0`, clear → `ff = 1`): IT's fine and extra-fine forms differ by **four** too — the fine form moves by the coarse unit, the extra-fine by a quarter of it:
  - IT `Exx` coarse → Taud `E round($00xx × 64/3)` in linear songs (1 coarse unit = 1/16 semitone ≈ 21.33 note-word units), `E $00xx` in Amiga songs.
  - IT `EFx` fine → Taud `E $F0 round(x × 64/3)` in linear songs, `E $F00x` in Amiga songs.
  - IT `EEx` extra-fine → Taud `E $F0 round(x × 16/3)` in linear songs (1/64 semitone). In Amiga songs it is a quarter period, carried as for ST3 above.
  - In linear songs a compiler **SHOULD** carry what the rounding leaves over to the slide after it, or a long run of slides ends out of tune ([Conversion Notes §5.7](TAUD_CONVERSION_NOTES.md#5-7-effects)).

- **MONOTONE source** (Taud `ff = 2`):
  - MONOTONE `2xx` → Taud `E $00xx` **verbatim** (Hz/tick). The engine converts the stored pitch to frequency, subtracts the argument, and converts back. MONOTONE has no fine-slide form; compilers never emit `E $Fxxx` for ff=2 sources.

The mode flag therefore controls **two** decoder behaviours simultaneously: (a) which numeric scale the compiler ought to have used when emitting coarse arguments, and (b) which arithmetic the engine performs on those arguments per tick. Compilers **MUST** set bits 0-1 (`ff`) of the song-table flags byte to match the units they emit, and **MUST NOT** mix scales within one Taud song.

Because E and F share memory in Taud (narrower than ST3's broad shared memory), an ST3 song that used `E00` or `F00` to recall a D, G, or Q argument will break on import; the compiler **MUST** eagerly resolve ST3 recalls into explicit Taud arguments rather than relying on memory.

**Implementation.** Per-tick processing:

```
on row start:
    raw = arg
    if raw == 0: raw = memory_EF
    else: memory_EF = raw
    if (raw & $F000) == $F000:          # fine, applied once on tick 0
        mag = raw & $0FFF
        if   tone_mode == 1:            # Amiga: mag is raw period units; pitch down ⇒ +period
            pitch = amiga_slide_down(pitch, mag)
        elif tone_mode == 2:            # linear-freq: mag is Hz/tick; pitch down ⇒ −freq
            pitch = linear_freq_slide(pitch, −mag)
        else:                            # linear: mag is note-word units
            pitch -= mag
        mode_this_row = FINE
    else:                                # coarse
        slide_amount_this_row = raw
        mode_this_row = COARSE

on tick > 0:
    if mode_this_row == COARSE:
        if   tone_mode == 1:
            # slide_amount_this_row is a raw tracker period-unit count (no × 64/3 scaling).
            # period = AMIGA_BASE_PERIOD × 2^(−(pitch − C4) / 4096)
            # period_new = period + slide_amount_this_row     # E subtracts pitch ⇒ adds period
            # pitch = C4 + 4096 × log2(AMIGA_BASE_PERIOD / period_new)
            pitch = amiga_slide_down(pitch, slide_amount_this_row)
        elif tone_mode == 2:
            # slide_amount_this_row is Hz/tick (verbatim from MONOTONE 2xx).
            # freq = LINEAR_FREQ_C4_HZ × 2^((pitch − C4) / 4096)
            # freq_new = max(freq − slide_amount_this_row, 1)
            # pitch = C4 + 4096 × log2(freq_new / LINEAR_FREQ_C4_HZ)
            pitch = linear_freq_slide(pitch, −slide_amount_this_row)
        else:
            pitch -= slide_amount_this_row
```

Glissando control (S $1x) snaps the output pitch to the nearest semitone after every slide application; see S $1x.

## F $xxxx — Pitch slide up by $xxxx

**Plain.** Raises the lane's pitch by the argument per tick, with the same mode-selection scheme as E. Coarse, fine, memory behaviour, and Amiga / linear-freq mode handling are identical in form but inverted in direction. The same triple-interpretation rule applies to **both** coarse and fine arguments: note-word units in linear mode, raw tracker period units in Amiga mode, Hz/tick in linear-frequency mode.

**Compatibility.** Same as E. ST3 and PT songs keep periods: `Fxx` coarse → `F $00xx`, ST3 `FFx` fine / PT `E1x` → `F $F00x`, and ST3 `FEx` extra-fine is a quarter period, carried to whole ones. In linear IT songs, `Fxx` coarse and `FFx` fine convert with `round(x × 64/3)`, `FEx` extra-fine with `round(x × 16/3)`. In MONOTONE-source songs (ff=2), `1xx` → `F $00xx` verbatim (Hz/tick); MONOTONE has no fine-slide form. F and E share one memory slot in Taud. Slide-mode behaviour is controlled by the same `ff` field as E; under any non-linear mode, both coarse (per-tick) and fine (tick-0 only) F slides are applied in the corresponding mode's space.

**Implementation.** As for E, but add instead of subtract. No upper pitch cap is defined by the effect itself, but the sample-rate conversion at the mixer will saturate well before arithmetic overflow at reasonable playing ranges.

## G $xxxx — Tone portamento with speed $xxxx

**Plain.** Slides the lane's current pitch toward the note specified in the same row, at $xxxx units per tick (after tick 0), stopping when the target is reached. A row with G and a note does **not** re-trigger the sample — the note's pitch becomes the portamento target and the already-sounding sample continues at its current pitch. The G may stand in either effect slot, and so may an L.

**A bend or a new note.** The steps of a glide are heard as one smooth bend. A speed high enough to go two thirds of the way or more in the first step, with at most one more step to finish, is heard as a change of note without a new strike: each step is there at once. From `$5000` to `$6000`, `G $0800` is a quick swoop over two ticks, and `G $0C00` or more a new note.

**The glide goes on by itself.** One G is enough: the glide runs on over the rows after it until it arrives, whatever those rows hold — nothing at all, a volume slide, a vibrato, an arpeggio, a retrigger, even a key-off. `G $0000` need not be repeated on them, so their effect columns are free for other commands. A new note without a G ends the glide.

| On a row while the glide is under way | What it does |
|---|---|
| No G | The glide goes on at the speed it has |
| `G $xxxx`, no note | The speed is `$xxxx` from the row's second tick on, and stays so; the target is the same |
| `G $xxxx` with a note | The note is the new target, and `$xxxx` the speed |
| `G $0000`, no note | Nothing changes: it recalls the lane's last G speed, the one in force. It does **not** stop the glide |
| `G $0000` with a note | The note is the new target, at the speed in force |
| `Z $D000` | The glide pauses; the next G or L goes on with it |
| A note without G or L | The glide ends, and the note is struck |

For example, up from C4 to E4, slowly at first:

```
C-4 01  .....
E-4 ..  G0010    the glide sets out
... ..  D0100    still gliding, and getting quieter
... ..  G0040    four times as fast from here on
... ..  .....    still at $0040, until it reaches E-4
```

To stop a glide short of its note, give it a nearer one, or pause it where it stands with [`Z $D000`](#z-dxyz-plumbing-commands).

The unit of `$xxxx` depends on the song-table tone mode (effect `1`, bits 0-1):

- `ff = 0` (linear) and `ff = 1` (Amiga): note-word units (sixteen steps) per tick. Amiga sources **SHOULD** be converted to linear units on G, since the original PT G slide already operated semi-linearly within a small range and the shared-memory pitfall of E/F does not apply here.
- `ff = 2` (linear-frequency): Hz/tick. The engine walks the lane's *frequency* toward the target note's frequency by `±$xxxx` Hz each non-first tick. This is MONOTONE's `3xx` behaviour verbatim (MTSRC/MT_PLAY.PAS:620-630).

**Compatibility.** ST3 `Gxx` and ProTracker `3xx` move a number of **periods** a tick, and G is measured in note-word units even in Amiga mode, so the argument depends on the pitch: a period is worth `4096 ÷ ln 2 ÷ period` units, 21.33 of them at period 277 and half that an octave lower. A compiler **MUST** work it out from where the glide is — best as the speed that arrives on the tick the tracker's does — and not with one factor for all notes. The factor `round(xx × 64 ÷ 3)`, 1/16 semitone a step, is right for a source that slides in pitch (IT with linear slides). No tracker's glide goes on by itself, and Taud's does: where a source glide stops short, its last row's target **MUST** be the pitch it stops at, and a later G without a note has to name the real one again. The other way round, an exporter from Taud **MUST** write its format's command on every row the glide is still under way. MONOTONE `3xx` → Taud `G $00xx` verbatim under ff=2. G has its **own** memory slot in both ST3 and Taud, so the recall itself is no trouble.

**Implementation.**

```
on row parse:
    if row has note and G effect:
        target_pitch = pitch_for(note)
        # do NOT re-trigger sample
    if arg != 0:
        memory_G = arg
    glide_speed = memory_G          # with a note or without; stays until the next G or L

on a new note without G or L:
    target_pitch = None

on tick > 0 of EVERY row (linear / Amiga modes):
    if target_pitch set:
        delta = sign(target_pitch - pitch) × glide_speed
        pitch += delta
        if sign crossed target: pitch = target_pitch; target_pitch = None

on tick > 0 of EVERY row (linear-frequency mode):
    if target_pitch set:
        target_freq = LINEAR_FREQ_C4_HZ × 2^((target_pitch − C4) / 4096)
        cur_freq    = cached freq (or recomputed from pitch on first use)
        cur_freq   += sign(target_freq − cur_freq) × glide_speed
        if sign crossed target_freq: cur_freq = target_freq; target_pitch = None
        pitch = C4 + 4096 × log2(cur_freq / LINEAR_FREQ_C4_HZ)
```

Glissando (S $1x) snaps the output frequency to the nearest semitone ($0155 step approximation) after each advance without changing the internal pitch counter; it affects only what the mixer sees.

## H $xxyy — Vibrato with speed $xx and depth $yy

**Plain.** Modulates pitch with a low-frequency oscillator (LFO). `$xx` is the LFO speed (high byte), `$yy` is the depth (low byte). On H rows the LFO accumulator advances at `$xx` on every tick, the row's first included, through a 1088-step lookup of the selected waveform (see `S $3xyy`). The current pitch offset is added to the lane's base pitch for the duration of each tick.

**Compatibility.** The trackers' `Hxy` / `4xy` has 4-bit nibbles for speed and depth. **Speed:** nibble-repeat it, `$2` → `$22`. The phase is 1088 steps precisely so that the nibble-repeat's factor of 17 divides out, and a converted LFO walks the same waveform entries as the tracker it came from (TAUD_ENGINE_SPEC.md §6.2); `x << 4` and friends are 6% off. **Depth:** IT's `Hxy` swings `y ÷ 16` of a semitone to each side (twice that under Old Effects), so its byte is `4096 ÷ 192 × 64 ÷ 127`, 10.75, for each of `y`; FT2's in a linear song `255 × y ÷ 32` of 1/64 semitones, 21.3 for each. ProTracker and ST3 bend the **period**, by `255 × y ÷ 128` of ProTracker's (ST3's quarter periods: `255 × y ÷ 32`) to each side, which is more of a pitch the higher the note; H's peak is `127 ÷ 64` note-word units for each of depth, so the byte is `4096 ÷ ln 2 × swing ÷ period × 64 ÷ 127` at the row's own period. H and U share memory in Taud (they did in ST3 too).

Taud's oscillator moves on **every** tick, as IT's does. ProTracker's, FastTracker 2's and ST3's rest on a row's first (as IT's under Old Effects), so a row of `n` ticks takes them `n − 1` steps along: a compiler **SHOULD** scale the speed byte by `(n − 1) ÷ n`. What it cannot give back is the tick itself, on which ProTracker's returns to the note and the others hold still. Tremolo is alike.

**Implementation.** The reference sine table is OpenMPT's 64-entry 8-bit table, indexed `⌊pos ÷ 17⌋` through a 1088-step logical LFO (equivalently, a 1088-sample 17×-oversampled sine peaking at ±$7F). The 1088 steps, rather than the 256 a 4-bit-speed tracker uses, are what let the 8-bit speed byte cover the same rate range 17× more finely *and* land exactly on the source's rate under nibble-repeat — see TAUD_ENGINE_SPEC.md §6.2:

```
ModSinusTable[64] =
    00 0C 19 25 31 3C 47 51 5A 62 6A 70 75 7A 7D 7E
    7F 7E 7D 7A 75 70 6A 62 5A 51 47 3C 31 25 19 0C
    00 F4 E7 DB CF C4 B9 AF A6 9E 96 90 8B 86 83 82
    81 82 83 86 8B 90 96 9E A6 AF B9 C4 CF DB E7 F4
```

Per row/tick:

```
on row parse (H):
    if (arg >> 8)  != 0: memory_HU.speed = arg >> 8
    if (arg & $FF) != 0: memory_HU.depth = arg & $FF

on every tick (including tick 0):
    lfo_pos = (lfo_pos + memory_HU.speed) mod 1088   # step, then read
    sine = ModSinusTable[lfo_pos ÷ 17]            # signed -$80..+$7F
    pitch_delta = (sine × memory_HU.depth) >> 6
    applied_pitch = base_pitch + pitch_delta
```

At maximum speed and depth ($FFFF), peak `pitch_delta` is `$7F × $FF >> 6 ≈ $1FA` — about 1.5 semitones; on a lane a wide `S $3xyy` has set, the shift is 4 and the peak about 6 semitones. On a fresh note, if the current LFO waveform retrigger bit is clear (`S $3xyy` with `$x` < `$4`), `lfo_pos` resets to 0. When the waveform is "random", a fresh random value is drawn every tick rather than read from the table.

## U $xxyy — Fine vibrato with speed $xx and depth $yy

**Plain.** Same LFO as H but four times finer in pitch — useful for subtle microtonal warbles.

**Compatibility.** ST3's and IT's `Uxy` convert as their `Hxy` does. U shares memory with H.

**Implementation.** Identical to H except the shift is 8 instead of 6:

```
pitch_delta = (sine × memory_HU.depth) >> 8
```

Peak at maximum settings: $7F × $FF >> 8 ≈ $7E, about 0.4 semitone — exactly a quarter of H's peak, and on a lane a wide `S $3xyy` has set, H's own.

## I $xxyy — Tremor with on-time $xx and off-time $yy

**Plain.** Rapidly gates the lane on and off. Volume plays normally for `$xx + 1` ticks, then mutes for `$yy + 1` ticks, repeating. Counters persist across rows and only reset on a fresh I row with a new argument.

**Compatibility.** ST3 `Ixy` uses nibbles (`$xy`) with the same semantics; convert each nibble into its own byte: ST3 `I47` → Taud `I $0407`. FastTracker 2 `Txy` and IT `Ixy` under Old Effects convert the same way. IT without Old Effects plays `$x` ticks on and `$y` off (a zero still one tick), so take one off each non-zero nibble: IT `I47` → `I $0306`. FastTracker 2 does not run tremor on a row's first tick, which keeps the gate of the tick before: of a row's six ticks its cycle covers five where Taud's, as IT's and ST3's, covers all six. A compiler can close it row by row, with the lengths that open and shut the gate on FastTracker 2's ticks, but for one tick on and one off. Memory is private.

**Implementation.**

```
on row parse (I):
    if arg != 0: memory_I = arg
    on_time  = ((memory_I >> 8)  & $FF) + 1
    off_time = ( memory_I        & $FF) + 1

on every tick (including tick 0):
    if tick_in_phase >= (on_time if phase == ON else off_time):
        phase = the other one; tick_in_phase = 0
    tick_in_phase += 1
    row_vol = note_vol if phase == ON else 0   # a gate for this tick; note_vol / channel_vol are preserved
```

The gate belongs to one tick: an OFF tick writes `row_vol` only, and the next ON tick plays `note_vol` again, so a row can switch on and off several times. `note_vol` and `channel_vol` are untouched, and the per-row rebase (`row_vol = note_vol` at row start) restores the level when tremor stops.

A zero `$xx` or `$yy` input becomes 1 tick after the `+1`, never zero.

## J $xxyy — Microtonal arpeggio with offsets $xx00 and $yy00

**Plain.** Cycles the playing pitch through three values across consecutive ticks: the note, the note plus `$xx00` note-word units (`$xx000` steps), and the note plus `$yy00` note-word units, repeating. At the default 50 Hz tick rate (speed 6, 125 BPM), this produces a classic chord-arpeggio effect; because Taud's grid is 65536-TET, the intervals can be microtonal.

The encoding places each 8-bit offset byte into the **high byte** of a 16-bit pitch delta, giving 256 discrete intervals per arp note with a resolution of $0100 ≈ 0.75 semitone per step. This is coarser than E/F's 16-bit slides, but adequate for arpeggios and well-suited to non-12-TET intervals.

**Compatibility.** The trackers' arpeggio nibbles are 12-TET semitones, and a byte of J's is $0100 note-word units, 0.75 of one. Intervals that are not multiples of 3 semitones therefore miss by 25 cents in the plain form. A compiler **SHOULD** use the extended form, which holds each to a third of a cent: `J $aaaa` with `: $bbbb`, each `round(semitones × 4096 ÷ 12)`, an offset of 0 written as 1 (0 recalls). It takes both effect slots; where only one is free, this table gives the best byte for each interval:

| Semitones | Taud byte | Note-word units | Error (cents) |
|---|---|---|---|
| 0 | $00 | 0 | 0 |
| 1 | $01 | 256 | −25 |
| 2 | $03 | 768 | +25 |
| 3 | $04 | 1024 | 0 |
| 4 | $05 | 1280 | −25 |
| 5 | $07 | 1792 | +25 |
| 6 | $08 | 2048 | 0 |
| 7 | $09 | 2304 | −25 |
| 8 | $0B | 2816 | +25 |
| 9 | $0C | 3072 | 0 |
| 10 | $0D | 3328 | −25 |
| 11 | $0F | 3840 | +25 |
| 12 | $10 | 4096 | 0 |

For example, `J37` (minor chord) is `J $0400` with `: $0955`, or `J $0409` in one slot; `J47` (major chord) `J $0555` with `: $0955`, or `J $0509`. Memory is private and stores the full 16-bit argument.

**Implementation.**

```
on row parse (J):
    if arg != 0: memory_J = arg
    off1 = (memory_J >> 8) & $FF    # high byte
    off2 =  memory_J       & $FF    # low byte

on every tick:
    selector = tick_within_row mod 3
    if selector == 0:   voice_pitch = base_pitch
    elif selector == 1: voice_pitch = base_pitch + (off1 << 8)
    elif selector == 2: voice_pitch = base_pitch + (off2 << 8)
```

The `tick_within_row mod 3` counter resets every row start (so every row begins at `base_pitch`). The arpeggio moves only what sounds: a row without J is back at `base_pitch`, and an E/F slide there starts from it. ST3 leaves the channel at the last arpeggiated note until a row with no effect or with `D`, so a slide right after an arpeggio starts from that note (`ST3.EXE` cs:3CEF); a compiler **SHOULD** move the note there first.


**Extended (paired with `:`).** `J $xxxx : $yyyy` replaces the two <<8-scaled BYTE offsets above with two full 16-bit offsets in note-word units: `off1` is J's own argument, `off2` the paired `:`'s, order-independent as every pairing is. Both are **signed**: `$0001`…`$7FFF` go up from the note and `$8000`…`$FFFF` down (`$FFFF` is one unit below it, `$F000` an octave, `$8000` eight octaves), so `J $FC00` with `: $F955` is a minor third and a fifth below. The base form's bytes are not: they only go up. A pitch below `$0020` is held at `$0020`. Where the base form reaches 256 discrete intervals at $0100 ($0100 ≈ 0.75 semitone) per step, the extended form reaches the full sixteen-bit resolution E and F already have, one note-word unit (sixteen steps) — arpeggios can be as microtonal as any other pitch effect. Memory is private and separate from the base form's (the two are different units, so a row using one form **MUST NOT** recall the other's last value): `off1` recalls when J's own argument is `$0000`, `off2` when the paired `:`'s argument is `$0000`, independently.

## K $xy00 — Dual: vibrato continuation and volume slide $xy

**Plain.** Continues the previously started vibrato (H or U) without retriggering it, while applying a volume slide of `$xy` per non-first tick (a slide by $F on tick 0 as well, as D's). Fine volume slides are not available in this form. The K command is implemented solely for tracker compatibility — new compositions **SHOULD** prefer an explicit `H $0000` (vibrato recall) plus a volume-column slide (`1.$xy` / `2.$xy`), which carries the same semantics with one less hidden dependency.

**Compatibility.** ST3 / IT `Kxy` map directly to Taud `K $xy00`: the source's `xy` argument byte goes verbatim into the high byte of the Taud argument. ProTracker / FT2 / XM `6xy` map identically but for a slide by $F, which rests on tick 0 there and goes to the volume column. Source-tracker memory cohorts that share K's argument with D (notably the ST3 single-slot shared memory and IT's D/K/L vol-slide cohort) **MUST** be resolved eagerly by the compiler — compilers **MUST** emit explicit arguments rather than relying on cohort sharing, since Taud's K has its own private slot.

**Implementation.** On row parse:

```
on row parse (K):
    raw = (arg >> 8) & $FF                 # the xy nibble pair lives in the high byte
    if raw == 0: raw = memory_K
    else: memory_K = raw
    voice.vibratoActive = true              # H/U speed and depth come from memory_HU
    hi_nib = (raw >> 4) & $F
    lo_nib = raw & $F
    # Slide direction: high nibble = up, low nibble = down. Both non-zero ⇒ down wins (ST3 quirk).
    if hi_nib != 0 and lo_nib == 0:
        slide_per_tick = +hi_nib
    elif lo_nib != 0:
        slide_per_tick = -lo_nib
    else:
        slide_per_tick = 0

on every tick (including tick 0):
    apply vibrato update with memory_HU.speed / memory_HU.depth (see §H)

on tick > 0, and on tick 0 when raw is $F0 or $0F:
    note_vol = clamp(note_vol + slide_per_tick × VOL_STEP, 0, VOL_MAX)
    row_vol  = note_vol
```

The slide writes the per-note axis (same as D); `channel_vol` is untouched. K has its own memory slot (private). The slide always uses the per-tick form — `K $FF00` does **not** trigger a fine slide; the argument's `$F` nibbles are interpreted as `$F`-magnitude per-tick slides (down wins), matching ST3's K and IT's K semantics.

## L $xy00 — Dual: tone portamento continuation and volume slide $xy

**Plain.** Continues the previously started tone portamento (G) without retriggering, while applying a volume slide of `$xy` per non-first tick. Fine volume slides are not available here. Like K, L is implemented solely for tracker compatibility — new compositions **SHOULD** write the volume slide alone, in either column: a glide goes on by itself (see G).

**Compatibility.** ST3 / IT `Lxy` map directly to Taud `L $xy00`. ProTracker / FT2 / XM `5xy` map identically but for a slide by $F, as `6xy` under K. As with K, source cohort recalls (ST3 shared memory; IT D/K/L vol-slide cohort) **MUST** be resolved eagerly by the compiler; Taud's L has its own private slot.

**Implementation.** Identical machinery to K with `G` swapped for the LFO update:

```
on row parse (L):
    raw = (arg >> 8) & $FF
    if raw == 0: raw = memory_L
    else: memory_L = raw
    # Tone portamento target is set by the row's note (see §G); G's stored speed (memory_G) drives the slide.
    hi_nib = (raw >> 4) & $F
    lo_nib = raw & $F
    if hi_nib != 0 and lo_nib == 0:
        slide_per_tick = +hi_nib
    elif lo_nib != 0:
        slide_per_tick = -lo_nib
    else:
        slide_per_tick = 0

on tick > 0:
    apply tone-portamento step using memory_G.speed (see §G)

on tick > 0, and on tick 0 when raw is $F0 or $0F:
    note_vol = clamp(note_vol + slide_per_tick × VOL_STEP, 0, VOL_MAX)
    row_vol  = note_vol
```

The slide writes the per-note axis (same as D); `channel_vol` is untouched. L has its own memory slot (private), separate from K's and from D's.

## M $xx00 — Set lane volume to $xx

**Plain.** Sets the per-lane volume axis (`channel_vol`, see §3) to `$xx`, in the same `$00..VOL_MAX` range as a note's volume. M is the analog of IT's `Mxx`, which writes `chan->global_volume` — it does **not** disturb the per-note volume (`note_vol`) set by the volume column or seeded from the instrument default. A vol-col SET of $08 on a note row followed by an `M $FF00` on the next row therefore plays the lane at `8/255 × 255/255 ≈ 3%` of full, *not* at full — exactly as IT would.

**Compatibility.** IT `Mxx` maps directly: the source's 0…$40 **MUST** be written `round(xx × 255 ÷ 64)`, so IT's full $40 is $FF (in the legacy format it was taken verbatim with a clamp to $3F). ST3 has no native M; OpenMPT/Schism's S3M-with-IT-extensions does, and the same rule applies on import. M has **no memory** — `M $0000` is a literal "set lane volume to silence", not a recall. Source-tracker shared-memory recalls (e.g., ST3's single-slot shared memory) **MUST** be eagerly resolved by the compiler before emit.

**Implementation.**

```
on row parse (M):
    new_vol = (arg >> 8) & $FF
    if new_vol > VOL_MAX: new_vol = VOL_MAX
    channel_vol = new_vol
    # note_vol and row_vol are NOT touched. The mixer multiplies channel_vol
    # into the per-voice gain via the volume-ramp target, so the change is
    # heard from this tick onwards without nuking the per-note volume.
```

The change takes effect on tick 0 of the row (the next mixer ramp window picks it up). There is no slide form; for that, use N. The low byte of M's argument is reserved.

## N $xy00 — Lane volume slide

**Plain.** Slides the per-lane volume axis (`channel_vol`, see §3 and §M) by `$xy` per non-first tick (or once on tick 0 for fine forms). Encoding is identical to D (see §D), but the slide acts on `channel_vol` — independent of `note_vol`, so vol-col SET / D-slide state on the per-note axis survives across an N. The change persists into following rows that don't reissue N. Range, clipping and step match D: `$00..VOL_MAX`, each step × `VOL_STEP`.

**Compatibility.** IT `Nxy` maps directly to Taud `N $xy00` (high byte = source argument byte, verbatim). ST3 has no native N. N's encoding sub-forms mirror D's, but that a slide by $F rests on tick 0 like any other (IT's `N0F` and `NF0`):

- `N $0y00` — coarse slide down by `$y` × `VOL_STEP` per non-first tick.
- `N $x000` — coarse slide up by `$x` × `VOL_STEP` per non-first tick.
- `N $Fy00` — fine slide down by `$y` × `VOL_STEP` on tick 0 only (with the same `$FF` "fine up by $F" quirk as D).
- `N $xF00` — fine slide up by `$x` × `VOL_STEP` on tick 0 only.

**Memory.** N has its own private slot, separate from D's. `N $0000` recalls the last N argument and re-applies it in its original sub-form (coarse vs fine, up vs down).

**Implementation.** Identical to D, with `channel_vol` substituted for `note_vol`. After every step the result is clamped to `$00..VOL_MAX`. `note_vol` and `row_vol` are **not** touched — the mixer multiplies `channel_vol` into the per-voice gain via the volume-ramp target, so the change is heard within the row without disturbing the per-note baseline:

```
on row parse (N):
    raw = (arg >> 8) & $FF
    if raw == 0: raw = memory_N
    else: memory_N = raw
    decode raw as D does (FF / Fy / xF fine, 0y / x0 coarse)
    schedule per-tick (or apply once) on channel_vol — never touch note_vol / row_vol
```

## P $xy00 — Lane panning slide

**Plain.** Slides the lane's persistent pan by `$xy` per non-first tick (or once on tick 0 for fine forms). Encoding is layered on D's structural skeleton, but the *direction* of each nibble follows the IT panning convention: the low nibble of the high byte slides **right**, the high nibble of the high byte slides **left**. Pan ranges over the full 8-bit space (`$00`..`$FF`, $80 centre); P writes the persistent `channel_pan` so the change persists across rows. It is the LANE axis's slide, the twin of N on the volume side — the panning column's own slide selectors move `note_pan` (§3a), and an engine **MUST** keep the two per-tick accumulators separate so a P and a column slide running together move both axes.

In surround mode the pan runs right round the listener, so a slide WRAPS at the ends instead of clamping: sliding right past $1FF continues at $000. Where an interpolation has a target (effect `Z`), the path taken is the shorter of the two ways round; if the start and target directions are antipodal, the interpolation path **MUST** be clockwise.

**Compatibility.** IT's `Pxy` has these sub-forms and this memory, but it counts a pan of 0…$40, so each of its steps is **four** of Taud's: `P04` moves 16 a tick, more than a nibble here holds. A compiler **SHOULD** write the panning column's slide instead, whose byte takes `4 × y` ([Panning column effects](#panning-column-effects)), with the channel's own place in the column too. ST3 has no native P; OpenMPT's in an S3M is IT's. The four sub-forms are:

- `P $0y00` — slide right by `$y` per non-first tick.
- `P $x000` — slide left by `$x` per non-first tick.
- `P $Fy00` — fine slide right by `$y` on tick 0 only.
- `P $xF00` — fine slide left by `$x` on tick 0 only.

The `$FF` corner case (`P $FF00`) follows the D / N quirk: it is interpreted as "fine slide left by `$F`" (the high-nibble form wins when both nibbles are `$F`).

**Memory.** P has its own private slot, separate from D / N. `P $0000` recalls the last P argument and re-applies it in its original sub-form.

**Implementation.**

```
on row parse (P):
    raw = (arg >> 8) & $FF
    if raw == 0: raw = memory_P
    else: memory_P = raw
    hi_nib = (raw >> 4) & $F
    lo_nib = raw & $F
    if raw == $FF:                                    apply fine-left-by-F on tick 0
    elif hi_nib == $F and lo_nib != 0:                apply fine-right-by-lo_nib on tick 0
    elif lo_nib == $F and hi_nib != 0:                apply fine-left-by-hi_nib on tick 0
    elif hi_nib == 0 and lo_nib != 0:                  per-tick: channel_pan += lo_nib (right)
    elif lo_nib == 0 and hi_nib != 0:                  per-tick: channel_pan -= hi_nib (left)

on every per-tick or fine step:
    channel_pan = clamp(channel_pan ± step, 0, $FF)
    row_pan     = channel_pan >> 2     # 6-bit pan value used by the mixer
```

The mixer reads `channel_pan` (8-bit) through the same path as `S $80xx`, and sums it with `note_pan` and the pan envelope (§3a). P slides interact additively with panbrello (Y) and with the panning column's slide selectors, the latter now by way of the other axis rather than by sharing the register.

## O $xxxx — Set sample offset to $xxxx

**Plain.** On the row where it appears, jumps the sample playhead to byte $xxxx of the sample data. If the sample is looped and the requested offset exceeds the loop end, the offset wraps around through the loop as if playback had reached that point naturally.

**Compatibility.** ST3 `Oxx` is 8-bit, addressing offset `xx × $100`. On import, copy the ST3 byte into Taud's high byte and zero the low byte: Taud `O $xx00`. ProTracker `9xx` maps identically. The Taud 16-bit form allows byte-precise seeking within samples larger than $100 bytes. Memory is private.

**Implementation.** On the row start, set the sample playhead to `arg` (in bytes, relative to the sample's start). Apply the loop-wrap calculation if the sample has loop points and `arg > loop_end`: `arg = loop_start + ((arg - loop_start) mod loop_length)`. The O command does not retrigger the sample; it only relocates the playhead for an already-triggered note.


**Extended (paired with `:`).** `O $abcd : $efgh` combines both arguments into a 32-bit offset, `$abcdefgh` — O's own argument is the HIGH word, the paired `:`'s the LOW word — reaching samples past the 64 KB the base form's 16 bits address. Loop-wrap and the rest of the base form's behaviour are unchanged, just against the wider value. An implementation **MUST** combine the two arithmetically (`high × 65536 + low`, or the 64-bit-widened equivalent) rather than with a 32-bit shift-and-OR: shifting a 16-bit value 16 bits left overflows a 32-bit SIGNED integer the moment its top bit is set, in Kotlin's `Int` as much as in a JS bitwise op. Memory is private and separate from the base form's 16-bit one (same reasoning as J's), recalling the last 32-bit value when the combined argument is `$00000000`.

## Q $xy00 — Retrigger note every $y ticks with volume modifier $x

**Plain.** Retriggers the currently playing sample at an interval of `$y` ticks, optionally modifying its volume on each retrigger according to `$x`. Only the sample starts again: the note's envelopes, a key-off and its fade go on, so a roll swells and dies as one note does. The count runs on from row to row, and a note beside a Q starts it again.

**Compatibility.** ST3 `Qxy` maps directly. The **`$y == 0` behaviour is preserved from ST3**: the entire effect is ignored (no retrigger, and memory is not updated). In Impulse Tracker a `y` of 0 strikes on every tick: write `Q $x100`. Memory is private, and holds the whole argument: only `Q $0000` recalls it.

**`$x == 0` is no change of volume**, as in ScreamTracker 3 and Impulse Tracker. In FastTracker 2 and MilkyTracker it is the last `x` used, each digit of `Rxy` having a memory of its own, and only `R8y` leaves the volume alone. A compiler from an XM **MUST** therefore write the remembered digit out: `R12` followed by `R02` is `Q $1200` twice. [Tracker Quirks §6.1](TRACKER_QUIRKS.md#6-1-the-digits-of-a-retrigger) compares all five trackers.

ProTracker `E9x` is `Q $0x00` (retrigger only, no volume change) where its ticks agree with Q's countdown: `E9x` counts from each row's first tick and strikes on that one too, unless a note does, while Q counts on from row to row. FastTracker 2's `Rxy` counts the tick a note is struck on, which Q does not, so `R82` beside a note strikes on ticks 1, 3 and 5 of six where `Q $8200` strikes on 2 and 4. A compiler **SHOULD** choose the interval that comes nearest, and write a strike Q cannot make as a note. IT's Q strikes nothing once the note's sample has run out, and Taud's does (below): a compiler from IT **MUST** leave such a Q out.

**Implementation.** Each lane has a countdown, Impulse Tracker's. A note on a row with a Q loads it with `$y` on tick 0 and does not count (a note delayed by `S $Dx` does so on the tick it is struck). Every other tick of a row with a Q, tick 0 included, takes one off; at 0 the sample retriggers (keeping the current pitch, the envelopes, the key-off and the fade: only an instrument whose retriggers follow its New Note Action starts over whole), the countdown is loaded with the row's `$y` again, and the volume modifier `$x` applies to `note_vol` (the per-note axis — IT's `chan->volume`). `channel_vol` is untouched. The countdown stands still on rows without a Q and starts a playback at 0, so a first Q with no note beside it strikes at once:

```
on row parse (Q), y != 0:
    interval = y
on every tick of the row (including tick 0):
    if a note was struck, or a portamento's target set, on this tick:
        countdown = interval
    else:
        countdown -= 1
        if countdown <= 0:
            countdown = interval
            retrigger
```

**A sample that has run out is struck again too**, as in ProTracker and FastTracker 2. This is the one place where Taud departs from Impulse Tracker's Q on purpose: a compiler can leave a strike out, but cannot write several into one cell ([Engine Spec §6](TAUD_ENGINE_SPEC.md#the-two-exceptions-to-impulse-tracker-s-rule)).

The volume modifier table, **computed with arithmetic (no LUT)**, is below; each added or subtracted amount is multiplied by `VOL_STEP`:

| $x | Action | $x | Action |
|---|---|---|---|
| 0 | no change | 8 | no change |
| 1 | vol − $01 | 9 | vol + $01 |
| 2 | vol − $02 | A | vol + $02 |
| 3 | vol − $04 | B | vol + $04 |
| 4 | vol − $08 | C | vol + $08 |
| 5 | vol − $10 | D | vol + $10 |
| 6 | vol × 2 / 3 | E | vol × 3 / 2 |
| 7 | vol × 1 / 2 | F | vol × 2 |

Multiplicative cases **MUST** use integer arithmetic: `vol × 2 / 3` is `(vol × 2) / 3` (truncated); `vol × 3 / 2` is `(vol × 3) / 2`; `vol × 1 / 2` is `vol >> 1`; `vol × 2` is `vol << 1`. All results **MUST** clip to `$00..VOL_MAX` after.

A note previously silenced by a cut (`^^^` or `SCx` earlier in the row), by its fadeout or by its envelope **MUST NOT** be retriggered; for the cut that is ST3's rule (`ST3.EXE` cs:435A puts the voice's speed to 0).

**Metainstruments.** A metainstrument is ONE note, so it retriggers whole: every layer-child voice on the lane **MUST** restart with the foreground voice — sample position, all four envelope playheads, fadeout and filter history — on the same tick. The volume modifier `$x` belongs to the lane and is applied **once**, on the foreground voice; the per-tick parent sync then carries the new `note_vol` to the children. Restarting layer 0 alone leaves it stuttering over a remainder that sustains, which is not a retrigger of anything a listener can hear as one sound.

## R $xxyy — Tremolo with speed $xx and depth $yy

**Plain.** Modulates volume with an LFO, symmetrically with H's pitch modulation. `$xx` is LFO speed, `$yy` depth; the waveform is selected by S $4x.

**Compatibility.** Speed as H's. ProTracker's and FastTracker 2's `7xy` swings `255 × y ÷ 64` of 64 volume steps to each side: write `16 × y`. ST3's and IT's `Rxy` is **half as deep**, `255 × y ÷ 128`: write `round(8 × y)`. Very deep tremolo clips at `VOL_MAX`, where ST3's clipped at $40. R has its own memory slot (not shared with H/U).

**Implementation.** Identical machinery to H with a larger shift to fit the narrower volume range:

```
on row parse (R):
    if (arg >> 8)  != 0: memory_R.speed = arg >> 8
    if (arg & $FF) != 0: memory_R.depth = arg & $FF

on every tick (including tick 0):
    lfo_pos = (lfo_pos + memory_R.speed) mod 1088
    sine = ModSinusTable[lfo_pos ÷ 17]
    vol_delta = (sine × memory_R.depth) >> 9
    row_vol = clamp(note_vol + vol_delta × VOL_STEP, 0, VOL_MAX)   # modulate around the per-note axis
```

The LFO bias is added to `note_vol` (per-note axis, mirroring IT's tremolo on `chan->volume`) and the result lands in `row_vol`, never written back into `note_vol` itself — so the row-end rebase reseats `row_vol` cleanly and tremolo dies on the next row without leaving residue. `channel_vol` is unaffected.

Peak at maximum settings: ($7F × $FF >> 9) × `VOL_STEP` = $3F × `VOL_STEP` — the full volume range. Retrigger behaviour tracks the S $4x waveform nibble bit 2: cleared means retrigger on new note, set means preserve LFO position.

## T $xxyy — Tempo set or tempo slide

Taud splits T by which byte carries the value:

### T $xx00 (high byte non-zero) — Set tempo

**Plain.** Sets the Taud tempo byte to `$xx`. The resulting BPM is `$xx + $19`: Taud byte $00 → 25 BPM, $64 → 125 BPM (default), $FF → 280 BPM. The low byte is ignored — except under a high byte of $FC…$FF, where a non-zero low byte makes it the extended form below, and under $FB, where a non-zero low byte is reserved and the command does nothing.

**Compatibility.** ST3 `Txx` (where `xx ∈ $20..$FF`) stores BPM directly; compilers **MUST** convert with `taud_byte = xx − $19`. Taud byte $07 corresponds to ST3's minimum BPM of 32; Taud bytes below $07 are inexpressible in ST3 and **SHOULD** round up to $07 (BPM 32) when exporting. OpenMPT's extended tempo slides (`T $0x` down, `T $1x` up) in S3M files map to Taud `T $00xx` — see below.

ProTracker `Fxx` with `xx ≥ $20` maps to Taud `T $(xx − $19)00`; `Fxx` with `xx < $20` maps to A (speed) instead.

**Implementation.** If the high byte is non-zero and the argument is not an extended form, set `tempo_byte = arg >> 8`; derive `BPM = tempo_byte + $19`; compute tick duration as `samples_per_tick = rate × 5 / (BPM × 2)`, i.e. `80000 / BPM` (integer truncated) at the 32000 Hz reference rate. Example at that rate: BPM 125 → 640 samples per tick; BPM 24 → 3200 samples per tick; BPM 280 → 286 samples per tick. There is no memory for set-tempo.

### T $FCxx … T $FFxx (xx non-zero) — Set tempo (extended)

**Plain.** Sets a tempo past the reach of one byte, up to the top of the 10-bit tempo register. Each of the four prefixes carries on where the one above it stops:

| Form | BPM |
|---|---|
| `T $FF01` … `T $FFFF` | 281 … 535 |
| `T $FE01` … `T $FEFF` | 536 … 790 |
| `T $FD01` … `T $FDFF` | 791 … 1045 |
| `T $FC01` … `T $FC03` | 1046 … 1048 |

So xx = $64 is 380 BPM under $FF and 635 BPM under $FE. `T $FC04` … `T $FCFF` overshoot the register and play at 1048 BPM. With xx = $00 each of these prefixes is the plain set above instead (`T $FC00` = 277 BPM … `T $FF00` = 280 BPM).

**Compatibility.** Unique to Taud. `T $FFxx` came first and the three lower prefixes do not change it. A player that knows only `T $FFxx` reads `T $FExx` … `T $FCxx` as plain sets of 279 … 277 BPM.

**Implementation.**

```
hi = arg >> 8
lo = arg & $FF
if hi >= $FC and lo != 0:
    BPM = min($118 + ($FF - hi) × $FF + lo, 1048)
elif hi == $FB and lo != 0:
    do nothing (RESERVED)
```

As with the plain set, there is no memory.

### T $00xy (high byte zero) — Tempo slide

**Plain.** Adjusts the tempo continuously during the row. `$00_0y` (low nibble under a zero high nibble within the low byte) slides BPM down by `$y` per non-first tick; `$00_1y` slides up. Out-of-range encodings ($00_20 through $00_FF) are reserved and behave as no-ops.

**Compatibility.** ST3 itself has only the set form; the slide forms originate in the OpenMPT/Schism extension of S3M. On export to strict ST3, slide forms are unrepresentable and **SHOULD** be approximated as an equivalent set-tempo on a later row.

**Implementation.**

```
on row parse (T with high byte == 0):
    low = arg & $FF
    if (low & $F0) == $00:
        slide_dir = DOWN
        slide_amount = low & $0F
    elif (low & $F0) == $10:
        slide_dir = UP
        slide_amount = low & $0F
    else:
        ignore row

on tick > 0 (if slide armed):
    if slide_dir == DOWN: tempo_byte = max($00, tempo_byte - slide_amount)
    else:                 tempo_byte = min($FF, tempo_byte + slide_amount)
    recompute samples_per_tick for next tick
```

A tempo slide's memory slot is separate from the set-tempo path and is private to T-slide.

## V $xx00 — Set global volume to $xx

**Plain.** Sets the global mix bus volume (0..$FF). $00 is silence; $FF is full. The default is $80.

**Compatibility.** ST3's global volume is 0..$40; compilers **MUST** convert with `taud_v = round(st3_v × 255 ÷ 64)`, and drop a `V` above $40, which ST3 ignores. On export, `st3_v = round(taud_v × 64 ÷ 255)`. IT's global volume is 0..$80; compilers **MUST** convert with `taud_v = it_v × 2`, clamped at $FF. On IT, the very first `V 00` command **MUST** be resolved as the song's initial global volume.

**Implementation.** The engine **MUST** write the high byte to `global_volume` on the row the command appears. The low byte is reserved. V on a muted lane is ignored by ST3, which runs nothing on a channel that is switched off (cs:3C24); for strict-compatible playback Taud **MUST** follow suit, but new Taud compositions **SHOULD NOT** mute lanes that carry global effects.

## W $xy00 — Global volume slide

**Plain.** Slides the global volume: `$x` up or `$y` down, by that many of its 255 steps on every tick but the row's first. With `$F` as the other nibble it is a fine slide, once a row: `$xF` up, `$Fy` down, and `$FF` up by 15.

**Compatibility.** A tracker's step is a larger one: IT's `Wxy` moves a global volume of 0..$80, so a compiler **MUST** write twice the nibble, and FastTracker 2's `Hxy` one of 0..$40, four times. What is more than 15 goes to a second `W` on another lane, since each lane's slide counts. IT's `WFF` slides DOWN by 15.

**Implementation.** The arguments read as effect D's, on `global_volume` (0..$FF, clamped at both ends). `VOL_STEP` does not apply to them, and a slide by 15 takes no step on the row's first tick, as `D`'s does. Every lane's `W` acts, one after another. $00 recalls the lane's own last argument.

## Y $xxyy — Panbrello (panning vibrato) with speed $xx and depth $yy

**Plain.** Modulates panning with an LFO, symmetrically with H's pitch modulation. `$xx` is LFO speed, `$yy` depth; the waveform is selected by S $5x. On the rows after the last `Y` the sound stays where the swing left it, until the next note or the next panning command.

**Compatibility.** IT's `Yxy` turns at a **quarter** of its vibrato's pace and swings `2 × y` of its pan's 64 to each side: the speed byte is `17 × x ÷ 4`, rounded, and the depth `8 × y`; with the random shape it is `x`, the ticks each value is held in both. Where IT clipped at its cap, a stereo song saturates at the ends of the summed pan and a surround song turns past them. Y has its own memory slot. That the last offset holds is IT's rule as well: its `Yxy` moves the pan that plays, nothing puts it back when the row ends, and its notes and pan commands write both pans anew.

**Implementation.** Identical machinery to H, producing a **signed pan offset** rather than a write to either pan axis. The mixer sums it with `channel_pan` and `note_pan` (§3a, TAUD_ENGINE_SPEC.md §10.3), which is what lets the LFO swing around wherever the lane and the note have already put the voice — an instrument's zone pan keeps its position and gets modulated, instead of being overwritten — and is what carries Y into the surround models unchanged:

```
on row parse (Y):
    if (arg >> 8)  != 0: memory_Y.speed = arg >> 8
    if (arg & $FF) != 0: memory_Y.depth = arg & $FF

on every tick (including tick 0):
    if panbrello is active for this row:
        if panbrello_waveform is random:
            lfo_pos = lfo_pos − 1
            if lfo_pos ≤ 0: held = a fresh random value; lfo_pos = memory_Y.speed
            sine = held
        else:
            lfo_pos = (lfo_pos + memory_Y.speed) mod 1088
            sine = ModSinusTable[lfo_pos ÷ 17]
        panbrello_offset = (sine × memory_Y.depth) >> 7

on a new note, and whenever anything sets or slides channel_pan or note_pan:
    panbrello_offset = 0
```

A row without `Y` leaves the offset alone. A tone portamento is no new note, and neither is `Q`'s strike. Peak at maximum settings: $7F × $FF >> 7 = $FE — the full panning range, so the deepest settings drive the sum into the clamp at both ends. An NNA ghost freezes at the offset it carried out of the lane; a metainstrument's layer children follow their parent's offset, exactly as they follow its pan. Retrigger behaviour tracks the S $5x waveform nibble bit 2: cleared means retrigger on new note, set means preserve LFO position.

## 2 $sexy and 3 $sexy — Sample modification

**Plain.** One command with two spellings: it applies a running, non-destructive modification to part of a sample. `3` names the region to **modify**; `2` names the region to **leave alone** and modifies everything else. Otherwise they are identical.

| nibble | meaning |
| --- | --- |
| `$s $e` | the region — see *The region argument* below |
| `$x` | the operation (below); `$0` switches the modification off |
| `$y` | the step period in **ticks**: `$F` every tick, `$1` every fifteenth, `$0` frozen |

Operations:

| `$x` | operation |
| --- | --- |
| `$0` | off / reset |
| `$1` | invert loop — invert one more byte of the region per step |
| `$2` `$3` `$4` `$5` | rotate the region's bytes **left** by 1 / 2 / 4 / 8 bytes per step |
| `$6` `$7` `$8` `$9` | subtract 2 / 8 / 32 / 128 from every byte of the region per step, wrapping through zero |
| `$A` `$B` `$C` | **jump**: move the whole region to a new random offset each step, drawn uniformly from the whole domain — `$A` lands on a whole **eighth** of it, `$B` lands on a **sixteenth**, `$C` anywhere |
| `$D` `$E` `$F` | **scatter**: shuffle the region, throwing every byte its own way, within 1/512th / 1/64th / 1/8th of the wrap domain |

There is no rotate-right: rotating left by `n` and right by `span − n` are the same picture, and the ladder buys more spent on step sizes.

**Everything is measured against the loop region.** The command's **domain** is the sounding voice's loop when it has one and the whole sample when it does not, and every selector, every comb, every wrap and every jump quantum is a fraction of THAT — never a raw byte count, never the base record's loop. So one argument means the same musical thing on every instrument it is pointed at, an Ixmp-patched voice follows its own loop, and `$A`'s eighths are eighths of the bar the loop holds rather than of the file that contains it. The domain test is the Engine Specification §8.4's: an instrument whose loop points are empty has the whole sample as its domain, which is also why `$00` and `$0F` name the same span.

`$A`…`$F` are the same address transform driven by chance instead of by a step, and they split on **what the throw applies to**. A **jump** (`$A`…`$C`) draws ONE offset and moves the whole region by it, so the waveform arrives intact somewhere else — the sound survives, its place in the sample does not. A **scatter** (`$D`…`$F`) draws a separate offset **for every byte**, so the region is shuffled rather than moved.

All three jumps reach the whole domain and differ in **grain**: `$A` quantises the throw to eighths of the domain, `$B` to sixteenths, `$C` not at all. On a loop cut to the bar that is the difference between a beat repeat and a glitch — an eighth is a musical distance, so `$A` and `$B` land where a hit starts and the loop comes back re-ordered but still in time, while `$C` lands mid-transient as readily as on one. Eighths suit a backbeat and sixteenths anything busier; between them they cover most of what a bar is written in.

The scatter ladder splits instead on **spread**, and it is short on purpose: `$D` (a 512th of the domain) roughens the waveform, `$E` (a 64th) breaks it up, `$F` (an eighth) is as far as the ladder goes. Past an eighth the bytes a throw lands among have nothing to do with the ones it left, the interpolator averages strangers, and every wider setting arrives at the same quiet white noise — a different effect, and not an interesting one. Kept near home the throw is a glitch **in** the waveform rather than a replacement for it. Nothing accumulates in either family: every step measures from the sample's real position, which is what stops `$D` from drifting into `$F` after a few seconds.

`$y` is a **period in ticks**, not a divisor: `16 − $y`, so `$F` steps every tick, `$E` every other one, `$8` every eighth and `$1` every fifteenth. `$y = 0` **freezes** the modification where it is and keeps everything it has accumulated. `$x = 0` is the reset — the operation, the region and the accumulated state all go.

ProTracker's funk-speed ladder (the table `S $F0xx` and `Z $Ffxx` share) does **not** apply here. That table is an accumulator divisor: `EFx` had to fit its timing into a running sum, which buys an uneven ladder whose steps land where the arithmetic puts them rather than where the bar does. Nothing in this command needs that compromise, and `$A` is worth little without exact timing — a randomised drum loop has to re-deal itself ON the tick grid or it is not in time. `S $F0xx` keeps the historical ladder, because it is ProTracker's effect.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent, and no compiler of another format emits either opcode. `S $F0xx` remains the ProTracker-compatible invert loop and is a **separate, independent** modification: it keeps its own loop-region mask, and a song that never writes `2` or `3` **MUST** render exactly as it did before these effects existed.

**Implementation.** An instrument carries **one** modification — writing either opcode replaces it — and the state splits the way `S $F0xx`'s does: the modification belongs to the **instrument** (every lane sounding it hears the same sample) and the clock driving it to the **lane**. Nothing is ever written to the sample pool; the operation is applied as bytes are read.

**Metainstruments.** A metainstrument is one note made of several instruments, so the command **MUST** be written to all of them: the foreground layer's instrument plus every layer child's. The clock stays one per lane per DISTINCT instrument — two layers of a kit that sound the *same* instrument **MUST NOT** step it twice a tick, or a stacked unison walks the modification at double speed while a plain note of the same instrument walks it at the written one.

```
the domain, per sounding voice:
    if loop_end > loop_start:  domain = [loop_start, loop_end)
    else:                      domain = [0, sample_length)
    extent = domain_start + round(domain_length × from) …
             domain_start + round(domain_length × to)     # from/to are $se
    wrap   = the extent for effect 3, the whole domain for effect 2

on every tick (when an operation is selected and $y != 0):
    if ++mod_tick_count >= 16 - $y:
        mod_tick_count = 0
        step the operation once (below)

on sample byte read at position i:
    if the modification TOUCHES i (extent, comb and $2's inversion):
        ROL/JUMP: read from  wrap_start + ((i - wrap_start + rot) mod wrap_length)
        SCATTER:  read from  wrap_start + ((i - wrap_start + throw(i)) mod wrap_length)
                  where throw(i) is i's OWN offset, uniform over ±reach
        INVERT: invert the byte when mod_mask[i] is set
        SUB:  byte = (byte - sub) AND $FF
```

- **INVERT** keeps a bit-mask one bit per **sample** byte (not per domain byte: an inverted region's touched set is not a contiguous span, so there is no smaller origin to index from). Each step walks the write position to the next byte the region touches and flips it. An engine **MUST** bound that walk — an inverted region can exclude nearly the whole domain, and the search for the one byte left over must not become the tick's cost. The reference engine scans at most 4096 positions and otherwise lets the step not land.
- **ROL** accumulates a byte displacement. Its step is an absolute byte count, the one thing in the command that is not a fraction — it is a grain size, not a place.
- **SUB** accumulates a subtrahend modulo 256, so `$9` (128) inverts the level on odd steps and restores it on even ones, while `$6` (2) crawls.
- **JUMP** is ROL with a thrown step: one offset for the whole region, drawn **uniformly** over the domain and wrapped into it. `$A` and `$B` **MUST** quantise the draw to a whole multiple of `round(domain_length ÷ {8,16})` — eight/sixteen outcomes, `0` (stay home) among them — while `$C` draws any byte position. Rounding rather than truncating the slice matters: on a domain of 1000 the slice is 125 and the eighth boundary is where it should be, where `⌊1000 ÷ 8⌋` would put every slice a little short of it and the error would grow across the domain. It **MUST NOT** accumulate — each step's offset is measured from the region's real position, not added to the last one. Every byte moves together, so the waveform is intact when it lands; this is a randomised `O $xxyy`, once a step, and it is the one random operation that leaves the instrument recognisable.
- **SCATTER** shuffles. Every byte of the region **MUST** be displaced *independently*, each by its own offset uniform over `±round(domain_length × fraction)` and wrapped into the domain — moving the region as a block is the rotation, not this. The draw **MUST** be uniform over that range: a bell was tried and reverted, because leaving most bytes at home and flinging a few reads as noise mixed under the sample rather than as the sample breaking up. The offsets **MUST NOT** accumulate either: each step measures from the byte's ORIGINAL position, which is what keeps `$D` inside its 512th of the domain however long the effect runs, and what keeps the three settings three settings rather than the same random walk arriving at different speeds.
- A scatter's offset **MUST** be a pure **function of the byte's index** within a step, not a value pulled from a stream as bytes are read. One output sample reads the same position through every interpolator tap and through both channels of a stereo sample, and a fresh draw per read would smear every setting into the same white noise. The reference engine therefore draws ONE 32-bit seed per step and hashes it with the byte index (a murmur3-style finaliser); the seed comes from the same RNG as volume and pan swing, so a scatter is the one modification a replay does not reproduce byte-for-byte. A **permutation is not required** — a byte may be drawn twice and another not at all. Requiring one would mean shuffling an index table the size of the sample on every step, and it is not audible at this grain.
- A scatter is read back through the **normal interpolator**, exactly as if the shuffled bytes had been written into the pool. Where the reach is small next to the sample's own period the neighbouring reads stay correlated and the result is the same note with a rougher waveform; where it approaches that period they stop correlating, the interpolator averages bytes that no longer agree, and the result loses level as it loses shape. That is what fixes the top of the ladder at an eighth of the domain — far enough to hear the sample come apart, not so far that every setting past it is the same noise. Both ends are correct; neither is to be compensated for in the engine.
- **A step is crossfaded, not cut.** Replacing an address or level mapping in one sample is a discontinuity, and at `$y = $F` that is one per tick — which is what the clicking is. An engine **SHOULD** ease each step in: the reference engine reads both mappings for **64 output samples** (2 ms at 32 kHz) and mixes them on a linear weight, which costs one extra pool read per tap over that window and leaves the effect its bite. INVERT is exempt — one flipped byte is not a discontinuity. **Changing or clearing** the command is not covered either, and is not meant to be: that is a deliberate edit, like a note cut.
- Changing the operation, the region or the inversion **MUST** discard whatever the previous operation accumulated and restart the walk — a rotation offset means nothing to a subtract. Re-stating the **same** command row after row **MUST NOT** restart anything, or a command repeated down a pattern would never get past its first step.
- Every `$x` nibble carries an operation, but a reserved REGION is still ignored **whole**, speed included, so a typo cannot drive a modification the writer never named.
- The modification is **runtime state**: it persists across rows and patterns within one playback, is **NOT** reset by a fresh note trigger (it is sample state, not note state), and **MUST** be cleared on cue-start reset alongside the invert mask.

### The region argument ($se, effects 2 and 3)

The region byte's two nibbles are read as a **from/to pair covering the whole domain** while `s <= e`, and as a **selector** when `s > e`. Every row of this table is a fraction of the domain, never of the file:

| `$se` | region |
| --- | --- |
| `$00` | the whole loop region — the same span as `$0F`, and the spelling to write when the loop is the point |
| `$se`, `s <= e` | from `s/16` to `(e+1)/16` of the domain — so `$0F` is all of it and `$4B` the middle half |
| `$10` | the middle half |
| `$20` / `$21` | the first two thirds / the last two thirds |
| `$30` / `$31` / `$32` | the first / middle / last third |
| `$F0`…`$FE` | **comb, even bristles**: cut the extent into `2^(n+1)` equal chunks and keep the 0th, 2nd, 4th… — `$F0` is the first half, `$F1` touches `1-3-` of four, `$FE` is 32768 bristles |
| `$E0`…`$ED` | **comb, odd bristles**: the same cut keeping the 1st, 3rd, 5th… — `$E0` is the second half, `$E1` touches `-2-4` |
| `$40`…`$DD` where `s > e` | reserved |

Notes an engine **MUST** honour:

- Region ends are **rounded** to the nearest byte, from the fraction — an engine that stores byte offsets instead of fractions will disagree the moment an Ixmp patch moves the loop under a sounding voice.
- `$00` is the loop region **as the sounding voice sees it**: an Ixmp patch brings its own loop points, and the region follows them rather than the base record's. So does everything else in the table.
- The two comb ladders stop where they do because `$FF`, `$EE` and `$EF` have `s <= e` and are already ordinary extents (the last sixteenth, the fifteenth, the last eighth). That is why the odd ladder is one rung shorter than the even one.
- A comb selector leaves the extent alone, so `3 $311F` followed by `3 $F21F` combs the middle third into eight. The extent and the comb are independent halves of one region, and the comb divides **the extent**, not the domain. Writing a new extent clears the comb: a region written from scratch is written solid.
- A comb finer than its extent is not an error. The chunks fall below a byte and the ladder ends where it began historically — every other byte, give or take.
- The inversion of effect `2` applies to the region **and** its comb: `2 $F01F` is the second half of whatever extent is standing. It does **not** reach outside the domain: `2` spares its region and modifies the rest of the LOOP, not the rest of the file.

### Why sample mods and why more of them

**Invert Loop** is a deliberately unusual effect inherited from the ProTracker tradition. The original Funk Repeat manipulated the playback loop itself — Taud keeps that one too, under its own opcode, as `Z $Ffxx` — while ProTracker 1.1B and everything after it used `E $Fx` for Invert Loop, progressively modifying samples within the loop.

Its practical musical value was never obvious, and that is precisely why it survived in tracker folklore. Composers such as *4mat* demonstrated that effects which initially appeared useless could become distinctive musical techniques when placed in the right hands.

**Sample Subtraction** subtracts a controlled value from the sample waveform during playback, producing an evolving change in its harmonic structure.

This technique has historical precedent in Konami's MSX-era sound design, where waveform manipulation of the SCC's wavetable was used to create evolving timbres, including a characteristic "growing" sawtooth-like sound whose harmonic content shifts toward an octave-up character.

**Sample Jump** is the one to reach for first, because it is the one that keeps the instrument. Every step the whole region moves to a new random offset — measured from where it really sits, never added to the last throw — and because every byte moves *together*, what arrives is the sample intact, playing from somewhere else. A looped instrument becomes a machine that re-deals which part of itself it is looping, on the beat, without ever ceasing to sound like itself.

That is **Paula**, and it is the oldest trick on the machine. Paula had no playback engine to speak of — a start pointer, a length, and DMA that fetched words until the loop came round — so everything the Amiga's composers did to a note already sounding was done by writing those registers underneath it. ProTracker's `9xx` — the effect this format spells `O $xxyy` — is exactly that: a read-head jump handed to the effect column, and one of the most productive commands in the tradition, because a sample cut at a different place is a different instrument for free. Jump is `9xx` given a die and a clock, and the three spellings are the dice. `$C` rolls anywhere in the sample. `$A` rolls one of **eight** and `$B` one of **sixteen**, quantised to whole eighths and sixteenths of the region — which is the difference between a beat repeat and a glitch, and the reason the family is worth three opcodes rather than one.

A drum loop is written to a bar. Cut that bar into eight and every boundary is where a hit starts, so `$A` on a one-bar loop can only ever land on a hit: what comes back is the loop with its slices re-dealt, still in time, still playing the same drums — a beat repeat that never repeats the same way twice, and one you can leave running under a whole section because it cannot drift out of the grid. `$B` cuts the same bar into sixteen, which is the grid a busier loop is actually written on — hi-hats, sixteenth-note funk, anything whose hits fall between the eighths `$A` can see. `$C` on the same loop lands mid-transient as readily as on one, and that is its own instrument: the loop coming apart rather than being re-ordered. Point any of them at something sustained instead of struck and the grid stops mattering — there the choice is just how coarse you want the re-seating to be.

**Sample Scatter** is the same idea refusing to stop. Every byte of the region is thrown its *own* way, by its own draw, and thrown again from where it belongs on the next step: `$D` keeps each within a 512th of the domain of home, `$E` within a 64th, `$F` within an eighth. The ladder ends at an eighth rather than at some tidier number because that is where the effect ends: throw a byte further than the waveform's own period and it lands among bytes that have nothing to do with it, so every wider setting is the same white noise at the same reduced level. Nothing accumulates here either, so it is not a slow slide into chaos but a chosen amount of it, held for as long as the command stands.

What that *sounds* like is decided by the throw against the sample's own period, and both ends are worth knowing before reaching for it. Throw a byte a short way on material whose waveform is slow next to the throw — a single-cycle wave, a low sustained tone — and the bytes it lands among are its near neighbours: the note keeps its pitch and its level and comes back with a rougher, dirtier waveform. Throw it across many cycles of the source and the bytes it lands among have nothing to do with it: what comes back is noise, several decibels quieter than the source, because the interpolator is averaging things that no longer agree. The three settings are the walk up to that edge, and stop at it.

The far end is **granular synthesis**, taken to the grain size this hardware actually has. A granular engine cuts a sample into grains and sprays their read positions around a playhead; the spray is the control that decides whether the result thickens the source or forgets it. Scatter is that control with the grain shrunk to a single byte — no windows, no envelopes, nothing to tune but how far — so what it sprays is not a cloud of recognisable fragments but the sample's own material re-dealt. `$F` is the honest end of that walk: far enough that the sample's own material is audibly re-dealt, close enough that it is still that sample's material and not the statistics of it. (A jump, by the same measure, is a granular engine with exactly one grain — which is why it stays musical where scatter goes to noise.)

The near end is **wavetable manipulation**, and it is the same idea Sample Subtraction is built on. Konami's SCC work rewrote the 32-byte table under a sounding note to make the timbre move; Subtraction does that to the table's *levels*, sliding every point down together. Scatter does it to the table's *order* — the cycle keeps its length, so the note keeps its pitch, and only the shape inside it is disturbed. Point `3 $0FDy` at a single-cycle waveform and that is exactly what you get: the same note, breaking up.

**The comb** is how a region stops being one place and becomes a *rate*. Every selector above cuts the sample somewhere; the comb cuts the cut, into `2` then `4` then `8` equal chunks and on down to 32768, and keeps every other one. At the coarse end that is an edit — `$F0` is the first half of the loop, `$E0` the second, and a pair of rows can hand a modification from one half of a bar to the other without touching the extent. Two or three rungs down, the chunks are shorter than a note and the alternation is heard as a texture rather than a place. At the fine end the chunks fall under a byte and the comb is the ProTracker artefact the ladder started from — every other byte, ring-modulating the sample against the sampling rate.

Because the ladder is written in **bristles** rather than in bytes, it means the same thing on every instrument: `$F2` is eight chunks of the loop whether the loop is 400 bytes or 40000, so a comb written against a drum loop keeps working when it is pointed at a pad. The even and odd spellings are the same comb read from the other side, which is what makes the pair worth having — `3 $F1xy` and `3 $E1xy` on two rows are the two halves of one gesture, and `2` inverts either.

**Clicks**, finally, are the tax on all of this, and they are paid at the step. Replacing an address mapping between one output sample and the next is a discontinuity by construction: a jump teleports the waveform, a scatter re-deals it, `$9` inverts its polarity. At `$y = $F` that happens every tick, which is what "sample mods click" has always meant. The engine crossfades each step over two milliseconds instead of cutting to it — long enough that the edge is gone, short enough that a beat repeat still lands on the beat. What remains is the effect's own seam, where the region wraps: that one is the modification, not an artefact of it, and it is left alone.

It may look strange compared with conventional effects such as chorus or phaser, but sample-domain manipulation is very much in the tradition of tracker and programmable-sound synthesis: the waveform itself becomes part of the instrument's performance. Between them the operations perform the three things a sample has — its **content** (Invert Loop flips the bytes), its **level** (Subtraction slides them) and its **order** (the rotations step it, Jump throws it whole, Scatter shuffles it apart) — with nothing written to the pool and nothing to undo when the song stops.


**Extended (paired with `:`).** `2 $sexy : $fuuk` and `3 $sexy : $fuuk` — `$se` is unchanged (the region, exactly as above); `$x` and `$y` no longer stand alone, each widened by nibbles borrowed from the paired `:`'s own argument `$fuuk`:

| Field | Width | Made of | Meaning |
|---|---|---|---|
| `$f` | 4 bit | `:`'s high nibble | a further sub-range on top of `$se`'s (below) |
| `$xuu` | 12 bit | `2`/`3`'s `$x` nibble, then `:`'s middle byte (`uu`) | the operation, replacing the base form's 4-bit `$x` |
| `$yk` | 8 bit | `2`/`3`'s `$y` nibble, then `:`'s low nibble (`k`) | the speed, replacing the base form's 4-bit `$y` |

**`$f` — sub-range.** Narrows the extent `$se` already resolved, the same way `$se`'s own `$10`/`$20`..`$32` rows narrow the whole domain:

| `$f` | keeps |
|---|---|
| `$0` | no change |
| `$1` / `$2` | the left / right half of the extent |
| `$3` / `$7` / `$8` | the left / middle / right third |
| `$4` / `$5` / `$6` / `$9` | the leftmost / middle-right / middle (halves 2-3) / rightmost quarter |
| `$A` / `$B` | alternates the extent's two halves, one step at a time — `$A` opens on the first half, `$B` on the second |
| `$C` / `$D` | alternates the extent's odd/even quarters (chunks 1+3 vs 2+4) the same way, `$C` opening on 1+3 |
| `$E` | keeps 4 of every 8 BYTES (`1234----`), independent of the extent's own length |
| `$F` | keeps every other BYTE (`1-3-5-`), independent of the extent's own length |

`$A`..`$D`'s alternation advances once per STEP of the operation (the same clock `$yk` drives) — a byte the region touches this step may not be touched the next, which is what makes the pair a texture rather than a fixed edit. `$1`..`$9` and `$E`/`$F` are static and do not depend on the step count. Every `$f` value is ANDed with `$se`'s own extent-and-comb test: a byte must clear both to be touched.

**`$xuu` — operation, 0x000..0xFFF.** Replaces the base form's 16-entry `$x` table with a much wider one. Entries not listed are reserved (treated as `$100`, no-op):

| Code | Operation |
|---|---|
| `$100` | no-op |
| `$101` | invert loop — the base form's `$1`, bit-flip one byte per step |
| `$102` | funk repeat — the resolved region stands in for `Z $Ffxx`'s own declared loop (its length is the hop, "add replen to repeat"), walked through the WHOLE PHYSICAL SAMPLE exactly as `Z` searches past its loop for room — NOT bounded to the region the way ROL/JUMP/SCATTER are, clocked by THIS command instead |
| `$103` | simply invert — XORs the WHOLE touched region by `$FF` every step (a toggle, not a walk) |
| `$104` | reverse — mirrors the touched region's byte order, toggled every step |
| `$11x` | invert loop, jittered: the walk's next byte is offset by a random throw instead of always "the next one", reach ±100/2^(15−x) % of the domain |
| `$12x` | funk repeat, jittered the same way |
| `$13x` / `$14x` | quantised random jump to 1/N of the region, N indexed by `x` from {2,3,4,5,6,7,8,9,10,12,15,16,18,21,24,32} — `$13x` and `$14x` are the same operation under this command's architecture, which already scopes every address transform to `$se`'s resolved extent; see the implementation note below |
| `$15x` | a BOUNDED jump — thrown to within ±1/N of the region rather than quantised to a slice, N from the same table |
| `$160` | randomly swap one byte pair within the region, per step |
| `$161`..`$16F` | scatter, 16 levels from 1/16384 of the domain up to the whole domain ("fully"), finer than the base form's 3-level `$D`/`$E`/`$F` |
| `$2xx` | rotate the region left by `xx` BYTES per step (a direct count, not the base form's 1/2/4/8 ladder) |
| `$3xx` | rotate right by `xx` bytes — new; the base form has no rotate-right |
| `$4xx` / `$5xx` | rotate left / right by `xx × 256` bytes |
| `$6xx` / `$7xx` | subtract / add `xx` per step (a direct value, not the base form's 2/8/32/128 ladder) — accumulates the same way the base form's SUB does, wrapping through zero |
| `$8xx` | XOR by `xx` per step — new; accumulates by XOR |
| `$90x` / `$91x` | rotate the BITS (not bytes) of every touched byte left / right by `x`, accumulating mod 8 |
| `$920`..`$927` | bitwise NOT / reverse-bits / swap-nibbles / swap-twobits and their compositions (below) |

`$920`..`$927`'s eight codes are three involutions (reverse the 8 bits; swap the two nibbles; swap each adjacent bit pair) and their compositions:

| Code | Byte `abcdefgh` becomes |
|---|---|
| `$920` NOT | `~abcdefgh` |
| `$921` reverse | `hgfedcba` |
| `$922` swap nibbles | `efghabcd` |
| `$923` reverse, then swap nibbles | `dcbahgfe` |
| `$924` swap twobits | `badcfehg` |
| `$925` reverse, then swap twobits | `ghefcdab` |
| `$926` swap nibbles, then swap twobits | `fehgbadc` |
| `$927` all three (they commute) | `cdabghef` |

Unlike a bit-ROTATE, each of these is its own inverse — applying one twice restores the original byte — so a conforming implementation **MUST** treat a step on `$920`..`$927` (and `$103`/`$104`, the same shape) as a TOGGLE: the permutation is either applied to every touched byte or it isn't, and a step flips which. Applying it every step accumulating would just be applying it once, on every OTHER step.

**`$yk` — speed, 0x00..0xFF.** Replaces the base form's 4-bit `$y` (a period in whole ticks, `16 − y`) with a two-digit period in TICKS that can fall UNDER one:

| `$y` | period (ticks) |
|---|---|
| `$0` | `$00` = stop (frozen); `$0k`, k≠0 = `k/16` |
| `$1`..`$E` | `y + k/16` — the same linear formula, continued |
| `$F` | a separate, coarser ladder for periods past the fine ladder's ~15-tick reach: `$F0`=15, `$F1`=16, `$F2`=18, `$F3`=20, `$F4`=22, `$F5`=24, `$F6`=28, `$F7`=32, `$F8`=36, `$F9`=40, `$FA`=44, `$FB`=48, `$FC`=52, `$FD`=56, `$FE`=60, `$FF`=64 |

Because `$yk` can be UNDER one tick, an engine **MUST** clock this command at output-sample resolution rather than once per whole tick (unlike the base form): accumulate output samples against `period_ticks × samples_per_tick`, recomputed every sample the way the row/tick clock itself is (a mid-row tempo change retimes both together), and step when the accumulator crosses it. The reference implementation gives each extended voice its own such accumulator (`core/engine/c/src/tick.c` `te_advance_sample_mod_extended`, driven from `core/engine/c/src/mixer.c`'s per-sample render loop) rather than reusing the base form's per-tick one.

**Implementation notes, and where this deliberately simplifies.**

- `$xuu`, `$yk` and `$f` together replace the base form's `$x` and `$y` for the SAME instrument slot — an instrument still carries only one modification, extended or not, and writing one form clears the other's accumulated state exactly as writing a new base-form operation does.
- `$13x` ("no domain restriction") and `$14x` ("restricted to `$se`+`$f`") are specified as distinct, but this command's own architecture already resolves every address transform against `$se`'s extent (the base form's ROL/JUMP/SCATTER never reach outside it either) — so under this implementation the two codes behave identically. An implementation with a genuinely wider addressing model **MAY** distinguish them; this one does not, and documents the fold rather than leaving it silent.
- The anti-click crossfade (base-form §"A step is crossfaded, not cut") carries over for the operations that replace a whole address or level mapping the same way ROL/JUMP/SCATTER/SUB do: `$2xx`..`$5xx`, `$13x`..`$15x`, `$161`..`$16F`, `$6xx`..`$8xx`. It does **NOT** cover the single-byte-flip and toggle families (`$101`/`$11x` invert, `$102`/`$12x` funk, `$103`/`$104`/`$920`..`$927` toggles, `$160` swap, `$90x`/`$91x` bit-rotate) — none of these replace a whole mapping the way a click-worthy step does; the base form's own INVERT is exempt for the same reason.
- `$102`/`$12x` (funk repeat) walk this command's OWN clock and OWN grid, independent of `Z $Ffxx`'s per-lane one — the two are separate modifications (as the base form's `$1` invert-loop is separate from `S $F0xx`), do not share state, and MAY run on one voice at once (this command's own window is what the voice sounds when they do). Unlike every other `$xuu` code, this one is NOT bounded to `$se`'s resolved extent: the resolved region stands in for `Z`'s own declared loop, so the walk searches the whole physical sample past it exactly as `Z`'s does, using the region's length as the hop. Neither exposes its own hop selector the way `Z`'s `$f` nibble does; the reference implementation walks at the grid's smallest hop, always forward.

## 5 $xxyy and 6 $xxyy — Filter Cutoff/Resonance Control

**Plain.** `5` sets the cutoff and `6` sets the resonance of the instrument's filter directly. When the filter is in ImpulseTracker mode, only the high byte (the `xx` part) is read; when the filter is in SoundFont2 mode, both bytes are read. Argument `$FFFF` resets the parameter to its default value (for both IT and SF2 mode). Every note that shares the instrument is affected — the change is **instrument-wide**, not per-voice. If cutoff vibrato is what you are after, modify the filter envelope directly.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent. The effect has **no memory** (`$0000` is a literal "set to zero", not a recall).

**Implementation.** The effect writes a per-instrument **cutoff / resonance override** that supersedes the value loaded from the instrument record (bytes 182/183, plus 252/253 in SF mode). The argument is decoded in the instrument's active filter mode:

- **ImpulseTracker mode:** only the high byte `$xx` is read (0..254 active; 255 = filter off), matching the 8-bit cutoff/resonance storage. 254 with no resonance sets no filter: a sounding note keeps the one it has (TAUD_ENGINE_SPEC.md §9.1).
- **SoundFont2 mode:** the full 16-bit argument `$xxyy` is read (cutoff in absolute cents, resonance in centibels), matching the 16-bit storage.
- **`$FFFF`** clears the override, restoring the value loaded from the record. The engine **MUST** test for `$FFFF` *before* the mode split, so it is always the reset sentinel regardless of filter mode.

Because the override is instrument-wide, an engine **MUST** apply it to **every note that is already sounding** on that instrument — not only to notes triggered afterwards. The reference engine does this in two parts: (a) it stores the override on the instrument so subsequent triggers seed from it, and (b) it walks the live foreground voices and background ghosts and re-seeds the cutoff/resonance of every voice bound to the affected instrument, forcing a filter-coefficient refresh. A voice with a filter **envelope** recomputes its working cutoff from the (now-overridden) default each tick, so the envelope sweep is rescaled to the new base; a voice without one reads the overridden value directly.

This effect applies to ordinary instruments. When used on a **metainstrument**, the override **MUST** be applied to the constituent instruments all at once — the reference engine fans the write out across the foreground layer plus every layer-child voice sounding on the lane, so the whole stack moves together.

The override is **runtime state**: it persists across rows and pattern boundaries within one playback, but **MUST** be cleared when the song is restarted (so a loop or replay begins from the file defaults) and when a fresh instrument record is uploaded into the slot.

## 7 $xxyy — Pattern Ditto

**Plain.** A per-lane "fill the rest from above" marker: the engine copies the **$xx rows immediately preceding this cell on the same lane** and pastes them $yy times starting on this row. The destination block therefore covers `$xx × $yy` rows beginning at the ditto row inclusive. Any field (note, instrument, vol-column, pan-column, either effect) that the composer has explicitly written into a destination row stays put and patches the corresponding field of the copied source cell — empty fields fall through to the source. The ditto opcode itself is consumed by the marker on its arming row; the rest of that row's columns are patched from the source as usual, so an empty arming row plays back identically to the first row of the source block.

**Effect slots.** `7` works the same in either effect slot, and the cell's other slot stays free for a command of the arming row's own. Where both slots hold one, the first slot's counts. The two slots are a field each: a row's own effect takes the place of the source's in the same slot, and the other slot's is repeated. The one exception is a source cell with a [`:`](#xxxx-interrupt-argument-and-argument-extension) in it, whose argument belongs to the command beside it: its two slots are repeated together, and only on a row with no effect of its own.

**A written nothing.** Effect `0` does nothing whatever its argument, and a slot that holds `0 $xxxx` with any argument but `$0000` is written, not empty. So it takes the place of the one effect the ditto would have put in that slot. The rest of the row is repeated, and the ditto goes on.

For example, with `7 $1003` on row 16, rows 16..63 replay the contents of rows 0..15 three times. A `D $0400` punched onto row 22 simply overrides that effect slot on that destination row; its note/vol/pan still come from the source row 6 (since (22 − 16) mod 16 = 6, and 0 + 6 = source row 6).

Boundary rules:

- The block stops at the end of the pattern: a ditto whose nominal span would overflow the pattern's row count clips silently at the final row.
- `$xx = $00`, `$yy = $00`, and any `$xx` greater than the row index on which the ditto sits are all treated as no-ops — there is nothing valid to copy from.
- A `7` cell appearing inside a source block is **not** recursively expanded: when that source row is pasted into a destination, the slot that holds it is treated as empty. This keeps expansion single-pass and prevents unbounded nesting.
- Flow-control effects (B, C, `S $Bx`, `S $Ex`) that fall inside a source block still fire when their copy lands on a destination row, since the engine sees them as ordinary effect cells after expansion. Composers and compilers **SHOULD NOT** place `S $Bx` loop bounds wholly inside a ditto'd range — the loop counter is per-voice and the same destination row would be revisited twice with the same state.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent. The effect has no memory.

**Implementation.** Per-voice state, all reset on pattern change alongside the existing pattern-loop / fine-pattern-delay clears:

- `dittoActive: bool`
- `dittoSourceStart: int` — first row of the source block (inclusive)
- `dittoLength: int` — $xx, the block size
- `dittoEndRow: int` — last destination row (inclusive)

At the very top of `applyTrackerRow`, before the per-voice reset of row-scope state, build an effective cell view for each voice:

```
raw = patternRows[V.pattern][N]                            # stored cell on row N for voice V
arms(op, arg) = (op == $7 and arg != 0)
arm = raw.effectArg  if arms(raw.effect,  raw.effectArg)
      raw.effectArg2 if arms(raw.effect2, raw.effectArg2)    # else 0

if arm != 0:
    length  = (arm >> 8) & $FF
    repeats =  arm & $FF
    if length > 0 and repeats > 0 and length <= N:
        V.dittoSourceStart = N - length
        V.dittoLength      = length
        V.dittoEndRow      = min(N + length * repeats - 1, patternLength - 1)
        V.dittoActive      = true
    # else: malformed argument — fall through with dittoActive unchanged

armRow = V.dittoSourceStart + V.dittoLength    # always equals the row that armed this ditto

if V.dittoActive and armRow <= N <= V.dittoEndRow:
    srcRow = V.dittoSourceStart + ((N - V.dittoSourceStart) mod V.dittoLength)
    src    = patternRows[V.pattern][srcRow]

    cell.note       = (raw.note != $0000) ? raw.note       : src.note
    cell.instrument = (raw.instrument != 0) ? raw.instrument : src.instrument

    # SEL_FINE / 0 is the canonical no-op encoding for the vol- and pan-columns;
    # any other (selector, value) pair is a write and patches the source.
    cell.vol, cell.volEff = (raw.volEff, raw.vol) != (SEL_FINE, 0)
                            ? (raw.vol, raw.volEff)
                            : (src.vol, src.volEff)
    cell.pan, cell.panEff = (raw.panEff, raw.pan) != (SEL_FINE, 0)
                            ? (raw.pan, raw.panEff)
                            : (src.pan, src.panEff)

    # Each effect slot by itself. A 7 that arms is consumed by the marker, so its
    # slot counts as empty, and source 7-opcodes never propagate (no recursive
    # expansion). A source cell with a `:` lends both its slots or neither.
    own1 = (raw.effect  != 0 or raw.effectArg  != 0) and not arms(raw.effect,  raw.effectArg)
    own2 = (raw.effect2 != 0 or raw.effectArg2 != 0) and not arms(raw.effect2, raw.effectArg2)
    lends = not ((src.effect == ':' or src.effect2 == ':') and (own1 or own2))
    cell.effect,  cell.effectArg  = own1 ? (raw.effect,  raw.effectArg)
                                  : lends and src.effect  != $7 ? (src.effect,  src.effectArg)  : (0, 0)
    cell.effect2, cell.effectArg2 = own2 ? (raw.effect2, raw.effectArg2)
                                  : lends and src.effect2 != $7 ? (src.effect2, src.effectArg2) : (0, 0)

else:
    cell = raw
```

The four ditto fields are not cleared at the natural end of the destination range; they simply stop matching the gating condition once `N` advances past `dittoEndRow`, and a later armer cell in the same pattern overwrites them in place. Explicit clears happen only on cue advance (B / C / natural pattern end) and full playhead reset, alongside the existing pattern-loop counters in `resetPatternLoopState` / `resetParams`.

The rest of `applyTrackerRow` then dispatches on `cell` exactly as for an undittoed row — note triggering, vol/pan column application, and effect handling are unchanged. The expansion mutates the in-memory cell view only; the stored pattern data is never rewritten.

Pattern-delay (`S $Ex`) re-runs `applyTrackerRow` on the same `N` — the ditto bookkeeping is idempotent across those re-entries because `dittoActive`, `dittoSourceStart`, `dittoLength`, and `dittoEndRow` already encode the destination range, and the armer guard `length <= N` makes repeated arming on the same row a no-op (the new state is identical to the old). The `armRow <= N` half of the gating condition is what protects against an `S $Bx` pattern-loop that jumps back to a row sitting strictly before the armer: rather than synthesising from a phantom source slot, the engine falls through to the raw cell.

Effect dispatch sees the synthesised effect, never the literal `7` opcode of the armer cell — `OP_7` therefore exists in the engine's opcode table only as an explicit no-op for the rare malformed-armer fallthrough (`length == 0`, `repeats == 0`, or `length > N`).

## : $xxxx — Interrupt argument, and argument extension

**Plain.** `:` is not a command of its own — it is a 16-bit number that some OTHER part of its row reads. It has two readers, and the row's note column decides which one applies:

- On a row whose note column holds an **interrupt marker** (`Int0`…`IntF`, note words `$0010`…`$001F` — [File Format](TAUD_FILE_FORMAT.md#note-words), [Engine Spec §14](TAUD_ENGINE_SPEC.md#14-interrupts-and-the-host-interface)), `:` is **the interrupt's argument**: the 0…65535 the song hands to whatever program is playing it. This reading works in every format version.
- On any other row, `:` **extends** the argument of the effect sharing its row. That needs a row able to carry two effects at once, as [a pattern cell](TAUD_FILE_FORMAT.md#5-1-the-pattern-cell) can — so in a legacy-format cell, which has one effect slot, or alone in a cell with nothing in the other slot, it is a well-formed but **inert** command, and a conforming engine **MUST** treat it as a no-op there, the same as an unrecognised opcode. `:` in **both** slots of such a row is likewise inert: there is nothing left for it to extend.

The two readings do not compete. `:` on an interrupt row that also sits beside a `J`, `O`, `2`, `3`, `!`, `@` or `/` is read by **both** — once as the interrupt's argument, once as that command's extension — because reading it does not consume it.

**Which slot.** As an extension, `:` is intended to sit in the row's second effect slot, the extended command in the first — `J $xxxx : $yyyy` — but a conforming engine **MUST NOT** depend on that order: `: $yyyy J $xxxx` means exactly the same thing. As an interrupt argument the slot does not matter either, and there is one rule for the one arrangement that has to resolve somehow: where **both** slots of an interrupt row hold a `:`, the engine **MUST** take the FIRST slot's argument and ignore the second's.

These spellings mean the same thing to the engine but not necessarily to a reader, so an editor **SHOULD** flag, by painting the whole 5-character cell in a distinct colour, every `:` whose argument nothing reads: `:` paired with a command that does not read its argument at all on a row that is not an interrupt row (a silent no-op), the second `:` of an interrupt row, and both of them where a non-interrupt row holds two. It **SHOULD** also flag the one arrangement a reader is most likely to misread even though the engine is happy with it — a `:` extending a command from the FIRST slot — along with the command it extends. A `:` that is doing a job, extending from the second slot or carrying an interrupt's argument from either, needs no flag and renders through its ordinary per-field colouring like any other row. The reference implementation is `src/ui/notenames.js` `fxColonWarns`, which returns one flag per slot, painting through `src/ui/cellpaint.js` `paintFxCell` in red.

Seven commands define extended behaviour when paired with `:` — `J`, `O`, `2`, `3`, `!`, `@` and `/` — each described under its own heading, in a subsection headed **Extended (paired with `:`)**. `:` paired with any other effect is defined to do nothing beyond what that effect already does with its own argument; a future item may give another command an extended meaning the same way, without touching this section's mechanism.

**What an interrupt row ignores.** An interrupt marker with no `:` on its row fires with argument `0`, and `: $0000` is the same thing said explicitly — there is no recall and no memory here, so a marker never inherits the previous one's argument. Everything else on the marker's row — the instrument byte, the volume and panning columns, and any effect that is not the `:` being read — is not the interrupt's business: the marker ignores all of it, and each of those columns still does exactly what it would do on any other row.

The one effect that does reach it is `S $Dx`, the note delay, which defers the marker to the tick it names exactly as it defers a key-off or a note cut. Either effect slot may carry it and the `:` the other, in whichever order reads better. A legacy-format song has only one effect slot, so a row there can spell the delay or the argument but not both: a DELAYED marker in that format always fires with argument `0`.

**Compatibility.** Unique to Taud — no ST3/IT/PT/FT2 source ever emits it, and no compiler of another format needs to handle it. Its EXTENSION reading needs the second effect slot, which a legacy-format song does not have; its interrupt-argument reading works in every format version, the marker it serves living in the note column rather than beside it.

**Implementation.** `te_apply_tracker_row` (`core/engine/c/src/row.c`) resolves the pairing once per row, before either effect slot dispatches: if exactly one slot holds `:`, the OTHER slot's dispatch call receives the `:`'s argument as an extra, optional parameter (`ext`); if neither or both slots hold `:`, both dispatch calls receive nothing extra. `:` reaching `te_apply_effect_row` (`core/engine/c/src/effects.c`) in its own slot — unpaired, or paired with another `:` — hits a bare no-op case, which is what makes Format 1/2 inert for free: those formats have no second slot, so `:` can never be anything BUT unpaired there.

The interrupt reading is resolved earlier and independently, in the same function's note handling (`interruptArgOf`): an `Int` marker takes the first slot's argument if that slot holds a `:`, else the second slot's if that one does, else `0`. It only reads, so the pairing resolution above runs afterwards unchanged and one `:` can serve both readers on the same row.

## 8 $xyzz — Bitcrusher

**Plain.** Applies a bitcrusher to the current voice. The crusher has two independent stages — a sample-rate reducer (`zz`, sample-and-hold) and a bit-depth quantiser (`y`) — and shares its clipping mode (`x`) with effect 9 (Overdrive). The two stages are orthogonal: enabling either is sufficient to engage the effect, and either can be active alone.

- **x — clipping mode** (shared with effect 9): `0` clamp (hard limit at ±1.0), `1` fold (ping-pong around ±1.0; values outside the range mirror back symmetrically), `2` wrap (saw-tooth wrap mod 2; ±1 are fixed points so no DC step at the boundary). Values 3..F are reserved and treated as clamp.
- **y — bit depth**, range $1..$F. `0` disables the quantiser stage. `1` reduces the voice to a 1-bit (sign-only) signal. `8..F` are accepted but produce no audible quantisation, since TSVM's mix bus is already 8-bit; they are reserved for future hardware revisions.
- **zz — sample skip**, range $00..$FF. `0` disables skip; non-zero N holds the post-quantiser output for N additional output samples (i.e. emit one fresh sample every N+1). The held value is the bitcrusher's *output*, so the sample-and-hold is downstream of the quantiser and the shared clipper.
- `8 $0000` disables both stages and resets the shared clipping mode to clamp.
- `8 $x000` updates only the shared clipping mode and leaves the active depth/skip undisturbed — useful for switching between clamp/fold/wrap mid-pattern without retyping the whole argument. The same form on effect 9 has identical semantics.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent. The effect has no memory: every cell that names effect 8 **MUST** spell out its full argument (apart from the `$x000` shorthand described above). `8 $1100` ⇒ 1-bit, no skip, fold-clipped — a useful sanity check pattern.

**Implementation.** Per-voice state: `bitcrusherDepth` (0..15; 0 = quantiser off), `bitcrusherSkip` (0..255), `bitcrusherCounter` (mod skip+1), `bitcrusherHeld` (last emitted sample), and `clipMode` (0..2, shared with effect 9). On row parse:

```
on row parse (8 $xyzz):
    voice.clipMode = x & 3
    if arg == $0000:
        voice.bitcrusherDepth = 0
        voice.bitcrusherSkip = 0
        voice.bitcrusherCounter = 0
    else if y == 0 and zz == 0:
        # x000 — clip-mode-only update; preserve depth/skip/counter
        pass
    else:
        voice.bitcrusherDepth = y
        voice.bitcrusherSkip   = zz
        voice.bitcrusherCounter = 0
```

On every output sample, after `applyVoiceFilter` and *after* the overdrive stage of effect 9:

```
on output sample (per voice):
    if voice.bitcrusherCounter == 0:
        s' = sample          # post-overdrive input
        if 1 ≤ voice.bitcrusherDepth ≤ 7:
            s' = clip(s', voice.clipMode)         # ensure in-range before quantising
            levels = (1 << voice.bitcrusherDepth) - 1
            q = round((s' + 1) × 0.5 × levels)    # nearest integer; clamp to [0, levels]
            s' = (q / levels) × 2 - 1
        voice.bitcrusherHeld = s'
        out = s'
    else:
        out = voice.bitcrusherHeld
    if voice.bitcrusherSkip > 0:
        voice.bitcrusherCounter = (voice.bitcrusherCounter + 1) mod (voice.bitcrusherSkip + 1)
```

The clipper is shared between effects 8 and 9 and is implemented as a single helper:

```
clip(x, mode):
    if mode == 1:                        # fold (triangle)
        while x > +1: x = 2 - x
        while x < -1: x = -2 - x
        return x
    if mode == 2:                        # wrap (saw, period 2)
        v = ((x + 1) mod 2 + 2) mod 2
        return v - 1
    return clamp(x, -1, +1)              # mode 0 (and reserved values)
```

The voice-FX state is preserved verbatim by the NNA-ghost copier, so the post-NNA tail of a note keeps the same timbre as the foreground voice that spawned it.

**Metainstruments.** The crusher is the LANE's colouring, not one voice's, so it **MUST** reach every voice the lane is sounding: the foreground layer plus every layer-child voice on it. A crusher already in force when a metainstrument is struck **MUST** likewise be inherited by the layer children the trigger spawns — otherwise only the first layer of a kit is ever crushed, and the rest of it plays through clean.

**Persistence.** Being the lane's colouring is also what scopes its lifetime: the settings survive a note, a note-off and an instrument change, and nothing but another effect-8 cell changes them. A **transport reset** is the exception — a full reset and a play-from-row reset alike **MUST** clear `bitcrusherDepth`, `bitcrusherSkip`, the hold state and the shared `clipMode`, exactly as they return the lane's panning and volume (Engine Spec §15); otherwise a song that crushed once is still crushed on the replay, for every row up to its next effect-8 cell. Effect 9's `overdriveAmp` follows the same rule.

## 9 $x0zz — Overdrive

**Plain.** Amplifies the voice's post-filter signal and routes it through the shared clipper. With `x = 0` (clamp) the effect is a hard-knee soft-clipping distortion; with `x = 1` (fold) it becomes a wave-folder; with `x = 2` (wrap) it produces aggressive aliased fuzz with sawtooth-style discontinuities at the rails. Volume **MUST NOT** be re-normalised after clipping — `9 $00FF` clamp-clipped plays at roughly the same loudness as the dry voice once everything saturates. The middle nibble is reserved and **MUST** be zero.

- **x — clipping mode** (shared with effect 8): `0` clamp, `1` fold, `2` wrap (see effect 8 for the precise transfer functions). Values 3..F are reserved and treated as clamp.
- **zz — amplification index**, range $00..$FF. The applied gain is `(16 + zz) / 16`, so `$00` is 1.0× (effect inactive), `$10` is 2.0× (+6 dBFS), `$F0` is 16.0× (+24 dBFS), and `$FF` is 16.9375× (≈ +24.55 dBFS).
- `9 $0000` resets the overdrive (gain returns to unity, the stage stops processing) **and** resets the shared clipping mode to clamp.
- `9 $x000` updates only the shared clipping mode and leaves the active amplification undisturbed — symmetric with `8 $x000`.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent. The effect has no memory.

**Implementation.** Per-voice state: `overdriveAmp` (0..255; 0 = effect off) and `clipMode` (shared with effect 8). On row parse:

```
on row parse (9 $x0zz):
    voice.clipMode = x & 3
    if arg == $0000:
        voice.overdriveAmp = 0
    else if zz == 0:
        # x000 — clip-mode-only update; preserve amp
        pass
    else:
        voice.overdriveAmp = zz
```

On every output sample, after `applyVoiceFilter` and *before* the bitcrusher stage of effect 8:

```
on output sample (per voice):
    if voice.overdriveAmp > 0:
        sample = sample × (16 + voice.overdriveAmp) / 16
        sample = clip(sample, voice.clipMode)
```

When both effects 8 and 9 are active on the same voice the chain is **filter → overdrive (×gain → clip) → bitcrusher (bit-depth quantise → sample-skip hold)**. Because the clipper is shared, changing `clipMode` from either effect propagates to the other on the next sample — there is one mode per voice, not one per stage.

**Metainstruments.** As with effect 8: the amplification and the clip mode **MUST** be written to every voice the lane is sounding, and a layer child spawned while an overdrive is in force **MUST** start out driven.

## / $vvpp — Put the envelopes on a node

**Plain.** Moves the note now sounding on the lane to another place in its envelopes: the volume envelope to node `$vv`, the panning envelope to node `$pp`. From there each envelope runs on. Nodes are counted from 0, in hexadecimal, so `$00` is the first and `$0A` the eleventh, which the instrument editor's **Node** field calls 10.

- `$FF` leaves that envelope where it is: `/ $03FF` moves the volume envelope alone.
- A number past the envelope's last node means the last node.
- An envelope the instrument does not have is left out.

```
C-4 01  .....
... ..  /00FF    the volume envelope from its start, under the same note
... ..  /FF02    the panning envelope to node 2; the volume goes on as it was
C-4 01  /02FF    a new note that begins at node 2: no attack
```

The command moves the envelope and nothing else. The sample plays on, and a note that has been let go stays let go. The envelope's own **Sustain** and **Loop** still count: from a node inside the loop it goes round as ever, and from one behind the loop, or behind the sustain while the key is held, it goes back into it on the next tick. A volume envelope put on a last node of 0 ends the note, as it does when it gets there by itself.

**Extended (paired with `:`).** `/ $vvpp` with `: $ccff` moves all four envelopes on one row: `$cc` is the pitch envelope's node and `$ff` the filter envelope's. Any of the four bytes may be `$FF`.

An instrument that has only one of the two takes `$cc`, or `$ff` where `$cc` is `$FF`, whichever of the two envelopes it is:

| Written | The one envelope goes to |
|---|---|
| `: $03FF` | node `$03` |
| `: $FF14` | node `$14` |
| `: $0314` | node `$03` |

To stop an envelope on a node, put the command that stops it (`S $7700` for the volume envelope, `S $7900` for the panning envelope, `S $7B00` for the pitch envelope, `S $7D00` for the filter envelope) in the other effect slot. The order does not matter.

**Compatibility.** Unique to Taud. FastTracker 2's `Lxx` counts ticks and not nodes, and is converted to [`Z $DFxx`](#z-dfxx-place-the-envelopes). An export to MOD or IT has no such command: **Export .IT…** leaves it out and says so, and **Export .MOD…** lists it with the other effects ProTracker does not have.

**Implementation.** `te_env_place` (`core/engine/c/src/envelope.c`); [Engine Spec §7.7](TAUD_ENGINE_SPEC.md#7-7-envelope-position). The command acts at the start of the row, after the row's note, in slot order, and has no memory: `/ $0000` is node 0 for both envelopes. Editors **SHOULD** show a `$FF` byte dim, in the `:` beside it too.

- It **MUST** reach every voice sounding the note, layer children and a rack's operands included. Each voice reads the numbers by its own envelopes: its own last node, and its own choice between `$cc` and `$ff`.
- A note delay (`S $Dx00`) holds it back with the rest of its cell.
- A repetition of the row under a pattern delay does not move the envelopes again, except where a note delay strikes the note again.

# The lane's controllers

A player at a MIDI keyboard has more than its keys: a modulation wheel, a breath controller, pressure on a held key, pedals. The commands `!`, `@`, `#`, `$` and `%` set them for a lane, and `^` says how a key is let go. They exist for **sampled instruments that were made to be played that way** — programs of a SoundFont, SFZ or EXS24 library, whose piano has other samples under the pedal and whose strings swell with the wheel — and what each controller does is the instrument's to say. The sustain pedal alone does something for every sampled instrument: it holds its notes.

| Controller | MIDI | Set by |
|---|---|---|
| Modulation | CC 1 | the high byte of `!`, `@` and `#` |
| Breath | CC 2 | the low byte of `@`, the high byte of `%` |
| Aftertouch | channel pressure | the low byte of `!`, the high byte of `$` |
| Foot pedal | CC 4 | the low byte of `$` and `%`; the high byte of a `:` beside a `!` or an `@` |
| Sustain pedal | CC 64 | the low byte of `#`; the low byte of a `:` beside a `!` or an `@` |

Rules they share:

- **Each byte is one value, `$00`…`$7F`.** `$FF` means *leave this one as it is*, so a command can move one of its two controllers alone: `# $FF7F` presses the pedal and does not touch the wheel. `$80`…`$FE` are **INVALID**: the engine **MUST** ignore such a byte as it does `$FF`. An editor **SHOULD** show a `$FF` byte dim and an invalid one in its warning colour.
- **A controller keeps its value** until another command on the lane sets it — through new notes, new instruments and new patterns, as the lane volume does. There is no recall: `$00` is the value 0.
- **They belong to the lane, not to the instrument.** Every voice of the lane answers to them, an old note ringing on under a New Note Action too; the same instrument on another lane does not.
- **They act before the row's note**, which is struck, or let go, under what its own row says.
- **Both effect slots count**: `! $2040` and `$ $FF10` in one cell set modulation, aftertouch and the foot pedal. Where the two slots set the same controller, the second slot's value stands.
- **Only sampled instruments answer.** A layered instrument passes the value on to every sampled layer alike. OPL, PSG and formant instruments and FM racks ignore all of it.

A controller that no command has set stands where the instrument expects it to rest, so an instrument on a lane without these commands sounds as if they did not exist.

**Compatibility.** Unique to Taud. No tracker module has them, and no compiler of another format writes them: a MIDI file's own pedal is played out into longer notes when it is converted ([Conversion Notes §7](TAUD_CONVERSION_NOTES.md)). An export to MOD or IT leaves them out and says so.

**Implementation.** `te_ctl_row` (`core/engine/c/src/control.c`), called by the row pass before its note; [Engine Spec §5.11](TAUD_ENGINE_SPEC.md#5-11-lane-controllers).

## ! $mmaa — Set modulation to $mm and aftertouch to $aa

**Plain.** `$mm` is the modulation wheel, `$aa` how hard the held keys are pressed. On most soundfont programs both deepen the vibrato, up to half a semitone each way at `$7F` unless the program says otherwise; a library may give them anything else, a swell or a brighter filter. `! $40FF` turns the wheel halfway up and leaves the pressure alone.

**Extended (paired with `:`).** `! $mmaa` with `: $ppss` sets four controllers on one row: modulation, aftertouch, the foot pedal `$pp` and the sustain pedal `$ss`. Any of the four bytes may be `$FF`.

## @ $mmbb — Set modulation to $mm and breath to $bb

**Plain.** `$mm` is the modulation wheel, `$bb` the breath controller, which wind and string libraries use for how strongly a note is blown or bowed.

**Extended (paired with `:`).** `@ $mmbb` with `: $ppss` sets four controllers on one row: modulation, breath, the foot pedal `$pp` and the sustain pedal `$ss`. Any of the four bytes may be `$FF`.

## # $mmss — Set modulation to $mm and the sustain pedal to $ss

**Plain.** `$mm` is the modulation wheel, `$ss` the sustain pedal: `$40` and above is **down**, below it is **up**. `# $FF7F` presses it, `# $FF00` lets it up.

While the pedal is down, a key-off on the lane does not release the note: it is **held**, sounding on, until the pedal comes up, and every held note is then released at once. A note cut and a note fade act at once all the same. A new note on the lane ends the old one as the instrument's New Note Action says; with *Continue* or *Key off* the old note rings on under the pedal, as a piano's does.

An instrument may also have sounds of its own for the pedal: samples recorded with the dampers lifted, played by the notes struck while it is down, or the noise of the pedal itself, played as it moves. Such sounds come with an SFZ or EXS24 library's program ([Sound Archive §9.7](TAUD_SOUND_ARCHIVE.md#9-7-controllers)).

`S $7100` and `S $7200` are not this pedal: they act once, on the notes already in the background, and hold nothing that follows.

## $ $aapp — Set aftertouch to $aa and the foot pedal to $pp

**Plain.** `$aa` is how hard the held keys are pressed, `$pp` the foot pedal, a continuous one: libraries put a swell or a filter on it.

## % $bbpp — Set breath to $bb and the foot pedal to $pp

**Plain.** `$bb` is the breath controller, `$pp` the foot pedal.

## ^ $ddrr — Delay this row's key-off by $dd ticks, at release velocity $rr

**Plain.** For a row with a key-off in its note column. `$dd` is how many ticks into the row the key is let go, `$00` being at once, and `$rr` how fast it comes up: a slow release (`$10`) lets a damper down softly, a fast one (`$70`) snaps it. `^ $0320` lets the key go three ticks into the row, gently; `^ $FF20` changes only the velocity.

The release velocity is the volume of the instrument's release sound where it has one ([Engine Spec §5.10](TAUD_ENGINE_SPEC.md#5-10-release-triggers)); without the command the release takes the volume its note was struck at. An instrument without a release sound does not hear it. A key-off the sustain pedal holds keeps its velocity until the pedal lets the note go.

`^` is not remembered by the next row. A `$dd` of the row's length or more never acts, as a note delay past the row's end does not. On a row that also has a note delay (`S $Dxny`), the note delay's tick is the one that counts.

## a $xxxx … z $xxxx — Play the note through articulation a … z

**Plain.** A lower-case letter is a command the **project** defines: an [articulation](TAUD_FILE_FORMAT.md#9-26-pefc-articulations), made on the Articulations tab and saved in the file. One turns its note into a chord, an arpeggio, a phrase of its own, two rhythms against each other or a run of echoes; another bends the note's pitch, volume, pan or filter. What the four digits do is the articulation's to say: it shares them out among up to four controls (`$AAAA`, `$AAAB`, `$AABB`, `$AABC` or `$ABCD`), and each control moves one thing, from one value to another.

- **Beside a note**, the note is played through the articulation, for as long as the note lasts. A note without the letter plays as any other: there is nothing to switch off.
- **Without a note**, the command gives the note that is sounding a new argument. If that note is not being played through the articulation yet, the articulation takes it over from there.
- **Both effect slots count.** `a $0000` and `p $C000` in one cell play the note through both: one may play the notes while the other bends them. Where both play notes, the second slot's does.
- **The lane's other effects reach every note it plays**: slides, vibrato, tremolo, the volume and panning columns, `S $Cx`, `Q`. A key-off lets them all go; a new note on the lane ends them as the instrument's New Note Action says. Echoes already thrown ring on.
- There is no recall: `$0000` is the argument 0, with every control at its beginning.
- A letter the project has no articulation for does nothing, and its note plays plain.

**Compatibility.** Unique to Taud. An export to MOD or IT leaves these commands out and says so, and their notes play plain there.

**Implementation.** `te_fx_cell`, `te_fx_strike` and `te_fx_commands` (`core/engine/c/src/articulation.c`), called by the row pass around its note event; [Engine Spec §5.12](TAUD_ENGINE_SPEC.md#5-12-articulations). The opcodes are the letter's ASCII code plus `$80`.

# The S subcommand family

S is a multiplexing opcode; the **high nibble of the high byte** selects the sub-effect, and the remainder is the sub-argument.

## S $0x00 — Amiga LPF/LED Switch

**Plain.** `$0100` turns filter off; `$0000` turns it on. The parameter of the filter is dependent on the current interpolation mode: follows Amiga 1200 LPF on 1200 mode, Amiga 500 LPF on 500 mode. For other interpolation modes, this command is no-op. (see § Effects that modifies global behaviour)

**Compatibility.** ST3/IT `S00`/`S01` and PT `E00`/`E01` map directly. To actually hear the effect, the interpolation mode **MUST** be set to one of the two Amiga modes.

**Implementation.** Per-playhead boolean `ledFilterOn` (default off). Writes from row are gated on `interpolationMode ∈ {Amiga 500, Amiga 1200}`; in linear / no-interp / default modes the filter chain is bypassed entirely so the toggle is a silent no-op. The post-mix LPF chain runs on the stereo bus (left/right state per playhead) before dithering: in Amiga 500 mode a 1-pole RC LPF (R = 360 Ω, C = 0.1 µF, fc ≈ 4421 Hz) is always applied; in Amiga 1200 mode that LPF is bypassed (cutoff ~34 kHz, above Nyquist at any rate the engine runs at). When the LED toggle is on, an additional 2-pole Sallen-Key LPF (R1=R2=10 kΩ, C1=6800 pF, C2=3900 pF, fc ≈ 3091 Hz, Q ≈ 0.660) is run after the mode LPF. Coefficients precomputed once at the running SAMPLING_RATE (recomputed if it moves, so both corners stay at their analogue frequencies); recurrence follows musicdsp.org #38, with the corner and Q given here.

## S $1x00 — PT/ST3/IT Glissando control

**Plain.** `$1000` turns glissando off; `$1100` turns it on. When on, tone portamento (G) output **MUST** be quantised to the nearest semitone ($0155 approximation) before being sent to the mixer. The internal G pitch counter **MUST** still advance smoothly; only the audible pitch steps. **This command is implemented solely for ST3/IT compatibility** and therefore only works in 12-TET context.

**Compatibility.** ST3/IT `S10`/`S11` and PT `E30`/`E31` maps directly. In Taud, "nearest semitone" uses the best integer approximation: round `pitch / $155` to the nearest integer, multiply by $155; equivalently, `snapped = (pitch + $AB) / $155 × $155`. Because $155 is an approximation of 4096/12, accumulated rounding across many octaves will drift by up to a few cents; this is documented behaviour and intentional given the microtonal grid.

**Implementation.** Maintain a per-lane boolean `glissando_on`. When G updates `pitch`, if `glissando_on` is set, compute `display_pitch = round(pitch × 12 / 4096) × 4096 / 12` (using integer division with rounding) and send `display_pitch` to the mixer; otherwise send `pitch` directly.

## S $2x00 — Set fine-tune

**Plain.** Overrides the current note's fine-tune by applying a fixed pitch offset. The index `$x` selects one of sixteen predefined pitch offsets, following ScreamTracker 3's Hz-based fine-tune table but expressed directly in note-word units. This command is implemented for ST3 compatibility.

**Compatibility.** The index scheme matches ST3 exactly: `$8` is the baseline (no change), `$0..$7` are progressively flatter, `$9..$F` are progressively sharper. The Hz reference values come from the ST3 User's Manual and are reproduced here for auditability; the Taud offset is `log2(Hz / 8363) × 4096`, rounded to the nearest integer. **Compilers SHOULD apply the offset to the note value directly.**

| $x | Reference Hz | Taud offset |
|---|---|---|
| $0 | 7895 | −$0154 |
| $1 | 7941 | −$0132 |
| $2 | 7985 | −$0111 |
| $3 | 8046 | −$00E4 |
| $4 | 8107 | −$00B8 |
| $5 | 8169 | −$008B |
| $6 | 8232 | −$005D |
| $7 | 8280 | −$003B |
| $8 | 8363 | $0000 |
| $9 | 8413 | +$0023 |
| $A | 8463 | +$0046 |
| $B | 8529 | +$0074 |
| $C | 8581 | +$0098 |
| $D | 8651 | +$00C8 |
| $E | 8723 | +$00F9 |
| $F | 8757 | +$0110 |

ProTracker `E5x` is not the same index. Its nibble is signed — 0 is no finetune, 8…15 are −8…−1 eighths of a semitone — and it **replaces** the sample's own finetune, where this command is added to it. With the sample's finetune in the instrument, `E5x` is `S $2n00` with `n = 8 + x − f`, both read as signed; where that leaves 0…15, move the note.

**Implementation.** On the row, look up the offset from the table and add it to the lane's base pitch before any other per-tick effect processes. The offset persists until another S $2x command or a note-reset event.

## S $3xyy — Vibrato LFO waveform

**Plain.** Selects the shape of the vibrato (H and U) oscillator, and where in it the vibrato starts.

| $x | Waveform | Retrigger on new note? |
|---|---|---|
| $0 | Sine | Yes |
| $1 | Ramp down (sawtooth) | Yes |
| $2 | Square | Yes |
| $3 | Random | Yes |
| $4 | Sine | No |
| $5 | Ramp down | No |
| $6 | Square | No |
| $7 | Random | No |
| $8 | Ramp up | Yes |
| $9 | Square, up only | Yes |
| $A | Square, down only | Yes |
| $B | Smooth random | Yes |
| $C | Ramp up | No |
| $D | Square, up only | No |
| $E | Square, down only | No |
| $F | Smooth random | No |

`$yy` bit 7 (`$80`) starts the shape **half a cycle on**. Bit 6 (`$40`) makes the vibrato **wide**: H, U and K on the lane swing four times as far, H to 6 semitones each way, until the next `S $3xyy` without it. `S $3040` is a wide sine, `S $30C0` the same down first. The other bits are reserved, write 0. Each shape, as it plays:

| Command | Shape |
|---|---|
| `S $3000` | Sine, up first |
| `S $3080` | Sine, down first |
| `S $3100` | Ramp down, from the top |
| `S $3180` | Ramp down, from the middle |
| `S $3800` | Ramp up, from the bottom |
| `S $3880` | Ramp up, from the middle |
| `S $3200` | Square, up first (above and below the note) |
| `S $3280` | Square, down first |
| `S $3900` | Square, up for half a cycle, then on the note |
| `S $3A00` | Square, down for half a cycle, then on the note |
| `S $3300` | Random: a fresh value every tick, whatever the speed |
| `S $3B00` | Smooth random: wanders from one random value to the next, two a cycle, eased in and out at the speed's pace |

A positive LFO raises the pitch.

Smooth random is the shape of a synthesiser's "smooth random" LFO, such as Logic's: a vibrato that drifts like a singer's rather than one that wobbles like a machine, a tremolo that breathes, a panbrello that wanders. With `$B` each new note sets it out from the note's own pitch again; with `$F` it carries on from wherever it had wandered.

**Compatibility.** Every tracker's shapes have an exact command:

| Tracker | `0` | `1` | `2` | `3` |
|---|---|---|---|---|
| ProTracker `E4x`, FastTracker 2 `E4x` | `S $3080` | `S $3180` | `S $3280` | `S $3280` (no random) |
| Scream Tracker 3 `S3x` | `S $3080` | `S $3100` | `S $3A00` | `S $3300` |
| Impulse Tracker `S3x` | `S $3000` | `S $3100` | `S $3900` | `S $3300` |
| Impulse Tracker `S3x`, Old Effects on | `S $3080` | `S $3800` | `S $3A00` | `S $3300` |

ProTracker's and FastTracker 2's `$4`…`$7` (no restart) map to `$4`…`$7`, `$C`…`$E` alike; Scream Tracker 3 restarts the vibrato at every note whatever its `S3x` says (its `S34`…`S37` only skip a restart Taud does not make), so they map as `S30`…`S33`. ProTracker, FastTracker 2 and Scream Tracker 3 bend the pitch DOWN first where Taud bends it up, so their default sine is `S $3080`, not Taud's default: a compiler writes it beside every vibrato, in the second effect column, so that playback started anywhere hears it. Impulse Tracker has no `S34` and up (it ignores them), and with Old Effects its vibrato is turned over. Its vibrato starts over only at a note with `H` or `U` beside it, Taud's at every note: that is on purpose, and a compiler leaves it so. Scream Tracker 3's random is its sine read at a counter that jumps, and its ramp starts on the middle line for one step — both approximate.

A depth past H's `$FF` is a wide one of a quarter of it, which ProTracker and FastTracker 2 need for their deepest vibratos on high notes. A compiler **SHOULD** write the bit only there, and **MUST** then write the `S $3xyy` of the lane's next vibrato that is not so deep without it.

**Implementation.** Store `vibrato_wide` = `$yy & $40`, which takes 2 from H's, U's and K's shift, and `vibrato_waveform` = 4, 5, 6 or 7 when `$x & $8` (by `$x & $3`: 0 gives 4, 1 gives 5, 2 gives 6, 3 gives 7), else `$x & $3`, plus 8 when `$yy & $80`; and `vibrato_retrigger = (($x & $4) == 0)` for the lane. The ramp-down shape is `$7F − ((pos & $3F) << 2)` across one logical cycle, the ramp up its negation; the square shape is `sign(sine(pos)) × $7F`, the square up only `$7F` for the first half and 0 for the second, the square down only its negation; random draws a fresh `rand() & $FF − $80` every tick; smooth random draws one each half cycle and eases into it, keeping its course in state of its own ([Engine Specification §6.2](TAUD_ENGINE_SPEC.md#6-2-the-lfo)). Half a cycle on reads the table at `(index + 32) & 63`, and does nothing to either random. On a new note, if `vibrato_retrigger` is true, reset `lfo_pos = 0` and the smooth random's course.

## S $4xyy — Tremolo LFO waveform

**Plain.** Selects the shape of the tremolo (R) oscillator; value encoding is identical to `S $3xyy`, half a cycle on included, but for the wide bit, which is the vibrato's alone and reserved here. A positive LFO raises the volume.

**Compatibility.** ProTracker `E7x` and FastTracker 2 `E7x` map directly, but for `$3`, a square there, and `$1`. Their ramp climbs from the volume for half its cycle, which is Taud's ramp up half a cycle on (`S $4880`), and falls from the volume for the other half, which is its ramp down (`S $4100`); and both halves run backwards while the channel's **vibrato** stands past half its own cycle, a slip of ProTracker's that FastTracker 2 copied. A compiler **SHOULD** follow both positions and write beside each `R` the ramp that comes nearest. Scream Tracker 3's tremolo is not its vibrato turned over: `S4x` plays a sine up first (`S $4000`), a ramp up from the bottom (`S $4800`), a square up only (`S $4900`) or its random (`S $4300`). Impulse Tracker's `S4x` maps as its `S3x` does without Old Effects (its square is up only), but no note restarts its tremolo: a compiler **SHOULD** write the form that keeps the phase (`S $4400` for the sine) beside every `R`.

**Implementation.** As for `S $3xyy`, but applied to R's separate state (`tremolo_waveform`, `tremolo_retrigger`, and tremolo `lfo_pos`).

## S $5xyy — Panbrello LFO waveform

**Plain.** Selects the shape of the panbrello (Y) oscillator; value encoding is identical to `S $3xyy`, half a cycle on included, but for the wide bit, reserved here. Unlike the other two it also **starts the oscillator over** where it stands, unless `$x` has bit 2 (`$4`): that form changes the shape and keeps the phase. With **random**, `S $5300`, `Y`'s speed says for how many ticks each value is held: `Y $0Fyy` jumps every 15 ticks, `Y $01yy` on every one.

**Compatibility.** Impulse Tracker's `S5x` sets the shape and puts its panbrello back at the start of its cycle (its `S3x` and `S4x` only set the shape), and no note does. Its random shape holds each value for `x` ticks of `Yxy` too, which its vibrato and tremolo do not. So `S5x` maps as `S3x` does without Old Effects, to the form that starts over, and a compiler **SHOULD** write the form that keeps the phase (`S $5400` for the sine) beside every `Y`.

**Implementation.** As for `S $3xyy`, but applied to Y's separate state (`panbrello_waveform`, `panbrello_retrigger`, panbrello `lfo_pos` and `panbrello_offset`). With bit 2 of `$x` clear, `lfo_pos` = 0 and smooth random is made fresh, on the tick the command acts, and so they are where the shape changes to random or from it, which counts ticks in `lfo_pos`; `panbrello_offset` stays until the next `Y`.

## S $6x00 — Fine pattern delay

**Plain.** Extends the current row by $x ticks. If multiple S6x commands are on the same row, the sum of their parameters is used.

**Compatibility.** IT `S6x` maps directly.

**Implementation.** Maintain a per-row accumulator `fine_delay_extra` on the tracker state, initialised to 0 at the start of every row parse (including pattern-delay repetitions caused by S $Ex). Each S $6x command encountered during the row scan adds `$x` to `fine_delay_extra`. The row then runs for `speed + fine_delay_extra` ticks instead of the usual `speed` ticks before advancing to the next row.

```
on row parse (S $6x):
    fine_delay_extra += x       # sum across all lanes

row ends when:
    tick_in_row >= ticks_per_row + fine_delay_extra
```

S $6x and S $Ex are orthogonal: when S $Ex is active the current row repeats `$x` additional times, and each repetition is itself extended by `fine_delay_extra` (re-accumulated from the same row's S $6x commands). There is no memory for S $6x; `$x == 0` is a no-op.

## S $7x00 — Note/Instrument actions

**Plain.** Performs following action to the note.

| $x | Operation | Description |
|---|---|---|
| $0 | Past Note Cut | Cuts all notes playing as a result of New Note Actions on the current lane |
| $1 | Past Key-off | Sends a Key-off to all notes playing as a result of New Note Actions on the current lane |
| $2 | Past Note Fade | Fades out all notes playing as a result of New Note Actions on the current lane |
| $3 | NNA Note Cut | Sets the currently active note's New Note Action to Note Cut |
| $4 | NNA Note Continue | Sets the currently active note's New Note Action to Continue |
| $5 | NNA Key-off | Sets the currently active note's New Note Action to Key-off |
| $6 | NNA Note Fade | Sets the currently active note's New Note Action to Note Fade |
| $7 | Volume Envelope Off | Disables the currently active note's volume envelope |
| $8 | Volume Envelope On | Enables the currently active note's volume envelope |
| $9 | Panning Envelope Off | Disables the currently active note's panning envelope |
| $A | Panning Envelope On | Enables the currently active note's panning envelope |
| $B | Pitch Envelope Off | Disables the currently active note's pitch or filter envelope |
| $C | Pitch Envelope On | Enables the currently active note's pitch envelope  |
| $D | Filter Envelope Off | Disables the currently active note's filter envelope |
| $E | Filter Envelope On | Enables the currently active note's filter envelope  |

When the instrument have both pitch and filter envelopes defined, $B/$C toggles pitch envelope only.

**Compatibility.** For $x in 0..$C, IT `S7x` maps directly. $D and $E differs from MPTM and unique to Taud

**Implementation.** Engines maintain a *mixer-private* background-voice pool per playhead, separate from the addressable foreground voices. When a fresh note retriggers a still-active foreground voice, the engine reads the effective NNA — the per-voice override set by `S $73..$76` if present, otherwise the instrument's default NNA (instrument record byte 186, low two bits) — and acts on the displaced voice as follows:

- **Note Cut (1):** discard the foreground state; the clone exists only long enough to ramp out under the incoming note's attack, so the hand-over is a crossfade and not a splice.
- **Key-off (0):** clone the foreground voice into the background pool and set its key-off flag, releasing any sustain loop. The clone's volume envelope plays out and fadeout decays from full.
- **Continue (2):** clone the foreground voice into the background pool unchanged; envelopes and sample position continue from where they were.
- **Note Fade (3):** clone the foreground voice into the background pool and immediately begin fadeout decay without releasing sustain. The volume envelope keeps looping its sustain region while fadeoutVolume drains to zero.
- **Release (4):** Key-off, and the release begins at once — the volume envelope playhead jumps straight to the sustain-end node instead of walking whatever pre-sustain nodes it had not reached. Read the NNA as the single five-value field it is ([TAUD_FILE_FORMAT.md](TAUD_FILE_FORMAT.md) byte 186): its high bit sits at bit 5 with the two low bits at 0-1, and treating that high bit as a separate flag invents actions the format does not define.

Note Fade and Key-off are distinct: Note Fade does **not** set key-off, so the volume envelope's sustain loop continues to cycle; Key-off does set key-off, breaking sustain. Both share the same fadeout slope (`volumeFadeoutLow + (fadeoutHigh & 0x0F << 8)` units per tick out of 1024).

The background pool is reaped when a ghost's `fadeoutVolume` drops to zero or its sample finishes (non-looping). Pool size is implementation-defined; the reference engine caps it at 64 ghosts per playhead and evicts the oldest on overflow. Background voices receive only passive per-tick maintenance (envelope advance, fadeout decay, auto-vibrato, filter coefficient refresh) — no row-driven effects (vibrato/tremolo/arpeggio/Q-retrigger/cut/delay) ever target them, since they are not addressable from the pattern.

`S $70..$72` (Past Note Cut/Off/Fade) operate on every ghost whose `sourceChannel` matches the issuing lane: $70 drops them outright, $71 sets key-off on each, $72 begins fadeout on each.

`S $73..$76` write the per-voice NNA override on the **currently active foreground voice** so that *its* next NNA event uses the overridden action. The override is cleared on every fresh trigger. On a metainstrument's lane it commands every voice sounding the note, not the foreground alone — see the metainstrument note at the end of this section.

`S $Dxn1` with `$n` = 4 is the **forced Release**: it performs the sustain-end jump for this note whatever the instrument's own New Note Action says. That matters because Release is the fifth NNA and so excludes the other four — an instrument that must be **Note Cut** when displaced cannot also be Release, and this is how a pattern gives one note of it a MIDI-shaped release anyway. Being a command about the note, it **MUST** reach every voice sounding it, layer children and rack operands included: handing each child its own instrument's answer instead is handing it the very answer the command overrides. `$y` cannot be 0 (a zero `$y` carries no action), so the earliest a lift can land is one tick after the row.

For an instrument that wants that release on **every** note rather than on one, its New Note Action is the place to say it (byte 186). Where a note may be let go at any level, as a struck string's is, the Volume Fadeout is the better tool: it has no playhead, so on key-off it drains from wherever the note had got to, at a rate the record states. [TAUD_CONVERSION_NOTES §7.5](TAUD_CONVERSION_NOTES.md#7-5-the-adsr-mapping) uses both to carry a SoundFont's release, by whether the sound holds or falls.

`S $77..$7E` toggle an envelope on the currently active voice. The engine **MUST** keep **four independent gates** — volume, panning, pitch, filter — so the four pairs act on disjoint state:

- `$77 / $78` — volume envelope off / on.
- `$79 / $7A` — panning envelope off / on.
- `$7B / $7C` — **pitch** envelope off / on, *when the instrument defines a pitch envelope*. On an instrument that defines only a filter envelope (the IT case where the single pitch/filter slot is flagged as a filter env), `$7B / $7C` fall back to toggling that filter envelope — this is the IT "pitch or filter envelope" semantics. When the instrument defines **both** envelopes, `$7B / $7C` toggle the pitch gate only and leave the filter gate untouched.
- `$7D / $7E` — **filter** envelope off / on (Taud-specific; differs from MPTM). These always target the filter gate regardless of what else is defined.

A gate stops the envelope's **motion**. While it is off the envelope does not advance, and the value it gave on the tick before the command **MUST** stay in force; when it comes on again the envelope goes on from where it stopped. An envelope stopped on the tick its note is struck has given nothing yet and holds its neutral value (volume 1.0, pan, pitch and filter 0.5). This is Impulse Tracker's rule (`IT_MUSIC.ASM` `UpdateInstruments`: the flag guards the envelope's update, not its use).

Because the engine resolves the byte-19 and byte-197 envelope slots into explicit pitch and filter roles at trigger time (by reading each slot's `m`-bit — the slot order is undefined: on some songs offset 19 is the pitch env, on others it is the filter env), the `$7B`/`$7C` vs `$7D`/`$7E` dispatch reads those resolved roles directly and does not re-inspect the `m`-bits per event.

Effect $7..$E applies to ordinary instruments. When used on a metainstrument, the effect **MUST** be applied onto the constituent instruments all at once — the reference engine fans the toggle out across the foreground layer plus every layer-child voice sounding on the lane.

Effect $0..$2 is a **no-op** on metainstruments: a live meta's layer-child voices are themselves background voices, so a Past-Note action would otherwise cull the very layers that make up the sounding note.

**$3..$6 are not**, and an engine that lumps them in with the past-note actions has made the pattern unable to say anything about how a metainstrument's note ends. They arm nothing but what the note's NEXT displacement does to it, and a metainstrument is ONE note — so the override the pattern writes **MUST** command the whole of it: the foreground voice and every layer child, in place of each one's own instrument NNA. `S $74` that reached layer 0 alone would hold half a kit and cut the rest, which is not a reading of "continue". The override is per-note as always, cleared by the next fresh trigger, and a voice released while it stood keeps whatever it was given.

On an **FM rack** the same words reach the principal, which is the lane's own voice, and the rack is then released whole — operands included ([TAUD_ENGINE_SPEC §5.5.1](TAUD_ENGINE_SPEC.md)).

**Which voices count as "sounding this note"** matters here and in every fan-out above: the foreground voice, its layer children, and a live rack's operands. A rack that has already been released and is ringing in the background is **NOT** one of them, even though its operands still name the lane that spawned them — a background voice takes no row-driven effect, and a crusher written on the next row reaching back into a note the pattern has let go is the bug that rule prevents.

## S $80xx — Set lane pan position

**Plain.** Sets `channel_pan` (§3a) to `$xx`, with $00 being full left and $FF being full right. $80 is centre. It writes the LANE axis, so it places the part and leaves each note's own offset — an Ixmp zone pan, a panning-column SET — standing on top of it: over a zone-panned instrument this command rotates the whole arrangement rather than collapsing it. A panning-column SET on the same row is not a conflict and both **MUST** apply; the two address different registers.

In surround mode, the lower 9 bits encodes angle, $000 being left (0°), $080 being front (90°), $100 being right (180°), $180 being behind (270°), $1FF being almost left (~360°). The angle therefore runs CLOCKWISE seen from above, and its low 8 bits are exactly the stereo pan byte — `S $80xx` keeps its old meaning and lands on the front semicircle.

**Compatibility.** IT `Xxx` maps directly. ST3 `S8x` uses a 4-bit value. Convert by nibble-repeat: ST3 `S83` → Taud `S $8033`. ProTracker `8xx` (fine pan) and `E8x` (coarse pan) both map into Taud's 8-bit pan — the ProTracker 8-bit form maps directly; the 4-bit form nibble-repeats. All four source commands write one lane pan register, and this is the command that means what they meant. The panning column's SET is the per-NOTE axis (§3a), which **adds** to this one: a compiler that puts the channel's own place in the column **MUST** put these there as well (`mod2taud` and `s3m2taud` do), and one that writes them here **MUST** leave the column at the centre. An S3M's `Xxx` has seven bits: double it.

**Implementation.** Write `channel_pan = arg & $FF`. The mixer sums it with `note_pan` and the pan envelope (§3a) and applies the equal-energy law to the total: `left_gain = cos(π × position ÷ 512)`, `right_gain = sin(π × position ÷ 512)`, both before the global volume stage.

## S $9xxx — Formant control

**Plain.** On a formant instrument (a type-1 metainstrument), says three things about the note's vowel that `S $Afgr` does not: whether it is nasalised, whether it is r-coloured, and how long the note's glides take — and lets the note move into its coda, and hold it, while the key is still held.

| Argument | Effect |
|---|---|
| `S $900x` | The vowel **nasalised** when `$x`'s bit 1 is set, **r-coloured** when its bit 0 is: `S $9000` neither, `S $9001` r-coloured, `S $9002` nasalised, `S $9003` both |
| `S $901x` | The same, and **into the coda now**, held while the key is |
| `S $91xx` | The note's **glide time**, `$xx` steps of 2 ms |

The two bits SET the vowel, whatever the instrument says: `S $9002` is a nasalised vowel that is not r-coloured even on an instrument whose vowel is, and `S $9000` makes the vowel plain. Written on the row that triggers the note, they are the note's from its very start, the consonants included — a consonant before a nasalised vowel already lowers the velum for it. Written later, the vowel glides there over the note's glide time, as `S $Afgr` moves it.

The coda bit moves the vowel into the coda's consonant now, as letting the key go would, while the key is still held — and then HOLDS the consonant for as long as the key is: "nal" goes on singing its [l], "nan" hums its [n], a [s] hisses, a [t] holds its closure and a trill goes on trilling. The key-off lets the consonant go as a coda always ends — the [l] fades, the [t] bursts — and the note ends with it; it reaches the instrument's envelopes and fadeout as any key-off does. Since the bits are set with it, a nasalised vowel that runs into its coda is `S $9012` — `S $9010` raises the velum on its way. Written during the onset, the coda waits for the vowel, as a key-off does; on a syllable with no coda, or a note already fading, the bit does nothing.

`S $91xx` takes the place of the instrument's **vowel glide** for this note: the time `S $Afgr` takes to move the vowel, and `S $900x` to nasalise it or r-colour it. A glide under way covers the rest of its way in the new time, so `S $91xx` works the same written before the command it times or after it — in the other effect column of the same row, say — and `S $9100` finishes a glide at once.

All of it is the NOTE's: the next note starts from the instrument again, and `Q`'s retrigger keeps it. Every other argument is **RESERVED** and does nothing, and on any other instrument the command does nothing.

**Compatibility.** Taud only. IT's `S9x` (sound control: surround and reverb switches) is a different command, and a compiler drops it.

**Implementation.** Nasalisation and r-colouring are each an AMOUNT, 0…1, that the tract reads at every control update; without a command it is the record's bit as it stands (TAUD_FILE_FORMAT.md §7.6), so an edit is heard on a sounding note. `S $90kx` gives the note amounts of its own — bit 1 the nasalisation's target, bit 0 the r-colouring's — which edits no longer move. Before the voice's first control update — the trigger row — each is set outright, and a changed nasality builds the syllable again; otherwise each glides linearly from where it stands over the note's glide time, restarted by each new command, the last step landing exactly. Bit 4 (`k`) is a key-off for the tract alone: the coda starts at the first update in the vowel — or at a held nucleus — as a key-off would start it, built from the nasality the vowel has then; the voice's envelopes and fadeout are not keyed off. While the voice is not keyed off, the coda's clock stops at its **hold point** — a nasal or an approximant at the end of its murmur, a fricative or an aspirate at the end of its hiss, a stop or an affricate in its closure 1 ms before the release, a tap just after its tap, a trill repeating its last whole cycle — and the voice goes on sounding there; the key-off lets the clock run on to the coda's end, which ends the note. A coda whose hold point is its end (an unreleased voiceless stop, a glottal stop) ends there as before. Bits 2, 3 and 5…7 must be 0, or the command is reserved. `S $91xx` sets the note's glide time to `$xx × 2` ms, and every glide still under way — the vowel's, each amount's — re-aims from where it stands to cover the rest in that time. Every voice sounding the note takes it, layer children included. See TAUD_ENGINE_SPEC.md §5.5.3.

## S $Axxx — Instrument Sound Control

**Plain.** One command whose argument the INSTRUMENT reads: each kind of instrument that takes it says below what its three digits mean, and on any other instrument it does nothing. The kinds that take it are the ones with a sound of their own to control — a formant instrument's vowel, a PSG instrument's oscillators, an FM rack's operators — so a pattern can play with the part of the sound that makes the instrument what it is, without a command per kind.

**Compatibility.** Taud only.

**Implementation.** The engine dispatches on what the lane's note is sounding: an FM rack takes the command whole (its operators take nothing from it on their own account); otherwise every voice sounding the note reads it as its own instrument says.

### On a formant instrument — `S $Afgr`, the vowel

**Plain.** On a formant instrument (a type-1 metainstrument), moves the vowel the note is singing: `$f` is its openness, `$g` its frontness and `$r` its roundness, each 0…F. Openness and frontness are where the tongue is, roundness what the lips do. Openness 0 is a close vowel like [i] or [u], F an open one like [a]; frontness 0 is a back vowel ([u] [o] [ɔ], or [ɯ] [ɤ] [ʌ] with the lips spread), F a front one ([i] [e] [ɛ]); roundness 0 is spread lips, F rounded — the same tongue that sings [i] sings [y] with the lips rounded. So `S $A0F0` is [i], `S $A0FF` is [y], `S $A00F` is [u], `S $AFF0` is [a], and `S $A880` is [ə], the middle of the chart. Written on the row that triggers the note, it is the note's vowel from the very start, consonants included; written later, the vowel glides there over the note's glide time — the instrument's own, or what `S $91xx` gave the note. Without one, a note sings the instrument's vowel, and follows it while it is being edited; with one, the note keeps it. The next note starts from the instrument's vowel again, so a sung text writes one on every syllable whose vowel differs from the instrument's. On any other instrument it means what that instrument's subsection says, or nothing.

**Compatibility.** Taud only.

**Implementation.** Openness = `$f × 17`, frontness = `$g × 17`, roundness = `$r × 17`: the tongue and lips of TAUD_FILE_FORMAT.md §7.6. Before the voice's first control update — the trigger row — the vowel is set outright; otherwise it glides linearly from where it stands, restarting at every new `S $Afgr`, and the last step lands exactly on the target. The note now has a vowel of its own, which edits to the instrument's vowel no longer move, until its next trigger. Every voice sounding the note takes it, layer children included. See TAUD_ENGINE_SPEC.md §5.5.3.

### On a PSG instrument — `S $Axxx`, a register write

**Plain.** On a PSG instrument (a type-9 metainstrument), changes one of its oscillators' settings while the song plays, without touching the instrument itself:

| Argument | Effect |
|---|---|
| `S $A0xx` | Oscillator A's **auto-advance** speed to `$xx` quarter ticks (`$04` is once a tick, `$00` stops it) |
| `S $A1xx`, `$xx` ≤ `$3F` | Oscillator A's **level** to `$xx` (0 the loudest, each step 0.75 dB quieter) |
| `S $A8xx` | Oscillator B's auto-advance to `$xx` |
| `S $A9xx`, `$xx` ≤ `$3F` | Oscillator B's level to `$xx` |
| `S $AF00` | Unmute both oscillators |
| `S $AF01` | Mute oscillator A (and unmute B) |
| `S $AF02` | Mute oscillator B (and unmute A) |
| `S $AF03` | Mute both |

Every other argument is **RESERVED** and does nothing. The write is the **instrument's**: every note of it hears it at once and goes on hearing it, the next notes included, until the song is played again from the start. The `$AF0x` writes set both mutes, so `S $AF01` also lifts a mute the instrument's own record puts on oscillator B. On a formant instrument and on an FM rack the same command means what their subsections say; on any other instrument it does nothing.

**Compatibility.** Taud only.

**Implementation.** The write goes into a per-instrument overlay over the record's auto-advance, level and mute fields (TAUD_FILE_FORMAT.md §7.9): each overlay field is either unset, in which case the record's value stands, or the value written. The overlay **MUST NOT** change the record, and **MUST** be cleared exactly when invert loop's mask is (`S $F0xx`, below): on a song-start or stop-and-replay reset, so a clean replay reproduces the same audio. A mute is a no-op on the other oscillator, and a muted oscillator keeps running, so `S $AF00` brings it back where it would have been. Every voice sounding the note takes the write, layer children included — but not a PSG instrument that is an FM rack's operator: on a rack the command is the rack's (below). See TAUD_ENGINE_SPEC.md §5.5.4.

### On an FM rack — `S $Apsd`, an operator's auto-vibrato

**Plain.** Gives operator `$p` of the rack a vibrato of its own for the note now sounding: speed `$s`, depth `$d`, each 0…F. Shaking one operator's pitch and not the others' is what makes a rack's timbre move — a modulator's vibrato is heard as a shimmer in the tone rather than as a wobble in the note — so `S $A2F8` on a bell gives its third operator a fast, half-deep vibrato. `$s` or `$d` of 0 switches it off. The next note of the rack starts from each operator instrument's own auto-vibrato again.

`$p` counts the rack's **operators**, not its table: when operator 0 of the table is a principal that only shapes the finished sound — the layout an editor's Easy Mode writes — `$p` = 0 is the table's entry 1, `$p` = 1 its entry 2, and so on, and the principal itself cannot be named. In every other rack the principal is an oscillator like the rest, and `$p` = 0 is entry 0. An operator not sounding this note, or past the rack's end, takes nothing.

**Implementation.** On the lane's live rack, resolve `k = p + 1` when the principal is DSP-only (the program ends `$0000 $FF01` and names operator 0 nowhere else — TAUD_ENGINE_SPEC.md §5.5.1) and `k = p` otherwise, and set that operator's voice's active auto-vibrato speed to `$s × 17` and depth to `$d × 17`. Its waveform, sweep and rate stay the instrument's; its phase and sweep counter are not reset. The values are the VOICE's, so the next trigger reads all four from the instrument again. A rack that has been released and rings in the background takes nothing.

## S $Bx00 — Pattern loop

**Plain.** Sets a loop point and loops within a pattern. `S $B000` marks the current row as the loop start (per lane, not per song); `S $Bx00` with $x > 0 returns playback to the saved row and plays the intervening range `$x` more times (so `$B200` plays the loop twice total beyond the initial pass).

**Compatibility.** ST3 `SBx` maps directly. ProTracker `E6x` maps to Taud `S $Bx00`.

In ST3, ProTracker and Impulse Tracker a loop on the same row as a pattern delay counts at every repetition, so it comes out at another number of rounds, or never ends. **In Taud the row and its repetitions are one visit**, and the loop goes round as often as it says. A compiler **SHOULD** compare the order in which the source tracker and Taud play a song's rows, and where they differ write the rows out in the tracker's, as the module compilers do ([Conversion Notes §1.5](TAUD_CONVERSION_NOTES.md#1-5-the-cue-sheet)); [Tracker Quirks §2](TRACKER_QUIRKS.md#2-which-row-comes-next) has each tracker's order.

**Implementation.** State per lane: `loop_start_row` (defaulting to 0 at each pattern entry) and `loop_count` (defaulting to 0).

```
on row event (S $Bx00):
    x = (arg >> 8) & $0F
    if x == 0:
        loop_start_row = current_row
    else if pattern_delay_repetition == 0:      # the row's first pass alone
        if loop_count == 0:
            loop_count = x
            jump next_row -> loop_start_row
        else:
            loop_count -= 1
            if loop_count > 0:
                jump next_row -> loop_start_row
            # else loop_count hits 0 on its own; fall through to next row

on pattern change: loop_start_row = 0; loop_count = 0
```

When `S $Bx` shares a row with a pattern delay (`S $Ex`, on any lane), the row and its repetitions **MUST** be a single visit: the first pass counts, and decides whether the song goes back; the repetitions do neither, and the jump is made when they are over. It is **not** enough to leave out the decrement on a repetition. On the loop's last visit the first pass takes `loop_count` to 0, and a repetition that then read the 0 would start the loop over, for ever.

## S $Cx00 — Note cut in $x ticks

**Plain.** Silences the note on tick `$x` of the current row by forcing the lane's output volume to 0. The sample continues running internally, so a later volume-change or retrigger event can resume audio.

**Compatibility.** ST3 `SCx` maps directly. ProTracker and FastTracker 2 `ECx` map directly for `x` from 1 up. ST3 ignores `SC0` (treats it as no cut at all); Taud preserves this. Both of those trackers differ: `EC0` silences the note at once and leaves the lane at volume 0, so a compiler writes it as a volume column SET to 0 and never as `S $C000`.

**Implementation.** On tick `$x`, the engine **MUST** set `output_volume = 0` but **MUST** leave `base_volume` unchanged. If `$x ≥ speed`, the cut **MUST NOT** fire. If `$x == 0`, the command **MUST** be ignored. The engine **MUST** set the `note_was_cut` flag so that a later Q retrigger on the same row is suppressed.

## S $Dxny — Note delay for $x ticks, then note action $n after $y ticks

**Plain.** Delays the row on this lane until tick `$x`: its note and instrument, its volume and panning columns, and the effect in the other slot. Until then, any currently playing note continues, at the level and place it has, and nothing the row asks for touches it. A row without a note waits alike. From tick `$x` on the row plays as if it had begun there: a slide takes its first step on the tick after. If `$y` is nonzero, following action will be triggered after `$y` ticks after note triggering.

|`$n`|Action|
|---|---|
|0|Key-off|
|1|Note cut|
|2|Note continue|
|3|Note fade|
|4|Release|

Expressed in timeline, this effect does (assuming nonzero `$x` and `$y`):

|Ticks|Action|
|---|---|
|0|Nothing|
|`$x`|Note triggers|
|`$x`+`$y`|Note action specified as `$n`|

If `$y` is zero:

|Ticks|Action|
|---|---|
|0|Nothing|
|`$x`|Note triggers|

If `$x` is zero:

|Ticks|Action|
|---|---|
|0|Note triggers|
|`$y`|Note action specified as `$n`|

If both are zero:

|Ticks|Action|
|---|---|
|0|Note triggers|

**Compatibility.** ST3 `SDx` maps directly. ProTracker `EDx` also maps directly. FastTracker `Kxx` maps to `S D00xx`. OpenMPT `:xy` maps to `S Dx1y`. `S D0**` plays the note normally on tick 0. If `$x ≥ speed`, the note **MUST NOT** play on this row and **MUST NOT** carry over to the next row. Some trackers allow playback of "malformed" note delays (`$x` greater than current tick speed); Taud **MUST** discard those notes. If such note events have been encountered during conversion, they **MUST** be corrected by the compiler. The `$x` delay applies to every note-column event, the sentinels and the interrupt markers included — see the [`:` section](#xxxx-interrupt-argument-and-argument-extension) for what a delayed `Int` means.

**Effect slots.** Unlike every other `S` sub-command, the note delay has to be resolved BEFORE the row's note event is processed — which is before either effect slot is dispatched — so an engine cannot simply let it arrive through the ordinary per-slot dispatch. In a row of [the pattern cell](TAUD_FILE_FORMAT.md#5-1-the-pattern-cell) it **MUST** therefore be looked for in **both** effect slots: `S $Dxny` means the same thing in either one, exactly as it would if the row had only one slot to put it in. Where a row names it **twice**, a conforming engine **MUST** take the FIRST slot's argument and **MUST** discard the second's entirely — both the `$x` delay and the `$n`/`$y` follow-up come from the winning slot, and the losing one contributes nothing. An `S` in the first slot that is some other sub-command (`S $80xx`, say) has not named a delay and does not win one: the second slot's `S $Dxny` then applies normally.

**Implementation.** On row parse, the engine **MUST** hold the whole cell back, and on tick `$x` run it as it runs any cell on a row's first tick: controllers, note, volume and panning columns, the other effect slot. That tick is the cell's first, so slides rest on it, and an arpeggio starts there. This is Impulse Tracker's rule: its `SDx` reads nothing else of the cell before its tick (`IT_M_EFF.INC`, `InitCommandSDx`).

- The song's own commands wait too. `A`, `T`, `V` and the rest beside an `S $Dx00` act on tick `$x`, and never if the row ends before it, so a row that sets the speed or the tempo **SHOULD NOT** carry a note delay on the same lane.
- `S $Cx00` names a tick of the row, not of the cell: beside `S $D200`, `S $C400` cuts on the row's tick 4. A cut no later than the delay never comes.
- When combined with pattern delay (`S $Ex00`), the cell **MUST** be held back and played again, whole, on each repetition, matching ST3's `kRowDelayWithNoteDelay` behaviour. If `$x` is greater than the current tick speed, the note **MUST** be discarded (see compatibility notes above). If `$x + $y` is greater than the current tick speed, the action `$n` will be discarded. On a row whose note is a tone portamento's target (`G` or `L` on a sounding lane), nothing is triggered, but the action belongs to the row all the same: the engine **MUST** schedule `$n` for tick `$x + $y` as it would after a trigger.

## S $Ex00 — Pattern delay for $x row-repeats

**Plain.** Repeats the current row `$x` additional times (so `$x = 0` means no repeat and the row plays once; `$x = 3` means the row plays four times total). Notes do not retrigger across repetitions, and the volume and panning columns' SETs and fine slides act once, on the first. Everything in the effect column runs again on each repetition, its fine slides included, and so do the columns' running slides. A lane whose row is under a note delay (`S $Dx00`) plays all of it again. This is IT's rule. A pattern loop on the row is the exception: it counts the row and its repetitions as one.

**Compatibility.** ST3 `SEx` maps directly. ProTracker `EEx` also maps directly. Simultaneous SEx on multiple lanes: ST3 uses the first SEx in **pan order** (L1..L8 then R1..R8); **Taud uses the first SEx in ascending lane-index order** for predictability. ProTracker obeys the last on the row. A compiler **MUST** keep the one the source obeys and drop the others.

The trackers repeat a row differently. ST3 and IT start each repetition with the first tick's rules; ProTracker and FastTracker 2 run the per-tick effects there, so `A04` at speed 6 with one repeat takes 5 + 6 steps, and FastTracker 2 repeats no fine slide. A compiler **SHOULD** make the row's total come out the same.

Q's countdown does **not** reset between SEx repetitions: their first ticks count like any other.

**Implementation.** Row duration becomes `speed × (1 + arg_x)` ticks. Treat each repetition as a fresh row for tick-0 purposes (so the effect column's fine slides, delayed notes, and the like re-trigger), but do not reset arpeggio, vibrato, or tremolo LFO positions, and let a pattern loop (`S $Bx`) act on the row's first pass alone ([above](#s-bx00-pattern-loop)).

## S $F0xx — Invert loop with speed $xx (non-destructive)

**Plain.** Produces a hiss-like progressive inversion of the sample loop, toggling individual bytes over time for a gritty textural effect. Setting `$x = 0` turns the effect off; higher `$x` advances the inversion faster.

**Which ProTracker effect this is.** `E $Fx` is one slot that held two entirely different algorithms. ProTracker **1.0C** used it for **Funk Repeat**, which moves the playback loop a whole loop length at a time and leaves the sample alone; **1.1B** threw that step away and put **Invert Loop** in its place, one's-complementing the loop's bytes where they lie. Everything since implements the replacement. PT's own sources never renamed the routine around it — `mt_FunkIt`, `n_funkoffset` and `mt_FunkTable` are Invert Loop's code in every version anyone reads — which is how the two came to be treated as one effect described two ways. They are not. **This command is Invert Loop**; Funk Repeat is `Z $Ffxx`, they are independent, and they **MAY** run on one voice at once. Only the speed ladder is genuinely shared, and it keeps its historical name (`funk_table`) here because that is the name it carries in every source that has it.

**Compatibility.** ProTracker `EFx` is destructive — it XORs bytes directly in the sample data, permanently corrupting the sample. **Taud's implementation MUST be non-destructive**: the XOR **MUST** be applied at playback time through a per-instrument bit-mask, leaving source samples pristine. ST3 does not implement SFx at all and will parse Taud's S $Fx00 as a no-op; an exporter to ST3 **SHOULD** drop the effect. ProTracker `EFx` imports as Taud `S $F0yy`, where `yy = funk_table[x]`.

**Implementation.** Each instrument carries an `invert_mask` bit array, one bit per byte of the loop region, all zero at song start. A per-lane counter `invert_accumulator` and a per-lane `invert_write_pos` track progress.

```
funk_table[16] = { 0, 5, 6, 7, 8, $A, $B, $D, $10, $13, $16, $1A, $20, $2B, $40, $80 }

on every tick but a row's first (when S $F0xx is active with xx != 0);
on that one too where the row itself holds the S $F0xx,
or is played again by a pattern delay:
    invert_accumulator += invert_speed                # $xx, a funk_table value
    if invert_accumulator >= $80:                     # hard reset, drops residual
        invert_accumulator = 0
        invert_write_pos = (invert_write_pos + 1) mod loop_length    # pre-increment
        invert_mask[invert_write_pos] = invert_mask[invert_write_pos] XOR 1

on sample byte read during loop playback:
    raw_byte = sample_data[offset_in_loop]
    if invert_mask[offset_in_loop] == 1:
        output_byte = raw_byte XOR $FF
    else:
        output_byte = raw_byte
```

Effects `2` and `3` offer the same inversion over a region you choose as one of several operations — see their entry. They keep their own mask; this one is `S $F0xx`'s alone.

Inversion is an involution, so a byte hit twice is back as it was: one traversal of the loop inverts every byte, a second restores every one, and the cycle is `2 × loop_length` steps. What the ear follows over that cycle is a sweep from clean, through progressively more inverted, to fully inverted — which is *also* clean, reflected — and back. On the signed samples ProTracker used, `$FF − s` is `−s − 1`: a reflection about −0.5 rather than a negation, which is where the buzz comes from.

The middle nibble of the argument is **reserved**: the command is spelled `S $F0xx` and an engine **MUST NOT** read anything from `$x`, so every spelling behaves as `$0` does. `S $F000` stops the walk and **MUST** leave `invert_mask` intact (the accumulated inversion pattern persists). No `S $F0xx` clears `invert_accumulator`: it runs free, as ProTracker's `n_funkoffset` does and as `Z $Ffxx`'s does here.

**Where the walk starts over.** `invert_write_pos` **MUST** go back to 0 wherever the row names an instrument: with a note, beside a `G` or `L`, or with the number alone. A note **without** an instrument number **MUST** leave it where it is, so a run of such notes sweeps on through the loop as one long note does. That is ProTracker's rule, where a sample number sets `n_wavestart` and a note does not. (The voices of a layered instrument start over at every note: each of its layers is an instrument named.) `invert_accumulator` and `invert_speed` **MUST** persist across notes. The `invert_mask` itself **MUST** be cleared only on cue-start reset (i.e. song-start / stop-and-replay) — within a single playback session it accumulates as PT2's destructive in-place edits would, but a clean replay **MUST** reproduce the same audio without needing to reload the song from disk.

The mask is indexed against the loop the instrument **declares**, and `Z $Ffxx` running on the same voice does not move it: the walked window is where the voice is reading, the mask is what the bytes there read as, and each keeps its own frame.

The ladder both commands read is ProTracker's own `mt_FunkTable`, byte-identical in 1.0C and 1.1B. Because the accumulator is **reset to zero** on overflow rather than reduced by `$80`, the remainder is discarded and the period is exactly `ceil($80 ÷ table_value)` ticks with no jitter — the table was chosen to make that a clean ladder. A tick here is an engine tick, so the step rate does **not** scale with the song's speed: a slower song simply spends more ticks per row and steps more often within it. The ticks to count are the ones the two commands run on: five of the six in a row at speed 6.

**Which ticks.** ProTracker answers this in two ways. The tracker itself, 1.1B as well as the later 2.3D, runs the invert loop on a row's later ticks, and on the first only where the row holds the `E $Fx`. The playroutine it published for games and demos runs it on every tick, a fifth faster at speed 6. Taud follows the tracker, since that is what the author of a module heard.

| PT `E $Fx` | Taud `$xx` | Steps every … ticks |
| ---: | ---: | ---: |
| `$0` | `$00` | *(off)* |
| `$1` | `$05` | 26 |
| `$2` | `$06` | 22 |
| `$3` | `$07` | 19 |
| `$4` | `$08` | 16 |
| `$5` | `$0A` | 13 |
| `$6` | `$0B` | 12 |
| `$7` | `$0D` | 10 |
| `$8` | `$10` | 8 |
| `$9` | `$13` | 7 |
| `$A` | `$16` | 6 |
| `$B` | `$1A` | 5 |
| `$C` | `$20` | 4 |
| `$D` | `$2B` | 3 |
| `$E` | `$40` | 2 |
| `$F` | `$80` | 1 |

Taud takes the **table value** as its argument rather than ProTracker's nibble, which is what makes the whole ladder — and everything between its rungs — writable; the `PT $x` column is the conversion. A value of `$00` is off, so an engine **MUST** test for it before doing anything else with the argument.

## Z $Dxyz — Plumbing commands

**Plain.** These are for **imported songs**. A plumbing command does one small thing to its lane that another tracker does by itself and Taud does not, so that a compiler can say it in the pattern. A song written in Taud needs none of them, except perhaps the pause and, for chiptunes built from short loops, `Z $D111`.

| Command | What it does | Written for |
|---|---|---|
| `Z $D000` | Pauses the lane's tone portamento where it stands | MOD, S3M, IT and XM |
| `Z $D100` | Changes to the row's instrument without striking the note | IT |
| `Z $D111`, `Z $D110` | A setting: from here on the lane's lone instrument numbers wait for the end of the sample's loop, or no longer do | MOD |
| `Z $DFxx` | Places the note's envelopes. **Not for new songs** | XM, and IT with Old Effects |

Every other `Z $Dxyz` is undefined. An undefined one does nothing now and may mean something later, so do not write one.

**Compatibility.** Unique to Taud. Each command names something the *lane* does, never a tracker to imitate: there is no "behave like FastTracker 2" among them. **Export .IT…** and **Export .MOD…** end the glide where it is paused, which needs no command there, and tell you when they have to leave out one of the others.

**Implementation.** An undefined code **MUST** be ignored: it touches neither the lane nor the memory of `Z $0xxx`, and it does not turn the row's panning column into the slide's target. These commands act at the start of the row, in slot order, in every surround model. They have no memory: `Z $D000` is a command and not a recall. `Z $D111` alone lasts beyond its row.

### Z $D000 — Pause the tone portamento

**Plain.** Stops the lane's glide where it is. The glide is not forgotten: `G $0000` goes on with it, to the same note at the same speed. So do `G $xxxx` at a speed of its own and `L $xy00`, and a `G` with a note sets out for that note.

```
C-4 01  .. ....
C-5 ..  G $0040    the glide sets out
... ..  Z $D000    it stands still
... ..  .. ....    …and still does
... ..  G $0000    on again to C-5, at $0040
```

In ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker a glide moves only on the rows that carry its command. Taud's goes on by itself (see [G](#g-xxxx-tone-portamento-with-speed-xxxx)), so a compiler writes `Z $D000` on the first row where the tracker's stands still.

**Implementation.** Set the lane's portamento speed to 0 and keep its target and `G`'s memory; a glide at speed 0 does not step. On a lane without a glide it does nothing. With a `G` or an `L` in the row's other slot, the later slot has the last word. Release voices that follow the lane ([Engine Spec §5.10](TAUD_ENGINE_SPEC.md#5-10-release-triggers)) pause with it.

### Z $D100 — Change the instrument without a strike

**Plain.** The instrument number on the row takes over the note that sounds: its sample plays from the start, at the rate the old one was playing at, and nothing is struck. Beside a `G` with a note, the glide goes on from there to that note. Without `Z $D100`, an instrument number beside a `G` leaves the old sample playing.

This is what Impulse Tracker does when a tone portamento carries an instrument number and its note is on another sample.

**Implementation.** Read when the row's instrument is latched, in either slot. Resolve the instrument's patch by the row's note where it has one, otherwise by the pitch the sounding note was struck at ([Engine Spec §5.4](TAUD_ENGINE_SPEC.md#5-4-patch-resolution)). Then set the sample position to 0 and move the lane's pitch so that the playback rate does not change: by `4096 × log2(old rate ÷ new rate)` note-word units, each rate being the patch's sampling rate with its detune. The volume, the envelopes and the New Note Action are as for the instrument number without the command. Beside an `E`, `F` or `G` without a note, where an instrument number would strike the note again, it does not. It does nothing on a row without an instrument number, beside a note that is struck, on a silent lane, and where the lane plays a metainstrument, an OPL, a PSG or a formant instrument.

### Z $D11x — Instrument numbers wait for the loop's end

**Plain.** `Z $D111` is a setting of the lane. While it stands, an instrument number **without a struck note** does not change the instrument at once: its volume counts on its row, and the sample that sounds plays its loop to the end first. Then the new instrument plays on from **its** loop, at the same rate, with no gap and nothing struck. `Z $D110` switches back.

```
C-4 01  Z $D111    from here on, numbers alone wait
... 02  .. ....    instrument 2, as soon as 1 has finished its loop
... 03  J $0304    …and 3, with the slots free for something else
... ..  Z $D110    from here on, they act on their row again
```

- Beside a `G` or `L` the number waits too, and the glide goes on through the change to the same place.
- Of several numbers before the loop ends, the last one counts.
- A sample without a loop is played to its end. Where it has ended already, the new instrument sounds at once.
- Where the *new* sample has no loop, the lane falls silent when the change comes. The next number brings it back.
- A note with a number of its own is struck as ever. One without a number plays the instrument that waits, and so does a retrigger, `Q`.

This is how ProTracker changes samples: it hands the Amiga the new sample's loop, and the Amiga takes it up when it has finished reading the old one. Many Amiga chiptunes draw their sound from it, by stepping through a series of single waves.

**Compatibility.** `mod2taud` writes `Z $D111` once on every lane that uses this, in its first cell with a free slot, and the numbers as the module has them. **Export .MOD…** writes the numbers and needs no command. FastTracker 2, Scream Tracker 3 and Impulse Tracker have nothing like it, and **Export .IT…** says so.

**Implementation.** The setting is the lane's: off at the start of the song, and kept across rows, cues and notes until the other one. It is read before the row's instrument, so it counts on its own row. Under it, an instrument byte on a row that strikes nothing:

1. seeds the note volume from the new instrument's default and holds the note again (key-off, note fade and fadeout undone), as the byte does without the setting; and
2. names the **waiting** instrument, in place of any other, with the patch the row's note picks, or where it has none the pitch the sounding note was struck at.

At the end of a pass (a loop's end, forwards or in a ping-pong loop, or the end of a sample that does not loop) the waiting instrument takes over **on that output sample**: the playhead goes to its loop's start plus the frames the pass had run over; the lane's pitch and its portamento target move by `4096 × log2(old rate ÷ new rate)` note-word units plus the difference of the detunes, so that the playback rate stands; and the rest of the instrument comes in as with an instrument byte alone. A voice that has run out of sample has no pass to wait for. If the new sample does not loop, the voice stops as out of sample, and the instrument waits on. A trigger ends the wait; a retrigger takes the waiting instrument from its play start. The setting does nothing where the lane plays, or the number names, a metainstrument, an OPL, a PSG or a formant instrument.

### Z $DFxx — Place the envelopes

**This command exists for FastTracker 2 compatibility and MUST NOT be used in new songs.** It lets an imported `.xm` play as it did. For a new song, use [`/ $vvpp`](#vvpp-put-the-envelopes-on-a-node), draw the envelope you want, give the instrument a **Carry** on its envelopes, or strike the note again.

**Plain.** Puts the envelopes of the note now sounding on the lane at tick `$xx`. `$00` starts them over, and `$FF` beside a note strikes that note without starting them over.

**Compatibility.** FastTracker 2's `Lxx` maps to `Z $DF01`…`Z $DFFE`, its instrument number alone to `Z $DF00`, and its note without an instrument number to `Z $DFFF`. Impulse Tracker's instrument number alone does the same as `Z $DF00` when Old Effects is on, and `it2taud` writes it for that.

**Implementation.** Places the playheads of all four envelopes on the currently active voice.

- **`$00`** starts the note's envelopes over: every playhead at its first node, and the note held again — its key-off, its note fade and what its fadeout has taken are gone, and an envelope `S $77xx`…`S $7Dxx` stopped runs again. The sample goes on where it is.
- **`$01`…`$FE`** put the playheads that many ticks from the first node, a tick being 2.5 ÷ tempo seconds at the row's tempo. The way there is straight: loops and sustain points on it do not hold the playhead back, and past the last node it stands on that node. Key-off, fade and fadeout stay as they are.
- **`$FF`** is read by the note beside it, an `S $Dx00`-delayed one included. The note is struck — its sample from the start, at its pitch and volume, through the New Note Action — and **does not start the envelopes over**: each envelope stands as long into itself as it stood, in the new instrument's envelopes where the instrument changes, and the key-off, the note fade, the fadeout and the step it falls by go on; an envelope that was stopped stays stopped. On a lane that sounds nothing, on a row without a note, and where either note is a metainstrument's, a chip's or a formant instrument's, `$FF` does nothing.

A repetition of the row under a pattern delay does not place them again. On a metainstrument the command **MUST** reach every voice sounding the note, as `S $77..$7E` do.

## Z $Exxx — The note's fadeout

**Plain.** Gives the note now sounding on the lane a fadeout of its own: `$xxx` is the fadeout step, in the same units as the instrument's **Fadeout** (`$400` cuts the note in one tick after its key-off, `$020` takes 32 ticks, `$000` never fades). It changes nothing you can hear while the key is held; it decides how the note dies once it is released — by a key-off, a note fade, a New Note Action or a past-note action — so a phrase can end its last note long and every other short without a second instrument. The instrument itself is not changed: the next note on the lane fades at the instrument's own rate again, and while a note with its own fadeout sounds, the instrument's General tab shows that fadeout in its Fadeout field.

**Compatibility.** Unique to Taud. The opcode multiplexes on its first nibble: `Z $0xxx` is the spatial slide, `Z $Dxyz` the plumbing commands and `Z $Ffxx` funk repeat. Unlike the slide, this one works in every surround model, stereo included, and it neither reads nor writes the slide's memory: `Z $E000` is a fadeout of 0, not a recall.

**Implementation.** Set the voice's active fadeout step ([Engine Spec §5.2](TAUD_ENGINE_SPEC.md#5-2-note-events)) to `$xxx` (0…4095) on the lane's voice and on every voice sounding its note, layer children and FM operands included. The record is not written. The step is the voice's until its next trigger, which reads the record (or the Ixmp patch's own fadeout) again; an instrument byte without a note re-resolves the patch and does the same; a fast fade (note `$0004`) overrides it in turn. A New Note Action ghost carries it with the rest of the voice. A wide cell's panning-column SET on the same row stays a plain SET: only `Z $0xxx` turns it into the slide's target.

## Z $Ffxx — Funk repeat: hop $f at speed $xx (non-destructive)

**Plain.** Hops the sounding **loop** through the sample. The loop keeps its length, so the note goes on repeating a window of the same size at the same pitch — but every step the window jumps to another part of the sample, and when it runs out of room it comes back. Point it at a short loop inside a long sample and a held note scans the whole waveform in grains, cycling forever; the material changes, the pitch does not. `$xx` is the speed, `$00` switches it off and leaves the loop wherever the hop had taken it, and the next note on the lane puts it back.

`$f` chooses the hop, and it is the whole difference between a coarse ProTracker stutter and a granular scan: the **grain** is the loop, and `$f` says how far the grain moves and in what direction.

|  | whole loop length | half | quarter | eighth |
|---|---|---|---|---|
| **forward**, wrapping home at the top | `$0` | `$1` | `$2` | `$3` |
| **backward**, wrapping to the top at the bottom | `$4` | `$5` | `$6` | `$7` |
| **forward, jittered** — each grain thrown within ±1/16 of the walk | `$8` | `$9` | `$A` | `$B` |
| **throw** — a random position anywhere in the walk | `$C` | `$D` | `$E` | `$F` |

`Z $F0xx` is ProTracker 1.0C's own walk, so every song ever written against it means what it always meant.

**Hop size is overlap.** The hop is the loop length shifted right by `$f`'s low two bits, so `$0` moves a whole block and lays the grains end to end the way 1.0C did, while `$3` moves an eighth and reads each stretch of the sample eight times over before leaving it. Finer hops turn the coarse stutter into a slur: the same grain, crossing the material more slowly and overlapping itself more. The **window never changes size** — a shorter one would raise the pitch of what is sounding, and this command's whole point is that the pitch does not move.

**Backward is the walk, not the sample.** `$4`–`$7` run the same grid the other way: the grain still plays forwards, the scan works up the sample toward its start. Where the forward walk snaps home when the next window would not fit, the backward one wraps to the **top** — the last position that does fit — so the effect is a rising sweep rather than a falling one, and a pointer that has never moved goes there on its first step.

**Jitter and throw are the same draw at two reaches.** `$8`–`$B` are the forward walk with the landing **jittered**: the walk steps a hop as it always did, and the grain is thrown uniformly within ±1/16 of the territory **around where the walk now is**. The scan still crosses the sample in order, at the rate the speed sets; what changes is that each grain arrives a little early or a little late, so the material stays recognisable and the seams stop being regular. `$C`–`$F` ignore the walk and throw uniformly over the **whole** territory, so consecutive grains have nothing to do with each other. Both keep the hop grid, so a grain always lands where a whole hop lands rather than mid-transient — set the loop to a beat of a drum loop and `$C` re-deals it, `$8` plays it loose.

**The throw is measured from the walk, never from the last throw.** This is the rule the sample modifications' jumps and scatters follow, and it is here for the same reason: an engine that feeds each throw into the next one has built a random walk, whose spread grows without bound until the narrowest rung of the ladder is indistinguishable from the widest — the whole ladder collapses into one effect with a rise time. A conforming engine **MUST** therefore keep the walk itself free of the randomness (`funk_walk` below) and re-measure every throw from it. `$8`–`$B` **MUST** clamp a throw that would leave the territory rather than reflecting or wrapping it, which is safe precisely because the walk moves on regardless: nothing can pile up against an end it is being carried away from.

**It needs a short loop, and the reason is arithmetic.** A step is only taken to a position where the whole window still fits before the end of the sample. A loop occupying the last `n` bytes of its sample therefore has nowhere to go: every candidate overshoots, and the effect is silent — not broken, just out of room, whatever `$f` says. ProTracker's manual said this as "*This command will need a short loop ($10,20,40,80 etc. bytes) to work*", and the arithmetic is why.

**Which ProTracker effect this is.** ProTracker **1.0C**'s `E $Fx`, the original **Funk Repeat**, extended. Its `mt_UpdateFunk` added `2 × n_replen` — one loop length in bytes — to the lane's repeat pointer and wrote the result straight into Paula's `AUDxLC`; the sample data was never touched. 1.1A plays it too, with the same routine, and shipped the same help file and the same effect list (`EF- FunkRepeat … (add replen to repeat)`); **1.1B replaced the step body** with the byte inverter that is `S $F0xx` here, keeping the handler, the ladder, the accumulator and every `funk` name — it did not even drop `n_reallength`, the field only Funk Repeat read, which is the clearest sign that one routine was swapped rather than a design revised. Invert Loop is therefore not a later reading of this effect; it is a different effect that inherited its slot.

**Compatibility.** A ProTracker module cannot say which of the two its `E $Fx` meant: there is no version field and no flag, and the byte is identical. The scene settled on Invert Loop — everything from PT 2.x onward implements only that — so compilers **SHOULD** keep emitting `S $F0yy` (`yy = funk_table[x]`) for `E $Fx` and offer `Z $F0yy` as a deliberate choice for modules known to predate 1.1B. An engine **MUST NOT** guess between them. A compiler **MUST NOT** emit any other `$f`: the other fifteen walks have no ProTracker meaning and cannot be what a `.mod` intended. ST3, IT and FT2 implement none of it; FT2's own help lists `E $Fx` as "Funk it! (Not implemented)". Unique to Taud otherwise, and it has no memory slot: `Z $F000` is *off*, not a recall, and it does not disturb the memory `Z $0xxx` keeps.

**Implementation.** Per-lane state: `funk_speed`, `funk_mode` (`$f`), an 8-bit `funk_accumulator`, the deterministic `funk_walk`, the pointer `funk_pointer` that the next restart will take (ProTracker's `n_wavestart`, and the same number as `funk_walk` for `$0`–`$7`) and the `funk_window` the voice is actually sounding, plus whatever the seam crossfade below needs (the reference engine keeps a countdown and the byte offset back to the window the hop replaced). The clock is `S $F0xx`'s ladder — same `funk_table`, same overflow test, same hard reset, same ticks: all but a row's first, and that one too where the row itself holds the `Z $Ffxx` or is played again by a pattern delay. The ladder table in that entry serves both commands.

```
hop        = max(1, loop_length >> (funk_mode AND 3))
K          = floor((sample_length - loop_length - loop_start) / hop)
position k = loop_start + k * hop,  for k = 0 … K

on every tick but a row's first, when funk_speed != 0 and the voice has a real
forward or ping-pong loop that fits inside its sample; on that one too where the
row itself holds the Z $Ffxx, or is played again by a pattern delay:
    funk_accumulator = (funk_accumulator + funk_speed) AND $FF
    if funk_accumulator AND $80:                      # bit 7 set = step
        funk_accumulator = 0                          # reset, NOT -= $80
        if K <= 0:                                    # no room: inert
            funk_walk = funk_pointer = loop_start
        else:
            # 1. the WALK steps, and nothing random ever touches it
            k = clamp(round((funk_walk - loop_start) / hop), 0, K)
            if (funk_mode >> 2) == 1:  k = (k - 1 < 0) ? K : k - 1   # backward
            else:                      k = (k + 1 > K) ? 0 : k + 1   # forward
            funk_walk = loop_start + k * hop

            # 2. the GRAIN is placed against it, re-measured from the walk
            #    EVERY step — never from where the last throw landed
            case funk_mode >> 2 of
              0, 1:  funk_pointer = funk_walk                        # as it lies
              2:     reach = max(1, round((K + 1) / 16))             # jittered
                     j = clamp(k + uniform(-reach … +reach), 0, K)
                     funk_pointer = loop_start + j * hop
              3:     funk_pointer = loop_start + uniform(0 … K) * hop  # thrown

the sounding loop is:
    [funk_window, funk_window + loop_length)          once the walk has moved
    [loop_start, loop_end)                            until then

when playback reaches the end of the sounding loop:
    funk_window = funk_pointer                        # the restart latches it
    position = funk_window + overshoot
```

With `$f = $0` the hop is one loop length, `K` is the number of whole blocks past the first, and the whole thing collapses to ProTracker's own step: the walk visits `loop_start + k × loop_length` for `k = 0 … K` and returns to `k = 0`, a cycle of `K + 1` positions.

**The pointer lives on the grid.** Every walk moves between grid positions, never between arbitrary bytes, which is what keeps a hop landing where a hop lands. `$f` may be rewritten under a running walk, so the walk **MUST** be re-quantised onto the new grid before the step (the `round` above) rather than stepped from where it happens to lie: a finer grid contains every coarser one, so going finer never moves the window, and going coarser moves it to the nearest whole hop instead of leaving it stranded between two.

**Both random families MUST draw uniformly, and once per step.** A draw per output sample is not a jittered walk at all but noise — one output sample is read through every interpolation tap and through both channels of a stereo sample, so a fresh draw per read smears every setting into the same hiss — and a non-uniform draw spends the reach it was given on the middle of its range.

**The accumulator is a running phase, not a period counter.** ProTracker wrote `n_funkoffset` in exactly three places, all inside the step block: the add, the test and the clear. Nothing else ever touched it — not a note, not an instrument change, not a speed change, not `E $F0`. An engine **MUST** follow that: `Z $Ffxx` **MUST NOT** reset `funk_accumulator`, so the first step after a speed change lands at whatever interval the running phase leaves rather than a clean one. Implementing the ladder as "every N ticks" instead of as this accumulator gets the steady state right and this transient wrong.

**Which ticks.** ProTracker's own programs, 1.0C and 1.1A, run the walk on a row's later ticks, and on the first only where the row holds the `E $Fx`. The playroutine published for 1.0C runs it on every tick, as 1.1B's does the invert loop, and Taud follows the tracker for both. So `$80` steps on five ticks of six at speed 6 and on every other tick at speed 2. For a step on every tick, write the command on every row.

**The window changes only when the loop restarts.** Paula reloaded its internal pointer from `AUDxLC` at the loop wrap, so a step taken mid-block did nothing until that block finished, and the walk was heard as the loop moving *between* repeats. An engine **MUST** keep that: the pointer advances on the tick, the window it names takes effect at the next restart. Moving the window between two output samples instead is a step discontinuity in the middle of a grain that was still sounding. On a ping-pong loop the latch **MUST** happen at one end only (the reference engine latches on the way up), so one down-and-back counts as the single repeat it sounds like. This is what makes the fine hops usable: at `$3` the window moves an eighth of a loop at a time and is still only ever installed at a wrap.

**The seam itself is crossfaded, not cut.** Latching at the restart puts the discontinuity somewhere defensible; it does not remove it. A loop point is continuous only because whoever set it chose it to be, and the walk lands where the arithmetic puts it — so the restart that installs a hop jumps the read into material with nothing to do with the material just playing, and between two output samples that is a **click**: one per hop, up to one per tick at `$xx = $80`. An engine **SHOULD** therefore crossfade the seam, exactly as it crossfades a sample modification's step ([§8.5 of the engine spec](TAUD_ENGINE_SPEC.md)): for a short window it reads the position through **both** the window the hop installed and the window it replaced — the same position offset by (old window − new window), which is what "the previous mapping" means here — and mixes them on a weight that falls on the **output** clock, one weight per output sample shared by both channels of a stereo sample.

The reference engine fades over 64 output samples (2 ms at the reference rate) **capped at one grain**, `loop_length ÷ playback_rate` output samples. The cap is not an optimisation: this command is written for short loops — ProTracker's manual asks for `$10`, `$20`, `$40`, `$80` bytes — and on those a fixed 2 ms spans several grains, so every restart would re-arm a fade that never finished and the walk would be heard through a permanent 50 % blend of two different places in the sample. Capped at a grain, each fade completes exactly as the restart that would replace it arrives. A restart where the window did **not** move (the walk is off, or it stepped nowhere) **MUST NOT** crossfade: an ordinary loop wrap is the one seam the musician chose, and running a fade over every wrap of every looped sample would change every song that has one.

**The walk moves the loop, never the sample.** Nothing is written to sample data, and nothing is shared: the window is the voice's own, so two lanes funking one instrument do not interact — the exact opposite of `S $F0xx`, whose mask belongs to the instrument. Stop the effect and the sample is as it always was.

**Reset rules.** On every fresh note trigger the walk, the pointer and the window **MUST** return to the sample's own loop, and any seam crossfade in flight **MUST** be dropped rather than carried into the new note; `funk_speed`, `funk_mode` and `funk_accumulator` **MUST** persist across notes, so a walk armed on one row keeps working on the notes that follow it. `Z $Ff00` therefore arms a walk for the speed that follows it. All six **MUST** be cleared on cue-start reset. An NNA ghost **SHOULD** keep the window it was displaced with — its playback position is inside that window — while the walk itself stays with the lane.

**Where this deliberately parts company with ProTracker 1.0C.** Three places, all of them consequences of being a software mixer rather than a DMA lane:

- **The whole window must fit.** PT compared the candidate against `sample_end − loop_length` computed with a *word* shift, so a sample of `$8000` words or more got a wrong limit; and where a module's loop ran past its sample, Paula would read whatever followed it in Chip RAM. The test above is the same one on exact arithmetic, and a conforming engine **MUST NOT** read outside the sample.
- **A trigger resets the pointer.** PT re-seeded `n_wavestart` only when the row carried a **sample number**, so a bare note left the walk mid-sweep. Here the window is an offset into the voice's *active* sample view, which a trigger rebuilds — carrying it across would aim it into a sample it was never measured against.
- **No per-row snap-back.** PT rewrote `AUDxLC` from `n_loopstart` at the top of a row, undoing the previous row's walk, so the audible 1.0C effect was "home at the top of the row, then out to wherever the cursor has got to". The tracker did so for each channel whose cell held anything at all, and left the walk alone over empty cells; the published playroutine (`mt_SetDMA`) did it for all four channels on every row. That is a collision between two pieces of replayer plumbing, not the effect's design — the manual describes the free walk — so Taud does not reproduce it. A song that wants the stutter can write the walk against a pattern that re-triggers.

**Other sample effects keep their own frame.** `S $F0xx`'s mask and the regions of `2 $sexy` / `3 $sexy` are indexed against the loop the instrument **declares**, and the walked window does not move them. Run the walk and the inverter together and the note hops into fresher and fresher material while the bytes under it are ground down; that is the intended composition of the two, not an accident to be corrected.

## Spatial panning effects

Three commands are reserved specifically for spatial panning, enabled via song flags.

The song's immutable `ss` flag picks the panning model: **stereo** (0), **planar** (1, panning all the way round the listener) or **spatial** (2, the whole sphere). It decides what the pan commands MEAN, so it is a property of the song rather than of playback: a stereo song ignores X / 4 / Z entirely and keeps `S $80xx` at eight bits, and a planar song keeps every source on the horizon.

**Sound sources, not speaker feeds.** A conforming engine **MUST** treat a sounding voice in a surround model as a source at a direction, and render those sources into whatever channel layout the output needs; it **MUST NOT** define the panning in terms of one particular output format. A MULTI-CHANNEL sample (the Ixmp `s` block) is therefore not two speaker feeds but a rigid arrangement of sources aimed at the voice's direction, placed at the ITU angles for its channel count — ±30° for stereo, the BS.775 / BS.2051 angles for 4, 6 and 8 channels. The arrangement yaws and pitches WITH the source, so its width survives elevation.

**Stereo output** (playback, and the stereo downmix of any surround export) **MUST** fold the rear semicircle onto the front one — two speakers cannot render front/back — and apply the ordinary equal-energy pan law to the folded angle. On the front arc this is exactly the stereo model's own law, so a song that uses nothing but ordinary pan sounds identical whichever model it declares. Elevation collapses the image toward the centre, reaching dead centre at ±90°, which is the only rule that stays continuous at the poles.

An implementation **MAY** additionally offer a **binaural monitor** — a head model that makes elevation and front/back audible on headphones while composing — and multi-lane export targets. Those are monitoring and delivery choices, not panning rules: the fold above remains the defined stereo rendering, and nothing in the file selects any of them.

### X $eeaa — Spherical panning by azimuth $aa and elevation $ee

**Plain.** In spatial surround mode, this command positions a sound source using azimuth and elevation, where azimuth 0°..360° maps to $00..$FF. Elevation is stored as a signed 8-bit integer, where −128 represents −90° and +127 represents approximately +90°.

**Compatibility.** Unique to Taud. On IT, this command is called "Fine Set Panning" and sets the panning position of the current lane, $00 being full-left and $FF being full-right. Convert to `S $80xx`.

**Implementation.** The engine **MUST** ignore this command when the song's surround model is stereo (a compiler that left an IT `Xxx` in place **MUST NOT** be rewarded with a pan change). Otherwise write the **lane axis** — the exact same register `S $80xx` addresses in a stereo song, extended to a sphere rather than a segment — not the note axis: azimuth = `$aa × 2` in the 9-bit units of `S $8xxx` (so `$00` = left, `$40` = front, `$80` = right, `$C0` = behind), elevation = the signed `$ee`. `S $8xxx` and `X` are therefore interchangeable on the azimuth they share — whichever ran last on the lane wins — and `X`'s elevation term is additional lane state alongside it. A PLANAR song **MUST** force the elevation to zero. The position is lane state: it persists across rows and is inherited by NNA ghosts and metainstrument layer children, exactly as `S $80xx`'s does.

### 4 $eeaa — Set target for spherical panning slide

**Plain.** In spatial surround mode, this command positions a sound source sliding target using azimuth and elevation, where azimuth 0°..360° maps to $00..$FF. Elevation is stored as a signed 8-bit integer, where −128 represents −90° and +127 represents approximately +90°. Use command `Z $0xxx` to initiate sliding.

**Compatibility.** Unique to Taud.

**Implementation.** Argument decoding is identical to X's, and the same stereo-model and planar-elevation rules apply. The target is LANE state, not row state: it outlives the row that set it, so one `4` can serve many `Z` rows. Until a `4` is issued the target **MUST** equal the lane's own start position (front, $80, at song start), which makes a stray `Z` a no-op rather than a jump.

### Z $0xxx — Start spherical panning slide

**Plain.** Slides the spherical panning by speed `$xxx`. The speed rate is 1/16 of an azimuth unit per tick (see effect `X $eeaa`). `Z 0000` continues the slide by reusing the previously specified slide speed. If the start and target directions are identical, nothing **MUST** happen. If the start and target directions are antipodal, the interpolation path is implementation-defined.

**Compatibility.** Unique to Taud — no ST3/IT/PT equivalent. The effect has its own memory slot, and only this form of `Z` touches it: the opcode multiplexes on its first nibble the way `S` does: `Z $Ffxx` is funk repeat, a sampler command that is live in every song, `Z $Exxx` the note's fadeout, and `Z $Dxyz` the plumbing commands.

**Implementation.** Convert the start and target azimuth/elevation to unit direction vectors. An implementation **MUST** interpolate the source position along the shortest great-circle path at constant angular velocity. Quaternion-based SLERP using minimal-rotation quaternions is the **RECOMMENDED** implementation.

The slide is armed per row like every other tracker slide: it steps on each NON-FIRST tick of the row carrying the `Z`, and a row without one does not move the source. One step is `$xxx / 16` azimuth units of effect X (i.e. `$xxx / 8` of the 9-bit `S $8xxx` units), clamped so the source lands exactly on the target instead of overshooting; once there, further steps do nothing. The reference engine resolves the antipodal case CLOCKWISE, matching effect P.

## Volume column effects

Each cell's volume column is a selector and a whole-byte value, in `note_vol`'s own 0…$FF units ([File Format §5.1](TAUD_FILE_FORMAT.md#volume-column)). **All four selectors target `note_vol`** — the per-note volume axis (§3, analog of IT's `chan->volume`). The per-lane axis (`channel_vol`) is reachable only via the M / N effects in the main effect column. The four selectors are:

- **`0.$xx` — Set note_vol** to `$xx` ($00..$FF). Equivalent in effect to seeding the note with a different default volume; persists across rows until the next re-trigger.
- **`1.$xx` — note_vol slide up** by `$xx` per non-first tick. Clamps at `VOL_MAX`. The slid value persists into following rows.
- **`2.$xx` — note_vol slide down** by `$xx` per non-first tick. Clamps at $00. The slid value persists into following rows.
- **`3.$xx` — Fine note_vol slide** on tick 0 only. Bit 7 of the value selects direction (0 = down, 1 = up); bits 0…6 are the magnitude. Fires once per row regardless of speed, and of a pattern delay.

The column's values are volumes, not steps, so `VOL_STEP` does not apply to them: a slide can move by a single unit per tick.

Volume-column effects do not consume the main effect slot; a cell can carry both (for instance, a tone portamento in the effect slot and a volume slide in the volume column). Because the volume column writes the per-note axis, an `M $xx00` on the same or following row sets the per-lane axis independently — the two multiply at the mixer (see §3 / §M).

When the compiler folds an ST3 K, L, M, or N effect into the volume column, the slide-up / slide-down nibbles map to selectors 1 / 2 at four times their size, the column's units for a tracker's step of 1 in 64. Note that *converted* M and N still target `note_vol` here (vol-col semantics) — to preserve the original per-lane intent, compilers **MUST** emit them in the main effect column instead.

**A tracker's 0…64.** ST3's volume column and `Cxx`, and XM's and IT's columns, run 0…64, and those players sound a volume *v* at *v*/64. A compiler writes it as `round(v × 255 ÷ 64)`, so 64 is $FF and every other volume keeps its level.

NOTE: **`3.00` — is No-op**

**The legacy format.** A legacy-format cell ([File Format §5.2](TAUD_FILE_FORMAT.md#5-2-legacy-format-the-8-byte-cell)) has a 6-bit value and a 2-bit selector: SET is $00..$3F, the slides move by the value per non-first tick, and the fine slide's direction is bit 5 with bits 0…4 the magnitude. Its ceiling is 63, and a legacy compiler clamped a source's $40 to $3F rather than rescaling.

## Panning column effects

Each cell's panning column is a selector and a direction: a nine-bit **azimuth** in `S $8xxx`'s units (0 = left, 128 = front, 256 = right, 384 = behind) and a signed **elevation** in `X`'s ([File Format §5.1](TAUD_FILE_FORMAT.md#panning-column)). **All four selectors target `note_pan`** — the per-note panning axis (§3a), the exact counterpart of the volume column owning `note_vol`. The per-lane axis (`channel_pan`) is reachable only via S $80xx / P / X / 4 / Z in the main effect column.

- **`0.` — Set note_pan**: offset the note by (azimuth, elevation) from the lane's direction. It **replaces** whatever the instrument seeded, so it is the way to pan one note of a zone-panned Ixmp instrument by hand. A planar song forces the elevation to zero; a stereo song folds the azimuth as it folds every other one.
- **`1.` — note_pan slide right** by the azimuth's low byte per non-first tick, wrapping in a surround song and clamping in a stereo one.
- **`2.` — note_pan slide left**, the same way.
- **`3.` — Fine note_pan slide** on tick 0 only, and once under a pattern delay: the azimuth's bit 8 is the direction (set = right), its low byte the magnitude.

The elevation is **RESERVED** for selectors 1…3 and **MUST** be zero there.

Because the column writes the per-note axis, an `S $80xx` on the same or a following row moves the per-lane axis independently and the two add at the mixer (§3a) — there is no precedence between them, and an engine **MUST NOT** suppress either when both appear on one row. The column is applied AFTER the row's note trigger, so a SET sharing a row with a note wins over that note's instrument seed. A `Z` slide on the same row turns a SET into the slide's TARGET instead ([File Format §5.1](TAUD_FILE_FORMAT.md#panning-column)).

NOTE: **`3.00` — is No-op**

**The legacy format.** A legacy-format cell has a 6-bit value and a 2-bit selector here too: SET is $00..$3F mapped onto the 8-bit pan space ($01 = full left, $1F = centre-left, $20 = centre-right, $3F = full right), read as an offset from centre and always an immediate set; the slides move by the value per non-first tick; the fine slide's direction is bit 5 with bits 0…4 the magnitude.

## Effects that modifies global behaviour

Effects in this section modifies the behaviour of the mixer. Primary intention of the commands is to provide switches for legacy tracker and modern DAW behaviours.

### 1 $xx00 — Global behaviour flags

**Plain.** Sets mixer-wide behaviour flags. Available flags are:

    0b 000 rrr ff

- ff = 0: Linear tone mode. Pitch shift will behave like MIDI/ImpulseTracker. **Coarse and fine E/F arguments are stored as note-word units** (sixteen steps each) and subtracted/added directly from the stored pitch.
- ff = 1: Amiga (cycle-based) tone mode. Pitch shift will behave like ProTracker/ScreamTracker. **Coarse and fine E/F arguments are stored as raw tracker period units** (the unscaled byte/nibble from the source PT/S3M/IT file) and applied in Amiga period space. Tone portamento (G) remains linear regardless of mode.
- ff = 2: Linear-frequency tone mode (MONOTONE compat). **E, F, and G arguments are stored as Hz/tick** (a signed change in audible frequency per song tick), and the engine converts the lane's stored pitch back to a frequency, adds/subtracts the argument, then converts back to a pitch, rounded to the nearest step (65536 to the octave). Reference is fixed at 12-TET A4 = 440 Hz / C4 ≈ 261.6256 Hz, which matches MONOTONE's MT_PLAY.PAS `notesHz` table (A0 = 27.5 Hz, equal-temperament). Unlike Amiga mode, *all three* slide effects use the new arithmetic — Monotone's `1xx`, `2xx`, and `3xx` are all in Hz/tick (see MTSRC/MT_PLAY.PAS:606-630).

- rrr = 0: Yes interpolation. The actual interpolation algorithm is implementation-dependent; a 4-point cubic Hermite, as the reference engine uses, is **RECOMMENDED** (Linear will do).
- rrr = 1: No interpolation.
- rrr = 2: Amiga 500 interpolation.
- rrr = 3: Amiga 1200 interpolation.
- rrr = 4: SNES 4-tap gaussian.
- rrr = 5: NES DPCM simulation.

## ProTracker to Taud conversion table

This table maps each PT effect to its Taud equivalent. Arguments follow PT's two-nibble form and expand to Taud's 16-bit form as shown.

| PT effect | Taud effect | Notes |
|---------|---------|-------|
| `0 $xy` | `J $aaaa` with `: $bbbb` | Arpeggio; each offset `round(semitones × 4096 ÷ 12)`, 0 written as 1. Past the top of ProTracker's table the note is a low one and the offset leads down ([Conversion Notes §2.2](TAUD_CONVERSION_NOTES.md#2-2-pitch-and-slides)). One slot only: `J` with the bytes of the table under J |
| `1 $xx` | `F $00xx` (Amiga mode, `f` set) | Portamento up; raw PT period units, applied in period space |
| `2 $xx` | `E $00xx` (Amiga mode, `f` set) | Portamento down; raw PT period units, applied in period space |
| `3 $xx` | `G`, `round(xx × 4096 ÷ ln 2 ÷ period)` | Portamento to note; G is always linear (note-word units) regardless of mode, and `xx` is periods |
| `4 $xy` | `H $sshh` | Vibrato; speed `17 × x × (n − 1) ÷ n` on a row of `n` ticks, depth from `255 × y ÷ 128` periods at the note's own (see H) |
| `5 $xy` | `L $xy00` | Combined portamento + volume slide. Only the slide nibble that acts crosses: ProTracker slides up by `x` whenever it is set and L lets down win, so `5 $35` becomes `L $3000`. A slide by 15 goes to the volume column, beside `G`. `5 $00` is a portamento with no slide and becomes `G $0000` |
| `6 $xy` | `K $xy00` | Combined vibrato + volume slide, the slide nibble chosen as for `5`. `6 $00` is a vibrato with no slide and becomes `H $0000` |
| `7 $xy` | `R $ssyy` | Tremolo; speed as `4`'s, depth `16 × y` |
| `8 $xx` | `S $80xx` or panning column `0.$xx` | Fine pan |
| `9 $xx` | `O $xx00` | Sample offset |
| `A $xy` | `D $x000` or `D $0y00`; by 15, volume column `1.$3C` or `2.$3C` | Volume slide. ProTracker slides up by `x` whenever it is set, else down by `y`, and an `$F` is a speed of 15 — never a fine slide (those are `E $Ax` / `E $Bx`). D's slide by 15 acts on the row's first tick too, so one goes to the volume column |
| `B $xx` | `B $00xx` | Position jump |
| `C $xx` | Volume column `0.$xx` | Set volume |
| `D $xx` | `C $00xx` (after BCD decode) | Pattern break |
| `E $0x` | `S $0x00` | Set low-pass filter |
| `E $1x` | `F $F00x` (Amiga mode, `f` set) | Fine pitch slide up; raw PT period units, applied in period space at tick 0 |
| `E $2x` | `E $F00x` (Amiga mode, `f` set) | Fine pitch slide down; raw PT period units, applied in period space at tick 0 |
| `E $3x` | `S $1x00` | Glissando control |
| `E $4x` | `S $3x80`, `$3` as `$2` | Vibrato waveform: ProTracker bends the pitch down first, so every shape is Taud's half a cycle on |
| `E $5x` | `S $2n00` or the note | Set fine-tune; replaces the sample's, `n = 8 + x − f`, both signed |
| `E $6x` | `S $Bx00` | Pattern loop |
| `E $7x` | `S $4x00`, `$3` as `$2`; `$1` by the row | Tremolo waveform; ProTracker has no random, and its ramp is one of Taud's two from row to row ([`S $4xyy`](#s-4xyy-tremolo-lfo-waveform)) |
| `E $8x` | `S $80xx` or panning column `0.$xx` | Coarse pan (nibble-repeat) |
| `E $9x` | `Q $0x00`, or a note | Retrigger; also on the row's first tick, counted afresh in every row (see Q) |
| `E $Ax` | Volume column `3.$1x` | Fine volume slide up |
| `E $Bx` | Volume column `3.$0x` | Fine volume slide down |
| `E $Cx` | `S $Cx00` | Note cut. `E $C0` is the volume column SET 0 instead: `S $C000` is ScreamTracker's no-op |
| `E $Dx` | `S $Dx00` | Note delay |
| `E $Ex` | `S $Ex00` | Pattern delay |
| `E $Fx` | `S $F0yy` (invert loop) | The byte is ambiguous — PT 1.0 meant Funk Repeat, PT 1.1B onwards Invert Loop — so emit the invert loop, which is the one every player since implements. `Z $F0yy` is Funk Repeat, for modules known to predate 1.1B. `yy = funk_table[x]` either way |
| `F $xx` (xx < $20) | `A $xx00` | Set speed |
| `F $xx` (xx ≥ $20) | `T $(xx−$19)00` | Set tempo |

## Miscellaneous implementation details

This section documents important implementation details that are not covered by sections above.

### Volume fadeout

Taud's volume fadeout is a single linear decay applied per song tick after key-off (or NNA Note-Fade). It is **the only retirement mechanism** for sustained voices when the volume envelope holds non-zero or has no terminating zero node — without a non-zero stored fadeout, such voices play forever.

The 12-bit stored fadeout lives at instrument-record bytes 172 (low 8 bits) and 173 (low nibble = high 4 bits; high nibble reserved). Range 0..4095. The engine **MUST** maintain a per-voice `fadeoutVolume ∈ [0, 1]` initialised to 1.0 on note-on, and once per song tick while the voice is keyed off **MUST**:

```
fadeoutVolume -= storedFadeout / 1024.0
clamp fadeoutVolume to [0, 1]
if fadeoutVolume == 0: voice deactivates
```

Boundary semantics:

| `storedFadeout` | Behaviour |
| --- | --- |
| `0` | No fade. Voice plays at envelope-driven volume indefinitely. |
| `1..1023` | Graduated fade — completes in `1024 / storedFadeout` ticks. |
| `1024` | Exact 1-tick cut. The canonical "kill on key-off" value. |
| `1025..4095` | Also a 1-tick cut (clamped at 0). Headroom for compiler robustness. |

There is no separate "use fadeout" flag — both extremes share the same field, exactly as in the IT and XM file formats.

**Tick-rate worked example** (default 50 Hz, BPM 125, speed 6):

- `storedFadeout = 1` → fade ≈ 20.5 s
- `storedFadeout = 32` → fade ≈ 640 ms
- `storedFadeout = 1024` → ~20 ms (one tick)

**Unit conversion.** Source trackers each expose fadeout in their own unit; compilers **MUST** scale the source value into Taud's 0..4095 field.

- **IT** (`it2taud.py`): IT files store fadeout as a 16-bit field at instrument-record offset `$14`, range 0..1024 per ITTECH. IT takes the stored number off a count of 1024 every tick (`IT_MUSIC.ASM` `UpdateInstruments13`) — Taud's own unit. **Pass-through with clamp:**
  ```python
  taud_fadeout = min(it_fadeout & 0xFFFF, 0x0FFF)
  ```
- **FT2 / XM** (`xm2taud.py`): XM files store fadeout as a 16-bit field. Spec range 0..$FFF; MilkyTracker writes up to 32767 to encode the "cut" UI slider position (`SectionInstruments.cpp:499-500`). FT2 takes the stored number off 32768 every tick (read out of `FT2.EXE` as it played) — to match Taud's `stored / 1024` rate, **divide source by 32 (round-to-nearest):**
  ```python
  taud_fadeout = min((xm_fadeout + 16) // 32, 0x0FFF)
  ```
  XM stored 1..15 round to Taud 0; the originals were >11 min at 50 Hz — effectively no-fade anyway. Stored 32 → Taud 1 (~20 s). Stored 32767 (Milky cut sentinel) → Taud 1024 (1-tick cut).
- **MOD / S3M / MON**: source has no instrument-level fadeout. Compiler writes Taud `0`. Notes retire on sample-end or pattern note-cut.

**Implementation.**
- Panning (equal-energy):
  - L_gain = cos(πx / 512.0)
  - R_gain = sin(πx / 512.0)
- Amiga tone (both coarse and fine E/F pitch slides). The `slideArg` is a **raw tracker period-unit count** (no scaling), with sign matching linear mode (negative for E, positive for F). Coarse slides apply on every non-first tick; fine slides apply once on tick 0 — the per-step arithmetic is identical:
  - AMIGA_BASE_PERIOD = 428.0  (period at the Taud reference pitch C4 for a standard 8363 Hz instrument, NTSC clock — identical to PT "C-2" period 428)
  - period = AMIGA_BASE_PERIOD × 2^(−(noteVal − C4) / 4096)
  - period_new = period − slideArg                     (E subtracts pitch ⇒ adds period; F adds pitch ⇒ subtracts period)
  - noteVal_new = C4 + 4096 × log2(AMIGA_BASE_PERIOD / period_new)
- Linear-frequency tone (E / F / G in Hz/tick). The `slideArg` is a **signed Hz delta per tick** at the audible reference 12-TET A4 = 440 Hz / C4 ≈ 261.6256 Hz, identical to the value MONOTONE stores in its 1xx/2xx/3xx commands. Sign convention matches linear/Amiga modes (negative for E, positive for F):
  - LINEAR_FREQ_C4_HZ = 261.625565...  (12-TET, so A4 = 440 Hz exactly)
  - freq = LINEAR_FREQ_C4_HZ × 2^((noteVal − C4) / 4096)
  - freq_new = max(freq + slideArg, 1.0)
  - noteVal_new = C4 + 4096 × log2(freq_new / LINEAR_FREQ_C4_HZ)
  - For tone portamento (G), `tonePortaSpeed` is also in Hz/tick: each tick walks `freq` toward `noteValToFreq(target)` by `±tonePortaSpeed` until the target frequency is reached.
  - Like Amiga mode, the per-voice intermediate frequency is cached across ticks (no round-trip rounding) and reseeded on note trigger, `S $2x` finetune, fine slides, and the start of a fresh multi-tick coarse slide.

**Initialisation from the song table.** The same flags byte is stored in the song-table entry (see file format §Song Table). A Taud player **MUST** write this byte to MMIO playhead register 7 before starting playback; the mixer then applies it as the initial state on every reset, and subsequent in-pattern `1` effects **MAY** override it.

End of reference.
