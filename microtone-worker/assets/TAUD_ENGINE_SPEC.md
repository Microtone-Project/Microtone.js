# Taud Engine Specification

This document defines the **Taud playback engine**: how a conforming implementation turns the structures of a Taud file into audio. It covers timing, pitch, the trigger path, envelopes, the sampler, filters, mixing, the spatial model and the output stage. It does **not** define the file layout (see the **Taud File Format Specification**) or the effect column (see the **Note Effects** reference); it defines everything those two documents assume.

The **reference implementation** is the Microtone web engine. Its renders are the worked examples conformance is measured against ([§13](#13-determinism)), and where it and this document disagree, one of the two has a defect to fix — neither is a licence for an implementation to differ. It is written in C — compiled to WebAssembly for the browser, and the same sources are the `libtaudplay` player library — and carries its own `pow`, so its renders are the same bits on every machine. The TSVM Audio Adapter's engine follows the reference implementation.

Taud is a ScreamTracker 3-lineage tracker extended with 16-bit effect arguments and a 65536 tone-equal-temperament pitch grid. Where behaviour has an ancestor, this document names it — ImpulseTracker (via Schism Tracker's mixer), FastTracker 2 (via MilkyTracker), ProTracker, SoundFont 2 (its specification, and FluidSynth where the specification leaves the realisation open). Those lineages are the *reason* for many rules that would otherwise look arbitrary, and an implementation that follows the rule but not the lineage will drift on real songs.

**Where the four trackers disagree about when an effect acts** — which effects run on a row's first tick, how a retrigger counts, what a delayed row repeats — Taud follows **ImpulseTracker**, whatever tracker the song came from ([§2.2](#2-2-order-of-events), [§2.3](#2-3-row-advance), [§6](#the-effects)). There are **two deliberate exceptions**: a retrigger (`Q`) also starts a sample that has already run out, which ImpulseTracker's does not, and every struck note starts its lane's vibrato over, where ImpulseTracker's does so only with a vibrato beside it ([§6](#the-two-exceptions-to-impulse-tracker-s-rule)). They are decisions, not oversights, and an implementation **MUST NOT** "correct" them.

## Conformance language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY** and **OPTIONAL** are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals and bold. Lowercase uses carry their ordinary English meaning.

Arithmetic notation: `⌊x⌋` truncates toward zero, `round(x)` is round-half-away-from-zero, `x >> n` is an arithmetic right shift on a 32-bit signed integer, and `clamp(x, lo, hi)` saturates. Unless a rule says otherwise, intermediate arithmetic is IEEE 754 **binary64**; the two places where binary32 is mandatory are called out in [§12](#12-output-stage).

## 1. Model

### 1.1 Playheads

A Taud device exposes four independent **playheads**. Each owns a complete tracker state — cue position, row, tick, lane voices, background voices — and renders its own stereo stream. Synchronisation between playheads is **not** guaranteed: a song **MUST NOT** be split across playheads.

Each playhead carries the transport-scope values a song table supplies: BPM, tick rate, global volume, mixing volume, master volume, master pan, tuning, global behaviour flags and surround model.

### 1.2 Lanes and voices

A song has 32 lanes, or 64 when the file's `xHDR` section selects 64-lane mode. Each lane owns exactly one **foreground voice**, which is monophonic: a chord needs several lanes.

Beyond the foreground voices, each playhead keeps a mixer-private pool of **background voices**, at most 64 sounding at once by default. That cap is the **polyphony limit**, and a host **MAY** set another, from 1 to 2048 (Microtone's desktop app offers 64 to 2048 and starts at 256); it is a property of the host and not of the song, so a file cannot ask for one, and no reset changes it. Lowered while more voices sound, the surplus is evicted at once, by the order below. Wherever this section says 64 below, read the limit in force, and 128 is twice it. Two things put a voice there:

- **NNA ghosts.** When a fresh note displaces a still-sounding voice, the old voice is copied into the pool and keeps ringing under the instrument's New Note Action.
- **Metainstrument layer children.** A Metainstrument trigger sounds its first matching layer on the foreground voice and every further layer as a background voice bound to that lane.

An FM rack's operators past the first are background voices too ([§5.5.1](#5-5-1-type-4-fm-racks)), but they are not notes, and the limit does not count them: a rack is one note, on the foreground voice while it is the lane's and as one ghost when it is released, however many operators it has.

When the pool overflows, the implementation **MUST** evict the **oldest non-layer ghost**; only if every entry is a layer child does it evict the outright oldest. Layer children are protected because dropping one silences part of a chord that is still being played, whereas dropping a ghost only shortens a tail.

An evicted voice is **ramped out** over the cut ramp ([§8.7](#8-7-the-attack-ramp)), as every cut is — dropping it mid-waveform is a click each time a dense song overflows the pool. A voice already ramping out no longer counts towards the 64 and leaves the pool when it falls silent, so the pool may hold more than 64 voices for the length of a ramp. At 128 held — ramping or not, operators still left out of the count — the oldest are dropped outright, by the same preference, so it stays bounded. An evicted rack takes its operators with it, ramped out under its carrier or dropped beside it; an operator is never evicted on its own.

Background voices are not addressable from the pattern. They receive no row events; they run envelopes, fadeout, auto-vibrato and filters, and layer children additionally re-synchronise to their parent every tick ([§5.5](#5-5-metainstruments)).

### 1.3 Output

The engine renders **8-bit unsigned, stereo, interleaved** at **32 000 Hz**, which is the TSVM Audio Adapter's hardware rate and the **reference rate this document is written against**: every sample count quoted below (samples per tick, the 256-sample ramp-out, the 64-sample volume ramp, the 21-sample attack ramp) and every filter coefficient follows from it. The 8-bit dithered character is intentional and part of the format's sound; always stereo is not negotiable.

A host whose output is at another rate **MAY** run the engine at that rate instead of resampling after the output stage — the browser implementation renders 48 kHz for exactly this reason, since resampling a 32 kHz render up to the audio device's rate is a quality loss taken on every song. An implementation that does so **MUST** derive all of the following from its own rate rather than carrying the 32 kHz numbers over:

| Quantity | Rule |
|---|---|
| `samples_per_tick` ([§2.1](#2-1-ticks-and-rows)) | `rate × 2.5 ÷ bpm` |
| Playback rate ([§3.2](#3-2-playback-rate)) | `sampling_rate ÷ rate` |
| Ramp-out on sample end/cut ([§12](#12-output-stage)) | 8 ms — 256 samples at 32 kHz |
| Volume-change ramp ([§12](#12-output-stage)) | 2 ms — 64 samples at 32 kHz |
| Attack ramp-in on fresh trigger ([§8.6](#8-7-the-attack-ramp)) | ~⅔ ms — 21 samples at 32 kHz |
| Pitch glide ([§8.7](#8-8-the-pitch-glide)) | One tick for a slide, shortened by the interval otherwise; floor is the attack ramp |
| Voice filter coefficients ([§9](#9-filters)) | `rate` in §9's formulae is the running rate, so the cutoff clamp rises with it |
| Amiga LPF / LED coefficients ([§10.4](#10-4-the-post-mix-amiga-chain)) | Recomputed at the running rate, so both corners stay at their analogue frequencies (4420.971 Hz, 3090.533 Hz) |

Rate is the one thing that is an implementation's own choice. Nothing else in this document is: a render at another rate **MUST** still reach the same row at the same moment, and the same voice at the same pitch, as the 32 kHz reference — which is what makes conformance testable: render the reference implementation and the implementation under test at the same rate, and compare.

Internally the mix bus is floating point, it passes through the song's mastering chain, and the quantisation to 8 bits happens once per chunk in a defined, deterministic way ([§12](#12-output-stage)).

## 2. Time base

### 2.1 Ticks and rows

Two independent knobs set the timing, exactly as in every ScreamTracker descendant:

- **Tempo** (effect `T`, song table bytes 7, 8 and 28) sets the duration of one **tick**, conventionally written as BPM.
- **Speed** (effect `A`, song table byte 8) sets how many ticks make one **row** — the *tick rate*.

The tick duration is

```
tick_seconds     = 2.5 / bpm
samples_per_tick = rate × 2.5 / bpm
```

so BPM 125 gives a 50 Hz tick and, at speed 6, a 120 ms row. BPM is a 10-bit value, 25…1048; the engine **MUST** clamp to that range.

A host **MAY** play the song faster or slower than written by a **tempo scale** `s`, a property of the host and not of the song (a file cannot set one, and no reset changes it): every tick then lasts `2.5 / (bpm × s)` seconds, in `samples_per_tick` and wherever a tick's length in seconds is used (envelopes, the fast fade), so the song's own tempo changes still apply, scaled, and pitch is untouched. `s` is held to 0.25…4 and is 1 unless a host sets it; at 1 the timing above is unchanged to the bit. A host may glide it: from its value to a target over `g` seconds of the song's own ticks, exponentially (equal ratios in equal times), advancing once per tick, first of the tick's clocks. Tempo-synced chain pieces (§12.4) keep reading the song's BPM. Microtone's player uses it to start a song at the tempo the one before it ended (its radio).

Timing is accumulated **per output sample**, not per block: the engine adds 1 to a sample counter for every frame it emits, and fires a tick whenever the counter reaches `samples_per_tick`, subtracting rather than resetting so fractional remainders carry. `samples_per_tick` **MUST** be recomputed every frame, because `T` and the tempo slide can change BPM in the middle of a row. Block size is therefore not observable in the output, and an implementation **MAY** choose any block length.

### 2.2 Order of events

Per emitted frame:

1. Advance the sample counter. If it has not reached `samples_per_tick`, skip to step 5.
2. A tick has ended: subtract `samples_per_tick` and run its **clocks** ([§6](#the-clocks)) — the envelopes, the fadeouts and the sample modifications.
3. Increment `tickInRow`. If it is still below `tick_rate + fine_pattern_delay_extra`, run the **scheduled events** ([§6.3](#6-3-scheduled-events)) for the new `tickInRow`. Otherwise reset it to 0 and **advance the row** — resolve pending jumps and pattern delays, then run the **row pass** ([§5](#5-the-row-pass)) for the new row.
4. A tick begins: run its **effects** ([§6](#the-effects)) — the slides, the oscillators, the arpeggio, the retrigger — with the new `tickInRow`, and compute the pitch and the filter it sounds at.
5. Mix every active voice into this frame ([§10](#10-mixing)).

The consequence worth internalising: everything a tick does to a note is done before the tick is heard, as in every classic tracker. A row's events fire at the boundary that *ends* the previous row, and the effects of its first tick run right after them, with `tickInRow` 0. What a row schedules for a later tick of itself — a note cut, a delayed note, a delayed note's follow-up — fires at the boundary that *starts* that tick, before the tick's effects: `S $D3` sounds exactly three ticks into its row.

**Which effects act on a row's first tick** is where the trackers part, and Taud keeps **Impulse Tracker's** rule for every song, whatever it was converted from: slides, portamenti and the rest of what moves by steps begin on the second tick, while vibrato, tremolo, panbrello, tremor and retrigger run on the first as well. ProTracker, ScreamTracker 3 and FastTracker 2 rest more of them there. An effect that runs on every tick but the first takes `tick_rate − 1` steps a row, and none at a speed of 1.

At the very start of playback the engine runs one row pass and the effects of its first tick before any frames, so row 0 sounds from the first sample. While an audition sounds on a stopped transport there are no rows: each tick runs its clocks and its effects alone. The audition lasts until no voice sounds **and** every instrument chain is idle ([§12.4](#12-4-instrument-mixing-chains)), so that an echo or a reverb rings out as it does in a song, or until a stop, after which the voices alone are waited for. One that begins out of silence **MUST** find the chains cleared: what they held when the last sound was stopped is no part of it.

### 2.3 Row advance

On advancing a row, in order:

1. If a **pattern delay** (`S $Ex`) is outstanding, decrement it and re-run the *same* row's row pass. Notes do not re-trigger across repetitions, and the volume and panning columns do not say their SETs or their fine slides again: a slide in the effect column goes on from where it was, and does not start over from the row's volume. Everything in the effect column runs again, its fine slides included, and so do the columns' running slides. A delayed note (`S $Dx`) is struck on every repetition. All of this is Impulse Tracker's. A pattern loop (`S $Bx`) is the exception: it acts on the row's first pass alone, so a row and its repetitions count once, and the jump it latches is made when they are over.
2. Otherwise, consume the pending jump state latched during the row:
   - A pending **order jump** (`B`) sets the cue position, sets the row to any pending row jump or 0, and resets per-pattern loop state.
   - A pending **local row jump** (`S $Bx` pattern loop) rewinds the row within the current cue, leaving the cue position alone.
   - A pending **row jump** (`C` pattern break) advances the cue, then sets the row, and resets per-pattern loop state.
3. Otherwise increment the row. If the row reaches the cue's effective row limit — 64, or fewer under a LEN or HALT-AT instruction — reset to row 0 and advance the cue.

Advancing the cue reads the cue's flow instruction: BAK moves back, FWD moves forward, JMP goes to an absolute cue, and anything else moves to the next cue. A cue carrying HALT or HALT-AT stops playback instead.

Per-pattern loop state — the `S $Bx` loop counters and the Pattern-Ditto arm state — is cleared on every cue advance.

## 3. Pitch

### 3.1 The 65536-TET grid

Pitch is counted on a grid of **65536 steps per octave**: `$50000` is C4 (middle C) and each `$10000` is an octave, so `$10000` is C0 and `$F0000` is C14. One 12-TET semitone is `65536 ÷ 12` ≈ 5461.33 steps, and one cent is `65536 ÷ 1200` ≈ 54.61 steps. Pitches are not required to land on any particular grid — that is the entire point of the format — so an engine **MUST NOT** quantise them except where a command or a tone mode says so (glissando, `S $1x`, [§3.4](#3-4-tone-modes)).

A **note word** is the top sixteen bits of a pitch — the pitch ÷ 16 — and it is how the format stores a pitch in sixteen bits: `$5000` is C4, `$1000` an octave, and one unit of it is sixteen steps. A pattern cell carries the four bits below its word, the **fine nibble** (File Format §5.1), so its pitch is `word × 16 + fine`; a legacy-format cell has none, and its pitch is `word × 16` (File Format §5.2). Words `$0000`…`$001F` are sentinels ([§5.2](#5-2-note-events)) and take no fine nibble. The playable range is `$00200`…`$FFFF0` — the words `$0020`…`$FFFF` — and the engine **MUST** clamp every computed pitch into it.

The engine takes a cell's whole pitch wherever it would have taken the word — the trigger, a tone portamento's target, a delayed note, a duplicate check — and every pitch it computes from it keeps the low bits. Slides, arpeggio offsets, vibrato and every effect argument count in **note-word units**, sixteen steps each: `E $0155` lowers the pitch by `$1550` steps a tick. An instrument's pitch fields are note words, or offsets in note-word units, and the `IPit` section gives each its four low bits and four more of octave ([File Format §9.18](TAUD_FILE_FORMAT.md#9-18-ipit-pitch-extensions)).

The formulas in this document write a pitch as `note`, in note-word units with the low bits as a fraction — `note = pitch ÷ 16`, so a cell's is `word + fine ÷ 16` — because that is the unit of every effect argument and of the engine's own arithmetic.

### 3.2 Playback rate

A sounding voice reads its sample at

```
playback_rate = (sampling_rate ÷ rate)
              × 2 ^ ((note − $5000 + detune) ÷ 4096)
              × tuning_ratio
```

where `sampling_rate` and `detune` come from the voice's **active sample** — the base instrument record, or the Ixmp patch this trigger resolved to ([§5.4](#5-4-patch-resolution)), the detune with its extension if it has one ([File Format §9.18](TAUD_FILE_FORMAT.md#9-18-ipit-pitch-extensions)). `note` is the final per-tick pitch after slides, arpeggio, vibrato and the pitch envelope. A layer's or an operator's voice adds one more term to the exponent's sum, its **pitch excess** ([§5.5](#5-5-metainstruments)), which is zero for every other voice.

Because that pitch is a per-*tick* quantity and the sample position advances per *sample*, the rate computed here is a **target**: what the sampler actually steps by glides toward it ([§8.7](#8-8-the-pitch-glide)).

### 3.3 Song tuning

The song table declares "note *N* sounds at *F* Hz". The engine folds that pair into a single whole-song frequency multiplier:

```
tuning_ratio = (F ÷ 2 ^ ((N − $5000) ÷ 4096)) ÷ 261.6255653005986
```

with the reference denominator being 12-TET concert C4. Either field reading zero means the format's default, C9 (`$A000`) at 8363.0 Hz, which yields ≈ 0.99892, about 1.87 cents under concert pitch. It is a convention of the format and no tracker's pitch: what each tracker is tuned to is in [File Format §4.3](TAUD_FILE_FORMAT.md#4-3-tuning).

Two implementation requirements:

- A concert declaration (A4 @ 440 Hz) **MUST** return exactly 1.0, so that concert-tuned songs render as though tuning did not exist. This falls out naturally because 440 is representable and `440 ÷ 2^0.75` is bit-identical to the reference constant.
- The ratio **SHOULD** be computed as a pure power-of-two expression with no logarithm round trip. `2 ^ (rational)` is the one transcendental that agrees bit-for-bit across platforms in practice; routing tuning through a logarithm puts cross-implementation agreement at the mercy of a last-ulp difference.

Changing the tuning takes effect on the next tick for notes already sounding, so dialling a tuning during playback bends the song in place.

### 3.4 Tone modes

The global behaviour flags select how the coarse pitch-slide effects (`E`, `F`) and tone portamento (`G`) interpret their arguments. Every mode ultimately produces a pitch; they differ in the space the slide steps through.

| Mode | Name | Slide space |
|---|---|---|
| 0 | Linear | The argument is added directly to the pitch, in note-word units (sixteen steps) per tick |
| 1 | Amiga period | The argument is subtracted from an Amiga period, per tick |
| 2 | Linear frequency | The argument is added to a frequency in Hz, per tick |

**Amiga period mode** keeps a per-voice period, seeded from the note when needed:

```
period = 428 × 2 ^ (−(note − $5000) ÷ 4096)
period ← max(period − argument, 1)
note   = round(($5000 + 4096 × log2(428 ÷ period)) × 16) ÷ 16
```

The result lands on the nearest step of the pitch grid, the fine nibble included. It **MUST NOT** be rounded to a whole note word: each row seeds its period from the note afresh, so what one row rounds away adds up over a long slide — as much as a cent, and a slide of whole periods no longer lands on them. 428 is the ProTracker period of C4 for a standard 8363 Hz sample on the NTSC clock. Fine slides use the same expression without persisting the period.

**Linear-frequency mode** keeps a per-voice frequency:

```
freq = 261.6255653005986 × 2 ^ ((note − $5000) ÷ 4096)
freq ← max(freq + argument, 1)
note = round(($5000 + 4096 × log2(freq ÷ 261.6255653005986)) × 16) ÷ 16
```

The result lands on the pitch grid as in the period mode. This mode exists for sources whose slides are literally in Hz per tick — Monotone's PC-speaker arithmetic is the motivating case.

**Tone portamento** works in linear note space in modes 0 **and** 1, and in Hz in mode 2. Amiga-mode songs therefore glide linearly in pitch even though their `E`/`F` slides step in period space; this matches the Taud command reference and is deliberate.

Whenever a portamento or a mode-crossing event changes the note word, the engine **MUST** invalidate the cached period and frequency so the next slide reseeds from the new note.

## 4. Instruments

An instrument is a sample plus envelopes, filter defaults, tuning, panning rules and note-life rules. The byte layout is in the File Format Specification; this section defines what the engine does with it.

### 4.1 The active view

At trigger time the engine takes two snapshots onto the voice, and **all later playback reads the snapshots, never the instrument record**:

- The **active sample view** — pointer, length, play start, loop start, loop end, sampling rate, detune, loop mode, the five auto-vibrato fields, and the channel count/mode/second-channel pointer of a stereo pair; and, where the sample has an `ILup` entry, its **loop list** ([§8.2](#loop-lists)), which then supplies the length, play start, loop start, loop end and loop mode.
- The **active envelope view** — the volume, pan, pitch and filter envelopes with their LOOP and SUSTAIN words, plus fadeout step, filter mode, default cutoff, default resonance and initial-attenuation gain.

This indirection is what makes Ixmp patches work at all, and it is also why an NNA ghost keeps playing the patch it was sounding even after the lane has moved to another instrument. An implementation that reads the instrument record during playback will get patched instruments audibly wrong.

### 4.2 Envelope roles

The record carries two pitch-or-filter envelope slots, each self-describing via the `m` bit in its LOOP word. The engine resolves them into two named roles:

1. Start with both roles unassigned.
2. For each base slot in order, if its LOOP word's `P` bit is set, assign it to the *pitch* or *filter* role its `m` bit names. A later slot claiming a role already taken overwrites it — a record whose two slots claim the same role is invalid.
3. A patch's `P` block overrides the pitch role and its `f` block overrides the filter role, each independently. The role the patch does not carry falls through to the base record.

Volume and pan envelopes resolve the same way, patch first.

This is how a SoundFont instrument — whose single modulation envelope drives pitch and filter cutoff simultaneously — and an IT instrument — which has exactly one such envelope, either pitch or filter — coexist in one record shape.

### 4.3 Instrument-scope scalars

| Field | Effect |
|---|---|
| Instrument global volume | A continuous multiplier on every output sample of the voice. Orthogonal to the volume column and to `Mxx`/`Nxx` |
| Default note volume | Seeds the per-note volume axis at trigger, unless the row carries a volume-column SET. A stored 0 means "not present" and falls back to 63 |
| Initial attenuation | A velocity-independent amplitude multiplier from the decibel octet table. Deliberately **not** folded into the envelope, so the envelope keeps its full resolution (0…63, or 0…255 with byte 14 bit 6) |
| Volume swing / pan swing | A random bias drawn **once per trigger**: `⌊random × (2·swing + 1)⌋ − swing`. Volume swing scales output by `1 + bias ÷ 255`, and goes no louder than the instrument at its full volume: `bias` is at most `⌊65025 ÷ instrument_global_volume⌋ − 255`, 0 at 255 (Impulse Tracker clamps the swung volume at its full 128). Pan swing adds `bias` to the pan sum |
| Default pan | Applied at trigger to the NOTE-pan axis, but only when the row carried an instrument byte **and** either the pan envelope's LOOP word has the `p` bit set or the resolved patch supplies its own pan ([§5.3.1](#5-3-1-the-default-position)) |
| Pitch-pan centre / separation | A bias set at **every** trigger, from the note and the voice's instrument, beside the pan swing: `pitch_pan_bias = round(((note − centre) ÷ 4096) × separation × 6)`, round half up, added to the pan sum for that note alone. It never writes the note-pan axis, so each note is offset from where the lane and the note-pan axis stand, and the next note starts from there again. This is Impulse Tracker's arithmetic and its units: IT adds `(key − centre) × separation ÷ 2` to the voice's pan and never to the channel's (IT_MUSIC.ASM `InitPlayInstrument`), which is six units an octave per unit of separation. Rounded, not truncated: a twelve-tone key lies between the 65536-TET grid's steps, and an exact 4 must not come out 3 |
| Percussion flag | Purely advisory to editors: a retuner or transposer **MUST NOT** move this instrument's notes. The engine ignores it |

## 5. The row pass

The row pass runs once per row, per lane, in ascending lane order.

### 5.1 Per-row reset

Before interpreting the cell, the engine clears the state that is scoped to one row: the note-delay and note-cut schedules, the slide arming, arpeggio, tremor, vibrato/tremolo/panbrello activation, retrigger arming, tempo- and global-volume-slide arming, the volume- and pan-column slides, and the spatial slide. It then rebases the row volume onto the persistent note volume, and records the row's effect and argument for the columns to consult.

Everything else — note volume, lane volume, pan, envelope positions, LFO phases, effect memories — persists across rows and across patterns. That persistence is what tracker composers rely on.

### 5.2 Note events

| Note word | Action |
|---|---|
| `$0000` | No note event; see the special cases below |
| `$0001` | **Key off** — set the note off state, and apply key lift if the instrument asks for it; a one-shot sample ignores it ([§8.2](#one-shot-samples)) |
| `$0002` | **Note cut** — deactivate the voice at once, and cut its layer children |
| `$0003` | **Note fade** — begin the fadeout without releasing sustain |
| `$0004` | **Fast fade** — begin a ≈ 0.3 s fadeout (below) |
| `$0005`…`$000F` | Reserved; no handler |
| `$0010`…`$001F` | **Interrupt** *n* — latch bit *n* of the pending-interrupt mask, with the row's `:` as its argument ([§14](#14-interrupts-and-the-host-interface)); no sound |
| `$0020`…`$FFFF` | A pitch — trigger, or retarget a portamento |

**Fast fade** exists to reproduce SoundFont *exclusiveClass* choking (a closed hi-hat silencing a ringing open one). It sets note-fading and overrides the voice's fadeout step so the decay completes in ≈ 0.3 s regardless of the instrument's own fadeout:

```
ticks = max(0.3 × bpm × 0.4, 1)
fadeout_step = clamp(round(1024 ÷ ticks), 1, $FFF)
```

The row effect **`Z $Exxx`** overrides it too, by the number written: `fadeout_step = $xxx`, in the record's own units, on the lane's voice and every voice sounding its note — layer children and FM operands included. Like the fast fade's, the override is the **voice's**: the instrument record is not touched, a New Note Action ghost takes it along with the rest of the active view, and the next trigger (or an instrument byte alone, which re-resolves the patch) reads the record again. It writes nothing else — a held note goes on sounding until something releases it, and then fades at the new step — and it is not a spatial slide in any surround model ([TAUD_NOTE_EFFECTS.md](TAUD_NOTE_EFFECTS.md#z-exxx-the-note-s-fadeout)). Of the two, the later one wins.

**A pitch without an instrument byte** triggers the **lane's instrument**: the last instrument byte on the lane, whatever stood beside it and whether its row struck a note or not. Before the first one the lane is silent.

**An instrument byte beside a sentinel** (`$0001`…`$001F`) names the lane's instrument, for the next note, and seeds the note volume from its default: the patch is resolved as for a byte alone. It undoes nothing the sentinel does, and the note let go stays on the instrument it was struck with. A volume column's SET on the row has the last word. A type-0 or type-4 metainstrument has no one default, so its byte names the instrument alone. FastTracker 2 and Impulse Tracker both put a volume back on such a row. A pattern delay's repetition ([§2.3](#2-3-row-advance)) reads no byte again.

The lane's instrument is a metainstrument's **own slot**, never that of the layer or the operator its voice is playing. An engine that asks the voice instead strikes layer 0 alone, at the written pitch.

Such a trigger is a whole one ([§5.3](#5-3-trigger-sequence)): the sample, the envelopes, the key-off and the fade start over. What the byte would bring is left as the lane has it:

- the **note volume** stays, and stands in for a volume column's SET wherever a trigger picks by volume: the patch ([§5.4](#5-4-patch-resolution)), and the layers or operators of a metainstrument ([§5.5](#5-5-metainstruments));
- the **note pan** stays, since the default position is not applied ([§5.3.1](#5-3-1-the-default-position)). The layers of a Layered metainstrument keep their distances from layer 0, which sits where the note pan has it;
- the invert loop keeps its place ([§8.4](#8-4-invert-loop-and-funk-repeat)), and a lyric instrument sings its next syllable ([§5.5.3](#lyric-instruments));
- Duplicate Check matches by its lane type alone ([§5.6](#5-6-duplicate-check)).

Two cases of note word `$0000` are **not** silent, and both matter:

- **Instrument byte plus a pitch effect** (`E`, `F` or `G`) in the **first** effect slot, on a lane that already has a pitch: this **triggers** the note at the voice's current pitch, so the slide has something to move. Latching the instrument and staying silent — the obvious reading — loses the note. In the second slot the same effect strikes nothing: the byte does what it does alone (below), and the slide bends the note that sounds. This is the only rule that tells the two slots apart, and compilers write by it ([Conversion Notes §2.2](TAUD_CONVERSION_NOTES.md#2-2-pitch-and-slides)).
- **Instrument byte alone**: latch the instrument, re-resolve its patch by the pitch the note was struck at ([§5.4](#5-4-patch-resolution)) and re-seed the note volume from its default note volume, clear key-off and note-fading and reset the fadeout — **without** retriggering the sample. ProTracker and FastTracker 2 behave this way, and Impulse Tracker where the number is the one the channel already holds. A type-0 or type-4 metainstrument cannot be put under a sounding note: its byte changes nothing of that note, here and on a `G` or `L` row, and names the lane's instrument all the same.

A pitch on a row carrying `G` (or `L`, which also takes a target) in either effect slot sets the portamento target instead of retriggering. If such a row also carries an instrument byte, the instrument is latched with the same no-retrigger path **and the note is re-attacked**: the four envelope playheads go back to node 0 exactly as they would on a fresh trigger ([§5.3](#5-3-trigger-sequence)) — envelope carry included, so an envelope carrying its `c` bit keeps its playhead here too ([§5.3.2](#5-3-2-envelope-carry)) — and the smoothed volume-envelope value is snapped so the attack lands there immediately. Only the sample position stays where it is.

ImpulseTracker does not do this: with Compatible Gxx off, an instrument number next to a tone portamento never reaches its envelope reset at all, so the envelopes run on whether or not the instrument asked them to. That is a bug in IT, not a rule (its own source calls the surrounding conditions "a total mess"), and an engine **MUST NOT** reproduce it — the `c` bit is how a file says the same thing on purpose. A compiler reading such a file should drop the redundant instrument byte instead; see TAUD_CONVERSION_NOTES.md.

That re-attack is what makes such a row audible at all once the previous note has been released. Clearing key-off without rewinding the envelope re-arms a sustain onto a playhead already sitting in its release tail, and the tail then holds the new note down at whatever level the release had reached — the row appears not to trigger, while starting playback from the row before it, where there is no sounding voice for the portamento to attach to, plays it correctly. FastTracker runs its whole `retrigEnvelopeVibrato` here, and all three of its parts (playheads, sustain, fadeout) are required.

A note-less instrument byte does **not** re-attack. It is the same latch without the rewind, so a released note carries on releasing. `Z $DF00` beside it is the rewind ([TAUD_NOTE_EFFECTS.md](TAUD_NOTE_EFFECTS.md#z-dxyz-plumbing-commands)).

**`Z $D100`** beside an instrument byte that strikes nothing, on a `G` or `L` note or alone, starts the new instrument's **sample** as well. The patch is resolved by the row's note where it has one, which counts as the struck one from then on, and by the struck note where it has none; the sample position goes to 0; and the lane's pitch moves by `4096 × log2(old_rate ÷ new_rate) + old_detune − new_detune` note-word units, the rates and detunes being the two active views', so that the playback rate carries on unbroken. A glide goes on from the pitch that gives. A byte that would strike the lane's note again beside an `E`, `F` or `G` does not. The command is not read where the lane plays a metainstrument, and starts no sample on an OPL, PSG or formant voice.

**`Z $D111`**, a setting of the lane until `Z $D110`, makes an instrument byte that strikes nothing **wait** for the sample's loop to end. The byte seeds the note volume and holds the note on its row; the instrument comes in on the output sample on which the pass ends, at its own loop's start plus what the pass ran over, with the rate kept as above and the portamento target moved with the pitch. The full rule is [TAUD_NOTE_EFFECTS.md](TAUD_NOTE_EFFECTS.md#z-d11x-instrument-numbers-wait-for-the-loop-s-end)'s.

### 5.3 Trigger sequence

A fresh foreground trigger runs three steps, in this order:

1. **Duplicate Check** ([§5.6](#5-6-duplicate-check)).
2. **NNA spawn** — migrate the existing voice into the background pool ([§5.7](#5-7-new-note-actions)).
3. **Trigger** — resolve layers and patches, then start the note.

The order matters: when Duplicate Check flags the foreground voice, the ghost that step 2 spawns inherits the flagged state.

Triggering a note **MUST**:

- Cancel any running portamento target.
- Resolve the Ixmp patch and take both active views ([§4.1](#4-1-the-active-view)).
- Set the sample position to the active play start and the direction to forward.
- Reset the volume and pan envelope playheads to node 0 and snap the per-sample smoothed envelope value, so an attack lands on node 0 immediately rather than gliding into it — **unless that envelope carries** ([§5.3.2](#5-3-2-envelope-carry)).
- Seed the pitch and filter envelope playheads past any leading zero-duration nodes ([§7.3](#7-3-the-pitch-and-filter-walker)), again unless that envelope carries.
- Reset the fadeout multiplier to 1, cancel any sample-end ramp, arm the attack ramp ([§8.6](#8-7-the-attack-ramp)), reset auto-vibrato phase and its sweep counter, and reset the NES DPCM counter and the stereo channel's DSP history.
- Draw fresh volume- and pan-swing biases, and set the pitch-pan bias from the note ([§4.3](#4-3-instrument-scope-scalars)).
- Apply the instrument's default position, if the row carried an instrument byte ([§5.3.1](#5-3-1-the-default-position)).
- Reset the filter to the active defaults, clear its delay lines and switch it off, for the tick's refresh to set ([§9.1](#9-1-the-impulsetracker-filter)).
- Seed the note volume: from the volume column's SET if present, otherwise from the instrument's default note volume if the row carried an instrument byte, otherwise leave it — a note-only retrigger inherits the lane's current note volume.
- Clear the per-note overrides (`S $73`…`S $7E` NNA and envelope toggles).
- Reset the vibrato, tremolo and panbrello LFO phases if their respective retrigger flags are set, and clear what a panbrello left behind ([§6](#6-the-tick-pass) step 11).

Lane volume is **not** reset by a trigger. It belongs to the lane, not the note.

#### 5.3.1 The default position

A trigger takes its default position from one of two places, and either is enough to make it apply:

- **The resolved patch's `default pan`**, whenever that is not the `$FF` sentinel. A patch override needs no further permission — see below.
- **The base record**, but only when the pan envelope's LOOP word carries the `p` bit ("use default pan").

It does so **only beside an instrument byte**. A note without one stays where the lane's note pan is ([§5.2](#5-2-note-events)). Impulse Tracker goes back to the default pan at every strike; this engine does not follow it there, on purpose: a pan the pattern has set lasts until a number, as a volume does. A compiler reading such a file writes the pan on the note.

Whichever applies, it is written to the **note-pan axis** — an offset from the lane's own direction, not a lane position (TAUD_NOTE_EFFECTS.md §3a). An instrument never writes `channel_pan`, exactly as it never writes `channel_vol`: the lane says where the part sits, the instrument says where the note sits within it. With the lane at its `$80` / front default the two coincide, which is why a file that predates the split sounds unchanged; once the pattern has moved the lane with `S $80xx`, `P`, `X` or `Z`, the instrument's whole arrangement rotates with it instead of collapsing onto the commanded point.

The two sources are mutually **exclusive** — they are the same statement at two levels of specificity, so when both are available the patch wins and the base record's fields do not also apply. What the winner means depends on the song's surround model:

- **Stereo** — a pan byte: the instrument's record 177, or the patch's. Unchanged from the days before the spatial fields existed.
- **Planar or spatial** — the instrument's default **position**: a 9-bit azimuth whose low byte is that same byte 177 and whose ninth bit is record byte 14's `A` flag, plus the signed elevation in record byte 254. A planar song forces the elevation to zero.

A patch overrides the azimuth only, and only within the front arc: a patch record holds an 8-bit pan and no elevation and no ninth bit, so the instrument's height stands whichever pan wins. The pan ENVELOPE offsets the azimuth on top of both axes and leaves the elevation where it is.

**Why `p` does not gate the patch.** The `p` bit lives in the base record's pan envelope, and a patch may replace that envelope wholesale — its own `p` block carries its own LOOP word. Gating the patch's pan on `p` would therefore let a patch silently disable its own override, and would leave every SoundFont-derived bank centred: those base records carry no pan envelope at all, so `p` is clear, while the per-zone pan sits in each patch's byte 24. The patch's `$FF` sentinel *is* its enable flag.

Because the ninth bit and the elevation live in bits that were previously unused and are read only in a surround song, a file written before they existed keeps its exact stereo behaviour, and its default pan lands on the front arc — which is what a pan byte has always meant.

#### 5.3.2 Envelope carry

Each envelope's LOOP word carries a `c` bit (bit 6, TAUD_FILE_FORMAT §7.2). When it is set, a trigger **MUST NOT** rewind that envelope's playhead: the envelope continues from wherever the previous note on that voice left it, index and time fraction both. Carry is decided **per envelope**, from that envelope's own LOOP word, so an instrument may carry its pan sweep across a phrase while every note re-attacks its volume.

Carry applies only where there is a playhead worth keeping. A trigger **MUST** rewind regardless of the bit when any of these holds, read from the voice's state *before* the trigger touches it:

- the voice was not sounding — there is no previous note;
- the trigger changes the instrument — the playhead belongs to a different envelope.

A note that has been let go **does** carry, for as long as it sounds: the new note takes the playhead up where the release has brought it, whatever the New Note Action does with the old one. This is Impulse Tracker's rule (`AllocateChannel`'s `LastSlaveChannel`; its released source, patch 3 of 2.14 having no carry at all).

The rule is the same wherever a playhead is rewound, which includes the re-attack an instrument byte performs on a tone-portamento row ([§5.4](#5-4-patch-resolution) and the note-event table in [§5.2](#5-2-note-events)): a chain of notes tied by `G`, each naming its instrument, sounds under carry exactly like the same chain written without instrument bytes.

A carried envelope keeps its current *value* too — the walker re-reads it from the active envelope later in the same tick, so a patch swap under a carry costs nothing and steps no gain.

#### 5.3.3 A strike that keeps the envelopes

`Z $DFFF` in either effect slot of a row makes its note a **kept** strike ([TAUD_NOTE_EFFECTS.md](TAUD_NOTE_EFFECTS.md#z-dxyz-plumbing-commands)). It runs the whole sequence of §5.3, and then puts back what the voice had before it: each envelope's playhead, the key-off, the note fade, the fadeout multiplier, the fadeout step, and the gate and value of an envelope that was stopped. The conditions of §5.3.2 do not apply: a released note stays released. Where the active view changes with the strike, a playhead moves by time: the seconds it stood from the old envelope's first node are counted off in the new one, and past its end it stands on the last node. A kept strike of a note already let go fires and arms no release instrument (§5.10).

It is a kept strike only where the lane is sounding a sampled note and the new note is one; otherwise the row's note is struck as any other.

### 5.4 Patch resolution

If the instrument carries Ixmp patches, the engine walks the list **in order** and collects the trigger's **alternatives**: every patch whose pitch × volume rectangle contains the trigger and whose fallback bit is clear. A pitch range runs through the whole of the last unit it names: a trigger at pitch `p` is inside `S`…`E` when `S ≤ p < E + 1`, so that a pitch between two note words — which a wide cell can write — is never between two zones that meet ([File Format §9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records); the bounds with their extensions, where they have them). The same test gates a layer and an operator. The patch is then chosen by the instrument's **mode**, the Ixmp entry header's ([File Format §9.10](TAUD_FILE_FORMAT.md#9-10-ixmp-instrument-extra-samples)):

- **No alternative**: the first patch, in list order, with the fallback bit set whose rectangle contains the trigger; with none, the base record's fields unchanged.
- **Mode 0, first match** (and the reserved mode 3): the first alternative. Patch order is significant, and a patch that earlier ones cover entirely is dead weight.
- **Modes 1 and 2**: with *n* ≥ 2 alternatives, alternative number *k* = `turn mod n` (counting from 0), where `turn` is the **first** alternative's — an unsigned 32-bit number every patch keeps as engine state. A **trigger** then moves it on: round robin sets `turn = (k + 1) mod n`; random draws `u` from the musical randomness source ([§13](#13-determinism)) and sets `r = floor(u × (n − 1))`, held at `n − 2`, then `turn = r` if `r < k`, else `r + 1`. With one alternative it is that one, and nothing moves.

**Only `triggerNote` takes a turn** — every trigger, whether a cell's, a layer child's, an FM operator's or an audition's, goes through it. Every other lookup reads the patch whose turn it is without moving anything: the duplicate check, a strict metainstrument's test for a layer that sounds, an audition's search for a note that does. An instrument byte that re-binds a **sounding** note — the byte alone with no note, or on a tone-portamento row ([§5.2](#5-2-note-events)) — reads one too, except that in modes 1 and 2, when the voice is playing that same instrument and the patch it sounds is an alternative that still contains the lookup, the voice keeps that patch: the note does not jump to the next turn's sample in the middle of a glide.

**A note keeps the key it was struck with.** A trigger resolves its patch at the pitch it strikes, and the voice remembers that pitch. An instrument byte that re-binds the sounding note resolves by the remembered pitch and **MUST NOT** use the one that slides, portamenti and fine tunings have brought the lane to: a note bent into the next zone stays on its sample when its number is written again, and gets back that sample's default volume. FastTracker 2 and Impulse Tracker both go by the key of the note. Only a sample taken without a strike changes the remembered pitch: `Z  $D100` and `Z  $D111` set it to the row's note, where the row has one. The bytes that do strike, a number beside `E`, `F` or `G` without a note among them ([§5.2](#5-2-note-events)), remember the pitch they strike at.

**Turns start over at every playback start** — both resets of [§15](#15-transport-reset), and so every play from a row — and whenever an instrument's patches are uploaded: in mode 1 every patch's `turn` becomes 0; in mode 2 each becomes `floor(u × 2³²)` from a draw of its own. The reset walks the instruments in slot order and each one's patches in list order, so the draws come in that order, and only mode-2 instruments draw. A song with no mode-2 instrument therefore draws exactly what it did before modes existed, and a mode-0 song sounds the same to the bit.

The volume axis used for the lookup is the *pre-patch* seed: the volume column's SET if present; otherwise the instrument's default note volume if the row carried an instrument byte; otherwise the voice's current note volume. Using the post-patch volume would make the lookup depend on its own result.

**That axis is the note volume, 0…255, in a song of either cell.** A wide cell's volume is asked as it stands; a legacy song's *v* of 0…63 is asked as `floor((v × 255 + 31) ÷ 63)`, which stays inside the step of four its number names. Every volume range is read on it, at *every* lookup and not only at the trigger: a patch's, a Metainstrument entry's, and a controller item's ([§5.11](#5-11-lane-controllers)). A range kept in steps of four is the volumes 4*S*…4*E* + 3, one of whole volumes *S*…*E*, both ends inside ([File Format §9.11](TAUD_FILE_FORMAT.md#the-volume-range)). Where no volume is known — the duplicate check, an audition's search, the layers of a note without a volume — it is asked at 255.

A patch's "no override" sentinels — default pan `$FF`, default note volume 0, auto-vibrato waveform `$FF` — defer to the base record field by field, with one exception the format forces. **The auto-vibrato sentinel governs all five of its fields.** There is one sentinel for speed, sweep, depth, rate and waveform, so a patch carrying `$FF` *and four zeroes* is saying nothing about auto-vibrato at all and the base record's whole block applies; reading those zeroes would switch an instrument's own vibrato off on every note its keyboard map covers. A patch whose waveform is `$FF` but which states any non-zero number is stating its own vibrato and borrows only the waveform; a patch that names a waveform overrides the block outright, zeroes included.

### 5.5 Metainstruments

A **Metainstrument** is an instrument whose record names other instruments instead of holding a sample ([File Format §7.4](TAUD_FILE_FORMAT.md#7-4-metainstrument-records)). The name is the **family**; the record's type nibble says which **kind**, and the two kinds with a table sound it in opposite ways:

| Type | Kind | What the engine does with the table |
|---|---|---|
| 0 | **Layered** | sounds every entry whose rectangle contains the trigger, **in parallel** — one voice each. This section. |
| 1 | **Formant** | has no table: the record is an ordinary instrument whose sample is a **glottal source sung through a vocal tract**, one syllable a note. [§5.5.3](#5-5-3-type-1-formant-instruments). |
| 4 | **FM Rack** | reads the entries as **operators** and the words after them as an algorithm: **one voice**, whatever that algorithm produces. [§5.5.1](#5-5-1-type-4-fm-racks). |
| 8 | **OPL** | has no table: the record is an ordinary instrument whose sample is **one channel of an OPL FM chip**. [§5.5.2](#5-5-2-type-8-opl-instruments). |
| 9 | **PSG** | has no table: the record is an ordinary instrument whose sample is **two PSG oscillators**, added or multiplied. [§5.5.4](#5-5-4-type-9-psg-instruments). |

A type the engine does not know **MUST** sound nothing rather than fall back to type 0.

**What a kind may take as a source** follows from where its type sits in the nibble. Types **0…7** are the kinds built out of sources — Layered, Formant and FM; types **8…13** are the kinds that make a sound of their own where an ordinary instrument's sample is — OPL and PSG; **14** and **15** are reserved. A kind of the first range **MUST** take a kind of the second as a source, exactly as it takes an ordinary instrument: as a layer, as an FM operator, and as a formant instrument's glottal source. A kind of the second range names nothing, so nothing it is part of can recurse. A kind of the first range is never a source, with the one exception the family has always had — a layer may be a formant instrument, which has no table and so cannot recurse either.

#### Type 0 — Layered

The rules below are written for the Layered kind, where they are easiest to state, but not all of them stop there: [§5.5.1](#5-5-1-type-4-fm-racks) says which a rack inherits **unchanged** — the release of the previous note, the per-tick sync of a child to its parent, and the pattern's reach over every voice sounding one note — and which are the Layered kind's own, the soundfield below being the plainest of them.

If the trigger's instrument is a Layered Metainstrument, the engine first **releases** the lane's existing layer children: each is detached from the parent and given its own instrument's New Note Action (key-off with release, cut, continue, or fade). A cut child is ramped out over the cut ramp ([§8.7](#8-7-the-attack-ramp)), exactly as layer 0's ghost is ([§5.7](#5-7-new-note-actions)): a layer stopped dead clicks while the rest of the note crossfades.

Then it collects every layer whose rectangle contains the trigger, in record order. Under **strict layering** it additionally drops any layer whose own instrument resolves no patch at the (detuned) trigger. If nothing survives, the lane goes **silent** for this note — that is the correct outcome, not a fallback.

Otherwise the first surviving layer sounds on the foreground voice and every further layer spawns a background voice bound to this lane. Each child inherits the parent's lane volume and lane pan (azimuth and elevation included) **as they stood before the foreground layer retriggered**, carries the parent's *relative* detune, and takes its own mix gain from the decibel octet table.

**A layer may be NON-MELODIC.** With the fixed-pitch flag set ([File Format §7.5](TAUD_FILE_FORMAT.md#7-5-metainstrument-type-0-layered-instruments)) a layer sounds one pitch whatever key was struck, and its detune field is that pitch — an absolute unsigned note word rather than an offset. Three consequences, and the third is the one an implementation gets wrong:

- the pitch the layer triggers at is its own field, clamped to `$0020`…`$FFFF`, and the layer instrument's patch resolution ([§5.4](#5-4-patch-resolution)) is done at that pitch, not the trigger's;
- the **gating rectangle is unaffected** — it still asks about the trigger, so a fixed-pitch layer covers the keys its rectangle covers and simply plays its own note within them;
- the *relative* detune a child carries is the difference between the two layers' **sounding notes**, not between their detune fields, which is what keeps the arrangement intact when layer 0 is the fixed one. Where neither layer is fixed the two are identical, so nothing about an existing file changes.

**An entry's pitch is not confined to a note value.** A detune, an operator's ratio or a fixed pitch may put the pitch an entry sounds outside `$0020`…`$FFFF` — far outside, with a pitch extension ([File Format §9.18](TAUD_FILE_FORMAT.md#9-18-ipit-pitch-extensions)): a fixed-frequency operator at a fraction of a hertz is written that way. The voice's note value is then that pitch clamped to `$0020`…`$FFFF`, as it always was, and the difference — the pitch minus the clamped value — is the voice's **pitch excess**, which the playback rate adds back ([§3.2](#3-2-playback-rate)). It is set at the trigger, from the entry's whole pitch; a melodic child's is set again at every per-tick sync, from the parent's whole pitch (its note value plus its own excess) plus the child's relative detune; a fixed-pitch entry keeps the one its trigger gave it; and a voice that is nobody's layer or operator has none. Everything that reads a note value — patch resolution, slides, the pitch-pan rule — reads the clamped one. An OPL or a PSG instrument sounds the pitch its chip can, from the note value alone.

A fixed-pitch child then does **not** track the parent's note in the per-tick sync below: it holds the note it was triggered at for the whole note. Everything else in that sync still reaches it — key-off, fading, the volumes, both pan axes, and the pattern's **pitch overlay**, so a vibrato written on the lane still bends it. What the flag takes away is the keyed note, not the pattern's reach over the note.

**A Layered metainstrument is a soundfield, and layer 0 is where it sits.** A layer's own default position ([§5.3.1](#5-3-1-the-default-position)) is not kept as an absolute place but as a **relative** one: the engine records how far the layer sits from layer 0's own position and holds that distance for the whole note. This is the pan twin of the relative detune beside it, and it has the same consequence — a note-pan SET, or anything else that moves the meta, **rotates** the whole arrangement instead of collapsing it onto one point. A layer that declares no position of its own has no opinion about where it sits relative to the centre, so its offset is zero and it simply rides wherever the meta goes.

The order matters: the child inherits that lane context *before* it is triggered, so its own trigger can still move it to its own default position ([§5.3.1](#5-3-1-the-default-position)). Inheriting the parent's pan afterwards would flatten every layer onto the first one's position — audible as a SoundFont kit whose layers are meant to pan apart collapsing to a point.

At the start of every tick, a layer child re-synchronises to its parent: pitch (parent note plus relative detune **plus the parent's pitch overlay for this tick**), key-off, note-fading, lane volume, note volume, row volume, lane pan (azimuth and elevation included), and note pan **plus its own relative offset**. The two relative quantities are handled identically, and for the same reason: the pattern stays in command of the meta as a whole — a panning column or an `S $80xx` written on its lane reaches every layer — while the arrangement the instrument describes survives inside it. The **position** half of that sync — lane pan (azimuth and elevation included) and note pan plus the relative offset — **MUST** reach the children before the first tick of the note is mixed, or a panning column on the row that triggered the metainstrument would leave each child sounding that tick at its own default position ([§5.3.1](#5-3-1-the-default-position)) and gliding across to the lane's after it; the first tick's effects ([§6](#the-effects)), which run after the row's events, see to that. When the parent goes inactive the child detaches — but if the parent was *released* and its own fadeout deactivated it within the same tick, the child **MUST** inherit that release before detaching, or a chord's upper layers will ring on after the note that released them.

**Anything the pattern says about the note, it says about all of it.** This one is the family's, not the kind's — it governs a rack's operator voices exactly as it governs a stack's layers. The pitch overlay is the general case of a rule that runs through the whole effect column: a metainstrument is ONE note, so a command written on its lane **MUST** reach every voice sounding it, never layer 0 alone. The overlay itself is what the row's effects did to the pitch *this tick* — vibrato, glissando and arpeggio — carried as a signed delta on top of the note the child already tracks; auto-vibrato and the pitch envelope stay out of it, because those are the instrument's own and each layer runs its own copy. A child that has detached drops the overlay, so it finishes at its own note rather than frozen mid-bend. The same rule governs the bitcrusher and overdrive ([TAUD_NOTE_EFFECTS.md §8/§9](TAUD_NOTE_EFFECTS.md)), the sample-modification command (§2/§3), Q's retrigger, the filter overrides (§5/§6), the envelope gates (`S $77`…`$7E`) and the New Note Action override (`S $73`…`$76`), which replaces every layer's own NNA and not layer 0's alone.

**What counts as sounding the note** is the foreground voice, its layer children and a live rack's operands — and nothing else. A rack the pattern has already released and left ringing in the background ([§5.5.1](#5-5-1-type-4-fm-racks)) still names the lane that spawned it, but it is a background voice and **MUST** take no row-driven effect: an engine that reads the lane number alone will reach back into a note it has let go, on every one of the commands above.

Layer indices are 10 bits, so layers **MAY** live in the auxiliary instrument bin, which a pattern cell cannot reach. A layer index pointing at another Metainstrument, or at instrument 0, is skipped — unless it is a kind of types 8…13, or a formant instrument, either of which a layer sounds like any instrument. Both rules belong to the family, not to this kind: a rack's operator indices are read the same way, with the formant instrument the one difference (below).

#### 5.5.1 Type 4 — FM racks

A **type-4** Metainstrument is an **FM Rack** ([File Format §7.7](TAUD_FILE_FORMAT.md)). It reads the same table as an *operator rack* and carries an RPN algorithm saying how its operators feed each other. Everything above turns on layers being **parallel**; a rack is the other arrangement, and the difference shows up in one sentence: **a rack is one voice, not one per entry.** Its operators are operands, and only the algorithm's result is a sound.

An operator's **oscillator is an ordinary instrument** — sample, loop, envelopes, filter, auto-vibrato and all. That is what this is for. A single-cycle looped waveform gives textbook FM; anything longer gives something a chip could not. An operator **MAY** also be an OPL instrument ([below](#an-opl-operator)), whose channel is a generator rather than a waveform to read at an offset. It **MUST NOT** be a formant instrument, which is a sound made out of a source rather than one: the engine skips it as it skips a Metainstrument.

**Triggering.** The engine collects the operators the algorithm names by a `$00xx` or `$04xx` word AND whose rectangle contains the trigger, gating them on the same volume axis as a layer's ([§5.4](#5-4-patch-resolution)). Operator 0 sounds on the lane's foreground voice, at the note plus its own detune; each other surviving operator takes a voice of its own, bound to the lane exactly as a layer child is and carrying the same *relative* detune — so the per-tick sync of [§5.5](#5-5-metainstruments), `Q`'s whole-instrument retrigger, and the release of the previous note all apply unchanged. If the algorithm does not verify, or operator 0 does not survive, the lane goes **silent**.

**A fixed-frequency operator** ([File Format §7.7](TAUD_FILE_FORMAT.md#7-7-metainstrument-type-4-fm-operator-racks)) is to a rack what a non-melodic layer is to a stack, and the three consequences [§5.5](#5-5-metainstruments) gives for that layer hold for it word for word: it triggers at its own field, clamped to `$0020`…`$FFFF`, with its instrument's patch resolved there; its rectangle still gates on the trigger; and the relative detune an operator carries is the difference between the two operators' **sounding notes**, so a fixed operator 0 leaves the ratio operators an interval from the key and not from its own pitch. A fixed operator holds its note through the per-tick sync, the pattern's pitch overlay still reaching it, and keeps holding it when its rack is ghosted ([§5.7](#5-7-new-note-actions)). When operator 0 is the fixed one a tone-portamento row has nothing to glide the lane's voice to, exactly as when layer 0 is.

An operator voice is **not** a layer child in two respects. It carries no position of its own: a rack is one signal, sitting where the lane sits, so an operator's own default pan is not read and nothing pulls the rack sideways. And it is never mixed: the mixer **MUST** skip it, because the rack that owns it already read it.

**Random phase.** When the rack's record sets random phase ([File Format §7.7](TAUD_FILE_FORMAT.md#random-phase)), the engine draws one number *u*, uniform in [0, 1), from the random source volume and pan swing draw from ([§4.3](#4-3-instrument-scope-scalars)) after every operator has triggered, and starts the rack *u* × one period of the **struck note** into its sound — the period at the song's tuning, `rate ÷ (261.6255653 Hz × 2^((note − $5000) ÷ 4096) × tuning ratio)` output samples, the note being the trigger's own and not any operator's. Every sample operator that reads a **loop** (forward or ping-pong) and whose position lies inside it then moves by that many output samples' worth of its own playback rate — the rate its trigger gave it, pitch excess included — folded into the loop as playing it would fold it: a forward loop wraps, a ping-pong loop runs out to its end and back, leaving the operator heading backwards when that is where it lands. Nothing else moves: an operator reading a one-shot sample, or still before its loop, starts where it always does (a sound with a beginning is not a cycle to start partway round); a chip operator ([below](#an-opl-operator)) starts as its chip keys on; an operator at rate 0 has nowhere to go. No number is drawn when the bit is clear, so a rack without it sounds, and leaves the random stream, exactly as before.

Because every operator moves by the same span of **time**, a rack whose operators are at whole-number ratios sounds the timbre it always had, from a different point of its cycle; at other ratios it is a different point of the same evolving sound. The anti-click ramps ([§8.7](#8-7-the-attack-ramp)) apply to the note's start as to any.

**Reading an operator.** Each sounding operator is evaluated **at most once per run of the algorithm** — which is several times an output sample ([below](#the-rack-s-own-rate)) — in the order the algorithm reaches it, through the ordinary sampler ([§8](#8-the-sampler)) — loops, interpolation, invert loop, funk repeat and the sample modifications included. Its value is that sample times its own mix gain and, for every operator except 0, its own volume envelope, fadeout, instrument global volume, initial attenuation and anti-click ramps, with its own filter applied. That list is exhaustive, and what it leaves out is the point: the note and lane volume are **NOT** applied to an operator. A rack is one voice, the mixer applies those to the finished patch through operator 0, and an operator's level is a modulation INDEX — applying the volume column to a modulator as well would make a patch played quietly also play duller. **Operator 0's envelope, fadeout, instrument global volume, filter and voice effects are applied by the mixer to the finished patch instead** — it is the lane's own voice, and that is what makes it the principal: its envelope is the note's shape and its sample ending is the note's end.

**Phase modulation.** A `$04xx` word pops a value *m* and reads its operator at

```
read_position = position + m × cycle
```

where `cycle` is the operator's **loop length** when it loops, and its whole sample length when it does not. The read position is folded back into the loop (or clamped, for a one-shot); the voice's own trajectory is untouched, so the carrier keeps its pitch and only *where in the waveform* this one output sample is drawn from changes.

Measuring the depth in cycles is what makes the mix octet read as a modulation index in the ordinary sense: at unity the modulator sweeps the carrier ±1 whole cycle, and the octet table's +24 dB reaches ±16. A modulator is scaled by its own mix octet before it ever reaches this word, so an operator's level *is* its index when it modulates and its volume when it carries — as it is on every FM instrument ever built.

##### An OPL operator

An operator whose instrument is an OPL instrument is its channel ([§5.5.2](#5-5-2-type-8-opl-instruments)), keyed with the note and run on the playhead's chip clock exactly as on a voice of its own — its pitch, its key-off, its end — with two differences:

- **It runs at unity note volume.** Its output operators take no note-volume attenuation; an operator's level is its mix octet, as for any operator, and the note's volume reaches the finished patch through operator 0. A rack whose operator 0 is an OPL instrument therefore takes the note volume in the mixer, as every rack does, and not in the chip.
- **Phase modulation goes into the chip.** A `$04xx` word's value *m* is added, as `round(m × 1024)`, to the phase of every operator the channel **outputs** — the operators its connection sums — on every chip sample computed for this output frame, as the chip's own modulators add their output to a carrier's phase: `p = ((phase >> 10) + mod + round(m × 1024)) & 1023`. One unit of *m* is one cycle of the chip's sine, which is also how far the chip itself moves a carrier for a modulator at that value. A rhythm voice whose phase is dictated takes it on the dictated phase, `(phase + round(m × 1024)) & 1023`. A free-running read adds nothing, and a modulator at −∞ dB leaves the channel exactly as it runs on its own.

An operator whose instrument is a **PSG instrument** is its oscillator pair ([§5.5.4](#5-5-4-type-9-psg-instruments)), keyed and run the same way. A `$04xx` word's value *m* goes into the phase of **both** oscillators, as `frac(m) × 2^32` added to the phase each reads, so one cycle of modulation is one cycle of the oscillator; the noises, which are read by step rather than by phase, are untouched by it. A pair never takes the note volume into its oscillators ([§5.5.4](#5-5-4-type-9-psg-instruments)), so as an operator it runs at its own level, and the note's volume reaches the finished patch through operator 0 as for any rack.

Every other part of an operator's value — its own envelopes, fadeout, global volume, initial attenuation and filter for an operator past the first, the anti-click ramps, the mixer's treatment of operator 0 — is as for any operator. An OPL channel that can no longer sound ends its operator, as a one-shot's end does; for operator 0 that is the end of the note.

**The stack.** Words run in order, every word every run; the value left on the stack at the end is the patch. `$08xx` pushes what its operator produced on the *previous* run — the previous sub-step, at the rack's own rate ([below](#the-rack-s-own-rate)) — and every operator's tap advances together after the whole program has run, so a tap reads the last run's value wherever it sits, which is what lets a rack close a feedback loop in one pass. `$08xx` on an operator the algorithm does not sound reads 0.

##### The rack's own rate

A modulated carrier has partials far above the engine's Nyquist frequency, and at the engine's own rate every one of them folds back into the audible band as a tone that belongs to no harmonic. So **a rack runs faster than the engine**: at `N × rate`, where `N` is the smallest whole number for which that reaches **192 kHz** — 4 at 48 kHz, 6 at 32 kHz, 5 at 44.1 kHz — and at most 8. With `N = 1` (an engine at 192 kHz or above) nothing in this subsection applies and the algorithm's value is the output sample.

For each output sample the algorithm runs `N` times, a **sub-step** each, and what it leaves on the stack each time goes through a low-pass; the rack's output sample is the low-pass's output after the last sub-step. Within a sub-step:

- **A sample-playing operator** is read through the sampler at its position — with the phase modulation that sub-step gives it — and then moves on by `current_playback_rate ÷ N`. What the sampler counts in output samples (funk repeat's and the sample modifications' crossfades, [§8.4](#8-4-invert-loop-and-funk-repeat)) counts once an output sample, on the last sub-step.
- **A chip operator** (OPL, PSG) is its chip, on the chip's own clock: it is evaluated on the first sub-step, with that sub-step's modulation, and its value is held for the rest.
- **A feedback tap** reads the previous sub-step, so a loop closes at the rack's rate.
- **An operator past the first** has its filter applied on every sub-step, with coefficients computed for a sampling rate of `N × rate` — so its cutoff is where it was written — while everything that shapes its *level* (its envelope, fadeout, global volume, attenuation and anti-click ramps, and the step of a SoundFont filter's glide) is evaluated on the first sub-step and held for the frame. Its pitch glide ([§8.8](#8-8-the-pitch-glide)) steps once an output sample, **after** the last sub-step: every sub-step of one output sample moves an operator by the same rate, as operator 0's do.
- **Operator 0** is otherwise untouched by all this: the mixer applies its envelope, filter and effects to the rack's output sample, at the engine's rate, as before.

The low-pass is an **eighth-order Butterworth at 0.45 × rate**, designed at the rack's rate: four second-order sections, `k` = 0…3, run in that order,

```
Q   = 1 ÷ (2 cos((2k + 1) π ÷ 16))
w   = 2π × 0.45 ÷ N
α   = sin w ÷ (2 Q)
b0  = b2 = ((1 − cos w) ÷ 2) ÷ (1 + α)
b1  = (1 − cos w) ÷ (1 + α)
a1  = −2 cos w ÷ (1 + α)
a2  = (1 − α) ÷ (1 + α)
```

each in transposed direct form II on its own two numbers of state, `z1` and `z2`:

```
y  = b0 × x + z1
z1 = b1 × x − a1 × y + z2
z2 = b2 × x − a2 × y
```

The state is zero at a trigger and travels with a ghosted rig. The filter is minimum-phase on purpose — its delay is under two output samples in the pass band — so that the rack's output stays in step with what the mixer does to it: operator 0's envelope and anti-click ramps are applied to the sample they were computed for, and an Easy Mode rack sounds as the plain rack it wraps.

##### Summed operators

The rack's own rate is there for what modulation makes. An operator that is only **added** into the rack makes no partial its sample does not already hold, and when that sample stays below the engine's Nyquist frequency, reading it `N` times an output sample buys nothing. Such an operator is a **summed operator**: it is read once an output sample, at the engine's rate, and added to the rack's output after the low-pass instead of going through it. Everything in this subsection applies only when `N > 1` and under the default interpolation ([§8.3](#8-3-interpolation)); under any other, every operator runs at the rack's rate.

**Which operators a program allows** is decided from the program alone, by a pass that follows what each value on the stack is made of: **summed** candidates, terms of the **shared principal** alone, and anything else.

- The candidates are the operators that some operand word names, except operator 0 when it is a DSP-only principal (described below). That operator is the **shared principal**.
- An operand word that pushes a candidate pushes that candidate. One that pushes the shared principal pushes a principal term, and every other operator or z⁻¹ tap pushes "anything else". Words past the rack's operator count, and words that would overflow the stack, are skipped as playback skips them.
- **A modulated word** (`$04xx`) takes its operator out of the candidates, together with every candidate in the value it pops. **A z⁻¹ tap** (`$08xx`) takes its operator out of the candidates.
- **Add** joins what its two values are made of. **Invert**, **Duplicate** and **Swap** carry it unchanged.
- **Ring-modulate** keeps candidates that are multiplied only by principal terms. A candidate in a value multiplied by anything with a candidate or "anything else" in it is taken out.
- When a pass takes out a candidate, the pass runs again without it, until a pass takes none out.
- If the value the program leaves on top of the stack holds a principal term on its own, no operator is summed.

These are the conditions under which the rack splits exactly: its value equals the program run with the summed operators read as 0, plus the program run with every other operator and tap read as 0 and the principal read in both.

**Which of them a note sums** is decided once, at the trigger, after random phase. A candidate is summed only when all of the following hold:

- it is a sample operator read plainly: no sample modification, no invert-loop or funk-repeat window, and not a chip;
- it is positioned inside a forward or ping-pong loop of 2 to 16384 frames;
- its **band** times its playback rate at the trigger is below **0.4**.

The band is the largest difference between neighbouring values of the loop, divided by π × (its highest value − its lowest), with values decoded as the sampler decodes them. For a forward loop the step from its last frame to its first counts too. A silent loop has band 0. The band is in cycles per frame of the sample, and it bounds the loop's content from above: it is a sine's own frequency, and higher for anything with a corner or noise in it.

The choice holds for the note and travels with its ghost. A summed operator past the first has its filter coefficients computed for the engine's rate.

**Per output sample:**

1. The `N` sub-steps run as above. Every summed operator reads 0 and is neither read nor moved. When every operator the rack has sounding is summed or is the shared principal, the sub-steps and the low-pass are skipped altogether.
2. The algorithm runs once more as a rack with `N = 1` would run it, with these values:
   - Every operator that is not summed reads 0, and every z⁻¹ tap reads 0.
   - The shared principal reads the value its last sub-step produced. Where there were no sub-steps, it is read itself.
   - A summed operator is read and moved at its whole `current_playback_rate`, with its level chain and pitch glide run once, as at `N = 1`. When *f* = band × `current_playback_rate` exceeds 0.45, its value is scaled by `clamp((0.5 − f) × 20, 0, 1)`, standing in for the low-pass it skips.
3. That run's value is added to the output sample **one output sample late**: it is held for a frame, and the value held before is added. The low-pass delays what goes through it by almost exactly one output sample (0.987 of one at 0 Hz at `N = 4`), so the two halves of a rack stay in step. The held value is zero at a trigger and travels with a ghosted rig.

**Cost.** A rack takes the lane's voice plus one background voice per sounding operator beyond the first, and costs `N` sample fetches per sounding operator per output sample, or one for a summed operator ([above](#summed-operators)). A released rack keeps that whole cost for as long as it rings, because what rings is the rack and not a snapshot of it. Unlike a layered metainstrument, none of it reaches the mix as a separate source: however many operators a rack has, it is one note in one place — and it is **one note against the polyphony limit** ([§1.2](#1-2-lanes-and-voices)): the limit counts ghosts and layer children, and a ghosted rack is one of them, but an operator is an operand of the note it shapes and **MUST NOT** be counted. Its operator voices come with the rack and go with it: a rack the limit evicts is ramped out whole, and an operator is never evicted on its own.

**A DSP-only principal.** Operator 0 is **DSP-only** when the program's last two words are `$0000 $FF01` and no other word names operator 0, in any class: the whole patch is multiplied by it and it is read nowhere else. Its instrument is then the instrument's shared processing and not one of its oscillators — a constant (an editor's Easy Mode writes a looped sample of `$FF`, at rate 0 so the read never leaves its first frame and the interpolator returns exactly 1.0), whose envelope, filter and pan the mixer applies to the finished patch as it applies any principal's. Nothing in playback changes for it: the rule exists for **`S $Apsd`** ([Note Effects](TAUD_NOTE_EFFECTS.md), Instrument Sound Control), which on a live rack sets operator *k*'s active auto-vibrato speed to `s × 17` and depth to `d × 17` for the note, *k* = *p* + 1 when the principal is DSP-only and *k* = *p* otherwise; an operator that is not sounding, or *k* past the rack's end, takes nothing. On a rack the command is the rack's alone, so a PSG operator in it takes no register write from it.

**Operator 0's voice lifetime is the rack's.** The principal is the lane's own voice, so everything the engine asks about a voice's *life* — its New Note Action, its key lift, its Duplicate Check type and action, its fadeout — is asked of operator 0's instrument and of nothing else. A rack's own record states none of them, and the operators past the first are never asked: an operand is not a note, and it has no lifetime apart from the note it is shaping.

**A New Note Action on a rack ghosts the whole rig.** A ghost is ordinarily a snapshot of one voice, and a rack is a voice plus the operators that shape it, so a snapshot on its own would sound operator 0's bare sample — not the note that was playing, and not a sound the patch can make. The rack is therefore copied instead: every sounding operand is ghosted beside the carrier and re-hung on a copy of the rig, feedback taps included, and each copied operand is bound to **the carrier** rather than to the lane — so the incoming note, which cuts the operands of the rack it is displacing, leaves the released one intact. The ghost is an ordinary ghost in every other respect: it runs no effects, the per-tick sync of [§5.5](#5-5-metainstruments) carries the carrier's key-off and fadeout down to its operands exactly as it does for a live rack, and the mixer reads the rig through the carrier and skips the operands, exactly as it does for a live rack.

**An engine that will not ghost a rack has made every rack monophonic**, whatever the principal's New Note Action says, because the next row on the lane is then the end of the note. That is the one thing a rack of bells cannot survive, and it is why the snapshot objection above is answered by copying the rig rather than by refusing to release.

Past-note actions (`S $70`…`$72`) do not reach a metainstrument's lane at all, so they are not a rack's business either.

#### 5.5.2 Type 8 — OPL instruments

A **type-8** Metainstrument is an **OPL instrument** ([File Format §7.8](TAUD_FILE_FORMAT.md)): an ordinary instrument whose sample is one channel of a Yamaha YM3812 / YMF262. It is the first of the kinds of types 8…13, and so a source every kind of types 0…7 takes: a layer, an FM operator ([§5.5.1](#an-opl-operator)), and a formant instrument's glottal source ([§5.5.3](#sung-from-an-opl-instrument)). Everything the engine does to an ordinary instrument it does to this one — the trigger, the envelopes, the fadeout, the New Note Action, the Duplicate Check, the auto-vibrato, the filter and the voice effects, the whole gain chain — with four differences, each stated below: where the sample would be read, the chip is run; the note volume reaches the chip's operators instead of the finished signal; a retrigger can hand the channel over instead of ghosting it; and there is no attack ramp. An OPL instrument resolves no Ixmp patch.

The chip model is the IMS Archive's clean-room OPL core (iyagimusic-js `src/opl/`, written from Yamaha's *YM3812 Application Manual* and the published die description), number for number. Two readings — the key-scale-rate split and the key-scale level's rounding — are not the application manual's, as is said below; the IMS Archive core took the same two readings on 2026-10-14, so the two agree to the bit. Everything is integer arithmetic or IEEE doubles, the two ROM tables are stated rather than computed, and the only transcendental is `2 ^ rational`, so independent implementations agree bit for bit.

**The chip clock.** Each playhead keeps one counter, `F`, of the output frames it has mixed — playing or jamming — reset to 0 by a full reset, by a play-from-row reset and by a chase ([§15](#15-transport-reset)). Output frame `F` falls on chip sample

```
k    = ⌊F × 3579545 ÷ (72 × output_rate)⌋
frac = (F × 3579545 − k × 72 × output_rate) ÷ (72 × output_rate)
```

— the chip's own 49716.05 Hz, computed in integers so that every voice reads the same grid. The chip's envelope counter and its LFO position at chip sample `k` are both `k`. A voice computes chip samples in order up to `k` and outputs

```
voice_sample = (c[k−1] + (c[k] − c[k−1]) × frac) ÷ 4096
```

where `c[j]` is the channel's value at chip sample `j` below. A full-scale operator is therefore one full-scale sample. A voice the mixer does not render for a frame — a fully muted lane — computes nothing for it; when it is rendered again and more than 8 chip samples are owed, it skips to `k − 1` and computes only `k`, so a muted channel is **frozen**, as a muted sample voice's position is.

A channel's first rendered frame after a fresh key-on anchors it: its last computed chip sample is set to `k − 1`, and `c[k−1]` is 0.

**Pitch.** The channel's frequency follows the voice's sample-rate arithmetic ([§3.2](#3-2-playback-rate)) unchanged — the record's rate field is the voice's C2SPD, 8363 when 0 — and is read through the per-sample pitch glide:

```
hz = current_playback_rate × output_rate × 261.6255653005986 ÷ 8363
x  = hz × 1048576 ÷ 49716.0486111…        (3579545 ÷ 72)
```

The block is the lowest `b` in 0…7 whose `fnum = round(x ÷ 2^b)` is below the ceiling — 1024, or 686 with the low-F-number flag — and above block 7 the pair is block 7, F-number 1023. From the pair:

```
phase_inc[op] = ((fnum × MULT_X2[mult]) << block) >> 1      MULT_X2 = 1,2,4,6,8,10,12,14,16,18,20,20,24,24,30,30
ksl_base      = max(0, KSL_ROM[(fnum >> 6) & 15] − 8 × (7 − block))
                                                             KSL_ROM = 0,24,32,37,40,43,45,47,48,50,51,52,53,54,55,56
ksl_att[op]   = ksl == 0 ? 0 : (ksl_base × 4) >> (ksl == 1 ? 1 : ksl == 2 ? 2 : 0)    envelope units
ksv           = (block << 1) | ((fnum >> (NTS ? 8 : 9)) & 1)
ksr_off[op]   = ksr ? ksv : ksv >> 2
```

The `ksv` and `ksl_att` lines are the two places where this engine is not the application manual's chip, by its own choice. The manual's figure for NOTE SEL has NTS = 0 splitting on the F-number's second bit; this engine splits on its most significant bit, and only an operator with KSR set can hear the difference. And the key-scale level is computed in 0.1875 dB envelope units before settings 1 and 2 halve or quarter it, so the fraction a shift in 0.75 dB units would drop — up to 0.56 dB — is kept.

These values are recomputed whenever the playback rate or the patch changes. A drum's two accumulators (below) are derived the same way.

**The envelope generator.** Each operator holds an attenuation `env`, 0…511 in 0.1875 dB steps, and a phase — OFF, ATTACK, DECAY, SUSTAIN or RELEASE. At chip sample `k`, before the operator is read:

```
rate_param = ATTACK: AR · DECAY: DR · SUSTAIN: (EGT ? 0 : RR) · RELEASE: RR
if phase is OFF or rate_param == 0: no change           (a rate of 0 is "never")
rate  = min(60, rate_param × 4 + ksr_off)
shift = 12 − (rate >> 2)
if shift ≥ 0:  if k & (2^shift − 1) ≠ 0: no change;  steps = DUTY[rate & 3][(k >> shift) & 7]
else:          steps = DUTY[rate & 3][k & 7] << −shift
DUTY = 10101010, 10101011, 10111011, 10111111
repeat steps times, stopping early if the phase changes:
  ATTACK:            env −= (env >> 3) + 1;  at env ≤ 0: env = 0, phase = DECAY
  DECAY:             env += 1;  at env ≥ SL: env = SL, phase = SUSTAIN
  SUSTAIN, RELEASE:  env += 1;  at env ≥ 511: env = 511, phase = OFF
```

where SL is the sustain field × 16, and 496 for 15. A key-on puts every operator in ATTACK with its phase accumulator at 0 and leaves `env` where it is; a key-off puts every operator not OFF in RELEASE.

**The LFOs.** At chip sample `k`, with `tri(p, P) = p < P/2 ? p ÷ (P/2) : 2 − p ÷ (P/2)` (`P/2` an integer shift):

```
tremolo = (deep ? 26 : 5) × 8 × tri(k mod 13440, 13440)                   attenuation units
vibrato = c == 0 ? 1 : 2 ^ (c ÷ 1200),  c = (deep ? 14 : 7) × (2 × tri(k mod 8192, 8192) − 1)
```

**An operator.** Reading operator `n` with phase modulation `m` and extra attenuation `x`:

```
att  = (env + ksl_att) × 8 + TL × 32 + x
inc  = phase_inc;  if VIB and vibrato ≠ 1: inc = round(inc × vibrato)
acc  = (acc + inc) mod 2^32;  prev = out
if phase is OFF: out = 0
else: (log, sign) = WAVE[waveform]( ((acc >> 10) + m) & 1023 )
      out = log is SILENCE ? 0 : sign × EXPAND(log + att)
EXPAND(a) = a ≥ 6144 ? 0 : ((EXP[255 − (a & 255)] + 1024) << 1) >> (a >> 8)
```

`x` is the operator's tremolo when its AM bit is set, plus the note volume's attenuation when it is an output (below). The bit operations of EXPAND truncate a fractional `a`. LOG_SIN and EXP are the 256-entry tables `round(−log2(sin((i + ½)π ÷ 512)) × 256)` and `round((2^(i/256) − 1) × 1024)`; an implementation **MUST** use the integer values, not evaluate the formulas at run time. The eight waveforms read the quarter sine at phase `p` (`q = p & 255`, mirrored `q' = p & 256 ? 255 − q : q`, negative half `h = p & 512`):

| Shape | Value |
|---|---|
| 0 sine | LOG_SIN[q'], negative when `h` |
| 1 half sine | `h` ? SILENCE : LOG_SIN[q'] |
| 2 absolute sine | LOG_SIN[q'] |
| 3 pulse sine | `p & 256` ? SILENCE : LOG_SIN[q] |
| 4 even sine | `h` ? SILENCE : shape 0 read at `(p << 1) & 1023` |
| 5 even absolute sine | `h` ? SILENCE : shape 2 read at `(p << 1) & 511` |
| 6 square | 0, negative when `h` |
| 7 logarithmic saw | `(h ? 511 − (p & 511) : p & 511) << 3`, negative when `h` |

**A channel.** `c[k]` for each kind, after advancing the envelopes of the operators it plays:

```
feedback = FB == 0 ? 0 : trunc((out₁ + prev₁) ÷ 2 ÷ 2^(8 − FB))         (operator 1's last two)
two operators:   m = op₁(feedback);  c = CNT ? m + op₂(0) : op₂(m)
four operators:  CNT A = 0:  o₂ = op₂(op₁(feedback))
                             c = CNT B ? o₂ + op₄(op₃(0)) : op₄(op₃(o₂))
                 CNT A = 1:  o₁ = op₁(feedback);  o₃ = op₃(op₂(0))
                             c = CNT B ? o₁ + o₃ + op₄(0) : o₁ + op₄(o₃)
bass drum:       2 × (the two-operator value)
tom-tom:         2 × op₁(0)
```

Operators are read in the order these expressions name them. The snare drum, top cymbal and hi-hat are read at a **dictated** phase. The channel holds two more accumulators, the hi-hat operator's `hh` and the top cymbal operator's `tc`, each advanced (mod 2^32, without vibrato) by its own increment before either is read:

| Kind | `hh` increment | `tc` increment |
|---|---|---|
| Snare drum | own F-number and block, partner multiplier | — |
| Top cymbal | partner channel, partner multiplier | own operator's |
| Hi-hat | own operator's | partner channel, partner multiplier |

where the partner channel is the voice's frequency × `2 ^ (partner_pitch ÷ 4096)`, taken through the same block and F-number rule. Then, with `hp = (hh >> 10) & 1023`, `tp = (tc >> 10) & 1023` and `noise` the low bit of the channel's noise register:

```
xor        = ((hp>>2 ^ hp>>7) | hp>>3 | (tp>>5 ^ tp>>3)) & 1
hi-hat:      phase = (xor << 9) | (xor ^ noise ? 0x0D0 : 0x034)
snare drum:  phase = ((hp >> 8) & 1 ? 0x200 : 0x100) ^ (noise << 8)
top cymbal:  phase = (xor << 9) | 0x100
c = 2 × (operator 1 read at `phase`, its own accumulator unused)
noise = (noise >> 1) | (((noise ^ (noise >> 14)) & 1) << 22)              after it is read
```

The noise register is the chip's 23-bit LFSR. A fresh channel's register is seeded at its anchoring frame from that frame's `k`: the low 32 bits of `k × 0x9E3779B1` (k taken as a 32-bit integer), shifted right 9 and masked to 23 bits, or 1 if that is 0 — any non-zero state is a point on the LFSR's one cycle, so this is the chip's free-running noise met at a deterministic moment. At a key-on, `hh` and `tc` restart at 0.

**The note volume.** The voice's mix volume — row volume × lane volume, ramped exactly as for a sampled voice ([§10.2](#10-2-the-gain-chain)) — is applied **as attenuation on the operators that reach the output**, as the chip's drivers apply channel volume through total level: the carrier of a two-operator FM channel, both operators of an additive one, operators 1 and 3 when their connection sends them out and operator 4 always, and a drum's one operator (the bass drum's carrier, and its modulator when additive). The attenuation is the least integer `i` in 0…6144 with `volume ≥ 2 ^ (−(2i + 1) ÷ 512)` — the nearest step of 1/256 of an octave, found by comparison, 0 at full volume and 6144 (silence) at none. The gain chain then uses 1 in place of the mix volume for this voice; every other factor of [§10.2](#10-2-the-gain-chain) applies as usual. Applied in the operators rather than to the signal, the volume reaches an additive modulator's feedback, so an additive patch played quietly changes timbre as it does on the chip.

**The note.** A trigger keys the channel on. Ordinarily the channel is **fresh**: every operator at `env = 511`, its outputs zero, anchored at its first rendered frame. A voice whose New Note Action — the instrument's or `S $73`'s — is **note cut**, and which is struck by a note on an OPL instrument while it sounds one, is not ghosted at all: the incoming trigger keys the **same channel** on again, every envelope continuing from where it stands, as a driver retriggering a channel on the chip does. No ghost is made and no cut ramp runs. Every other New Note Action ghosts the voice as ever, and the ghost carries a copy of the whole channel — envelopes, accumulators, noise, clock position and its last two values.

`Q`'s retrigger keys the channel on the same way, envelopes carried. A key-off — the pattern's, a ghost's release, a Duplicate Check note-off, past-key-off — keys it off. An instrument byte on a tone-portamento row ([§5.2](#5-2-note-events)) re-attacks every operator from where it stands without restarting a phase, which is the chip's reading of "the envelopes restart and the sample position stays". An instrument change without a retrigger writes the new patch into the sounding channel, as a driver writes a patch change; a sampled voice handed an OPL instrument that way gets a fresh channel keyed on at its current note.

An OPL voice runs **no attack ramp** ([§8.7](#8-7-the-attack-ramp)): its attack is the chip's envelope.

**The end of the note.** After each frame the voice deactivates if no output operator can sound again: each is OFF, or holds `env = 511` in a phase that cannot lower it (anything but ATTACK, or ATTACK with AR 0). A held note on a sustaining patch therefore rings until it is keyed off, and a non-sustaining one ends by itself, as on the chip. The instrument's fadeout and volume envelope end it too, as they end any voice.

**Not the chip.** The channel's stereo switches are not modelled — an OPL voice is panned like any voice — and nor are the chip's timers, CSM mode and composite sine mode, which no instrument can reach. The tremolo and vibrato are the documented depths and rates as smooth triangles rather than the chip's stepped tables, and the rhythm voices sit at twice a melodic channel's level, both as in the reference core.

#### 5.5.3 Type 1 — formant instruments

A **type-1** Metainstrument is a **formant instrument** ([File Format §7.6](TAUD_FILE_FORMAT.md)): an ordinary instrument whose sample is a glottal source, played through a model of the vocal tract that sings it as one syllable — up to two consonants, a glide, a vowel that may be nasalised or r-coloured (or no vowel, the last consonant held in its place), and a coda consonant spoken on the key-off: CCGVRC. Everything the engine does to an ordinary instrument it does to this one — the trigger, the envelopes, the fadeout, the New Note Action, the Duplicate Check, the auto-vibrato, the filter, the voice effects, the attack ramp and the whole gain chain — with the tract inserted between the sample fetch and the voice filter. A formant instrument resolves no Ixmp patch. One given lyrics sings them a syllable a note ([below](#lyric-instruments)).

The tract is Klatt's cascade/parallel formant synthesiser (D. H. Klatt, *Software for a cascade/parallel formant synthesizer*, JASA 67(3), 1980): a **cascade** of resonators carries everything voiced or aspirated, a **parallel** bank carries frication. Where Klatt's sources are an impulse train and a noise generator, a formant instrument's are samples: its own sample is the voicing, and each consonant slot names a span of the pool as its noise — or, naming none, has Klatt's noise generator after all. One output sample:

```
g  = the instrument's sample, fetched as any voice fetches it (§8)
SG = the source gain, SM the source's mean (below)
n  = the current consonant's noise (below), or 0
y  = NV × cascade(AV × SG × (g − SM) + AH × n)  +  AF × NB × bank(n)
```

`y` then goes through the voice filter and voice effects and the mixer's gains exactly as a sample would. **A formant instrument is one voice**, whatever its syllable holds.

##### The level

A formant instrument's level is settled on two fronts.

- **The sources are calibrated by their plain RMS.** `SG` brings the voicing source to `LEVEL = 1 ÷ √3` — a full-scale sawtooth's RMS, and a full-scale white noise's — whatever its own level; the noise is at `LEVEL` already (the generator) or brought there by its slot's gain (a sample, as an editor sets it).
- **The filters keep LOUDNESS.** The cascade (`NV`) and the parallel bank (`NB`) leave what passes through them as loud as it entered, judged by the [equal-loudness weighting](#equal-loudness) — not as strong by RMS. A filter that put a vowel's power under 300 Hz, where hearing is dull, would otherwise be heard to make it quieter than one that put it near 1 kHz: an [i] beside an [a].

So the vowel and the consonants shape the sound and never make it louder or quieter to the ear, whatever the vowel or the pitch.

A note **measures its source** once — on the voice's first rendered sample after the trigger, and again after an instrument change ([below](#what-reaches-a-formant-instrument)) — over ONE **stretch**: the loudest it plays, so that a quiet stretch cannot set a gain a louder one then plays through. `b = (byte − 127.5) ÷ 127.5`; every range below is cut at the sample's length and at the end of the pool; a range's AC power is the variance of its bytes, `Σb² ÷ N − (Σb ÷ N)²`.

- A **looped** source (loop mode forward or ping-pong, loop end past loop start) sustains on its **loop**, `[loop start, loop end)`, and that is the stretch — unless the note plays from AHEAD of its loop (an attack, or whatever came before the loop in a recording) and the loudest **window** of `[play start, loop start)` has more AC power than the loop's first 16384 bytes: then that window is.
- A **one-shot** source's stretch is the loudest window of `[play start, length)`.

Windows are 1024 bytes, at offsets 0, 512, 1024, … from the range's start while they fit, the last one ending at the range's end (a range of 1024 bytes or fewer is one window); only a range's first 16384 bytes are searched, and the first of equal windows wins. `Q`'s retrigger keeps what was measured.

`SM` and `SG`, over at most the stretch's first 16384 bytes, `N` of them:

```
SM = Σb ÷ N                                     (0 when N < 2)
AC = Σb² ÷ N − SM²                              (the variance: the RMS² with the mean removed)
SG = clamp(LEVEL ÷ sqrt(AC), 1/16, 16)          (1 when N < 2 or AC ≤ 10⁻¹²)
```

The mean is taken out because a DC offset would pass the cascade's unity-DC resonators whole and step in at every note-on.

The source's **harmonics**, for the normaliser (below) — what makes a recorded vowel, or a loop high enough to hold only a few dozen harmonics, come out at the level a sawtooth does. Its period in bytes is `P = active_sampling_rate ÷ 261.6255653005986` (the rate at C4 sounds middle C), and it has `K = min(64, ⌊P ÷ 2⌋)` harmonics its own rate can hold. Over `N = min(stretch, 4096)` bytes from the stretch's start, `x[n] = b[n] − mean` (the mean of those `N`). A stretch that is a **whole loop** — the record's loop, not cut short — no longer than 4096 bytes is read exactly: it repeats every `N` bytes, so with `m = max(1, round(N ÷ P))` harmonic `k` is at `ωk = 2π k m ÷ N`. Anything else is windowed, `x[n] × (0.5 − 0.5 cos(2π n ÷ N))`, and `ωk = 2π k ÷ P`. For k = 1…K:

```
c = 1, s = 0, re = 0, im = 0
for n = 0…N−1:   re += x[n] c,   im −= x[n] s,   (c, s) = (c cos ωk − s sin ωk,  s cos ωk + c sin ωk)
w(k) = re² + im²
```

With `P < 2`, `N < 2`, or every `w(k)` 0, the source is taken to be a sawtooth: `w(k) = 1 ÷ k²` for k = 1…64. A sample's harmonics stay the same harmonics at any speed it is played, so they are measured once a note; an implementation **MAY** keep them for the same bytes, since they come out the same.

##### Sung from an OPL instrument

A record whose header names a **source instrument** ([File Format §7.6](TAUD_FILE_FORMAT.md)) that is an OPL instrument — not 0, not the record itself — is sung from that instrument's channel instead of its sample. A **PSG instrument** there is sung from in the same way, its oscillator pair ([§5.5.4](#5-5-4-type-9-psg-instruments)) standing where the channel stands in every rule below; its measurement runs a pair from rest, internal status and all, so that it does not depend on what the lane played before. Naming any other instrument, or none, is singing the sample. What the source instrument brings is its **patch** and its **C2SPD**, nothing else: its envelopes, volumes, detune and New Note Action are not read, since the note is the formant instrument's.

- **The rate.** The C2SPD (0 reads as 8363) stands where the sample's rate at C4 would: the voice's active sampling rate is it, so the note plays the chip at the pitch the OPL instrument plays it at on its own.
- **The source.** `g` is an OPL channel keyed with the note, from silence, and run on the playhead's chip clock as an OPL voice's is ([§5.5.2](#5-5-2-type-8-opl-instruments)) — at unity note volume, since the mixer applies the note's volume to the tract's output; keyed off with the voice. The sample is not read. While the vowel is sung — or a nucleus is holding ([below](#the-syllable)) with its voicing, at this update, above 0 — a channel that can no longer sound ramps the note out (the 8 ms sample-end ramp, [§8](#8-the-sampler)); otherwise the tract's own clock ends it.
- **The fundamental** the pitch rules read is what the chip sounds: `f0 = playback_rate × output_rate × 261.6255653005986 ÷ 8363`.
- **The measurement.** A channel has no bytes to measure, so the note's patch is run apart — a fresh channel keyed at output frame 0 on a clock of its own, at the note's playback rate and unity volume, never keyed off — for 4096 output frames, `x[0…4095]`. The stretch is its loudest window: 1024 frames at offsets 0, 512, … 3072, the first of equals winning. `SM`, `AC` and `SG` are taken over that window as above, with `x` for `b`; its harmonics too, windowed (`x[n] − SM` times the Hann window above) and read at `ωk = 2π k ÷ P` with `P = 8363 ÷ (playback_rate × 261.6255653005986)`, the period in output frames, and `K = min(64, ⌊P ÷ 2⌋)`; the sawtooth stands in as above. A chip's spectrum moves with its pitch — key scaling, the block an F-number falls in — so it is measured at the note's own rate; an implementation **MAY** keep a measurement for the same patch at the same rate.
- **`Q`'s retrigger** re-keys the channel as it re-keys an OPL note — the attack from where each envelope stands, the phase from zero — and keeps the measurement.
- **An instrument byte without a retrigger** hands the note the new record's source: a sounding channel takes the new patch where it stands, as an OPL note does; a sampled note handed a chip source gets a fresh channel; a chip handed a sampled source gives it up. The source is measured again.

##### Equal loudness

The weighting `E(f)` is the inverse of the **ISO 226:2003 equal-loudness contour at 60 phon** — a moderate listening level. At the standard's 29 frequencies, with its parameters:

| f (Hz) | αf | Lu (dB) | Tf (dB) |
|---|---|---|---|
| 20 | 0.532 | -31.6 | 78.5 |
| 25 | 0.506 | -27.2 | 68.7 |
| 31.5 | 0.480 | -23.0 | 59.5 |
| 40 | 0.455 | -19.1 | 51.1 |
| 50 | 0.432 | -15.9 | 44.0 |
| 63 | 0.409 | -13.0 | 37.5 |
| 80 | 0.387 | -10.3 | 31.5 |
| 100 | 0.367 | -8.1 | 26.5 |
| 125 | 0.349 | -6.2 | 22.1 |
| 160 | 0.33 | -4.5 | 17.9 |
| 200 | 0.315 | -3.1 | 14.4 |
| 250 | 0.301 | -2.0 | 11.4 |
| 315 | 0.288 | -1.1 | 8.6 |
| 400 | 0.276 | -0.4 | 6.2 |
| 500 | 0.267 | 0.0 | 4.4 |
| 630 | 0.259 | 0.3 | 3.0 |
| 800 | 0.253 | 0.5 | 2.2 |
| 1000 | 0.25 | 0.0 | 2.4 |
| 1250 | 0.246 | -2.7 | 3.5 |
| 1600 | 0.244 | -4.1 | 1.7 |
| 2000 | 0.243 | -1.0 | -1.3 |
| 2500 | 0.243 | 1.7 | -4.2 |
| 3150 | 0.243 | 2.5 | -6.0 |
| 4000 | 0.242 | 1.2 | -5.4 |
| 5000 | 0.242 | -2.1 | -1.5 |
| 6300 | 0.245 | -7.1 | 6.0 |
| 8000 | 0.254 | -11.2 | 12.6 |
| 10000 | 0.271 | -10.7 | 13.9 |
| 12500 | 0.301 | -3.1 | 12.3 |

```
Af  = 4.47 × 10⁻³ × (10^(0.025 × 60) − 1.15) + (0.4 × 10^((Tf + Lu) ÷ 10 − 9))^αf
Lp  = (10 ÷ αf) × log10(Af) − Lu + 94          the SPL heard as loud as 60 dB at 1 kHz
e   = −Lp                                       the weighting in dB at that frequency
```

Between the 29 frequencies `e` is linear in dB over `log2 f`; below 20 Hz and above 12.5 kHz it holds its end value. `E(f) = 10^(e ÷ 10)`. Only its shape matters — every use is a ratio — so it is not scaled to any frequency. Relative to 1 kHz it is −18.6 dB at 100 Hz, −7.5 dB at 250 Hz and +3.6 dB at 3.15 kHz.

##### The control clock

The tract is re-configured once per **control update**, every `u = max(1, round(rate ÷ 1000))` output samples — about a millisecond — each update covering `dt = u × 1000 ÷ rate` milliseconds. The amplitudes `AV`, `AH`, `AF` and `NV` ramp linearly sample by sample from their value at the update's start to their value at its end; every filter coefficient is held for the update. A voice's first update runs on its first rendered sample after the trigger, and a voice the mixer does not render for a frame — a fully muted lane — computes nothing for it, so a muted syllable is **frozen** where it stands.

##### The vowel at a pitch

At every update the vowel is the tongue and lips (frontness, openness, roundness) of [File Format §7.6](TAUD_FILE_FORMAT.md) — the record's as it stands at that update, or the note's own once it has one ([below](#what-reaches-a-formant-instrument)) — sung at the voice's fundamental:

```
f0  = r × rate × 261.6255653005986 ÷ active_sampling_rate     (0 when the rate is 0)
ref = 261.6255653005986 × 2^((reference_note − $5000) ÷ 4096)    (reference_note = the word's bits 0…14, $4000 when they are 0)
s   = f0 > 0 ? (f0 ÷ ref)^(size_tracking ÷ 256) : 1
```

`r` is the per-sample glided rate `current_playback_rate` ([§8.8](#8-8-the-pitch-glide)) as it stands at the update, so the formants follow a slide, a vibrato and a pitch envelope — except while a trigger's snap to the note's rate is still pending, on the note's first sample (the mixer snaps after rendering it), when `r` is the note's own `playback_rate`. Then:

1. **Size.** A singer pitched higher has a smaller vocal tract. Every formant is multiplied by `s`: between speakers formants rise as about the 0.30 power of f0 (Hillenbrand et al. 1995: women's 0.28–0.31 over men's, children's 0.33–0.42), between a choir's parts — bass, tenor, alto, soprano — somewhat less (about 0.22–0.27 by the singer's formant), and the record's default tracking, 64, is ¼.
2. **R1:f0 tuning.** Once f0 passes F1, a singer tunes the first resonance onto it (Joliveau, Smith & Wolfe 2004; Henrich, Smith & Wolfe 2011 — sopranos throughout their upper range, altos in theirs). The gesture is the jaw, so the tongue OPENS, frontness and lips kept. With `F1(o)` the F1 of [File Format §7.6](TAUD_FILE_FORMAT.md) at openness `o` and the vowel's own frontness and roundness: if `f0 > F1(openness) × s` the vowel is **tuned**, and its openness is replaced — by 255 when `F1(255) ≤ f0 ÷ s`, otherwise by bisection: `a = openness`, `b = 255`, then 24 times `m = (a + b) ÷ 2`, `a = m` if `F1(m) < f0 ÷ s` else `b = m`; the openness is `(a + b) ÷ 2`. F2 follows the tongue: it rises for a back vowel, as those papers measure, and falls for a front one — the [i] → [ɛ] a soprano's high [i] is heard to make.
3. The five formants of [File Format §7.6](TAUD_FILE_FORMAT.md) are read at that openness and multiplied by `s`; then, if the vowel is tuned, F1 = f0 exactly (fully open, F1 alone goes on following f0).
4. **Order.** For n = 2…5 in turn, Fn = max(Fn, 1.15 × F(n−1)). Then every formant is capped at 45% of the output rate.
5. **Bandwidths** are Bn = max(Fn ÷ 10, 50 Hz) — Praat's vowel-editor Q of 10, with Klatt's 50 Hz floor for a close vowel.

A syllable with no vowel ([below](#the-syllable)) reads its vowel the same way, never r-coloured: it is where the tongue rests, what a consonant whose row says "the vowel's" takes, and the source of F4 and F5.

A sung vowel has two **amounts**, each 0…1: `ρ`, how far it is r-coloured, and `ν`, how far it is nasalised. Each is its record's bit — byte +53's bit 7 and the reference word's bit 15 — as 0 or 1, read afresh at every update, until `S $90kx` or an instrument change moves it ([below](#what-reaches-a-formant-instrument)); with no vowel both are 0.

**R-coloured.** With `ρ = 1` the five formants of step 3 are read r-coloured ([File Format §7.6](TAUD_FILE_FORMAT.md)); with `ρ = 0` they are not. Between, the vowel is read both ways through steps 1–5, `P` plain and `R` r-coloured, and blended in log frequency, as the glide is:

```
Fn = PFn × (RFn ÷ PFn)^ρ        Bn = PBn × (RBn ÷ PBn)^ρ          n = 1…5
```

**Nasalised.** With `ν > 0`, after the glide (below) has been blended in — Klatt's recipe (1980 §V.B), "increasing F1 by about 100 Hz, and … setting the frequency of the nasal zero to be the average of this new F1 value and 270 Hz", taken `ν` of the way:

```
F1  = min(F1 + 100 × s × ν, 0.45 × rate)      B1 = max(F1 ÷ 10, 50)
Fn  = min(max(Fn, 1.15 × F(n−1)), 0.45 × rate)   for n = 2…5 in turn
M   = (F1 + FNP) ÷ 2
FNZv = M when ν = 1, FNP + ν × (M − FNP) otherwise   the vowel's nasal zero (FNP below)
```

A **nasalised vowel**, below, is one with `ν > 0`.

That vowel is THE vowel for everything after it, as the glide's is.

##### The tract normaliser

The tract shapes the sound; it does not set its loudness. `NV` is what makes the source leave the cascade as loud as it entered, at this f0, the source being its measured harmonics `w(1…K)` ([above](#the-level)) and each harmonic's power weighted by the [equal-loudness weight](#equal-loudness) `E` at its frequency. `H` is the cascade **as configured** this update ([below](#the-tract)): the nasal pole, the nasal zero (the inverse of its resonator, so `|H|²` divides by that resonator's), F5…F1 — in the vowel the zero cancels the pole and `H` is the vowel's, in a consonant it is the consonant's tract with whatever its nasality has done to it. It is measured at the first update, at every **eighth** update in the vowel, and at **every** update in the onset and the coda, since a consonant's tract moves — a coda's F1 sweeping over a harmonic, a nasal's pole left uncancelled — and a consonant's level is meant to be its voicing track's alone:

```
K'   = max(1, min(K, floor(0.45 × rate ÷ f0)))
P    = Σ k=1…K'  |H(k f0)|² × w(k) × E(k f0)        Pref = Σ k=1…K'  w(k) × E(k f0)
NVgoal = clamp(sqrt(Pref ÷ P), 1/256, 16)          (16 when P = 0; 1 when f0 is 0)
```

`cos(k ω0)` and `sin(k ω0)` are stepped by rotation from `cos ω0`, `sin ω0` (ω0 = 2π f0 ÷ rate), and `cos 2kω0 = c² − s²`, `sin 2kω0 = 2sc`, in that order. At every update `NV` moves a quarter of the way to `NVgoal` across the update (`NVend = NV + (NVgoal − NV) × 0.25`) — except at the first, and in the onset or the coda when `NVgoal < NV`, when `NVend = NVgoal`: a resonance building up is met at once, while one ringing out still holds the energy it stored and is let go gently. The clamp's floor is deep because a fundamental tuned onto F1 is boosted 30 dB and more.

##### The consonants

Each consonant id of [File Format §7.6](TAUD_FILE_FORMAT.md) has a row of parameters: the tract it is made with — F1…F3 and B1…B3 in Hz at an adult man's size, a 0 meaning "the vowel's" — its frication spectrum as Klatt's parallel amplitudes A2…A6 and AB in dB (0 = off), its noise level in dB against the vowel, and its timing in ms: `dur` (a fricative's or an affricate's frication, a nasal's murmur, an approximant's steady state, a tap's closure, a trill's cycle), the burst, the voice onset time, and the formant transition into the next sound. `av` is the voicing during the main part, and FNZ a nasal's zero. Klatt 1980 Table III supplies every row it has (w j r l f v θ ð s z ʃ t͡ʃ d͡ʒ p b t d k g m n); the voice onset times of the aspirated stops are Lisker & Abramson's (1964) for English; [ʈʰ] has [tʰ]'s scaled by the retroflex-to-dental ratio Mikuteit & Reetz (2007) measured in East Bengali (48 ÷ 57), and the breathy-voiced stops their after-closure times (31, 35, 36, 44 ms by place); [sʰ] is Korean ㅅ (Chang 2008: frication ¾ of the tense [s*]'s, then about 53 ms of breath); the rest follow by place. A **voiced stop with a VOT** is breathy-voiced (murmured), its VOT the noisy lag between its burst and its breathy voice; a **voiceless fricative with a VOT** is aspirated, its VOT the breath after its frication. A row marked **breath** ([ʔ͡h]) has its frication as breath: every track it would have as `af` it has as `ah`, and the other way about (the next sound's `nx.af` and `nx.ah` exchanged likewise), so its noise goes through the cascade at the vowel's formants, as [h]'s does.

| Id | IPA | Manner | Voiced | F1 F2 F3 | B1 B2 B3 | A2 A3 A4 A5 A6 AB | Level | dur | burst | VOT | trans | av | FNZ |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | p | stop | no | 400 1100 2150 | 300 150 220 | 0 0 0 0 0 63 | -12 | 0 | 5 | 12 | 40 | 0 | 0 |
| 2 | b | stop | yes | 200 1100 2150 | 60 110 130 | 0 0 0 0 0 63 | -14 | 0 | 5 | 0 | 40 | 0 | 0 |
| 3 | t | stop | no | 400 1600 2600 | 300 120 250 | 0 30 45 57 63 0 | -10 | 0 | 10 | 18 | 45 | 0 | 0 |
| 4 | d | stop | yes | 200 1600 2600 | 60 100 170 | 0 47 60 62 60 0 | -12 | 0 | 8 | 0 | 45 | 0 | 0 |
| 5 | ʈ | stop | no | 400 1500 1900 | 300 120 250 | 0 50 55 50 45 0 | -10 | 0 | 10 | 18 | 45 | 0 | 0 |
| 6 | ɖ | stop | yes | 200 1500 1900 | 60 100 170 | 0 50 55 50 45 0 | -12 | 0 | 8 | 0 | 45 | 0 | 0 |
| 7 | c | stop | no | 300 2100 2900 | 250 160 330 | 0 45 55 50 40 0 | -10 | 0 | 15 | 22 | 50 | 0 | 0 |
| 8 | ɟ | stop | yes | 200 2100 2900 | 60 150 280 | 0 45 55 50 40 0 | -12 | 0 | 12 | 0 | 50 | 0 | 0 |
| 9 | k | stop | no | 300 1990 2850 | 250 160 330 | 0 60 43 45 45 0 | -10 | 0 | 20 | 25 | 50 | 0 | 0 |
| 10 | ɡ | stop | yes | 200 1990 2850 | 60 150 280 | 0 60 43 45 45 0 | -12 | 0 | 15 | 0 | 50 | 0 | 0 |
| 11 | q | stop | no | 400 1200 2400 | 250 150 300 | 55 45 35 30 30 0 | -10 | 0 | 20 | 25 | 50 | 0 | 0 |
| 12 | ɢ | stop | yes | 250 1200 2400 | 60 120 250 | 55 45 35 30 30 0 | -12 | 0 | 15 | 0 | 50 | 0 | 0 |
| 13 | ʔ | glottal | no | 0 0 0 | 0 0 0 | 0 0 0 0 0 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 14 | pʰ | stop | no | 400 1100 2150 | 300 150 220 | 0 0 0 0 0 63 | -12 | 0 | 5 | 58 | 40 | 0 | 0 |
| 15 | tʰ | stop | no | 400 1600 2600 | 300 120 250 | 0 30 45 57 63 0 | -10 | 0 | 10 | 70 | 45 | 0 | 0 |
| 16 | kʰ | stop | no | 300 1990 2850 | 250 160 330 | 0 60 43 45 45 0 | -10 | 0 | 20 | 80 | 50 | 0 | 0 |
| 17 | ʈʰ | stop | no | 400 1500 1900 | 300 120 250 | 0 50 55 50 45 0 | -10 | 0 | 10 | 60 | 45 | 0 | 0 |
| 18 | bʱ | stop | yes | 200 1100 2150 | 60 110 130 | 0 0 0 0 0 63 | -14 | 0 | 5 | 31 | 40 | 0 | 0 |
| 19 | dʱ | stop | yes | 200 1600 2600 | 60 100 170 | 0 47 60 62 60 0 | -12 | 0 | 8 | 35 | 45 | 0 | 0 |
| 20 | ɖʱ | stop | yes | 200 1500 1900 | 60 100 170 | 0 50 55 50 45 0 | -12 | 0 | 8 | 36 | 45 | 0 | 0 |
| 21 | ɡʱ | stop | yes | 200 1990 2850 | 60 150 280 | 0 60 43 45 45 0 | -12 | 0 | 15 | 44 | 50 | 0 | 0 |
| 32 | m | nasal | yes | 480 1270 2130 | 40 200 200 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 35 | 0.5 | 450 |
| 33 | ɱ | nasal | yes | 480 1200 2100 | 40 200 200 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 35 | 0.5 | 450 |
| 34 | n | nasal | yes | 480 1340 2470 | 40 300 300 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 35 | 0.5 | 450 |
| 35 | ɳ | nasal | yes | 480 1400 1900 | 40 300 300 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 35 | 0.5 | 450 |
| 36 | ɲ | nasal | yes | 480 2000 2900 | 40 300 300 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 40 | 0.5 | 450 |
| 37 | ŋ | nasal | yes | 480 1900 2700 | 40 300 300 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 40 | 0.5 | 450 |
| 38 | ɴ | nasal | yes | 480 1200 2400 | 40 300 300 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 40 | 0.5 | 450 |
| 40 | ʙ | trill | yes | 300 1100 2150 | 70 110 130 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 50 | 0 | 0 |
| 41 | r | trill | yes | 300 1500 2500 | 70 100 150 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 50 | 0 | 0 |
| 42 | ʀ | trill | yes | 400 1200 2300 | 80 120 200 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 50 | 0 | 0 |
| 44 | ⱱ | tap | yes | 300 1100 2080 | 60 90 120 | 0 0 0 0 0 0 | 0 | 20 | 0 | 0 | 35 | 0 | 0 |
| 45 | ɾ | tap | yes | 300 1600 2600 | 60 100 170 | 0 0 0 0 0 0 | 0 | 20 | 0 | 0 | 35 | 0 | 0 |
| 46 | ɽ | tap | yes | 300 1500 1900 | 60 100 170 | 0 0 0 0 0 0 | 0 | 20 | 0 | 0 | 35 | 0 | 0 |
| 48 | ɸ | fricative | no | 340 1000 2100 | 200 120 150 | 0 0 0 0 0 55 | -24 | 100 | 0 | 0 | 40 | 0 | 0 |
| 49 | β | fricative | yes | 220 1000 2100 | 60 90 120 | 0 0 0 0 0 55 | -28 | 70 | 0 | 0 | 40 | 0.35 | 0 |
| 50 | f | fricative | no | 340 1100 2080 | 200 120 150 | 0 0 0 0 0 57 | -22 | 100 | 0 | 0 | 40 | 0 | 0 |
| 51 | v | fricative | yes | 220 1100 2080 | 60 90 120 | 0 0 0 0 0 57 | -26 | 70 | 0 | 0 | 40 | 0.35 | 0 |
| 52 | θ | fricative | no | 320 1290 2540 | 200 90 200 | 0 0 0 0 28 48 | -24 | 100 | 0 | 0 | 40 | 0 | 0 |
| 53 | ð | fricative | yes | 270 1290 2540 | 60 80 170 | 0 0 0 0 28 48 | -28 | 70 | 0 | 0 | 40 | 0.35 | 0 |
| 54 | s | fricative | no | 320 1390 2530 | 200 80 200 | 0 0 0 0 52 0 | -8 | 120 | 0 | 0 | 40 | 0 | 0 |
| 55 | z | fricative | yes | 240 1390 2530 | 70 60 180 | 0 0 0 0 52 0 | -12 | 90 | 0 | 0 | 40 | 0.35 | 0 |
| 56 | ʃ | fricative | no | 300 1840 2750 | 200 100 300 | 0 57 48 48 46 0 | -6 | 120 | 0 | 0 | 40 | 0 | 0 |
| 57 | ʒ | fricative | yes | 240 1840 2750 | 60 100 300 | 0 57 48 48 46 0 | -10 | 90 | 0 | 0 | 40 | 0.35 | 0 |
| 58 | ʂ | fricative | no | 300 1600 2000 | 200 100 250 | 0 57 50 40 30 0 | -7 | 120 | 0 | 0 | 40 | 0 | 0 |
| 59 | ʐ | fricative | yes | 240 1600 2000 | 60 100 250 | 0 57 50 40 30 0 | -11 | 90 | 0 | 0 | 40 | 0.35 | 0 |
| 60 | ç | fricative | no | 300 2100 3000 | 200 150 300 | 0 35 55 50 40 0 | -12 | 110 | 0 | 0 | 45 | 0 | 0 |
| 61 | ʝ | fricative | yes | 240 2100 3000 | 60 150 300 | 0 35 55 50 40 0 | -16 | 80 | 0 | 0 | 45 | 0.35 | 0 |
| 62 | x | fricative | no | 300 1700 2600 | 200 150 300 | 57 50 40 35 30 0 | -14 | 110 | 0 | 0 | 45 | 0 | 0 |
| 63 | ɣ | fricative | yes | 240 1700 2600 | 60 150 300 | 57 50 40 35 30 0 | -18 | 80 | 0 | 0 | 45 | 0.35 | 0 |
| 64 | χ | fricative | no | 400 1200 2400 | 200 150 300 | 58 45 35 30 25 0 | -13 | 110 | 0 | 0 | 45 | 0 | 0 |
| 65 | ʁ | fricative | yes | 300 1200 2400 | 80 150 300 | 58 45 35 30 25 0 | -17 | 80 | 0 | 0 | 45 | 0.35 | 0 |
| 66 | ħ | aspirate | no | 700 1100 2500 | 300 150 300 | 0 0 0 0 0 0 | -16 | 90 | 0 | 0 | 30 | 0 | 0 |
| 67 | ʕ | aspirate | yes | 700 1100 2500 | 100 150 300 | 0 0 0 0 0 0 | -20 | 70 | 0 | 0 | 30 | 0.4 | 0 |
| 68 | h | aspirate | no | 0 0 0 | 300 0 0 | 0 0 0 0 0 0 | -16 | 70 | 0 | 0 | 15 | 0 | 0 |
| 69 | ɦ | aspirate | yes | 0 0 0 | 300 0 0 | 0 0 0 0 0 0 | -20 | 60 | 0 | 0 | 15 | 0.4 | 0 |
| 70 | ɬ | fricative | no | 320 1300 2600 | 200 90 200 | 0 0 45 50 48 40 | -12 | 110 | 0 | 0 | 45 | 0 | 0 |
| 71 | ɮ | fricative | yes | 240 1300 2600 | 60 90 200 | 0 0 45 50 48 40 | -16 | 80 | 0 | 0 | 45 | 0.35 | 0 |
| 72 | ɕ | fricative | no | 300 2000 2900 | 200 120 300 | 0 45 57 50 45 0 | -7 | 120 | 0 | 0 | 45 | 0 | 0 |
| 73 | ʑ | fricative | yes | 240 2000 2900 | 60 120 300 | 0 45 57 50 45 0 | -11 | 90 | 0 | 0 | 45 | 0.35 | 0 |
| 74 | ʍ | fricative | no | 290 610 2150 | 200 80 60 | 0 0 0 0 0 50 | -22 | 90 | 0 | 0 | 100 | 0 | 0 |
| 75 | sʰ | fricative | no | 320 1390 2530 | 200 80 200 | 0 0 0 0 52 0 | -8 | 90 | 0 | 53 | 40 | 0 | 0 |
| 80 | ʋ | approximant | yes | 300 1100 2200 | 60 90 150 | 0 0 0 0 0 0 | 0 | 50 | 0 | 0 | 70 | 0.4 | 0 |
| 81 | ɹ | approximant | yes | 310 1060 1380 | 70 100 120 | 0 0 0 0 0 0 | 0 | 50 | 0 | 0 | 90 | 0.4 | 0 |
| 82 | ɻ | approximant | yes | 310 1100 1500 | 70 100 120 | 0 0 0 0 0 0 | 0 | 50 | 0 | 0 | 90 | 0.4 | 0 |
| 83 | j | approximant | yes | 260 2070 3020 | 40 250 500 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 100 | 0.4 | 0 |
| 84 | ɰ | approximant | yes | 300 1200 2400 | 50 90 150 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 100 | 0.4 | 0 |
| 85 | w | approximant | yes | 290 610 2150 | 50 80 60 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 100 | 0.4 | 0 |
| 86 | ɥ | approximant | yes | 260 1700 2200 | 40 200 300 | 0 0 0 0 0 0 | 0 | 40 | 0 | 0 | 100 | 0.4 | 0 |
| 88 | l | approximant | yes | 310 1050 2880 | 50 100 280 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 60 | 0.4 | 0 |
| 89 | ɭ | approximant | yes | 310 1300 1900 | 50 100 200 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 60 | 0.4 | 0 |
| 90 | ʎ | approximant | yes | 300 2000 2800 | 50 150 250 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 70 | 0.4 | 0 |
| 91 | ʟ | approximant | yes | 310 1100 2700 | 50 100 250 | 0 0 0 0 0 0 | 0 | 60 | 0 | 0 | 70 | 0.4 | 0 |
| 96 | t͡s | affricate | no | 320 1500 2550 | 200 90 200 | 0 0 0 0 52 0 | -8 | 70 | 8 | 0 | 40 | 0 | 0 |
| 97 | d͡z | affricate | yes | 240 1500 2550 | 70 60 180 | 0 0 0 0 52 0 | -12 | 60 | 8 | 0 | 40 | 0 | 0 |
| 98 | t͡ʃ | affricate | no | 350 1800 2820 | 200 90 300 | 0 44 60 53 53 0 | -6 | 70 | 8 | 0 | 40 | 0 | 0 |
| 99 | d͡ʒ | affricate | yes | 260 1800 2820 | 60 80 270 | 0 44 60 53 53 0 | -10 | 60 | 8 | 0 | 40 | 0 | 0 |
| 100 | t͡ɕ | affricate | no | 300 2000 2900 | 200 120 300 | 0 45 57 50 45 0 | -7 | 70 | 10 | 0 | 45 | 0 | 0 |
| 101 | d͡ʑ | affricate | yes | 240 2000 2900 | 60 120 300 | 0 45 57 50 45 0 | -11 | 60 | 10 | 0 | 45 | 0 | 0 |
| 102 | ʈ͡ʂ | affricate | no | 300 1600 2000 | 200 100 250 | 0 57 50 40 30 0 | -7 | 70 | 10 | 0 | 45 | 0 | 0 |
| 103 | ɖ͡ʐ | affricate | yes | 240 1600 2000 | 60 100 250 | 0 57 50 40 30 0 | -11 | 60 | 10 | 0 | 45 | 0 | 0 |
| 104 | p͡f | affricate | no | 340 1100 2080 | 200 120 150 | 0 0 0 0 0 57 | -16 | 70 | 5 | 0 | 40 | 0 | 0 |
| 105 | k͡x | affricate | no | 300 1800 2700 | 250 160 330 | 57 50 40 35 30 0 | -12 | 70 | 20 | 0 | 50 | 0 | 0 |
| 106 | c͡ç | affricate | no | 300 2100 3000 | 200 150 300 | 0 35 55 50 40 0 | -12 | 70 | 15 | 0 | 45 | 0 | 0 |
| 107 | ɟ͡ʝ | affricate | yes | 240 2100 3000 | 60 150 300 | 0 35 55 50 40 0 | -16 | 60 | 12 | 0 | 45 | 0 | 0 |
| 108 | t͡θ | affricate | no | 320 1290 2540 | 200 90 200 | 0 0 0 0 28 48 | -18 | 70 | 8 | 0 | 40 | 0 | 0 |
| 109 | d͡ð | affricate | yes | 270 1290 2540 | 60 80 170 | 0 0 0 0 28 48 | -22 | 60 | 8 | 0 | 40 | 0 | 0 |
| 110 | ɡ͡ɣ | affricate | yes | 240 1800 2700 | 60 150 300 | 57 50 40 35 30 0 | -16 | 60 | 15 | 0 | 50 | 0 | 0 |
| 111 | ʔ͡h | affricate (breath) | no | 0 0 0 | 300 0 0 | 0 0 0 0 0 0 | -16 | 50 | 0 | 0 | 15 | 0 | 0 |

**Velars.** Klatt's table is "appropriate only for consonants before front vowels", and at a velar that shows: the back of the tongue meets the palate wherever the vowel puts it, so a velar has no place of its own. Locus equations (F2 at voicing onset regressed on the vowel's F2) give a velar a slope of about 0.9–1.0 — its F2 starts close to the vowel's — where an alveolar's, about 0.4–0.5, is pulled toward 1.8 kHz (Sussman, McCaffrey & Matthews 1991; Iskarous, Fowler & Whalen 2010). The **velars** — ids 9 [k], 10 [ɡ], 16 [kʰ], 21 [ɡʱ], 37 [ŋ], 62 [x], 63 [ɣ], 105 [k͡x], 110 [ɡ͡ɣ] — take their F2 and F3 not from the row but from the sound they meet, `N` ([below](#the-tract)), drawn together about their geometric mean as closely as the order rule lets two formants come — the "velar pinch":

```
P = sqrt(N2 × N3)      C2 = P ÷ sqrt(1.15)      C3 = P × sqrt(1.15)
```

A velar's burst excites the resonance of the cavity in front of its closure: F2 before a non-front vowel, where Klatt puts A2 at "about 60 dB", and F3 before a front one. The table's 53 dB for A3 was set on a synthesiser running at 10 kHz, whose output ended at 5 kHz; at the engine's rates the upper resonators' skirts reach past 6 kHz and outweigh it, and the burst would be spread over 3–5 kHz like a [t]'s. So [k], [ɡ], [kʰ] and [ɡʱ] give the front cavity 60 dB either way: their bank is the row's, A2…AB `0 60 43 45 45 0`, before a front vowel, and `60 53 43 45 45 0` — Klatt's A2 of 60 added, his A3 of 53 kept — before a back one, each gain `gj` ([below](#the-tract)) crossfaded linearly between the two by how back the vowel they meet is:

```
back = 1 − x ÷ 255                     x = the vowel's frontness — the glide's while it sounds:
                                         x = v + wG × (xG − v), v the vowel's, xG the semivowel's (below)
gj   = gj(front row) + back × (gj(back row) − gj(front row))
```

— or `back = 0` with a palatal secondary articulation and `back = 1` with a dark one ([below](#the-articulations)). Their bursts are then compact, at about 1.0–1.3 kHz before [u] [o] [ɑ] and 2.3–3 kHz before [a] [e] [i].

A consonant sounds as five piecewise-linear **tracks** of its own time `t` in ms:

| Track | Meaning |
|---|---|
| `w` | how far the tract is at the consonant's configuration (1) rather than the next sound's (0) |
| `av` | voicing: the source into the cascade, 1 = the vowel's level |
| `ah` | aspiration: the noise into the cascade |
| `af` | frication: the noise into the parallel bank |
| `nz` | nasality: 1 opens the nasal zero to the consonant's FNZ, 0 closes it |

A track is a list of points `(t, v)` with non-decreasing times; a point given an earlier time than the one before it takes that one's time instead, so two points at one time make a step. Its value at `t` is the first point's value at or before the first point's time, the last point's after the last, and between two points of different times the straight line between them; at a time two points share, the later one's value holds. Each track ends with a point at the consonant's **end**, on the value the next sound starts at — appended at `end` when the track stops earlier, or as a second point at its last time when it already stops there on another value.

With `k` the timing scale of [File Format §7.6](TAUD_FILE_FORMAT.md), every time below is multiplied by `k` (`dur`, `burst`, `VOT`, `trans` and the literal constants alike). `L = 10^(level ÷ 20)`, `La = L × 10^(−6 ÷ 20)` (a stop's aspiration), and `CL = 50 ms` is a closure. An ONSET consonant ends on the values its **next** sound starts at — `nx.av`, `nx.ah`, `nx.af`, `nx.nz`: the next consonant's tracks at its time 0, or for the vowel 1, 0, 0, 0 — 1, 0, 0, 1 for a nasalised vowel, its velum already lowered. `first` is true for the syllable's first consonant: nothing precedes it, so a stop has no audible closure (`cl = first ? 0 : CL`).

| Manner | Onset tracks | end |
|---|---|---|
| Stop | `tb = cl + burst`, `tv = tb + VOT`. **av**: voiced (0, a) (cl, a) (tb, 0.3) (tb+10, nx.av) with a = cl > 0 ? 0.25 : 0.3; voiceless (0, 0) (tv, 0) (tv+10, nx.av). **af**: (0, 0) (cl, 0) (cl, L) (tb, 0.3L) (tb+2, 0). **ah**: (0, 0), and for a voiceless stop with VOT > 0 then (tb, 0) (tb+3, La) (tv, 0.7La) (tv+10, nx.ah). **w**: (0, 1) (tb, 1) (tb+1, 0.5) (tb+trans, 0). **nz**: (0, 0) (tb, 0) | max(tv+10, tb+trans) |
| Affricate | `tb = cl + burst`, `tf = tb + dur`. **af**: (0, 0) (cl, 0) (cl, L) (tb, 0.8L) (tf−10, L) (tf+10, nx.af). **av**: voiced (0, 0.3) (tf, 0.3) (tf+15, nx.av); voiceless (0, 0) (tf, 0) (tf+15, nx.av). **ah** (0, 0). **w** (0, 1) (tf, 1) (tf+trans, 0). **nz** (0, 0) (tf, 0) | max(tf+15, tf+trans) |
| Fricative | **af**: (0, 0) (10, L) (dur−10, L) (dur+10, nx.af). **av**: voiced (0, av) (dur, av) (dur+15, nx.av); voiceless (0, 0) (dur−5, 0) (dur+15, nx.av). **ah** (0, 0). **w** (0, 1) (dur, 1) (dur+trans, 0). **nz** (0, 0) (dur, 0) | max(dur+15, dur+trans) |
| Aspirate | **ah**: (0, 0) (10, L) (dur−10, L) (dur+10, nx.ah). **av**: voiced (0, av) (dur, av) (dur+10, nx.av); voiceless (0, 0) (dur−10, 0) (dur+10, nx.av). **af** (0, 0). **w** (0, 1) (dur, 1) (dur+trans, 0). **nz** (0, 0) (dur, 0) | max(dur+10, dur+trans) |
| Nasal | **av**: (0, av) (dur, av) (dur+10, nx.av). **nz**: (0, 1) (dur, 1) (dur+10, nx.nz). **w**: (0, 1) (dur, 1) (dur+5, 0.5) (dur+trans, 0). **ah**, **af** (0, 0) | max(dur+10, dur+trans) |
| Approximant | **av**: (0, av) (dur, av) (dur + trans ÷ 2, nx.av). **w**: (0, 1) (dur, 1) (dur+trans, 0). **nz** (0, 0) (dur, 0). **ah**, **af** (0, 0) | dur+trans |
| Tap | **av**: (0, 0.2) (dur, 0.2) (dur+5, nx.av). **w**: (0, 1) (dur, 1) (dur+trans, 0). **nz** (0, 0) (dur, 0). **ah**, **af** (0, 0) | max(dur+5, dur+trans) |
| Trill | `c = dur`, `sh = 0.375c`. **av**: (0, 0.12) (sh, 0.12) (sh+3, 0.7) (c−3, 0.7) (c, 0.12) (c+sh, 0.12) (c+sh+3, nx.av). **w**: (0, 1) (c+sh+3, 1) (c+sh+3+trans, 0). **nz** (0, 0) (c+sh+3, 0). **ah**, **af** (0, 0) | c+sh+3+trans |
| Glottal stop | `g = first ? 0 : 30`. **av**: (0, 0) (g, 0) (g+3, nx.av). **nz** (0, 0) (g, 0). **w**, **ah**, **af** (0, 0) | g+3 |

Two manners have a second form, given a VOT (`SA = 47 ms`, `MA = 0.05`):

| Manner | Onset tracks | end |
|---|---|---|
| Breathy-voiced stop | `tb`, `tv` as a stop's, `ts = tv + SA`. **av**: (0, a) (cl, a) (tb, 0.3) (tb+3, MA) (tv, MA) (ts, nx.av), a as a voiced stop's. **ah**: (0, 0) (tb, 0) (tb+3, L) (tv, 0.7L) (ts, nx.ah). **af**, **w**, **nz** as a stop's | max(ts, tb+trans) |
| Aspirated fricative | `tv = dur + VOT`. **af** as a fricative's. **ah**: (0, 0) (dur−10, 0) (dur, La) (tv, 0.7La) (tv+10, nx.ah). **av**: (0, 0) (tv−5, 0) (tv+15, nx.av). **w** as a fricative's. **nz** (0, 0) (tv, 0) | max(tv+15, dur+trans) |

The breathy release is Mikuteit & Reetz's (2007): a noisy lag after the burst, then a stretch of voice with breath laid over it, about 47 ms. Its voice at `MA` is 26 dB under the vowel's, the breath carrying the lag, the two together about 20 dB under the vowel (Schiefer & Kotten 1983 measured the breathy part 10–30 dB below the steady vowel). **Glottalised**, either is as below: a breathy stop takes the stop's glottalised tracks, an aspirated fricative the fricative's.

An oral consonant's `nz` holds 0 until its own part is over, so a nasalised vowel after it lowers the velum through the transition alone.

The onset's **last** consonant may be **glottalised** ([below](#the-articulations)); its tracks are the table's but for these. It breathes no aspiration: **ah** is (0, 0) — an aspirate's own **ah** excepted. A **stop**'s voicing waits for a lag after the burst, then comes in at once: `tv = tb + min(VOT, 10)`, **av** (0, 0) (tv, 0) (tv+2, nx.av), voiced or not; end max(tv+2, tb+trans). An **affricate**'s, a **fricative**'s or an **aspirate**'s voicing waits through a glottal catch after its own part — `te` = tf, dur, dur: **av** (0, 0) (te+10, 0) (te+12, nx.av); end at least te+12. A **nasal**, **approximant**, **tap** or **trill** is said after a glottal stop: its **av**, built as the table says, is replaced by (0, 0) (10, 0) (12, av(12)) followed by every point of it after 12 ms. A glottal stop is as it is.

A syllable with no vowel holds its **nucleus** ([below](#the-syllable)) on these tracks, which start as an onset consonant's do (`cl` as above) and then hold — past `end` every track keeps its last value, except that a trill's time, once it passes `end`, is taken back by `loop` as often as it takes to bring it under `end`, so its second cycle repeats:

| Manner | Nucleus tracks (`w` is (0, 1) throughout) | end | loop |
|---|---|---|---|
| Stop | `tb = cl + burst`. **af**: (0, 0) (cl, 0) (cl, L) (tb, 0.3L) (tb+2, 0). Voiced: **av** (0, a) (cl, a) (tb, 0.3) (tb+10, 1), a as in the onset, **ah** (0, 0). Voiceless: **av** (0, 0), **ah** (0, 0), and with VOT > 0 then (tb, 0) (tb+3, La) (tb+10, 0.7La). **nz** (0, 0) | tb+10 | 0 |
| Affricate | `tb = cl + burst`. **af**: (0, 0) (cl, 0) (cl, L) (tb, 0.8L) (tb+10, L). **av** (0, voiced ? 0.3 : 0). **ah**, **nz** (0, 0) | tb+10 | 0 |
| Fricative | **af**: (0, 0) (10, L). **av** (0, voiced ? av : 0). **ah**, **nz** (0, 0) | 10 | 0 |
| Aspirate | **ah**: (0, 0) (10, L). **av** (0, voiced ? av : 0). **af**, **nz** (0, 0) | 10 | 0 |
| Nasal | **av** (0, 1). **nz** (0, 1). **ah**, **af** (0, 0) | 0 | 0 |
| Approximant | **av** (0, 1). **ah**, **af**, **nz** (0, 0) | 0 | 0 |
| Tap | **av**: (0, 0.2) (dur, 0.2) (dur+5, 1). **ah**, **af**, **nz** (0, 0) | dur+5 | 0 |
| Trill | `c = dur`, `sh = 0.375c`. **av**: for n = 0, 1 with o = n·c: (o, 0.12) (o+sh, 0.12) (o+sh+3, 0.7) (o+c−3, 0.7); then (2c, 0.12). **ah**, **af**, **nz** (0, 0) | 2c | c |
| Glottal stop | **av**, **ah**, **af**, **nz** (0, 0) | 0 | 0 |

A **breathy-voiced** stop nucleus has the onset's breathy **av** and **ah** with nx.av = 1 and nx.ah = 0, ending at `ts`; an aspirated fricative's nucleus is a fricative's. A sonorant nucleus voices at the vowel's level, being the syllable's peak. **Glottalised**, a stop nucleus breathes no aspiration and its voicing is **av** (0, 0) (tb+10, 0) (tb+12, voiced ? 1 : 0), end tb+12; an affricate's, a fricative's or an aspirate's voicing is 0; a sonorant's takes the catch above.

A CODA starts on the values of the sound before it — for the vowel, voicing `v0 = 1` and nasality `z0 = ν`, the vowel's nasal amount (0 oral, 1 nasalised) — and ends in silence: every track but `w` closes on 0, and `w` on 1.

| Manner | Coda tracks | end |
|---|---|---|
| Stop, affricate | `tc = trans + CL` (the release), `tb = tc + burst`. **w**: (0, 0) (trans, 0.5) (trans+5, 1). **av**: voiced (0, v0) (trans, v0) (trans+8, 0.25) (tc, 0.2) (tc+5, 0); voiceless (0, v0) (trans, v0) (trans+8, 0). **nz** (0, z0) (trans+5, 0). Stop: **af** (0, 0) (tc, 0) (tc, 0.7L) (tb, 0.2L) (tb+2, 0); **ah** (0, 0), and for a voiceless stop with VOT > 0 then (tb, 0) (tb+2, 0.5La) (tb+30, 0). Affricate: **af** (0, 0) (tc, 0) (tc, L) (tb+dur, 0.6L) (tb+dur+20, 0); **ah** (0, 0) | stop tb+35; affricate tb+dur+20 |
| Fricative | `a = max(trans−15, 0)`. **w**: (0, 0) (trans, 1). **av**: voiced (0, v0) (trans, av) (trans+dur, 0.7av) (trans+dur+30, 0); voiceless (0, v0) (a, v0) (trans+5, 0). **af**: (0, 0) (a, 0) (trans+5, L) (trans+dur, 0.8L) (trans+dur+30, 0). **nz** (0, z0) (trans, 0). **ah** (0, 0) | trans+dur+30 |
| Aspirate | **w**: (0, 0) (15, 1). **av**: voiced (0, v0) (20, av) (dur, 0.5av) (dur+20, 0); voiceless (0, v0) (20, 0). **ah**: (0, 0) (10, L) (dur, 0.5L) (dur+30, 0). **nz** (0, z0) (15, 0). **af** (0, 0) | dur+30 |
| Nasal | **w**: (0, 0) (trans, 1). **nz**: (0, z0) (max(trans−5, 0), z0) (trans, 1). **av**: (0, v0) (trans, av) (trans+dur, 0.8av) (trans+dur+40, 0). **ah**, **af** (0, 0) | trans+dur+40 |
| Approximant | **w**: (0, 0) (trans, 1). **av**: (0, v0) (trans, av) (trans+dur, 0.8av) (trans+dur+40, 0). **nz** (0, z0) (trans, 0). **ah**, **af** (0, 0) | trans+dur+40 |
| Tap | **w**: (0, 0) (trans, 1). **av**: (0, v0) (trans, v0) (trans+3, 0.2) (trans+dur, 0.2) (trans+dur+3, 0.6) (trans+dur+40, 0). **nz** (0, z0) (trans, 0). **ah**, **af** (0, 0) | trans+dur+40 |
| Trill | `c = dur`, `sh = 0.375c`. **w**: (0, 0) (trans, 1). **av**: (0, v0) (trans, 0.7) (trans+3, 0.12) (trans+sh, 0.12) (trans+sh+3, 0.7) (trans+c−3, 0.7) (trans+c, 0.12) (trans+c+sh, 0.12) (trans+c+sh+3, 0.6) (trans+c+sh+35, 0). **nz** (0, z0) (trans, 0). **ah**, **af** (0, 0) | trans+c+sh+35 |
| Glottal stop | **w** (0, 0). **av**: (0, v0) (6, 0). **nz** (0, z0) (6, 0). **ah**, **af** (0, 0) | 6 |

A **breathy-voiced** stop's coda breathes on its release as a voiceless aspirated stop's does — **ah** (tb, 0) (tb+2, 0.5La) (tb+30, 0) — with **av** (tb, 0) (tb+2, MA) (tb+30, 0) under it after its own. An **aspirated fricative**'s coda breathes after its frication: **ah** (trans+dur, 0) (trans+dur+10, 0.5La) (trans+dur+VOT+30, 0), ending there.

A coda's **release** ([below](#the-articulations)) changes it so. **Unreleased**, a stop or an affricate has **af** and **ah** (0, 0) and ends when its voicing does — voiced at tc+5, voiceless at trans+8; any other consonant is released as written. **Glottalised**, its voicing stops in 3 ms where it would otherwise fade, and a stop breathes no aspiration: a stop's or an affricate's **av** is (0, v0) (trans, v0) (trans+3, 0); a fricative's (0, v0) (a, v0) (a+3, 0); an aspirate's (0, v0) (3, 0); a nasal's or an approximant's ends (trans+dur, 0.8av) (trans+dur+3, 0), and a tap's (trans+dur, 0.2) (trans+dur+3, 0), a trill's (trans+c+sh, 0.12) (trans+c+sh+3, 0), each ending there; a glottal stop is as it is.

After a **nucleus**, `v0` and `z0` are the nucleus's **av** and **nz** as they hold (each track's last value). A nucleus that hisses — its **af** or **ah** holding above 0, as `a0` and `h0` — first lets the hiss go over `rel = 10` ms (times `k`): the coda's tracks are preceded by **av** (0, v0), **af** (0, a0), **ah** (0, h0), **w** (0, 0), **nz** (0, z0), and every one of their points is moved `rel` later, the end with them.

##### The syllable

At a trigger the engine builds the syllable afresh from the record: the **onset** is slots 0 and 1, in that order, whichever of them name a defined consonant — built back to front, since each ends where the next starts, the last on the glide's values when there is one (or a nasalised vowel's) and carrying the secondary articulation — then the **glide** (below), and the **coda** is slot 2, built from the vowel's values and with its release.

A record with **no vowel** (reference note 0) has no glide, and its last onset consonant is the **nucleus**, built on the nucleus tracks above; with no onset consonant, slot 2's consonant is the nucleus and there is no coda; with no consonant at all, the syllable is over before it starts. Its coda is built from the nucleus's held values (above).

The note starts in its onset (or, with none, in its vowel) at time 0, with every filter of the tract at rest, singing the record's vowel. Each control update, in this order:

1. If the voice is note-fading and the coda has not begun, the coda is **vetoed** for this note.
2. While in the onset and the current consonant's time has reached its end, its end is subtracted from the time and the next consonant starts (its noise reader too); after the last, the vowel. The nucleus never ends: once its time reaches its end it is **holding**, and a looped nucleus's time is taken back by its loop while it is at or past its end.
3. In the vowel, or with the nucleus holding, if the voice is keyed off or the note has **called for its coda** (`S $901x`), the coda is not vetoed and the record has one, the coda starts at time 0, and its noise reader too — except after a nucleus that hisses, when the nucleus's noise goes on and the coda's starts once the coda's time reaches `rel`. A coda after a vowel whose `ν` is not the `z0` it was built with is built again first, from the `ν` the vowel has now.
4. In the coda, once its time reaches its end, the syllable is **over**: from then on the tract outputs 0, and the voice starts its sample-end ramp-out ([§12](#12-output-stage)) — unless the coda is **held** (step 6) and its hold point is before its end.
5. The vowel glide advances (below), and the amounts' glides ([below](#what-reaches-a-formant-instrument)); the vowel is read at the pitch, the tract is configured, and `NV` updates for it.
6. The time advances by `dt` — in the onset (the nucleus included) and the coda; the vowel has no clock. A coda the note called for is **held** while the voice is not keyed off: its time stops at its **hold point** `H` and goes no further — a trill's is taken back by its loop `c` while it is at or past `H`, so it repeats its last whole cycle — and the update's end values (`ampNext`) are read at the time so held. The key-off lets the time run on from there. The glide's clock advances by `dt` in the vowel and the coda, and once it reaches the glide's end the glide is over.

So **a key-off speaks the coda and ends the note**; a key-off during the onset waits for it, and a syllable with no coda goes on singing its vowel — or holding its nucleus — through its release. A key-off reaches the voice's envelopes and fadeout as on any instrument, at the same moment the coda starts: a fadeout or a release faster than the coda is heard cutting it short. A **note cut** ends the voice outright, and a **note fade** or **fast fade** fades the vowel without ever speaking the coda — a key-off that follows a fade does not bring it back. A note-off New Note Action keys off the ghost, which speaks its coda in the background while the lane starts the next syllable; a ghost carries a copy of the whole tract. **`S $901x`** moves into the coda with the key still held, as a key-off would, and holds it at `H` while the key is held; the voice's envelopes and fadeout are not keyed off. The key-off that comes later lets the coda run on through its release to its end, which ends the note, and reaches the envelopes and fadeout as any key-off does. `H`, in the coda tables' times, with `tc = trans + CL`: a stop or affricate `tc − 1` (times `k`; AT `tc` the release's frication has already stepped on); a fricative or nasal or approximant `trans + dur`; an aspirate `dur`; a tap `trans + dur + 3` (glottalised, `trans + dur`); a trill `trans + c + sh`, with loop `c`; a glottal stop its end. `H` is never past the coda's end (an unreleased voiceless stop's is its end), and after a hissing nucleus it moves `rel` later with the rest. A coda held at its end is over there, as it would be unheld.

##### The glide

A record's glide G ([File Format §7.6](TAUD_FILE_FORMAT.md)) is built at the trigger from the approximant row of the same name (ids 83…86): with `k` the timing scale, `dur = row.dur × k` and `tr = row.trans × k`,

| Track | Points | |
|---|---|---|
| `wG` | (0, 1) (dur, 1) (dur + tr, 0) | 1 on the semivowel, 0 on the vowel |
| `avG` | (0, row.av) (dur, row.av) (dur + tr ÷ 2, 1) | the voicing |

ending at `dur + tr`. Its clock starts at 0 and stands still through the onset, so the glide is held on its semivowel while the consonants are said and the last of them heads for it — its `nx.av` is `avG` at 0, its other next values 0. At each update with the glide not over, after the vowel is read at the pitch (with R), the **semivowel's** formants and bandwidths `FG`, `BG` are read the same way at its counterpart's chart point (never r-coloured), and with `g = wG(clock)`:

```
Fn = Fn × (FGn ÷ Fn)^g        Bn = Bn × (BGn ÷ Bn)^g          n = 1…5   (linear in log frequency)
```

That blended vowel is THE vowel for everything after it — the normaliser, an onset consonant's target, the coda's. In the vowel the voicing is `avG(clock)` across the update (`avG(clock + dt)` at its end) instead of 1. A sampled note handed a formant instrument ([§5.2](#5-2-note-events)) has no glide, its onset being long past; `Q`'s retrigger says the glide again with the syllable; an instrument change leaves a glide under way to finish as it started.

##### The articulations

Byte +53's bits 3–4 ([File Format §7.6](TAUD_FILE_FORMAT.md)) give the onset's **last** consonant — the nucleus, in a syllable with no vowel — a secondary articulation, and bits 5–6 give the coda its release:

| Code | Onset (bits 3–4) | Coda (bits 5–6) |
|---|---|---|
| 0 | none | released |
| 1 | **palatal** ʲ: its tract's F2, F3 ([below](#the-tract)) | **unreleased** ◌̚: its tracks ([above](#the-consonants)) |
| 2 | **dark** ˠ/ˤ: its tract's F2, F3 | **dark** ˠ/ˤ: its tract's F2, F3 |
| 3 | **glottalised** ˀ: its tracks | **glottalised** ˀ: its tracks |

A velar's bank reads a palatal consonant as met by a front vowel and a dark one as met by a back one ([above](#the-consonants)).

##### The tract

In the vowel the tract is the vowel's five formants. In a consonant it is the consonant's configuration `C` — F1…F3 and B1…B3 of its row, each multiplied by `s`, or the next configuration's where the row says 0 — blended into the configuration `N` of the sound it is heading for:

```
Fn = Nn + w × (Cn − Nn),   Bn = NBn + w × (CBn − NBn)       n = 1…3
F4, F5, B4, B5 = the vowel's
```

An onset consonant's `N` is the next consonant's own configuration blended into the vowel by that consonant's `w` at its time 0, or the vowel itself; a coda's is the vowel — or, after a nucleus, the nucleus's configuration, its `w` at 1. The nucleus, holding, is its own configuration (`w` 1) blended into the vowel. Every value is capped at 45% of the output rate.

`C2` and `C3` are not always the row's. A consonant with a **secondary articulation** ([below](#the-articulations)) — palatal or dark — has those of its tongue, at the voice's size: F2 and F3 of [File Format §7.6](TAUD_FILE_FORMAT.md) at frontness 255, openness 0, roundness 0 ([i]: 2400, 3100 Hz) for palatal, and at frontness 0, openness 212, roundness 0 (≈ 1050, 2500 Hz) for dark, each times `s`. Otherwise a **velar** has the pinch of `N` ([above](#the-consonants)).

The **cascade**, in this order: the nasal pole at FNP = 270 s Hz, BNP = 100 s; the nasal zero at FNZ = FNP + nz × (FNZrow × s − FNP) with BNZ = 100 s (FNZrow = FNP for a consonant with no zero, and in the vowel) — so at `nz = 0` the zero cancels the pole exactly; then F5, F4, F3, F2, F1. Each resonator is Klatt's, unity gain at DC:

```
C = −e^(−2π B ÷ rate),   Bc = 2 e^(−π B ÷ rate) cos(2π F ÷ rate),   A = 1 − Bc − C
resonator:      y[n] = A x[n] + Bc y[n−1] + C y[n−2]
antiresonator:  y[n] = (x[n] − Bc x[n−1] − C x[n−2]) ÷ A          (the inverse of the resonator at FNZ, BNZ)
```

The nasal zero is set so unless the syllable has **nasality** beyond its nasal consonants — a nasalised vowel, or a nasal nucleus. Then the zero opens toward where the sound a consonant meets has its own, `Zm`: the vowel's FNZv for a nasalised vowel, a nasal's FNZrow × s, and FNP for a sound with none. An onset consonant meets the first nasal among the consonants after it, or the vowel; a coda meets the vowel or the nucleus. With `Zc = FNZrow × s` for a consonant with a zero of its own:

```
FNZtarget = Zm                        a consonant with no zero of its own
          = Zc                        one with a zero, when Zm = FNP
          = Zm + w × (Zc − Zm)        one with a zero, otherwise
FNZ = FNP + nz × (FNZtarget − FNP)    in a consonant
FNZ = FNZv                            in a nasalised vowel (nz = 1)
```

The **parallel bank**, run while a consonant reads noise: five resonators at F2, F3 (the blended ones), 3300 s, 3750 s and 4900 s Hz, with bandwidths B2, B3, 250 s, 200 s, 1000 s — Klatt's F4…F6 — each scaled to **unity gain at its own frequency** (its `A` replaced by `|1 − Bc e^(−jω) − C e^(−2jω)|` at ω = 2π F ÷ rate), summed with **alternating signs** — `+` for F2, `−` F3, `+` F4, `−` F5, `+` F6 — at gains `gj = 10^((Aj − 60) ÷ 20)` (0 where Aj is 0), plus the noise itself at `gB = 10^((AB − 60) ÷ 20)`. A bank shapes the noise; it does not set its loudness. `NB` makes white noise leave it as loud as it entered, its response `G` taken whole (the signs cancel or reinforce between formants) and weighted by [equal loudness](#equal-loudness) over a sixth-octave grid:

```
fi = 50 × 2^(i ÷ 6) Hz,  i = 0, 1, … while fi ≤ 0.45 × rate        ω = 2π fi ÷ rate
Wi = E(fi) × fi × (2^(1/12) − 2^(−1/12))                           (white noise: equal power per Hz)
G(fi) = gB + Σj gj Aj ÷ (1 − Bcj e^(−jω) − Cj e^(−2jω))              (j over the gains that are not 0)
NB = sqrt( Σi Wi ÷ Σi Wi |G(fi)|² )                                  (0 when the denominator is)
```

`cos ω`, `sin ω`, `cos 2ω`, `sin 2ω` are the grid's, computed once. The consonant's own level is `L`, in its tracks. A velar's gains follow the vowel ([above](#the-consonants)). In a coda after a hissing nucleus, until the coda's own noise starts, the bank is the nucleus's — its amplitudes, its articulation — at the blended F2 and F3.

##### The noise

Each consonant that reads noise — a stop, an affricate, a fricative or an aspirate — starts its noise at its own start, from one of two places:

- **A sample**, when its slot's sample is at least 2 bytes long past its offset and its rate is not 0: a reader from `pointer + offset`, over the `length − offset` bytes after it (cut at the end of the pool), position 0. Each output sample it reads the two pool bytes about the position, linearly interpolated (`b` = `(byte − 127.5) ÷ 127.5`, the second byte wrapping to the span's first), advances the position by `slot_rate ÷ rate` and wraps it into the span.
- **The generator**, otherwise: a 32-bit xorshift whose state is `$9E3779B9` at the consonant's start — so a syllable's noise is the same every time it is said. Each output sample, all arithmetic modulo 2³²: `x ^= x << 13`, `x ^= x >>> 17`, `x ^= x << 5`; the value is `x ÷ 2³² × 2 − 1` — white, uniform on [−1, 1), at `LEVEL`.

Either then takes the slot's tilt — for tilt `t` with `c = |t| ÷ 128`, `t > 0`: `y = x − c × x[n−1]`; `t < 0`: `y = (1 − c) x + c y[n−1]`; the filter's state starts at 0 — and its gain (the decibel octet, 0 = unity). The noise is NOT pitched by the note: a consonant's hiss is the same at every pitch.

##### What reaches a formant instrument

- **The record, as it is edited.** A note sings the RECORD's vowel — bytes +3…+5 as they stand, read afresh at every control update — until it is given one of its own, so an edit is heard on a note already sounding; its nasalisation and r-colouring likewise, until it is given amounts of its own. The pitch rules are read from the record as it stands too; the source gain is not measured again.
- **`S $Afgr`** gives the note a vowel of its own: openness `f × 17`, frontness `g × 17`, roundness `r × 17`, on every voice sounding the note (layer children included); on any other instrument it does nothing. Before the voice's first control update — on the row that triggered the note — the vowel is set outright, so the note's onset already heads for it. Otherwise it glides there linearly over the note's **glide time** — the record's (2 ms a unit), or what `S $91xx` gave the note — restarted from wherever it stands by each new `S $Afgr`, the last update landing exactly on the target. A glide of 0 is a jump. The note keeps its own vowel, record edits notwithstanding, until the next trigger, which sings the record's again.
- **`S $90kx`** gives the note amounts of its own, `ν` = bit 1 and `ρ` = bit 0 (`x` = `00nr`), set as written whatever the record says, on every voice sounding the note (layer children included); on any other instrument it does nothing. Before the voice's first control update each is set outright — and when `ν` moved from 0 or to it, the syllable is built again with the note's `ν` (the onset's last consonant ending on a nasalised vowel's values or an oral one's), its vowel kept; otherwise each glides linearly from where it stands over the note's glide time, as the vowel does, restarted by each new command, the last update landing exactly. Bit 4 (`k`) **calls for the coda** (above). Bits 2, 3 and 5…7 set, the command is RESERVED and does nothing, as is every `S $9xxx` but `$90xx` and `$91xx`.
- **`S $91xx`** gives the note a glide time of its own, `xx` units of 2 ms, for `S $Afgr`'s and `S $90kx`'s glides — and every glide under way, the vowel's or an amount's, covers what is left of its way in it: from where it stands, `step = (target − now) ÷ (xx × 2)` over `xx × 2` ms, or at once with `xx` = 0.
- What `S $9xxx` gives a note is the NOTE's: the next trigger starts from the record again — amounts, glide time, no coda called for.
- **A Duplicate Check** ([§5.6](#5-6-duplicate-check)) treats formant instruments made from one pool range as one voice speaking, and ends the vowel, never a coda.
- **`Q`'s retrigger** says the syllable again from its onset, on the vowel it is singing now — its own, if it has one, staying its own — and with what `S $9xxx` gave the note: its amounts where they stand (a glide under way stops there, as the vowel's does), its glide time, a coda called for.
- **An instrument byte without a retrigger** ([§5.2](#5-2-note-events)) hands a sounding formant syllable the new record's tract: its vowel glides to the new record's over the new glide time — the note's own, if `S $91xx` gave it one — and from then on follows that record as it is edited (at once, with a glide of 0 or before the note's first update), and its two amounts glide with it to the new record's bits, which the note then follows likewise; the source gain is measured again, the pitch rules become the new record's, and a coda that has not begun becomes the new record's; consonants already under way finish as they started, and nothing restarts. A sampled note handed a formant instrument starts its tract at the vowel, its onset long past.
- A **layer** of a type-0 record may be a formant instrument and sounds like any other; an FM rack's operator may not ([§5.5.1](#5-5-1-type-4-fm-racks)), nor may a formant instrument's own source.

##### Lyric instruments

A formant instrument that an `ILyr` entry names ([File Format §9.17](TAUD_FILE_FORMAT.md#9-17-ilyr-lyric-instruments)) is a **lyric instrument**: it sings the entry's syllables, one a note, in order. Each syllable is the record with the syllable's fields in its place — its vowel, its consonants and the noise each reads, its glide, articulations and R, whether it has a vowel and whether that is nasalised — and every rule of this section applies to a note of it with that syllable in the record's place: the note sings the syllable's vowel until it is given one of its own, its onset, glide and coda are the syllable's, its pitch rules and its source the record's. An edit of the record reaches every syllable, a note already sounding included, as it reaches a note of the record.

A syllable's consonants are timed one by one. Where this section scales a consonant's times by `k`, the scale of the record's timing byte, a syllable's onset consonants, coda and glide are scaled by `k × 2^((b − 128) ÷ 64)`, `b` that slot's own timing byte; with every `b` 128 the syllable is timed as the record is.

Which syllable a note sings is **lane state**: each lane keeps a **lyric position**, the syllable its next note of a lyric instrument sings, 0 when the playhead starts.

- **An instrument byte** naming a lyric instrument — on a row with a note, with a sentinel or with neither — sets the lane's position to the first syllable.
- **Every trigger** of a lyric instrument on the lane ([§5.2](#5-2-note-events)), the note-delayed and the note-0-with-a-pitch-effect ones included, sings the syllable at the position and moves the position on by one, back to the first after the last. A position past the end of the lyrics — they were shortened — is the first syllable.
- **Tone portamento** (`G`, `L` with a note) does not trigger, so it neither sings a syllable nor moves the position: a melisma is written as one syllable gliding. **`Q`'s retrigger** says the syllable the note is singing again, its position unmoved.
- A **`G` or `L` note on a lane with nothing sounding** — a play started after the note it glides, or a note that has ended — triggers ([§5.2](#5-2-note-events)), but as the glide it is written as: when the lane's last formant note sang one of this instrument's syllables, it sings that syllable again, its position unmoved, so a melisma moves the lyrics on by the same count whether the note it glides is still sounding or not. With an instrument byte it sets the position to the first syllable as well, and sings the first syllable when the lane's last note sang none of this instrument's, as the instrument byte on a glide hands a sounding note. Otherwise it is an ordinary trigger.
- **An instrument byte without a retrigger** hands a note already singing one of this instrument's syllables that syllable, as an instrument change hands a note its record ([above](#what-reaches-a-formant-instrument)); any other note is handed the first syllable. The position is reset either way, so the lane's next note sings the first syllable.
- A **layer** that is a lyric instrument sings its record's own syllable, as a reader that ignores `ILyr` would: the position belongs to the lane's own notes.
- A play that starts mid-song finds every lane at the position a play from the start would have reached ([§15.1](#15-1-the-chase)), the position being row-event state like any other.

A **jammed** note — a host's audition outside the song — sings the lyrics on as well, a syllable a key; the jam bank's voices take turns, so the position is the playhead's, kept for one instrument at a time and started over when another lyric instrument is jammed.

#### 5.5.4 Type 9 — PSG instruments

A **type-9** Metainstrument is a **PSG instrument** ([File Format §7.9](TAUD_FILE_FORMAT.md)): an ordinary instrument whose sample is two oscillators, A and B. It is the second of the kinds of types 8…13, and so a source every kind of types 0…7 takes: a layer, an FM operator ([§5.5.1](#an-opl-operator)), and a formant instrument's glottal source ([§5.5.3](#sung-from-an-opl-instrument)). Everything the engine does to an ordinary instrument it does to this one, the gain chain included and the note volume with it, with three differences: where the sample would be read the pair is run; a retrigger can hand the pair over instead of ghosting it; and there is no attack ramp. A PSG instrument resolves no Ixmp patch.

**The clock.** A PSG voice runs on its playhead's **OPL chip clock** ([§5.5.2](#5-5-2-type-8-opl-instruments)): it computes the pair's value `c[k]` at every chip sample `k` up to the frame's, reads back `(c[k−1] + (c[k] − c[k−1]) × frac) ÷ 4096`, anchors a fresh pair at its first rendered frame, and freezes rather than catches up across a gap of more than eight chip samples, exactly as an OPL voice does. A full-level oscillator is therefore one full-scale sample, level with an OPL operator. Nothing is band-limited: the pair's edges alias as a chip's do.

**Pitch and key scaling.** With `hz` the channel frequency of §5.5.2 (the record's C2SPD, 8363 when 0), each oscillator's 32-bit phase advances by

```
inc = clamp(round(hz × MULT_X2[mult] × 2^32 ÷ (2 × 49716.0486111…)), 0, 2^32 − 1)
```

per chip sample, and its key scaling is §5.5.2's for a melodic channel at `hz` — the block and F-number with the ordinary ceiling, NTS clear — giving `ksr_off` and `ksl_att`. Both are recomputed whenever the playback rate or the patch changes.

**An oscillator.** At chip sample `k`, oscillator `n` first advances its envelope by §5.5.2's generator, unchanged (AR, DR, SL, RR, the sustain bit as EGT, `ksr_off`). Then, with `lk = k − origin`:

```
inc   = phase_inc;  if VV ≠ 0 and vibrato(lk, VV) ≠ 1: inc = round(inc × vibrato(lk, VV))
steps = ⌊(phase + inc) ÷ 2^28⌋ − ⌊phase ÷ 2^28⌋;   noise_pos += steps
phase = (phase + inc) mod 2^32
if the envelope is OFF: gain = 0
else: att  = (env + ksl_att) × 8 + level × 32 + (TT ≠ 0 ? tremolo(lk, TT) : 0)
      gain = EXPAND(att)                                       0…4084
w = the waveform playing (below)
v = WAVE[w](phase + pm);  if invert: v = 1 − v                 volts, 0…1
```

`tremolo` and `vibrato` are §5.5.2's LFOs with depth 1 the shallow and 2 the deep, read at `lk` rather than `k`. `level` is the oscillator's level as it stands, the record's or one `S $Axxx` wrote (below). `pm` is an FM rack's modulation, 0 otherwise. EXPAND is §5.5.2's. `WAVE[w](p)`, for 32-bit `p`, is in volts, 0…1: an oscillator is a 0-to-1-volt generator, and the pair maps its volts onto the lane (below).

| `w` | Value |
|---|---|
| 0 | 1 |
| 1…7 | `p >> 29 < 8 − w` ? 1 : 0 |
| 8 | 1 − p ÷ 2^32 |
| 9 | with `x = p ÷ 2^32`: `x < ½` ? 2x : 2 − 2x |
| 10, 11, 12 | 1 or 0, the noise's bit at `noise_pos` (below) |
| 13 | (15 − (p >> 28)) ÷ 15 |
| 14 | with `s = p >> 27`: (`s < 16` ? s : 31 − s) ÷ 15 |
| 15 | 0 |

The three noises repeat on exactly 32767, 2047 and 127 steps. Their sequences are the implementation's own, as the format allows; this one reads the output bit of Fibonacci shift registers of 15 bits (taps 0 and 1), 11 bits (taps 0 and 2) and 7 bits (taps 0 and 1), seeded with 1, the bit itself the value. `noise_pos` wraps at 32767 × 2047 × 127, which every cycle divides.

**The pair.** `c[k]` runs both oscillators every chip sample, muted or not; it mixes what is not muted **in volts**, maps the volts onto the lane's whole range — 0 V to −1, 1 V to +1 — and only then applies the gains:

```
(a, ga) = oscillator A's volts and gain,  (b, gb) = oscillator B's
A muted and B muted:  c = 0
A muted:              c = (2b − 1) × gb
B muted:              c = (2a − 1) × ga
additive:             c = (2a − 1) × ga + (2b − 1) × gb
multiplicative:       c = (2ab − 1) × ga × gb ÷ 4084
```

so that a mute is a no-op on the other oscillator in either model, as the format requires, and a mute lifted mid-note finds the oscillator where it would have been. Because the gain acts after the mapping, an oscillator its envelope has silenced — released, not yet attacked, or at the bottom of its level — sits at 0 on the lane, and a note starts and ends there without a step. A full-level oscillator swings the whole ±1: DC holds +1 and `$F` (0 V) holds −1. The product is taken in volts, so 0 V on either side maps to −1 whatever the other is doing, and DC (1 V) passes the other through; the two gains multiply, scaled by full scale (4084). An additive pair at full level reaches ±2, as an OPL additive pair does.

**The note volume** is the gain chain's, applied to the finished pair as to a sample ([§10.2](#10-2-the-gain-chain)). This is where a PSG voice differs from an OPL one, and on purpose: taken into each oscillator, the note volume would be squared by the multiplying mix.

**The auto-advance** counts in **quarter ticks**. A quarter tick is a quarter of the playhead's tick: quarter `q` of a tick begins at the first frame whose position in the tick, `samples_into_tick × 4 ÷ samples_per_tick`, has reached `q`. Quarter 0 is the boundary the tick starts at; quarters 1…3 are run by the mixer at their own frames — it ends a span of frames at a quarter's frame as it ends one at a tick's — and by a chase straight after each tick it walks, so a chased song arrives where a played one does. Spans are cut at quarters only while some voice of the playhead sounds a pair.

At each quarter, every active voice sounding a pair — a lane's, a ghost's, an FM operator's — counts one per oscillator whose record waveform `w` is a pulse, 1…7, and whose auto-advance `N` (the record's, or one `S $Axxx` wrote) is not 0; on reaching `N` the count resets and the oscillator's position in its pattern steps by one, mod the pattern's length. The waveform playing is

```
PATTERN = (1,2,3,4,5,6,7,6,5,4,3,2), (1,3,5,7,5,3), (1,4,7,4), (1,4)      by byte +6
w'      = ((w − 1 + PATTERN[p][position mod length] − 1) mod 7) + 1    for a record waveform w of 1…7
```

and the record's own otherwise: the walk counts among the seven pulses, wrapping from 7 to 1, since DC is no pulse width. `N = 0`, or a record waveform that is DC or past 7, holds the count at 0. A pattern changed mid-note is read at the position the oscillator has reached, mod its own length.

**The note.** A trigger keys the pair on: both envelopes to ATTACK. A fresh pair starts with both at `env = 511` and anchors at its first rendered frame; a voice whose New Note Action is note cut and whose next note is a PSG instrument hands the pair over instead, envelopes where they stand and no ghost, exactly as an OPL channel is handed over ([§5.5.2](#5-5-2-type-8-opl-instruments)). Any other New Note Action ghosts the pair, internal status and all. `Q`'s retrigger keys it on with the envelopes carried; a key-off puts both in RELEASE; an instrument byte on a tone-portamento row re-attacks both without touching anything else.

**Internal status** is an oscillator's `phase`, `noise_pos`, auto-advance position and quarter count. The lane's voice keeps them from note to note, from one PSG instrument to another included, unless the oscillator's `X` flag is set (a note of any other kind drops the pair, and the next PSG note starts one afresh): then every key-on — a trigger, a handed-over retrigger, `Q` — sets the four to 0. A voice that has never sounded a pair starts with all four at 0.

**The LFO origin** is set at every key-on by the oscillator's `X` flag, and is never carried from an earlier note. With `X`, it is the chip sample of the pair's next rendered frame. Without `X`, it is 0, so the LFOs run on the chip clock itself and every such oscillator on the playhead moves together, as on a chip — a lane that changes from an `X` instrument to one without it rejoins the chip clock at that key-on. Either way `lk` is never negative: the chip clock restarts at a play or seek ([§15](#15-transport-reset)), and an origin kept from before it would stand above every `k` the voice then renders.

**`S $Axxx`** on a voice sounding a pair — on its own, or as a layer, but not as an FM operator, whose rack takes the command for itself ([§5.5.1](#5-5-1-type-4-fm-racks)) — writes a register of that pair's **instrument** ([Note Effects](TAUD_NOTE_EFFECTS.md)): an overlay over the record that every voice of the instrument reads at once, leaves the record untouched, and lasts across notes until the per-instrument runtime state is cleared ([§15](#15-transport-reset)) — invert loop's mask's lifetime ([§8.4](#8-4-invert-loop-and-funk-repeat)). An edit to the record leaves the overlay standing.

**The end of the note.** After each frame the voice deactivates once neither oscillator can sound again, by §5.5.2's rule for an operator; whether one is muted does not enter into it. A held DC sounds for ever, as a held sample loop does.

An OPL voice's last word applies here too: a PSG voice runs **no attack ramp** ([§8.7](#8-7-the-attack-ramp)).

### 5.6 Duplicate Check

Duplicate Check (DCT/DCA) fires on every fresh foreground trigger, **before** the NNA spawn. It does not fire on tone portamento, on key-off, on note cut, or on an empty cell. A trigger with no instrument byte plays the lane's current instrument and is checked as that instrument, but only the **lane** type can match it: types 1…3 match only a trigger that carries an instrument byte. (ImpulseTracker checks such a note against types 1…3 as well, and its note cut then leaves the incoming note at volume 0; Taud follows neither.)

The values consulted belong to the **existing** voice's instrument, not the incoming note's, so two instruments sharing a lane can behave asymmetrically. Targets are the lane's foreground voice and every background voice that lane spawned; each is tested independently against the incoming (instrument, note) pair.

**The pair is what the trigger will SOUND, not what the pattern wrote.** For an ordinary instrument those are the same thing. For an FM rack ([§5.5.1](#5-5-1-type-4-fm-racks)) the foreground voice takes operator 0's instrument at the note operator 0 sounds — the trigger at its ratio, or its own pitch when it is fixed-frequency — and that is the pair to test: a voice is never playing the rack's own slot, because a metainstrument is not a sample, so asking about the slot answers "no" for every type and no Duplicate Check on a rack ever fires. The rack's operand voices are **not** targets — the rack is tested through its principal, and cutting a modulator out from under a ringing patch changes what the patch sounds like rather than stopping it. A Layered metainstrument is left alone here: it is one voice per layer rather than one voice, so no single pair stands for it.

| Type | Matches when |
|---|---|
| 0 — off | Never |
| 1 — note | Same note word **and** same instrument |
| 2 — sample | Same instrument **and** same canonical sample, matched by pointer and length |
| 3 — instrument | Same instrument |
| 4 — lane | Always: any note arriving on the lane, whatever instrument plays it |

Types 5…15 never match. Type 4 is Taud's own: it lets an instrument's notes give way to *whatever* the lane plays next — a note of another instrument included, which types 1…3 never match.

| Action | Effect on a matching voice |
|---|---|
| 0 — note cut | Ramp the voice out over the cut ramp ([§8.7](#8-7-the-attack-ramp)) — the foreground voice through a ghost, since the incoming note reuses it — so the pair crossfades as a New Note Action's cut does |
| 1 — key-off | Set key-off (releasing sustain, applying key lift, and starting the fadeout if one is configured) |
| 2 — note fade | Begin fading immediately, with no sustain release, so sample and envelope loops continue |

Actions 3…15 do nothing: a voice matched under one is left as it was.

**Formant instruments** ([§5.5.3](#5-5-3-type-1-formant-instruments)) are checked as ONE VOICE SPEAKING — the syllables of a word, each its own instrument, on one lane:

- For type 2 a voice sounding a formant instrument matches an incoming formant instrument made from the **same pool range** (block bytes +11…+16 equal), whichever instruments the two are: the range is what a formant instrument is made from, as a sample is what an ordinary one plays.
- What the check ends is the **vowel** — or, in a syllable with no vowel, the nucleus. A formant voice already speaking its coda, or already ramping out, is never a target — the coda ends the note itself.
- Type 4 with action 1 keys off every syllable on the lane still in its vowel (or onset, or nucleus), so each speaks its coda as the lane moves on, whatever the next note is. A syllable with no coda goes on singing its vowel — or holding its nucleus — through its release ([§5.5.3](#5-5-3-type-1-formant-instruments)): its fadeout or its volume envelope is what ends it.
- Action 0 does not zero a formant voice: it ramps it out over the attack ramp ([§8.7](#8-7-the-attack-ramp)) — the foreground voice through a ghost, as Note Cut's New Note Action does ([§5.7](#5-7-new-note-actions)) — so the next syllable crossfades in rather than splicing on.

### 5.7 New Note Actions

When a fresh note arrives on a lane whose voice is still sounding, the old voice is copied into the background pool and the copy is treated per the New Note Action — the instrument's own, unless a per-note override (`S $73`…`S $76`) is in force.

On a metainstrument the override reaches **the whole note**: the foreground voice's ghost and, in place of each layer child's own instrument NNA, every child released with it ([§5.5](#5-5-metainstruments)). Past-note actions are the pair that stops at the lane's edge, and for a reason that is theirs alone — a live meta's layer children *are* background voices, so `S $70`…`$72` on that lane would cull the layers making up the sounding note. An override arms nothing but the next displacement, and carries no such hazard.

| NNA | Behaviour |
|---|---|
| 0 — Key-off | The ghost gets key-off, releasing sustain into its release stage |
| 1 — Note Cut | The voice stops. The ghost exists only long enough to ramp out ([§8.7](#8-7-the-attack-ramp)) — the incoming note is fading in over the same span, so the pair is a crossfade rather than a splice |
| 2 — Continue | The ghost keeps playing unchanged |
| 3 — Note Fade | The ghost begins its fadeout immediately |
| 4 — Key Lift | Key-off, and the release starts **now**: the volume envelope playhead jumps straight to the sustain-end node rather than walking the remaining pre-sustain nodes ([File Format §byte 186](TAUD_FILE_FORMAT.md)) |

**There are five actions, not four and a modifier.** Key lift is Taud's own beside ImpulseTracker's four, and an instrument choosing it is choosing *against* cutting, continuing and fading — it cannot cut and lift. The field is one three-bit number whose high bit happens to sit at bit 5 of the record byte; reading that bit separately produces actions the format does not define. The instrument's key-lift answer is consulted wherever a key-off is delivered — the pattern's key-off word, this ghost's release, a Duplicate Check note-off, past-key-off — and it is the same question in all four places: *is this instrument's New Note Action 4?*

The ghost copy **MUST** carry the full playback state: both active views, both filter topologies' coefficients *and* delay lines, all four envelope playheads, the fadeout multiplier, the swing and pitch-pan biases, the auto-vibrato phase, the spatial position and the stereo channel's own DSP history. A partial copy produces a click or a wrong-sounding tail at every NNA event; copying the filter but not its history is the classic instance. On a voice sounding an FM rack the state to copy is the **rack**, operands and feedback taps included, and the action read is operator 0's — [§5.5.1](#5-5-1-type-4-fm-racks) has that case in full.

**A retrigger can follow the New Note Action too.** `Q` ordinarily restarts the sounding note in place, which cuts what it was playing — ImpulseTracker's retrigger. An instrument that sets **bit 6 of byte 186** ([File Format §byte 186](TAUD_FILE_FORMAT.md)) asks instead that each retrigger treat the outgoing sound as a fresh note would: it is copied into the background pool and given the New Note Action — the instrument's, or the lane's `S $73`…`S $76` override — exactly as in the table above, and the voice then restarts as a fresh trigger does, with the attack ramp ([§8.7](#8-7-the-attack-ramp)) and, on an OPL channel or a PSG pair the ghost has taken, envelopes keyed on from silence. A note-cut action with the bit set therefore crossfades where the plain retrigger splices; an OPL or PSG voice whose action is note cut hands its channel over exactly as the plain retrigger does, so the bit changes nothing there. On a metainstrument every voice asks **its own instrument's** bit, as each layer child asks its own New Note Action on release ([§5.5](#5-5-metainstruments)); an FM rack's operands go with their carrier and are never asked. The volume modifier, the counter and the interval are unchanged.

Past-note actions (`S $70`…`S $72`) act on *all* background voices a lane spawned: cut ramps them out over the cut ramp ([§8.7](#8-7-the-attack-ramp)), off releases them with key lift, fade starts their fadeout. An FM operand is not cut by itself: it ends with the carrier that reads it.

### 5.8 Volume and panning columns

The columns are applied after the note event and before the effect column ([File Format §5.1](TAUD_FILE_FORMAT.md#volume-and-panning-columns)).

- **Volume SET** writes the note volume (and rebases the row volume onto it).
- **Volume slide up/down** arms a per-tick slide for ticks after the first, by the value in the note volume's own units.
- **Volume fine** applies a one-shot delta at tick 0 — bit 7 of the value is the direction, bits 0…6 the magnitude. A value of 0 is the canonical no-op.
- **Pan SET** writes the **note** pan: the column's direction (azimuth, elevation), taken as an offset from the lane's. It replaces whatever the instrument seeded, so it is how a composer pans one note of a zone-panned instrument by hand. An `S $80xx` on the same row addresses the other axis and both apply; a `Z` slide on the same row makes the SET that slide's target instead.
- **Pan slides** rotate the note's azimuth by the low byte per tick after the first, and in a surround song they **wrap** where the stereo model clamps. They keep their own per-tick accumulator, separate from effect `P`'s, so a `P` and a column slide on one row move the two axes independently.
- **Pan fine** applies a one-shot rotation at tick 0 — azimuth bit 8 is the direction, the low byte the magnitude.

Both columns write the per-note axis of their quantity and neither can reach the per-lane one (TAUD_NOTE_EFFECTS.md §3, §3a); `M` / `N` and `S $80xx` / `P` / `X` / `4` / `Z` are the commands that can.

**The legacy format.** A legacy-format cell's columns are six bits ([File Format §5.2](TAUD_FILE_FORMAT.md#5-2-legacy-format-the-8-byte-cell)): a fine slide's direction is bit 5 and its magnitude bits 0…4, and a pan SET is scaled from six bits to eight as `(v << 2) | (v >> 4)`, taken as an offset from centre, and keeps its front-arc meaning in every surround model — six bits cannot express a full turn, and `S $8xxx` and `X` are the commands that can.

### 5.9 Pattern Ditto

Effect `7` arms a row-time repeat region on its lane: `7 $LLRR` repeats the preceding `LL` rows `RR` times, starting from the arming row. Within the region, each row is composed from the *source* row it echoes, overlaid by whatever the destination cell actually carries — a non-zero note, a non-zero instrument, a volume or pan column that is not the FINE-0 no-op, and, slot by slot, an effect whose opcode or argument is not zero all override the echo (`0 $xxxx` is a command that does nothing, so its slot plays nothing there). An echoed `7` in the source is not re-armed. The `7` may stand in either effect slot (the first one's counts where both hold one), and the other slot of its row is an ordinary one. A source cell with a `:` lends both its effects or, to a row with an effect of its own, neither.

Because the region is derived at play time from the arming row, an engine that supports starting playback mid-pattern **MUST** reconstruct the arm state by replaying the raw rows from row 0 up to the start row; otherwise ghost rows are silent when seeking into a region.

### 5.10 Release triggers

An instrument may name a **release instrument** in the `IRel` section ([File Format §9.22](TAUD_FILE_FORMAT.md#9-22-irel-release-triggers)): an instrument sounded as its note is let go — a piano's damper, a string's fret noise, the breath after a brass note. An entry whose guard does not match the two names is no entry, as for any guarded section.

**Arming.** A note struck on a lane is **armed** when the instrument the lane plays — the instrument byte, or the lane's latched instrument; a metainstrument's own slot, never a layer's or an operator's — has a release. The voice the note was struck on carries the arming: the release instrument, its flags and decay, the note's pitch and its **struck** volume (the note volume as the trigger set it, before any slide). Only a lane's note is armed: a release instrument's own voices never are, and so a release has no release of its own. An audition (a jam voice) is a lane's note for this purpose.

**Firing.** An armed note **fires once**, at the first event that lets it go, and is disarmed by it:

| Event | Fires |
|---|---|
| A key-off — the key-off word, `K`, a delayed key-off, a one-shot sample's key-off that it plays through | Yes |
| A note fade — the fade word, a delayed fade | Yes |
| A note cut — `^^^`, `S $Cx`, a delayed cut | Yes |
| A new note on the lane (the old note is let go whatever its New Note Action: key-off, cut, fade, key lift) | Yes |
| A `G` or `L` with a note and **no instrument** on a lane whose own voice is quiet while a release follows it (below) | No: it is the let-go note's portamento, which bends the release and triggers nothing |
| A `G` or `L` with a note and **an instrument** on a quiet lane | It is a new note: the instrument from its start, armed afresh; an earlier release rings on and stops following |
| A new note on the lane under a New Note Action of **continue** | Only with the KEY flag; otherwise the arming goes with the note into the background pool |
| A `Q` retrigger that hands the note to the background ([§5.7](#5-7-new-note-actions)) | As a new note: by the New Note Action; the restarted note is armed afresh, its held time from zero |
| A Duplicate Check action ([§5.6](#5-6-duplicate-check)) on the note | Yes |
| A past-note action (`S $70`, `S $71`, `S $72`) on a background note still armed | Yes |
| An audition's key lifted | Yes |
| A stop, a seek, a play-from-row or full reset ([§15](#15-transport-reset)), an audition stopped rather than lifted, the polyphony limit taking the voice | No: the note is disarmed |

The second group is what the KEY flag is for: Taud's sustain pedal is a New Note Action of continue, so without KEY a pedalled note keeps its release until the pedal's lift releases it in the background; with KEY the release sounds as the key goes, the note ringing on. The event that fires the release is applied **after** it: the release is judged on the note as it stood.

**LIVE.** With the LIVE flag a note already **silent** when it is let go has no release: its voice has ended, is ramping out, was cut by `S $Cx`, or has keyed off or faded with its fadeout at zero. Without it, the release sounds even after a note that died away long before.

**The held time** is the note's time from its trigger to its release, counted in whole ticks at each tick's own length ([§2](#2-time-base)) — whether or not the note still sounds — so it follows the song's tempo, a tempo scale included, and does not advance while playback is paused or stopped (no tick runs). An armed note handed to the background keeps counting.

**The release sounds** as new voices in the background pool, ghosts from their first sample, attributed to the note's lane:

- **Pitch**: the note's pitch as it stands when let go — the struck pitch plus whatever its slides and portamento moved it by — clamped to `$0020`…`$FFFF` in note words.
- **Volume**: the struck note volume. The release instrument's own keyboard map ([§5.4](#5-4-patch-resolution)) resolves against that pitch and volume, so a release can be split by key and by velocity as any instrument is.
- **Gain**: held *t* seconds with decay *d* (sixteenths of a decibel a second), the release starts `t × d ÷ 16` dB below its own level — a factor `10^(−t·d/320)` on the voice's attenuation gain, by the engine's own `pow` ([§13](#13-determinism)).
- **Panning**: the lane's, with the note's own pan offset; a release instrument's zone pan seeds it as a trigger's does.
- **Kinds**: a plain instrument is one voice; a Layered metainstrument one voice per layer its zones pick (strict layering applied), each at its layer's pitch, mix gain and pan as a trigger would place it; an FM rack ([§5.5.1](#5-5-1-type-4-fm-racks)) a rack, its operators with it. Other metainstrument types sound nothing.

**Following the lane.** A release fired from the note the lane is still playing — not one fired from a note already handed to the background — **follows the lane's pitch commands** until the lane strikes a new note: the bend a player gives the string after the key is let go reaches what is still ringing. On each row the lane's `E` and `F` (coarse and fine, with the argument the lane resolved from its memory) apply to every following voice as they apply to the lane's own; a `G` or `L` with a note aims each following voice at that note plus the voice's own place against the struck note (a layer's detune; a fixed-pitch layer does not follow), at the lane's portamento speed, and `Z $D000` pauses them with the lane. The motion runs in the tick pass as the lane's does ([§6](#6-the-tick-pass), steps 2 and 3, and a fine slide's step glided across the row), before the background pass, so an FM release's operators hear their rack's pitch in the same tick. A note struck on the lane ends the following of every earlier release on the lane; they ring on where they are.

The let-go note **sounds on through its release**: while a release follows the lane, a `G` or `L` with a note and no instrument byte is a portamento of that note even when the lane's own voice has gone quiet — it sets the following voices' targets and triggers nothing, where on a lane with nothing following it would start the lane again at the note. With an instrument byte the row strikes a note, as any note with an instrument does. A glide that starts a quiet lane again with no instrument byte (a lyric syllable's, [§5.5.3](#lyric-instruments)) where nothing follows strikes nothing either: it is neither fired nor armed. Nothing else the row says — volume, panning, vibrato, arpeggio — reaches a release.

Being background voices of the lane, release voices follow the lane's mute and fader, are reached by its past-note actions and its Duplicate Check, and mix through the release instrument's own chain ([§12.4](#12-4-instrument-mixing-chains)). They count against the polyphony limit as notes do, an FM rack once; a release started while the engine walks its voices defers the cap to the next tick, so one tick may briefly exceed the limit.

### 5.11 Lane controllers

A lane has five **controllers**, set by the commands `!`, `@`, `#`, `$` and `%` ([Note Effects](TAUD_NOTE_EFFECTS.md)) and numbered here as the file numbers them:

| Number | Controller |
|---|---|
| 0 | Modulation (CC 1) |
| 1 | Breath (CC 2) |
| 2 | Aftertouch |
| 3 | Foot pedal (CC 4) |
| 4 | Sustain pedal (CC 64) |
| 5 | Not a lane's: a let-go note's **release velocity**, from `^` |

Each of the five holds 0…127, or is **not set**, as every one is at the song's start. They are lane state as the lane volume is: rows, notes and instruments leave them alone, a play-from-row reset clears them, and a chase arrives with what the walk set ([§15](#15-transport-reset)).

**The row.** A row's controller commands run in the row pass **before its note**, after the per-row reset ([§5.1](#5-1-per-row-reset)). Slot 1's values are taken, then slot 2's over them; a byte above `$7F` takes nothing. All of the row's values stand before any of them acts. Then, if any controller changed:

1. The sustain pedal having come **up** (to less than 64), every key-off it holds is applied: the lane's own voice first, then the background voices of the lane in their order.
2. Every sampled voice of the lane recomputes its routes (below) and its filter.
3. Each changed controller, in the order of the table, strikes the layers with a trigger it has moved into.

**Who answers.** The sampled voices of the lane: its own, its layers', its ghosts', and its releases' — a layered instrument's layers each by their own instrument's entry. A voice of an OPL, PSG or formant instrument, an FM rack and its operators answer nothing, the pedal included.

**The sustain pedal** is down at 64 and above. A key-off that reaches a sampled voice while it is down is **held**: the voice goes on as it was, its key-off pending. That covers every key-off — the key-off word, a delayed one, a New Note Action's, a Duplicate Check's, a past-note action's, a lifted audition key's. A note cut and a note fade are not held. A held note's release trigger with the KEY flag fires as the key goes ([§5.10](#5-10-release-triggers)); without the flag, when the pedal lets the note go. A note handed to the background carries its held key-off with it, and a layer is released with the voice it belongs to.

**`^` and the key-off.** `^ $ddrr` sets, for its row alone, a delay for the row's key-off word and a release velocity *rr*. The key-off is then applied at the boundary that starts tick *dd*, as a delayed note is, and dropped when the row has no such tick; under a note delay the cell has had its wait, and the key-off comes on the delay's tick. A key-off applied on the lane while a release velocity stands takes it: the note's release instrument is struck at volume `round(rr × VOL_MAX ÷ 127)` in place of the note's own.

**What an instrument makes of the rest** is its `IMod` entry ([File Format §9.25](TAUD_FILE_FORMAT.md#9-25-imod-lane-controllers)): **conditions** and **routes**, each over a range of pitches and of volumes. An item is **in scope** for a voice whose **struck** pitch and volume ([§5.4](#5-4-patch-resolution)'s axis, 0…255) lie in its ranges, the pitch's high end running through the whole of its last unit. A controller that is not set reads as the item's own **rest** value.

**Conditions** are asked of an instrument struck **as a layer** of a Layered metainstrument, or **as a release instrument** or a layer of one; an instrument struck by itself always sounds. It sounds with the note only if, for every condition in scope, the controller's value lies in the condition's range, both ends included; a condition on the release velocity reads its rest value where a note is struck. A layer that does not sound is as if the record had not named it: the first that does is the note's layer 0 ([§5.5](#5-5-metainstruments)), and a note none of whose layers sounds plays nothing.

**Triggers.** A condition marked as a trigger makes its instrument one that **never sounds with a note**. When a controller of a lane moves from outside the trigger's range to inside it — the rest value standing for *not set* — and every other condition of the instrument holds, whatever its scope, each layer of the lane's current instrument that names it is struck once, in the background pool, as a voice of the lane: at the trigger's own pitch, or the lane's note where it names none, and at volume `round(value × VOL_MAX ÷ 127)`. The lane's current instrument is the last one a note was struck on, whether or not it still sounds.

**Routes.** At its trigger, on every tick, and on a row that moves a controller, a voice sums its instrument's routes in scope. With *x* the controller's value, *r* the route's rest value and *a* its amount, a route adds

```
a × (curve(x) − curve(r))
```

to its destination, so an instrument at rest sounds exactly as it does without the entry. The curve is the SoundFont's (SoundFont 2.04 §8.2.4), with *u* = *x* ÷ 127, or 1 − *x* ÷ 127 where the direction is reversed:

| Type | Curve, 0…1 |
|---|---|
| 0 linear | *u* |
| 1 concave | min(1, −(40 ÷ 96) × log₁₀(1 − *u*)); 1 at *u* = 1 |
| 2 convex | max(0, 1 + (40 ÷ 96) × log₁₀(*u*)); 0 at *u* = 0 |
| 3 switch | 0 below *u* = 0.5, else 1 |

A **bipolar** curve runs −1…1: with *s* = 2*u* − 1 it is the curve above of the magnitude of *s*, with the sign of *s*; the bipolar switch is −1 below *s* = 0, else 1.

| Destination | Unit | Effect on the voice |
|---|---|---|
| 1 pitch | cents | Added to the final pitch, beside the auto-vibrato and the pitch envelope |
| 2 vibrato | cents of depth | Added to the auto-vibrato at the instrument's own speed and phase, past its sweep ([§6.1](#6-1-auto-vibrato)); an instrument with no auto-vibrato turns at the route's own rate, in its own waveform |
| 3 volume | centibels | A gain of 10^(sum ÷ 200) |
| 4 pan | thousandths of the whole width, right positive | sum × 255 ÷ 1000 added to the pan ([§10.3](#10-3-panning)) |
| 5 cutoff | cents | Added to the SoundFont filter's cutoff, or ÷ 25 to ImpulseTracker's 0…254. A filter that is off is lowered from the top (13500 cents, or 254), and never raised |
| 6 resonance | centibels | Added to the SoundFont filter's, or × 16 ÷ 15 to ImpulseTracker's |
| 7 gain | thousandths of the level | A factor of max(0, 1 + sum ÷ 1000), times the volume's |

The two gains multiply the target `current_mix_volume` ramps to ([§10.2](#10-2-the-gain-chain)), so a moving controller does not click. A runtime filter override (`5`, `6`) replaces the instrument's cutoff or resonance ([§9.3](#9-3-runtime-overrides)), and the routes are added to it.

### 5.12 Articulations

The commands `a`…`z` ([Note Effects](TAUD_NOTE_EFFECTS.md#a-xxxx-z-xxxx-play-the-note-through-articulation-a-z)) play a note through an **articulation** of the project's ([File Format §9.26](TAUD_FILE_FORMAT.md#9-26-pefc-articulations)). An articulation may do two things: **move** the note, by what its argument's digits control, and **play** it, as a chord, as steps, or both.

**Whose it is.** A command belongs to the note it stands beside, and to that note only. A new note on the lane ends every command in force; one the row itself gives begins with the new note. A command on a row without a note (or beside a `G` that glides) is given to the sounding note: the same letter replaces its argument, another letter joins it, up to four. A letter with a chord or steps, given to a note that is not being played by it, takes the note over as its key at the note's present pitch and volume. A pattern delay's repetition gives nothing again.

**The key.** A note an articulation plays does not sound itself. The lane's voice becomes a silent **key**, with the note's pitch, volume and pan, on which the lane's effects act as on any note. Each note the articulation strikes is a voice (a voice a layer, or a rack) in the background pool, bound to the key as a metainstrument's layer is to its lane ([§5.5](#5-5-metainstruments)): every tick it takes the key's pitch plus its own distance from it, the key's volume times its own part of it, and the key's pan plus its own offset, vibrato, tremolo, slides and columns included. It is armed with its instrument's release ([§5.10](#5-10-release-triggers)) as a lane's note is. A cut of the key cuts them, a fade fades them, `Q` strikes the sounding ones again, and the next note on the lane, whatever plays it, hands them to the pool under the New Note Action of their own instrument. The key is let go when the lane's note is; it stays until the last of its notes has ended.

**The chord.** The key's chord is the one given for that very key, else for its degree of the articulation's scale, else for every key. Its notes are taken low to high; note *n* past the last is the same notes a period on. A note counted in degrees is counted on the scale from the key's nearest degree, the key's own detune staying with it, and with *keep to the tuning* each note is put on the scale's nearest degree. With no steps, the chord is struck at once and held as long as the key, each note the **strum** later than the one below it. Without a chord, the chord is the key alone.

**The table.** The steps are a table with one row a step and the columns *note*, *octave*, *degrees*, *cents*, *volume*, *pan*, *gate*, *late*, *chance* and *throw*. Every cell is **written by the knobs**, then **moved by the dice**, and a cell that is **typed** in the file replaces the result: no knob and no throw moves a typed cell. A note typed in is at octave 0 unless its octave is typed too, and has a chance of 100 unless its chance is.

Two clocks deal out the rows:

- **Even steps**: the rows follow one another, each as long as the last. Row *i* plays the *i*th note of the **order**, over the given octaves. Every second step, counted on from the key and not from the phrase's beginning, is late by the **swing**. A length of 0 is as many rows as the order has, or as are typed if that is more.
- **A polyrhythm**: up to six **layers** share one cycle, each dividing it into equal beats of its own, of which a number are struck: beat *i* of *b*, turned by *t*, when ((*i* − *t*) × *hits*) mod *b* is below *hits*, unless the beat is marked one way or the other. A layer plays a note of the chord, all of them, the next of the order (counted over all the layers that do, in time), or an order of its own. **Drift** makes a layer's cycle longer than the others', by that part of a beat.

A row begins at *beat* + *length* × *late* ÷ 100, never before the key, and its notes sound for *gate* per cent of its length. Several rows may be on their way at once, and what comes next is what comes next in time. Each layer is one **line**: its next row ends its last note, by the New Note Action. At its gate a note is given a key-off, or, where a key-off would change nothing (a sampled voice with neither a volume envelope nor a fadeout), a cut.

- A **rest**, and a row thrown out by its chance, ends the line's note.
- A **hold** strikes nothing. It keeps the line's note sounding past its gate, to the gate of the last hold in the run, and writes the row's volume and pan onto it. Where the knobs shape neither, a hold leaves them alone.
- The order **held** strikes all of the chord on the key's first row and holds on every other, for as long as the key lasts.

**Time.** The engine **MUST** keep an articulation's place as a **phase**, in whole cycles from the key: it advances every tick by the reciprocal of the cycle's length in ticks at that moment, so that a change of tempo, speed or argument moves no row that has been. Between two ticks it is read at every frame, and a row is struck at the first frame at or after its phase: 5 against 4 does not fall on ticks. An articulation set to **whole ticks** strikes instead at the tick each row is nearest, the later of two that are equally near, and no note of it ends on the tick it is struck. Lengths are counted in rows (of the ticks the present row has), ticks or milliseconds. A cycle is never shorter than a quarter of a tick a row.

**The dice.** Every throw is a function of its place, so that a phrase can be heard again, listed by an editor and written in. With 32-bit arithmetic, `h = $9E3779B9`, then for each *x* of (*seed*, *turn*, *row*, *column*): `h = (h ^ x) × $85EBCA6B`, `h ^= h >> 13`, `h ×= $C2B2AE35`, `h ^= h >> 16`; the throw is `h ÷ 2³²`. *Turn* is 0, or with *a new throw each time round* 65536 × the number of keys struck on the lane before this one + the cycle's number. *Row* is the row's number, or in a polyrhythm 32 × the layer + the beat. *Column* is the column's place above, 16 for the shuffled order and 40 for the chance. A column with a spread *s* moves by `(2 × throw − 1) × s`; the first three by that rounded, *s* being taken as *s* + 0.499. One that **wanders** takes, for step *k* counted over all the turns, a throw at *k* >> 2 and one at the next, with *row* `$FFFF`, and the point (*k* mod 4) ÷ 4 between them. Volume, pan, gate and lateness thrown past their limits are reflected from them.

**Echoes.** A row with a *throw* sends that part of its notes on: each repeat follows the last by the delay, at the fall's part of its volume, moved by the echo's pitch, until one would be under 1 ÷ 512. An echo is a ghost of the lane, struck where the lane stands at that moment and let go after the shorter of the note's length and the delay. Neither the end of the key nor a new note stops those to come; a stop, a seek and an audition stopped do.

**The controls.** The argument's digits give one to four values 0…1, most significant digits first, each optionally turned round (1 − *v*). A control runs between two values of its digits: *x* = (*v* − *start*) ÷ (*end* − *start*), held to 0…1 (where the two are one, 0 below it and 1 from it on), and its result is *from* + (*to* − *from*) × *f*(*x*), with *f* one of four curves over 0…1: straight, exponential `(g^x − 1) ÷ (g − 1)`, power `x^g`, and an S, `sin²(πx ÷ 2)^g`. After its command it **holds** for so many ticks and then **wears off** over so many more: *T* ticks on it has gone *f′*((*T* − *hold*) ÷ *over*), held to 0…1, of the way back to what it was without the command. One whose *over* is 0 never does. The result **replaces** a knob of the player, or acts on the whole note, once a tick: pitch in cents and pan **added**, volume in per cent **multiplied**, and filter cutoff (cents) and resonance (centibels) added as a controller's route is ([§5.11](#5-11-lane-controllers)). Several commands in force on a note add up, or multiply.

A play from the middle of the song ([§15.1](#15-1-the-chase)) counts the keys the song would have struck, so its throws are the song's.

## 6. The tick pass

A tick's work is done in two parts, at its two boundaries ([§2.2](#2-2-order-of-events)): its **effects** as it begins, its **clocks** as it ends. Both run for every voice that sounds.

### The effects

First, once at playhead scope: the invert loop's step and the funk-repeat walk ([§8.4](#8-4-invert-loop-and-funk-repeat)), on the ticks they count. Then, for each foreground voice, in order:

1. If the voice is inactive, only the retrigger (step 13) can act on it.
2. **Pitch slides** (`E`, `F` coarse) on ticks after the first, in the current tone mode.
3. **Tone portamento** on ticks after the first: step toward the target and stop exactly on it, in note space or Hz space per the tone mode. The target and the speed belong to the lane, not to the row: a glide **goes on by itself** over rows without a `G` until it arrives or a new note is struck, a key-off included. A `G` without a note only sets the speed — its argument, or for `$0000` the lane's last, which leaves the glide as it is — and a `G` or `L` with one sets the target. `Z $D000` sets the speed to 0 and leaves the target and `G`'s memory: the glide is paused, steps nowhere, and goes on with the next `G` or `L`. No source tracker's glide outlasts its command; this one does on purpose.
4. **Volume slides** — the effect-column coarse slide and the volume-column slides — on ticks after the first. The effect-column one is a register of its own: a `D` beside an `E` or `F` in the cell's other slot runs with it. Of two coarse slides of one kind in a cell, the second slot's counts.
5. **Lane-volume slide** (`N`), the **pan-column slides** (note axis) and effect `P`'s slide (lane axis), on ticks after the first.
6. **Spatial slide** (`Z`) on ticks after the first ([§11.5](#11-5-the-z-slide)).
7. **Tremor** (`I`), on every tick: if the current phase has lasted its number of ticks, change phase and count from 0; count this tick; while off, force the row volume to 0, and while on set it back to the note volume. The count runs on from row to row.
8. **Vibrato** (`H`, `U`), on every tick: advance the phase by `speed`, modulo 1088, **then** read it: `delta = (lfo × depth) >> shift`, where the shift is 6 for `H` and 8 for `U` — the finer of the two — and 2 less for either, and for `K`, while the lane's last `S $3xyy` had bit 6 of `$yy` set: a wide vibrato, four times as far. The result overlays the note for this tick only; the underlying note word is untouched. Then a fine slide's **lag** ([§8.8](#8-8-the-pitch-glide)) gives up this tick's share, and what remains of it overlays the note likewise.
9. **Glissando** (`S $1x`): snap the *sounding* pitch to the nearest 12-TET semitone while leaving the note word smooth.
10. **Tremolo** (`R`), on every tick, its phase advanced and then read: `row_volume = clamp(note_volume + ((lfo × depth) >> 9), 0, 63)`.
11. **Panbrello** (`Y`), on every tick, its phase advanced and then read: `panbrello_offset = (lfo × depth) >> 7`. This is a signed offset the mixer sums with the two pan axes ([§10.3](#10-3-panning)), **not** a write to either of them — so the LFO swings around wherever the lane and the note have put the voice, without consuming the instrument's own pan seed, and the same offset steers the surround models ([§11](#11-the-spatial-model)). On a tick where `Y` is not active the offset **holds**: Impulse Tracker's panbrello moves the pan that plays, and nothing puts it back when its row ends. What ends it is a new note, or anything that sets or slides either pan axis (`S $8x`, `X`, `4`, `P`, `Z`, the panning column); a tone portamento and a `Q` strike do not.
12. **Arpeggio** (`J`): the tick index modulo 3 selects offset 0, the first argument byte or the second, each shifted left 8 bits (one argument byte is 256 note-word units, `$1000` steps ≈ 0.75 semitones). Beside a `:` the two offsets are J's argument and the `:`'s instead, each a **signed** sixteen-bit count of note-word units, and the sum is clamped to `$0020`…`$FFFF`. This *overrides* the sounding pitch for the tick; a row's first tick is therefore always the note itself.
13. **Retrigger** (`Q`), on every tick: see below.
14. **The pitch and the filter of the tick**: the lane's controllers ([§5.11](#5-11-lane-controllers)), the auto-vibrato ([§6.1](#6-1-auto-vibrato)) and the pitch envelope ([§7.4](#7-4-pitch-and-filter-envelope-application)) are added on top of the sounding pitch; clamp it to `$0020`…`$FFFF` and update the playback rate. Apply the filter envelope to the cutoff and refresh the filter's coefficients if cutoff or resonance changed. A note is therefore filtered from its first sample.

"Ticks after the first" are those with `tickInRow > 0`, except the tick on which a delayed note (`S $Dx`) is struck: that is the note's own first, and none of steps 2 to 6 moves it yet.

Then, once at playhead scope and on ticks after the first: the tempo slide and the global volume slide, so a tick is as long as the tempo it starts at. Then the voices following a lane's release take their own steps 2, 3 and the lag; and each background voice computes its pitch and filter (step 14), a layer child or operator after re-synchronising to its parent ([§5.5](#5-5-metainstruments)).

**The retrigger's countdown** belongs to the lane. A note on the row — struck, or a portamento's target — loads it with the interval `y` and does not count; so does a delayed note on the tick it is struck. Every other tick of a row with a `Q` counts it down by one, the row's first included, and at 0 it is loaded with the row's `y` again and the note is struck. It stands still on rows without a `Q`, no note but one beside a `Q` touches it, and it is 0 when playback starts, so a first `Q` with no note beside it strikes at once. A strike first ghosts the sounding note per its New Note Action wherever its instrument asks for that ([§5.7](#5-7-new-note-actions)), then restarts **the sample** at the active play start — its loop list from the first loop, a ping-pong forwards — clears the filter's history, and applies the retrigger volume modifier. Nothing else of the note starts over: the four envelopes, a key-off, the fadeout and the auto-vibrato go on where they are, so a note let go under a roll dies away as it would have. That is Impulse Tracker's rule (its `CommandQ` writes the sample's position alone), and FastTracker 2's for `Rxy`. Only a voice whose sound the strike gave to a ghost starts over whole, as the new note it is.

#### The two exceptions to Impulse Tracker's rule

**1. A retrigger also strikes a note whose sample has run out**, at the volume and pitch the lane stands at and with the attack ramp of a fresh note. That is ProTracker's and FastTracker 2's behaviour. Impulse Tracker turns a channel off when its sample ends, and its `Q` strikes nothing there; everywhere else in this section its rule is Taud's.

The reason is what a compiler can do about it. Where Taud restarts and the source would not, the compiler leaves the `Q` out, and the song plays as Impulse Tracker plays it. The other way round there is no way out: a cell holds one note, so the several strikes of a ProTracker or FastTracker 2 roll on a short sample could not be written at all. A compiler from Impulse Tracker **MUST** therefore leave out a `Q` that would find its channel off.

A note out of its sample keeps its clocks: the envelopes and the fadeout go on in silence, and the strike finds the note where they have got to. It brings back nothing that ended otherwise: not a note that was cut, faded out, or stopped by its envelope. A metainstrument is retriggered whole: a layer or operator whose sample has run out is kept with its note, silent and counted by no polyphony limit, until the lane strikes another.

**2. Every struck note starts its lane's vibrato over**, whether or not its row has a vibrato, unless the lane's last `S $3xyy` keeps the phase. A vibrato that comes in some rows after its note therefore sets out from the note's own pitch. Impulse Tracker starts its over only at a note with `H` or `U` on the same row (`InitCommandH`, `InitCommandU`); after any other note the next vibrato goes on from where the last one stopped, and may come in at the far end of its swing. ProTracker and ScreamTracker 3 start over at every note as Taud does, and FastTracker 2 at every instrument number.

The reason is what a listener expects: once a vibrato has stopped and a new note is struck, nothing of it is left. A vibrato that stops and comes back under the **same** note goes on from where it stood, in Taud as in Impulse Tracker.

### The clocks

For each foreground voice, in order:

1. If the voice is inactive but has an event scheduled, advance its volume envelope and move on (one that has only run out of sample goes through the steps below, for a `Q` to find) — it still needs its envelope walked so that the event sees a coherent state.
2. **Fadeout**: while the note fades — it is note-fading, or in key-off, unless its fade-out waits ([§7.6](#7-6-when-the-fade-out-begins)) — subtract `fadeout_step ÷ 1024` from the fadeout multiplier, clamped at 0. A voice whose multiplier was already 0 when this tick ended deactivates instead: the mixer glides the multiplier across the tick ([§10.2](#10-2-the-gain-chain)), so the voice ends one tick after it reaches 0, once the glide has carried it to silence. A `fadeout_step` of 0 never fades.
3. **Advance the four envelopes**, and set the per-sample slope of the volume one for the coming tick. The volume envelope is advanced **before** step 2 is decided, so that a fade-out which waits for its end begins on the tick that reaches it.

A note's first tick therefore plays the first value of each envelope, its second tick the value one tick in, and the pitch and the filter of a tick (step 14 above) read the envelopes as they stand at its start.

Then, once per tick at playhead scope: the sample modifications. Finally the background voices' four envelopes and fadeouts, and fully faded ghosts are reaped.

### 6.1 Auto-vibrato

Auto-vibrato is instrument-scope (or patch-scope) and independent of the `H` command. Its depth ramps in from zero over the note's life, in whichever of the two source conventions the instrument carries:

```
if sweep ≠ 0:   ramp = min(⌊depth × t ÷ sweep⌋, depth)     (FT2: ticks to full)
elif rate ≠ 0:  ramp = min((t × rate) >> 8, depth)          (IT: ramp acceleration)
else:           ramp = depth
```

with `t` the ticks since the trigger, the current one included: 1 on the note's first tick. The phase advances by `speed` modulo 1024 on every tick, the first included, and is then read; the pitch delta is `(lfo × ramp × 43) >> 12`. Impulse Tracker and FastTracker 2 both step before they read here. The waveform, half-cycle bit included, is [§6.2](#6-2-the-lfo)'s.

**Both bytes are the source tracker's field × 4.** IT's `Vis` and `Vid` and XM's rate and depth are 6-bit; the record widens them, and every number in this section is written for the widened scale. Depth 255 — the record's maximum, and IT's `Vid` 64 — is ±1 semitone, ±341 note-word units (±5461 steps); the `× 43 >> 12` is that calibration and the response is linear below it. Speed 255 is a cycle every four ticks, speed 4 one every 256. A producer that writes the source field unscaled therefore sounds a quarter of the intended depth at a quarter of the intended rate — not a rounding difference, an audibly different instrument.

A record whose ramp fields are both zero plays at full depth from the first tick, which is FT2's reading of a zero sweep. **IT's is the opposite**: its `Vir` is the only thing that lifts the depth off zero, so an IT sample with `Vir` = 0 plays no auto-vibrato at all however deep its `Vid`. That one is a compiler's job — the depth it writes is 0 — because an editor needs the FT2 reading: an instrument given a speed and a depth and nothing else has to sound.

### 6.2 The LFO

Vibrato, tremolo, panbrello and auto-vibrato share one waveform generator, and one order: a tick **steps** the phase and then **reads** it, on every tick of a row that runs the oscillator, so a fresh one is heard a step into its cycle at once. They do not share one phase scale. The command LFOs (`H`, `U`, `R`, `Y`) run a **1088-step** phase advanced by `speed` per tick and indexed `⌊phase ÷ 17⌋`; auto-vibrato, whose rate comes from the instrument record rather than an effect byte, runs a **1024-step** phase advanced by `speed` and indexed `⌊phase ÷ 16⌋`.

`1088 = 64 × 17`, and the 17 is the same 17 that a **nibble-repeat** multiplies by — the mapping every 4-bit source field uses to reach a Taud byte. The step count is deliberately not a power of two, because carrying that factor is what makes a converted speed byte reproduce the source tracker's oscillator *exactly* instead of approximately. A tracker advances an 8-bit phase by `speed × 4` and indexes `(phase >> 2) & 63`, so after `t` steps its index is `x·t mod 64`. A converted byte `17x` advances by `17x` through 1088 and indexes `⌊phase ÷ 17⌋` = `(17·x·t mod 1088) ÷ 17` = `x·t mod 64` — the same table entry, after the same number of steps, indefinitely. A power-of-two 1024 would have been 17/16 = 6.25% fast.

Auto-vibrato's 1024 is the same reasoning at the other scale. A tracker advances a 256-step phase by its `Vis` and indexes `(phase >> 2) & 63`, so a record byte of `4·Vis` over 1024 steps indexes `(4·Vis·t mod 1024) >> 4` = `(Vis·t mod 256) >> 2` — the same table entry, after the same number of steps, indefinitely. The phase **MUST** be at least this long: a 256-step phase advanced by `speed × 2` steps a widened byte clean over the table, and every multiple of 64 then lands only on entries 0 and 32, which are both zero — silence, at the two speeds (`Vis` 16 and 32) an IT sample is most likely to carry.

An 8-bit speed byte therefore spans the same rate range as a 4-bit nibble with 17× the resolution: 1088 ticks per cycle at `$01`, 4.27 at `$FF` — and `$FF` is exactly where a source tracker's `$F` lands. Both the division and the modulo run once per voice per **tick**, never per sample, so neither costs anything worth a power-of-two compromise.

| Waveform | Value | As it plays |
|---|---|---|
| 0 — sine | A 64-entry signed sine table, amplitude ±$7F | from the middle line, up first |
| 1 — ramp down | `$7F − (index << 2)` | from the crest |
| 2 — square | `+$7F` for the first half of the cycle, `−$7F` for the second | from the crest, both sides of the note |
| 3 — random | A fresh uniform byte, biased to −$80…+$7F | — |
| 4 — ramp up | `(index << 2) − $7F`, the ramp down negated | from the trough |
| 5 — square up only | `+$7F` for the first half, 0 for the second | above the note, then on it (Impulse Tracker's) |
| 6 — square down only | `−$7F` for the first half, 0 for the second | below the note, then on it (Scream Tracker 3's) |
| 7 — smooth random | A fresh random target each half cycle, eased into from the value last read (below) | from the middle line |

A positive value raises the pitch, the volume or the pan's right-hand side.

**Random.** Waveform 3 jumps to a fresh value on every tick, whatever the speed. The **panbrello** alone holds each value for as many ticks as its speed says, Impulse Tracker's rule: its phase counts them down, `phase = phase − 1`, and where that is 0 or less a value is drawn, `phase = speed`; the offset is the held value × the depth in force. `S $5x` that changes to waveform 3, or from it, starts over whatever its bit 2 says, since the two phases count different things.

**Smooth random.** Waveform 7 wanders, at the speed's pace — a synthesiser's "smooth random" LFO. Each LFO that can play it (a lane's vibrato, tremolo and panbrello, a voice's auto-vibrato) keeps four integers of its own: `half` (which half cycle it last read, plus one; 0 = none yet), `from`, `to` and `last`, all 0 when the LFO is fresh. A read at table index `index` (the phase scale's, as above) is:

```
h = (index >> 5) + 1                      # the half cycle: entries 0…31, 32…63
if h ≠ half:
    from = last
    to   = (rand() & $FF) − $80           # the same draw as waveform 3
    half = h
k    = index & 31
last = from + ((to − from) × ($7F − SINE[16 + k])) ÷ 254     # ÷ truncates towards zero
return last
```

`SINE` is the 64-entry table of waveform 0, read a quarter cycle on: `$7F − SINE[16 + k]` runs from 0 to 253 along a half cosine, so the value leaves `from` and arrives at `to` with no slope at either end, and a half cycle that begins sets out from exactly where the last one stopped — the curve never jumps and never turns a corner. A target is drawn only where the half cycle changes, so at speed 0 the value stays where it set out; two draws a cycle give it as many turns as the sine has crests and troughs at the same speed. A fresh LFO's first read draws its first target and returns 0, so it sets out from the middle line. The half-cycle bit does nothing to it, as to waveform 3.

What makes an LFO fresh is what puts every other shape back at its start: a voice's trigger and a `Q` retrigger for the auto-vibrato, and for a lane's three a new note while that LFO restarts on one (`S $3x` and friends with bit 2 of `x` clear). For the panbrello `S $5x` in that form does so itself, on the tick it acts, as Impulse Tracker's `S5x` does; `S $3x` and `S $4x` leave the phase alone. A lane whose LFO keeps its phase across notes keeps its course too. An NNA ghost carries its auto-vibrato's course with it, as it carries the phase.

**Half a cycle on.** Every waveform but random may also be read **half a cycle on**: the index is `(index + 32) & 63` before the table is read, so the shape starts where it would otherwise be halfway through — the sine down first, the ramp down and the ramp up from the middle line, the square from the trough (and the one-sided squares on the note). It is part of the waveform, applied where the table is read and never where the phase is reset: a phase that carries over a note keeps its place, and switching between a shape and its half-cycle twin moves the sound at once. 32 entries is exactly half a cycle on both phase scales (544 of 1088 steps, 512 of 1024), so the shift is exact. On random it does nothing. It is what gives the trackers' shapes exactly: ProTracker's and FastTracker 2's vibrato bends the pitch down first in all three shapes (its ramp is the ramp down from the middle line), and FastTracker 2's auto-vibrato ramps start on the middle line.

`S $3x`, `S $4x` and `S $5x` select waveforms 4, 5, 6 and 7 with bit 3 of `x` (`$8`, `$9`, `$A`, `$B`; `$C`, `$D`, `$E`, `$F` with no restart on a note), and half a cycle on with bit 7 of the argument's low byte ([Note Effects](TAUD_NOTE_EFFECTS.md)). An instrument's auto-vibrato selects its waveform with its own field, and half a cycle on with a bit beside it ([File Format §7.1](TAUD_FILE_FORMAT.md), byte 186; an `Ixmp` patch's byte 30).

Waveforms 3 and 7 are genuinely random and are the reason some songs never render bit-identically twice ([§13](#13-determinism)).

### 6.3 Scheduled events

At the boundary that starts tick `t` of a row — `t` at least 1 and below `tick_rate + fine_pattern_delay_extra`, before the effects of tick `t` ([§2.2](#2-2-order-of-events) step 3) — for each foreground voice, in order:

1. **Scheduled note cut** (`S $Cx`): if `t` is the scheduled tick, zero the note and row volume — leaving lane volume alone — and mark the note cut.
2. **Note delay** (`S $Dx`): if `t` is the scheduled tick, interpret the lane's cell now. `S $Dx` delays the **row**, not the note alone: at the row's start the engine **MUST** read nothing of such a cell but the delay (after the per-row reset, [§5.1](#5-1-per-row-reset)), and at tick `t` it **MUST** run all of it as it runs any cell at tick 0 — controllers, note event with the full trigger sequence of [§5.3](#5-3-trigger-sequence), volume and panning columns, both effect slots. Tick `t` is that cell's first tick: no slide moves on it, an arpeggio counts from it, and a note that still sounds is untouched until then. Song-wide commands in the cell (`A`, `T`, `V`, `W`, `B`, `C`, `S $Ex`) are held back with it. A scheduled cut in the cell (`S $Cx`) still names a tick of the row, and one no later than `t` never fires. A cell under a pattern delay is held back and run again on every repetition. This is Impulse Tracker's rule (`InitCommandSDx` returns before anything of the cell is read, and `UpdateEffectData` gives it the whole cell again on a repeat).
3. **Scheduled follow-up action** (`S $Dxny`): if `t` is the scheduled tick, apply key-off, note cut, continue, note fade or forced key lift. Forced key lift overrides the instrument's own New Note Action, exactly as `S $73`…`S $76` override it — and, like them, it commands **the whole note**: on a metainstrument it **MUST** lift every layer child and every operand too, not the foreground voice alone. The per-tick sync cannot deliver this one, because all it hands a child is that child's own instrument's key-lift answer, which is exactly what the command exists to override.

An event scheduled for a tick its row does not reach never fires: the next row's reset clears it ([§5.1](#5-1-per-row-reset)).

## 7. Envelopes

Each envelope is 25 nodes of (value, duration). Durations are 3.5 minifloat indices; **a duration of 0 is a terminator**, not an instant transition — except in the pitch and filter walker, where it *is* an instant transition. That asymmetry is deliberate and is the single most commonly mis-ported rule in this specification.

### 7.1 Wrap resolution

Every tick, for every envelope, the active wrap region is resolved from the LOOP and SUSTAIN words and the key state:

1. SUSTAIN enabled **and** key on → wrap between sustain start and sustain end.
2. Otherwise LOOP enabled → wrap between loop start and loop end.
3. Otherwise → no wrap.

A wrap region whose start equals its end **holds** at that node (the FT2 single-point sustain). Sustain therefore takes precedence while the key is on; once the key is released the LOOP region becomes active and captures the playhead, wherever it is.

**A wrap turns the playhead round on the tick after it has come to a node at the wrap's end, or past it.** A note let go behind its regular loop (a sustain range that lies after the loop, say) goes back into it, and one let go between two such nodes runs on to the next of them first. That is Impulse Tracker's rule (`UpdateEnvelope`: the next node is compared with the loop's end, not looked up). Testing for the wrap's end alone lets such an envelope run off to its last node and stay there.

### 7.2 The volume and pan walker

For the volume and pan envelopes — each evaluated whenever its `P` presence bit is set and the voice's own toggle for it is on, regardless of any wrap bits:

- If wrapping and the playhead has just come to a node at or past the wrap end ([above](#7-1-wrap-resolution)): reset the time carry and jump to the wrap start, or stay where that is the node it is on; take the node's value.
- If the playhead is at node 24: take node 24's value.
- If the current node's duration is 0: **freeze** here and take its value.
- Otherwise: accumulate the tick into the time carry; when it passes the node's duration, subtract the duration and step to the next node, capped at 24. Between nodes, the value is linearly interpolated on the time fraction.

Volume values scale as `clamp(value ÷ 63, 0, 1)` — or `value ÷ 255` when the instrument's byte 14 has its bit 6 set ([File Format §7.2](TAUD_FILE_FORMAT.md#7-2-envelopes)); pan values as `value ÷ 255`. The bit is the **instrument's**, read at trigger: it applies to the base record's volume envelope and to every Ixmp patch's alike, and a voice that is ghosted keeps the scale its note was triggered with. The divisor is exactly 63 or 255, never a rounded reciprocal, so a 6-bit envelope renders as it always has.

An **absent** volume envelope (`P = 0`) is not read at all: the voice plays at unity envelope volume whatever the node array holds, and the cut rule below cannot fire on it. The bit is resolved from the *active* envelope — an Ixmp patch's own `v` block when the patch carries one — exactly as the pan, pitch and filter envelopes' are.

**The cut rule.** When the volume envelope freezes at a node — either the terminator case or arrival at node 24 — *and* that node's value is 0 *and* no wrap is active, the engine **MUST** start the voice's ramp-out. Without this, instruments with a stored fadeout of 0 and an envelope ending at 0 hold their voices forever.

### 7.3 The pitch and filter walker

The pitch and filter envelopes use a different walker, and the difference is not cosmetic:

- Zero-duration nodes are **skipped**, not frozen. The walker advances past any run of them until it reaches a node with a duration, a sustain boundary, or node 24.
- Wrap handling is otherwise as in [§7.1](#7-1-wrap-resolution), with the same hold-at-a-point behaviour.
- Values scale as `value ÷ 255`. A pitch envelope rests at node value `$80`, `128 ÷ 255`: that is also its value before a note's first tick.

At note-on (and on a `Q` retrigger that starts the note over whole) the playhead is **seeded** by running the walker once with a zero tick, which settles it past any leading zero-duration nodes. An engine that seeds at node 0 without settling will play a SoundFont-derived attack a step behind.

### 7.4 Pitch and filter envelope application

A pitch envelope's node of `$80` changes nothing, and each step from there is an eighth of a semitone: 16 semitones down at 0, 15⅞ up at 255. In note-word units, rounded half up:

```
pitch_delta = round((value × 255 − 128) × 4096 ÷ 96)
```

The filter envelope scales the cutoff, a value of 1 being the instrument's default cutoff:

```
IT units:  base = (default_cutoff < 255)    ? default_cutoff : 254
           cutoff = clamp(⌊base × value⌋, 0, 254)
SF units:  base = (default_cutoff < $FFFF) ? default_cutoff : 13500
           cutoff = clamp(⌊base × value⌋, 0, $FFFF)
```

Background voices apply both identically — and **MUST** branch on the filter mode in the same way, or SoundFont ghosts will be filtered as though their cents were IT bytes.

### 7.5 Key lift

An instrument with the key-lift flag treats key-off as a true MIDI key release: the volume envelope playhead jumps straight to the sustain-end node, so the release nodes play at once instead of the playhead first walking the remaining pre-sustain nodes. It applies wherever key-off is delivered — the pattern key-off word, an NNA ghost's release, a Duplicate Check note-off, and past-key-off. Instruments with no volume-envelope sustain region are unaffected, since there is no release boundary to jump to.

### 7.6 When the fade-out begins

A note fade (`$0003`, a New Note Action or a Duplicate Check that fades) starts the fade-out at once, always. What a **key-off** does is the instrument's to say, by bit 5 of its byte 173 ([File Format §7.1](TAUD_FILE_FORMAT.md#byte-173-fadeout-high-bits-and-filter-mode)):

- **Clear: the fade-out begins at the key-off**, under whatever the volume envelope does meanwhile. This is FastTracker 2's rule.
- **Set: the fade-out waits for the volume envelope**, as in Impulse Tracker (`UpdateVolumeEnvelope`). A volume envelope that is present, switched on (`S $77`) and has **no LOOP region** is played to its last node first; there the note fades, **whether or not it has been let go**. A key held in a SUSTAIN region never gets there. One whose last node is 0 ends there by the cut rule ([§7.2](#7-2-the-volume-and-pan-walker)) and has nothing to fade. An envelope that is absent, off, or has a LOOP region cannot be waited for, and the fade-out begins at the key-off.

Whether a voice fades is read each tick from where its envelope stands, never latched: an envelope put back to its start (`Z $DF00`) stops a fade its end had begun. The bit is the instrument's, read when a note takes its record, and holds for the volume envelope and the fade-out of any Ixmp patch of it; a ghost keeps it.

### 7.7 Envelope position

`/ $vvpp`, with `: $ccff` in the row's other slot, puts playheads on nodes ([Note Effects](TAUD_NOTE_EFFECTS.md#vvpp-put-the-envelopes-on-a-node)). For each voice sounding the lane's note, and for each of its envelopes that is present and whose byte is not `$FF`:

1. The node is the smaller of the byte and the envelope's **last node**. For the volume and pan envelopes that is the first node whose duration is 0, or node 24 if there is none. For the pitch and filter envelopes, whose walker passes over such nodes ([§7.3](#7-3-the-pitch-and-filter-walker)), it is the node after the last one whose duration is not 0, or node 0 if there is none.
2. The playhead stands on that node with a time carry of 0, and the envelope's value is the node's. It is the row's first tick, so the clocks that end that tick move it on ([§6](#6-the-tick-pass)), by the wrap rules as they stand ([§7.1](#7-1-wrap-resolution)).
3. The value the envelope gave on the tick before becomes the node's as well. `S $77`…`S $7E` in the other slot therefore stops the envelope on the node, and an envelope already stopped stands on the node and stays stopped.

A voice with both a pitch and a filter envelope takes `$cc` for the one and `$ff` for the other. A voice with one of them takes `$cc` for it, or `$ff` where `$cc` is `$FF`.

The per-sample smoothing of the envelope volume ([§10.2](#10-2-the-gain-chain)) glides from where it stands to the node's value over the row's first tick, so a jump under a sounding note does not click. A note struck on the same row begins at the node's value. The key-off, the fades, the fadeout multiplier and the sample are untouched.

## 8. The sampler

### 8.1 Reading a sample

Sample data is unsigned 8-bit with `$80` as zero; a byte converts to `(b − 127.5) ÷ 127.5`. Reads clamp the index into the sample and clamp the pool address into the pool — 8 to 256 MiB, as the image says (File Format §3) — and a byte past the end of the pool reads as `$00`, so a malformed pointer cannot read out of bounds.

If the instrument has an active **invert-loop** mask ([§8.4](#8-4-invert-loop-and-funk-repeat)) and a non-empty loop region, a byte inside the loop whose mask bit is set is XOR-ed with `$FF` before conversion. The loop that indexes the mask is the voice's active loop ([§8.4](#8-4-invert-loop-and-funk-repeat)); funk repeat's walk does not move it.

A live **sample modification** ([§8.5](#8-5-sample-modifications)) may additionally move *which* byte this read takes and change its value; [§8.5](#8-5-sample-modifications) fixes the order the two features compose in.

### 8.2 Loop modes

After each output sample the position advances by the playback rate, then:

| Mode | Behaviour on reaching the end |
|---|---|
| 0 — none | Clamp to the last sample and start the ramp-out |
| 1 — forward | Subtract the loop length (at least 1) from the position |
| 2 — ping-pong | Turn round: `position = 2 × end − position`, moving backwards |
| 3 — one-shot | As mode 0, and a key-off passes it by ([below](#one-shot-samples)) |

While playing backwards, the position decreases; on falling below the loop start it turns again, `position = 2 × start − position`, moving forwards. What the playhead overran is thus played on the way back and one lap is exactly twice the loop's length. An engine **MUST NOT** clamp at the ends: the overrun would be lost at every turn, and a short loop would sound flat (20 cents on a loop of 32 frames read at 0.6 of its rate). An overrun longer than a lap is taken modulo the lap first.

A **sustain loop** (loop-mode bit 2) is a loop only while the key is held: once key-off arrives, the effective loop mode becomes 0 and the voice plays out to the sample end. This is how a sustain-looped instrument releases naturally.

#### Loop lists

A record's or a patch's sample with an `ILup` entry whose guard matches ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)) plays a **list of loops** instead of its one loop, and the entry's length and play start instead of the record's. The voice keeps a **current loop** — an index into the list, or past its end — and the **repeats left** on it. Its active loop start, loop end and loop mode are the current loop's (mode 1 for a forward loop, 2 for a ping-pong one, never the sustain bit), and past the end of the list, loop mode 0: the voice plays out to the sample end. The table above then applies unchanged, but for the repeats.

A loop is **open** in a phase of the note: an *always* loop at any time, a *held only* loop until the note is released, an *after release only* loop once it is. A note is **released** at its key-off — the moment a sustain loop would let go of it; a note fade does not release it.

**Settling from index *k*** makes the first open loop at *k* or after the current one, and sets its repeats left to its count:

- An *always* or *held only* loop the playhead has already passed — moving forward, at or past its end — is **passed over**: the playhead never jumps back to it, and settling goes on to the next.
- An *after release only* loop is taken wherever the playhead is. A playhead at or past its end, moving forward, comes into it at once as the loop would have brought it there: forward, to `start + (pos − end) mod L`; ping-pong, with `r = (pos − end) mod 2L`, backwards at `end − r` when `r < L`, else forwards at `start + (r − L)` (`L = end − start`). A playhead moving backwards below a ping-pong loop's start comes in mirrored: with `r = (start − pos) mod 2L`, forwards at `start + r` when `r < L`, else backwards at `end − (r − L)`.
- Entering a forward loop, the voice moves forwards; entering a ping-pong loop, it keeps the direction it has. With no open loop left, the current loop is past the end of the list and the voice moves forwards.

**When the voice settles:**

- At a trigger: from 0, at the play start, not released.
- At its release: when the current loop is *held only*, from the loop after it. Any other current loop goes on as it was, and a loop passed over stays passed over.
- When the current loop's repeats run out: each time the playhead reaches the current loop's end moving forwards — a forward loop's jump, a ping-pong loop's turn — one repeat is used. When a loop with a count of *n* has used *n*, the playhead goes on past its end instead, and the voice settles from the loop after it. A count of 0 never runs out.
- When an instrument byte re-binds the sounding note to a sample ([§5.2](#5-2-note-events)): from 0, the list being the new sample's, where the playhead is and released or not as the note is.

This is Impulse Tracker's sustain loop and loop exactly: the list `[sustain loop, held only]`, `[loop, after release only]`. While the key is held, the playhead passes through a loop that lies before the sustain loop; at key-off the loop takes over even behind the playhead, wrapped into it as its mixer wraps an overshoot (`SoundDrivers/MIX.INC`: by the loop's length, a ping-pong loop by twice it), its ping-pong direction kept (`IT_MUSIC.ASM` `GetLoopInformation` changes the loop and leaves the direction flag, which only a new note resets).

#### Loop crossfades

A forward loop of a list may carry a **crossfade** of *X* frames (File Format §9.23), which the voice mixes as it reads: the loop's sample is never rewritten. With `L = end − start`, *X* is first limited to `L` and to `start` — the frames it fades in lie before the start. While the current loop is that loop, the voice moves forwards, the pass will jump — its repeats are not spent (a count of 0 never is) — and no funk-repeat window moves the loop ([§8.4](#8-4-invert-loop-and-funk-repeat)), a read at position `pos` with `end − X ≤ pos < end` sounds

```
w   = (pos − (end − X)) ÷ X
out = s(pos) × (1 − w) + s(pos − L) × w                linear
out = s(pos) × √(1 − w) + s(pos − L) × √w              equal power
```

each `s` an interpolated read ([§8.3](#8-3-interpolation)) at that position, bytes modified as any read's are; a funk-repeat crossfade under way then mixes into the result as into any read. At the end the jump lands at `pos − L`, the place the fade has reached, and the first frames after it are outside the fade. A pass that will not jump — the last of a count — plays the sample as it is, on into whatever follows the loop's end: this is what makes a run of counted loops through a recording seamless at both ends of each. A release that ends a *held only* loop in the middle of its crossfade ends the crossfade there. A read through a phase offset (an FM operator's phase modulation) takes `pos` as the offset position it reads.

Linear suits a loop whose two ends are alike, which it keeps at their level; equal power one whose ends are not, which it keeps at their power.

#### One-shot samples

A **one-shot** sample (mode 3) plays to its end whatever the key does. A key-off reaching its voice **MUST** be ignored — the pattern's `$0001`, a delayed one, `S $Dxny`'s key-off and release actions, a New Note Action's or a past-note command's note-off, a layer parent's key-off passed down, an audition's release — so the voice is never in key-off: its envelopes stay in their sustain, and its fadeout never starts. A note cut, a note fade (`$0003`, which starts the fadeout without releasing), a fast fade and a duplicate check still end it, and so does the sample's own end. The rule is the SAMPLE's: it holds for a voice that plays a sample of its own — an instrument record's or an Ixmp patch's, a layer of a layered instrument — and not for an OPL, PSG or formant voice, an FM rack, or a layered instrument's own voice, which take their key-offs whatever their loop-mode bits say.

### 8.3 Interpolation

The interpolation mode comes from the global behaviour flags and applies to every voice.

| Mode | Algorithm |
|---|---|
| 0 — default | 4-point cubic Hermite (Catmull-Rom): a cubic through the two bytes around the position, its slopes taken from the bytes either side of them ([below](#the-4-point-hermite)) |
| 1 — none | Zero-order hold — take the sample under the integer position |
| 2 — Amiga 500 | Zero-order hold, plus a post-mix one-pole low-pass at 4420.971 Hz and the optional LED filter |
| 3 — Amiga 1200 | Zero-order hold, plus the optional LED filter only: the A1200's own one-pole sits at ~34 kHz, above Nyquist at any rate the engine runs at, and is bypassed |
| 4 — SNES | The SPC700's 4-tap Gaussian, run over the DSP's signed **15-bit** sample domain (`-$4000`…`+$3FFF`) as the hardware does. Its partial overflow handling is preserved: of the three tap additions the second is allowed to wrap and only the third saturates, so the ROM table's bugged `$801` phases still "chirp" exactly where the hardware does — a run of max-negative samples reads back as `+$3FF8`. Promoting the samples to 16 bits instead makes the mid-sum wrap on *all* content past half scale, which folds loud waveforms inside out and doubles everything else |
| 5 — NES DPCM | A 1-bit sigma-delta simulation: a 7-bit counter slews ±2 toward the target level per output sample |

The Amiga LED filter is a second-order section at 3090.533 Hz with Q = 0.660225, toggled by `S $00` / `S $01` and applied to the **stereo mix**, not per voice. It is available only in the two Amiga modes.

SNES and NES DPCM modes carry per-voice state (the DPCM counter), and a stereo voice keeps a separate counter per channel.

#### The 4-point Hermite

The default interpolation is the 4-point, third-order Hermite — Olli Niemitalo's *Polynomial Interpolators for High-Quality Resampling of Oversampled Audio* (2001), §6.4, in his x-form. It was chosen over a windowed sinc for its SOUND: it lets through more of the images an upsampled 8-bit sample carries, a little of the brightness of the old trackers' plain interpolators, and it is cheaper.

A voice at sample position `pos` takes `i0 = trunc(pos)` clamped to the sample (`0`…`length − 1`) and `x = pos − i0`. `s(n)` is the sample's byte `n` as a number, `(byte − 127.5) ÷ 127.5`; an `n` outside the sample reads the nearest byte it has.

While `0 ≤ x < 1` — always, inside a sample — the voice sounds the cubic through `s(i0)` and `s(i0 + 1)`:

```
y₋₁ = s(i0 − 1),  y₀ = s(i0),  y₁ = s(i0 + 1),  y₂ = s(i0 + 2)
c1  = 0.5 × (y₁ − y₋₁)
c2  = y₋₁ − 2.5 × y₀ + 2 × y₁ − 0.5 × y₂
c3  = 0.5 × (y₂ − y₋₁) + 1.5 × (y₀ − y₁)
out = y₀ + c1 × x + c2 × (x × x) + c3 × (x × x × x)
```

Every line is evaluated left to right as written, the parenthesised products first; the order is part of the result ([§13](#13-determinism)).

A position that has left the sample (one before its start, or past its end, where a funk-repeat window may reach) has `x` outside `[0, 1)`. There the voice sums the bytes the kernel still reaches, by their weight:

```
out = Σ s(i0 + j) × h(x − j),   j = −2, −1, … +3, in ascending j from zero, skipping terms with h = 0

h(t) = (1.5 a − 2.5) × (a × a) + 1,          a = |t| < 1
h(t) = ((−0.5 a + 2.5) × a − 4) × a + 2,     1 ≤ a < 2
h(t) = 0,                                    a ≥ 2
```

`h` is the same interpolator written as an impulse response, so the two forms meet where they could both apply; past the taps' reach (`x ≤ −4` or `x ≥ 5`) the voice is silent.

The cubic overshoots between bytes: beside an edge into a flat run by 4⁄54 of the step, and at most, for a full-scale sample, to ±1.25 (bytes −1, +1, +1, −1 read halfway). The interpolator does not clamp it.

### 8.4 Invert loop and funk repeat

ProTracker's `EFx` is two effects that were never the same one. **Invert loop** (PT 1.1B onwards) is `S $F0xx` and grinds a progressive inversion through the loop's bytes; **funk repeat** (PT 1.0C, whose step body 1.1B threw away) is `Z $F0xx` and hops the loop itself through the sample, leaving every byte alone. They share the speed ladder — an 8-bit accumulator, a table of increments, one step whenever bit 7 of the sum is set, and a reset to zero rather than a subtraction, so the period is exact and free of jitter — and the ticks they count: every tick but a row's first, and that one too where the row holds the command itself, or is played again by a pattern delay. Nothing else is shared. Both step as the tick begins, before its other effects, both are non-destructive here, and both **MAY** run on one voice at once.

**Invert loop** keeps a per-instrument bit mask over the loop region. On each step it toggles the mask bit at the current write position, which advances cyclically through the loop; sample bytes whose mask bit is set read inverted. The write position goes back to the loop's start wherever a row names an instrument — with a note, on a tone portamento, or alone — and **MUST** stay where it is under a note that names none. The speed and the accumulator persist, and no `S $F0xx` clears the accumulator.

The loop the mask covers is the **active** one — an Ixmp patch replaces the base record's loop points, and the mask is sized and indexed against whichever loop the voice is actually sounding. A step taken against a loop of another length than the mask's starts a fresh, cleared mask sized for that loop. A **read** against a loop of another length sees no inversion and **MUST NOT** change the mask: reading is free of side effects, so whether an engine visits its voices sample by sample or each voice over a whole span, every voice hears the same bytes. The mask is instrument-scope runtime state and **MUST** be cleared on a transport reset, or a replay will start from a scrambled sample.

**Funk repeat** keeps a per-voice pointer instead. The window `[pointer, pointer + loop_length)` is the loop the voice sounds, and each step moves the pointer by a **hop**: the loop length shifted right by the low two bits of the command's walk selector, so a whole loop length, a half, a quarter or an eighth of one. The pointer lives on the grid of positions `loop_start + k × hop` the hop defines, stopping at the last `k` whose whole window still fits before the sample end, and the selector's high two bits say how it moves over that grid — forward wrapping home, backward wrapping to the top, forward with each landing thrown within an sixteenth of the grid, or a free uniform throw across all of it. `$f = 0` is ProTracker 1.0C's own walk, one whole block forward, and it is what a converted module gets; the argument encoding, the exact draws and the reasons behind them belong to the **Note Effects** reference.

The window **MUST** take effect only when the loop restarts — ProTracker wrote the pointer into Paula's repeat register and the DMA latched it at the restart, so the block already sounding always finished first, at any hop size. On a ping-pong loop the latch happens at one end only. A voice with no loop, whose loop is as long as its sample, or whose loop sits at the sample's tail has nothing to walk and is left alone whatever the selector says. The **window never changes size**: a hop is a distance, not a length, and a window resized under a sounding voice would move the pitch this command exists to hold still.

The restart that installs a moved window is a **step discontinuity** — the read jumps into material unrelated to the material just playing — and an engine **SHOULD** crossfade it exactly as it crossfades a sample modification's step ([§8.5](#8-5-sample-modifications)): read the position through both the new window and the one it replaced, mix on a weight falling on the output clock, and cap the fade at one grain (`loop_length ÷ rate` output samples) so it always completes before the restart that would re-arm it. A restart where the window did not move **MUST NOT** be faded: an ordinary loop wrap is the seam the musician chose.

The two random spellings keep a **second** pointer: the walk steps forward deterministically and the sounding pointer is a throw measured from it, re-measured from the walk on every step and never from where the last throw landed. Feeding one throw into the next builds a random walk instead, whose spread grows without bound until the narrowest rung of the ladder is the widest — the same rule, and the same reason, as the sample modifications' jumps and scatters ([§8.5](#8-5-sample-modifications)). A throw that would leave the grid is clamped, which is safe only because the walk under it keeps moving.

Both pointers and the window return to the instrument's own loop on a fresh trigger; the speed, the walk selector and the accumulator persist, as invert loop's speed and accumulator do. Neither accumulator is cleared when the command is rewritten or switched off, which is ProTracker's own behaviour and is what makes the ladder a running phase rather than a period counter. An NNA ghost inherits the window it was displaced with — its position is inside it — but not the walk. All of it is voice-scope runtime state and **MUST** be cleared on a transport reset.

### 8.5 Sample modifications

Note effects `2 $sexy` and `3 $sexy` apply a running, non-destructive modification to part of a sample. The argument encoding, the region selectors and the operation ladder belong to the **Note Effects** reference; what the sampler owes them is the read-time contract below. `3` names the region to modify and `2` names the region to spare — the inversion is the only difference between the opcodes, and it applies to the region *and* its comb.

**State.** An instrument carries **one** modification: an operation, a region (extent plus optional comb), and whatever that operation has accumulated. Writing either opcode replaces it, and changing the operation, the region or the inversion **MUST** discard the accumulated state — a rotation offset means nothing to a subtract. Re-stating the *same* command **MUST NOT** discard anything, or a command repeated down a pattern would never get past its first step. The **clock** driving the modification is per voice, so the state is shared but the clock is not: N voices sounding one instrument step its modification N times per tick.

**The step clock** is a period in ticks: each tick the voice counts one, and on reaching `16 − $y` the count resets and the operation steps once. `$y = 0` freezes the modification without discarding it. This is deliberately *not* invert loop's accumulator ladder ([§8.4](#8-4-invert-loop-and-funk-repeat)) — that table is a divisor whose steps land where the arithmetic puts them, and the jump operations are worth little off the tick grid.

**The domain.** Everything the command measures is a fraction of one span, resolved **per sounding voice**: the active loop region when `loop_end > loop_start`, and the whole sample otherwise — the same test [§8.4](#8-4-invert-loop-and-funk-repeat)'s mask makes. The extent is `domain_start + round(domain_length × from)` to `domain_start + round(domain_length × to)`, where `from`/`to` come from `$se`; the comb cuts *the extent* into `2^(n+1)` equal chunks and keeps the even or the odd ones. An engine **MUST** store the region as a fraction and resolve it at read time, not bake it into byte offsets when the command is written: an Ixmp patch replaces the loop points under a sounding voice ([§4.1](#4-1-the-active-view)), and a baked extent would then name bytes the voice is no longer playing.

**The touch test.** A modification touches sample byte `i` when `i` lies inside the extent and inside a kept comb chunk; effect `2` inverts that answer **within the domain** and nowhere else — `2` spares its region and modifies the rest of the loop, never the rest of the file. Only touched bytes are transformed.

**The read order** at position `i`, replacing the plain fetch of [§8.1](#8-1-reading-a-sample):

1. Clamp `i` into the sample.
2. If the modification is live and touches `i`, apply its **address** transform, wrapping the result into the domain below. `i` now names a different byte.
3. Read the pool byte at `i`.
4. Apply the `S $Fx` mask of [§8.4](#8-4-invert-loop-and-funk-repeat), tested against the position **actually read** — a modification that moved the read also moved which mask bit answers for it. `S $Fx` is a separate, independent modification and the two do compose.
5. If the touch test of step 2 passed, apply the modification's **value** transform.
6. If a step is being crossfaded (below), repeat steps 2–5 with the **previous** transform state and mix.
7. Convert to `(b − 127.5) ÷ 127.5`.

Two positions are in play and an engine **MUST NOT** confuse them: the **touch test** is evaluated at the byte's *original* position, because that is where the region and comb are defined, while the pool read and the `S $Fx` mask use the position the address transform *moved to*. The modification's own address and value transforms never both fire — one operation is live at a time.

**The wrap domain** is the extent for effect `3` and the whole **domain** for effect `2`, whose touched set reaches both of its ends.

| Kind | Operations | Transform |
|---|---|---|
| Address, uniform | rotate, jump | Every touched byte moves by the *same* offset. Two of the three jump spellings quantise that offset to a whole eighth or sixteenth of the domain, so a loop cut to the bar is re-dealt a slice at a time |
| Address, per byte | scatter | Every touched byte moves by its *own* offset, drawn uniformly within the setting's fraction of the domain |
| Value, mask | invert loop (`$1`) | Bytes whose mask bit is set are XOR-ed with `$FF`. This mask spans the **whole sample**, unlike [§8.4](#8-4-invert-loop-and-funk-repeat)'s, which spans the loop: an inverted region's touched set is not contiguous, so there is no smaller origin to index from |
| Value, level | subtract | `b = (b − subtrahend) AND $FF` |

**Rotation accumulates; the random operations do not.** A rotate adds its step to the standing offset each step, so it sweeps. A jump replaces the offset with a fresh draw over the whole domain, and a scatter replaces the whole per-byte mapping — both measured from the sample's **original** position, never from the previous throw. An engine that accumulates them turns the narrowest setting into the widest one within seconds and collapses the ladder into a single effect with a rise time.

Where a jump spelling **quantises** its draw, the quantum is `round(domain_length ÷ n)` for `n` slices — **rounded**, not truncated, so the last slice boundary sits where the fraction says it does instead of a little short of it, and the error does not accumulate across the domain. The quantised spellings' outcomes therefore nest: every eighth is also a sixteenth, so the pair differ in grain and in nothing else.

**Scatter's per-byte offset MUST be a pure function of the byte's index** within a step, not a value pulled from a stream as bytes are read. One output sample reads the same position through every interpolation tap and through both channels of a stereo sample; an engine that draws afresh per read smears every setting into the same white noise. The reference engine draws one 32-bit seed per step and hashes it with the index. The mapping need not be a permutation: a source byte may be read twice and another not at all.

The draw **MUST** be **uniform** over ±reach. A normal draw was tried and reverted: leaving most bytes near home and flinging a few reads as noise mixed *under* the sample rather than as the sample breaking up, which is the opposite of what the operation is for. The ladder gets its range from the reach instead, and stops at an eighth of the domain — past that the bytes a throw lands among are uncorrelated with the ones it left, and every wider setting is the same band-limited noise.

**A step is crossfaded, not cut.** Installing a new address or value mapping between one output sample and the next is a discontinuity, and at the fastest clock that is one per tick — audibly, a stream of clicks. An engine **SHOULD** run each step in over a short window: the reference engine keeps the state the step replaced, reads **both** mappings for 64 output samples (2 ms at the reference rate) and mixes them on a linear weight that runs on the **output** clock — one weight per output sample, shared by every interpolation tap and both channels, so the crossfade of the two mappings is exactly the crossfade of the two interpolated signals. The window costs one extra pool read per tap while it runs and nothing at all afterwards. The invert-loop operation is exempt (one flipped byte is not a discontinuity), and so is changing or clearing the command, which is a deliberate edit rather than a step.

**Interpolation is unchanged.** Every tap of [§8.3](#8-3-interpolation) goes through the read order above, so the modification is heard through the same kernel the unmodified sample would be — as if the transformed bytes had been written into the pool. A scatter whose reach approaches the sample's own period therefore reads back band-limited and quieter, because the kernel is averaging bytes that no longer correlate. That is the correct result and an engine **MUST NOT** compensate for it.

**Nothing is ever written to the pool.** The modification is instrument-scope runtime state: it persists across rows and patterns within one playback, is **NOT** reset by a fresh note trigger (it is sample state, not note state), and **MUST** be cleared on a transport reset alongside the invert-loop mask, or a replay begins from a scrambled sample.

### 8.6 The sample-end ramp

When a voice reaches the end of a non-looping sample, or the volume envelope's cut rule fires, the engine engages an **8 ms linear ramp-out** (256 samples at the reference rate) rather than stopping instantly. During the ramp the sample position is held and the emitted value decays to zero, and the voice deactivates when the ramp completes. Re-engaging a ramp already in progress is a no-op, and a fresh trigger cancels any pending ramp so an attack is never muted by a stale one.

### 8.7 The attack ramp

A fresh trigger arms a countdown that feeds the same per-voice `ramp_gain` the sample-end ramp uses ([§10.2](#10-2-the-gain-chain)); the two multiply together when both are active, which only happens when a note is cut again inside its own attack. Where the sample-end ramp decays **linearly**, the attack ramp rises on a **half-cosine** curve:

```
ramp_gain = 0.5 − 0.5 × cos(π × i ÷ n)
```

`n` is the ramp's length — **~⅔ ms**, 21 samples at the 32 kHz reference rate — and `i` counts the output samples emitted since the trigger, `0` on the very first. The curve is exactly 0 at `i = 0`; every sample once `i` reaches `n` reads a flat `ramp_gain = 1.0`. A hard jump straight to full gain reproduces, on a loud or DC-offset sample, exactly the click the sample-end ramp exists to remove — the half-cosine shape is what the ear reads as smooth rather than merely fast, at a length short enough that a genuine percussive transient still lands inside the ramp's first sample or two.

A fresh trigger always re-arms the ramp at length `n`, even when the previous note's own attack ramp on that voice was still counting down — a trigger is a hard restart, so there is no "already ramping" case to no-op against, unlike the sample-end ramp. An NNA ghost spawned while its source voice's attack ramp is still running **MUST** inherit the remaining count rather than restart it or skip straight to unity gain: either alternative reproduces, at the hand-off, the exact click this ramp exists to prevent.

### 8.8 The pitch glide

Everything that moves a voice's pitch — slides, tone portamento, arpeggio, both vibratos, the pitch envelope — is evaluated **once per tick**, while the sample position advances **every sample**. Stepping `playback_rate` at the tick boundary therefore turns a smooth modulation into a staircase of 50 steps a second, which is audible on a sustained note as a rasp riding the vibrato. The engine keeps two rates instead: the tick writes a **target**, and the sampler steps by a **current** rate that glides toward it.

A **struck note** has no glide: its current rate is its target from its first output sample on. (The rate **MUST** be set before that sample moves the playhead. A mixer that reads, moves and only then looks at the target sends the note's first sample by at the speed of the lane's last note.)

The glide is linear in playback rate and lasts `n` output samples, where

```
interval = max(target ÷ current, current ÷ target) − 1
n        = samples_per_tick                                if interval ≤ 2^(25/1200) − 1
           clamp(samples_per_tick × (2^(25/1200) − 1) ÷ interval, attack_ramp, samples_per_tick)   otherwise
```

The budget is **(interval × time)**, not time. A control move — a vibrato, a pitch envelope — travels a cent or two between ticks and is given the whole tick, which is the entire point of the glide. A wider move gets a proportionally shorter glide, floored at the attack ramp's ~⅔ ms. Because it is a curve and not a threshold, a vibrato that widens shortens its glide smoothly rather than snapping between two behaviours.

**A change of note is over at once.** An arpeggio's step, a glissando's, the step back to the note on the tick after either, and a quick tone portamento's are meant to be at the new pitch *now*: bending two semitones across a tick's 20 ms is heard as a bend rather than a note change, and a row of quick portamento notes becomes one continuous swoop. Their glide is the budget's share of the tick taken twice:

```
n = clamp(samples_per_tick × ((2^(25/1200) − 1) ÷ interval)², attack_ramp, samples_per_tick)
```

which is on the floor from about a tone upwards. A tone portamento changes the note when

- it **arrives on the step it began with**: the previous tick's step, if any, reached its target; or
- **its first step leaves no more to go than half that step's size**, `2 × remaining ≤ speed` in the unit of the tone mode. That step is a change of note, and so is the next one if it arrives. This is a period tracker's quick glide: Scream Tracker 3 goes up an octave at `G $F0` by 1090 cents and then the 110 that were left. A portamento in equal steps, as a bend cut into rows is written, is not one, however few its steps are.

**The floor is not there for the corner.** The position never jumps, so the output is continuous whatever the rate does, and its slope follows the rate: with any glide at all, there is no corner in it. What a shorter glide costs is a click, the spread of the bend that is left. For a full-scale sine leaping an octave at its steepest point, the part of it above eight times the higher pitch (1 kHz at least) peaks at −34 dBFS with no glide, and at 32 samples of 48 kHz at −53 dBFS from 60 Hz, −58 from 100 Hz and −70 from 440 Hz. Waiting for the waveform itself to turn, where its slope is zero, gains little and holds the note back by up to half its period; cancelling the change of slope over the same 32 samples is 11 to 14 dB louder.

**A slide is motion, not an event.** On a tick whose pitch moved by a coarse pitch slide (`E`, `F`) or a tone-portamento step ([§6](#6-the-tick-pass), steps 2 and 3), the glide is `n = samples_per_tick` whatever the interval, so a wide slide sounds as one continuous bend and not as a staircase of jumps — at `G $0400` each step is three semitones, and the budget above would land each in under 2 ms and hold it for the rest of the tick. The changes of note above are the exception: a portamento that is one, and an arpeggio or glissando (`S $1x`) sounding on that tick or the one before.

Every other source of pitch movement — vibrato, the pitch envelope, a row's own pitch change — keeps the budget as written, and on a tick that also slides it rides the slide's glide.

A row's first tick moves no coarse slide, so a bend that runs across rows still holds still for the first tick of each row, exactly as the stepwise slide does. The step a tick takes is heard as a glide over that tick, and reached at its end. The glide's length is `samples_per_tick` rounded, while the ticks themselves are its floor and ceiling in turn: when a new target arrives while a glide is still running — a tick one sample shorter than the glide, or anything that sets the rate in the middle of a tick — the glide **MUST** restart from the current rate towards the new target, never take its last step onto the new target. Otherwise a whole-tick glide would end every few ticks with a jump as wide as the step it was meant to spread.

**A fine slide is heard across its row.** A fine slide (`E $Fxxx`, `F $Fxxx`) moves the note word on the row event, once, and everything that reads the note — the next slide, a portamento, a readback — sees it moved at once. What *sounds* hears the step spread over the row instead of all of it on the first tick and then nothing until the next row: imported songs write a slow bend, and some a vibrato, as exactly such a row of fine slides, and on a sustained voice the staircase is heard as a judder at the row rate. The voice keeps a **lag**, the part of the pitch moves not yet heard, in note-word units. With `T` the row's ticks (the tick rate plus the extra ticks of `S $6x`):

- the row event subtracts the step from the lag (`lag −= new note − old note`; a lag the previous row left unspent carries over);
- the effects of tick `t`, from the first, release `lag ÷ (T − t)` of it, so the row's last tick releases what is left and glides onto the note;
- the remaining lag is added to the sounding pitch after vibrato ([§6](#6-the-tick-pass), step 8), so a layer child or an operator, which follows the lane's overlay, hears it too.

Every tick that releases a share glides it over the whole tick, as a slide's step is (`n = samples_per_tick`). The fine slide is heard at once instead — the lag is emptied — on the row that strikes a note, which begins at its slid pitch; on a row of a single tick; and under an arpeggio or glissando. A struck note empties the lag; an NNA ghost does not carry one.

**A row event that moves the note keeps the overlays.** The pitch of a tick is composed after the row's events, from the note as it then stands and what this tick's effects lay over it ([§6](#the-effects), step 14). So a row event that moves the note word — a fine slide, or a finetune (`S $2x`) — moves only the note under its vibrato, auto-vibrato, pitch envelope and lag, never drops them for a tick.

Two requirements:

- A **fresh trigger snaps** the current rate to the target: a new note starts at its own pitch and never bends up from whatever the lane last played. An NNA ghost inherits the source voice's rates but likewise begins at its target — an unfinished glide is not continued across the hand-off, and the gap it lands over is at most the budget above.
- The interval **MUST** be compared as a ratio, as written above, and not by converting to cents. The comparison decides a sample count, so a last-ulp disagreement in a logarithm is a rendering difference; §3.3's rule against logarithm round trips applies here for the same reason.

## 9. Filters

Two topologies, both mandatory. Which one a voice uses is decided by its instrument's (or patch's) filter mode.

Coefficients are recomputed only when cutoff or resonance has changed since the last refresh, which is checked once per tick. What happens between refreshes is the topology's lineage: the ImpulseTracker filter holds its coefficients until the next one, the SoundFont filter glides to them ([§9.2](#9-2-the-soundfont-filter)).

### 9.1 The ImpulseTracker filter

A resonant **all-pole** 2-pole low-pass — no feedforward terms. This is not an approximation of the IT filter; it is the topology tracker playback needs to sound byte-faithful.

Cutoff 255 or above turns the filter off entirely. **A cutoff of 254 with no resonance** (0, or 255) sets no filter: a note struck there plays unfiltered, and one that sounds keeps the coefficients it had. It is the most a filter envelope can reach ([§7.4](#7-4-pitch-and-filter-envelope-application)), so a note whose envelope begins at the top begins open, and one whose envelope comes back up to it stays at the step before. That is Impulse Tracker's mixer, which skips its filter set-up at cutoff × envelope = 127 × 255 with no resonance, and an implementation **MUST** do the same: the formula's own value there is a low-pass at 5.1 kHz. Otherwise, with `nyquist = 15999`:

```
c = clamp(cutoff, 0, 254) × 0.5                      → 0…127
r = (resonance ≥ 255) ? 0 : clamp(resonance, 0, 254) × 0.5
f = min(110 × 2 ^ (c ÷ 24 + 0.25), nyquist)
d = 10 ^ ((−r × 24 ÷ 128) ÷ 20)
R = rate ÷ (2π f)
D = d·R + d − 1
E = R²
a0 = 1 ÷ (1 + D + E)
b0 = (D + 2E) ÷ (1 + D + E)
b1 = −E ÷ (1 + D + E)
```

The recurrence, with the history taps clipped to ±2.0 (OpenMPT's `ClipFilter`, which keeps the resonant section from blowing up on pathological input):

```
y[n] = a0·x[n] + b0·clamp(y[n−1], ±2) + b1·clamp(y[n−2], ±2)
```

The coefficients hold from one refresh to the next, so a sweep — the filter envelope, a cutoff slide — moves in one step a tick. That is the lineage, not an omission: Impulse Tracker works a cutoff out once a tick (`IT_MUSIC.ASM` `UpdateInstruments`) and mixes the whole tick with it.

### 9.2 The SoundFont filter

A low-pass biquad from Robert Bristow-Johnson's Audio EQ Cookbook, with cutoff in absolute cents and resonance in centibels above the DC gain — SoundFont 2.04's `initialFilterFc` and `initialFilterQ` (§8.1.2 generators 8 and 9), and its DC gain lowered by half the resonance as generator 9 asks. The specification idealises the filter rather than specifying a realisation (§9.1.3); where it is silent — the clamps, the offset, the gain at zero resonance — this is FluidSynth's. Cutoff `$FFFF` or above turns the filter off.

```
fc  = clamp(8.176 × 2 ^ (cutoff ÷ 1200), 5, 0.45 × rate)
qdB = clamp(resonance_cB ÷ 10, 0, 96) − 3.01          (0 cB ⇒ Butterworth)
Q   = max(10 ^ (qdB ÷ 20), 0.001)
ω = 2π·fc ÷ rate ,  α = sin ω ÷ (2Q) ,  a0inv = 1 ÷ (1 + α)
gain = a0inv ÷ √Q                                      (DC gain down by half the resonance)
b1  = (1 − cos ω) × gain ,  b02 = b1 ÷ 2
a1  = −2 cos ω × a0inv   ,  a2  = (1 − α) × a0inv
y[n] = b02·(x[n] + x[n−2]) + b1·x[n−1] − a1·y[n−1] − a2·y[n−2]
```

Direct Form I, unclamped — the gain normalisation bounds it. The −3.01 dB offset is what makes a SoundFont's declared Q = 0 cB come out Butterworth: not resonant, and below unity gain at the cutoff, as generator 9 allows. With the normalisation it also leaves the passband 1.5 dB above unity at Q = 0, where the specification's DC gain would be unity — FluidSynth's reading, which this engine keeps.

**The glide.** FluidSynth never steps this filter: a new cutoff or Q is reached a sample at a time, the coefficients recomputed after every sample, and the engine **MUST** do the same, because a resonant sweep stepped once a tick zippers. With `G` = 64 samples at 44 100 Hz (FluidSynth's block at its default rate) carried as a time — `round(64 ÷ 44 100 × rate)` samples:

- A voice's **first** refresh after a trigger, and one that turns the biquad on (from off, or from the ImpulseTracker topology), sets the filter outright, as FluidSynth's `filter_startup` does.
- A **cutoff** more than one cent from where the filter stands glides there in a straight line in cents, over `G × clamp(Q, 1, 5)` samples (rounded) with `Q` where it stands — a steep resonance needs the slower move. A move of a cent or less is taken at once. The glide runs in the cutoff's own cents, never through a logarithm, and every step is clamped as `fc` above.
- A **Q** that changed glides in a straight line in linear Q over `G` samples.
- Each frame is filtered — every channel of it with the same coefficients — and only then are the cutoff and Q stepped and the coefficients recomputed from them by the formulae above. The last step of each glide lands on its target exactly, so a glide ends on the coefficients a filter set there outright has.
- A refresh during a glide starts the next one from wherever the filter stands. An NNA ghost carries the glide with it ([§5.7](#5-7-new-note-actions)).

### 9.3 Runtime overrides

Effects `5` and `6` set an instrument-wide cutoff or resonance override, targeting the lane's instrument and every layer child's instrument. An argument of `$FFFF` clears the override. In IT mode the high byte is taken; in SoundFont mode the full 16 bits are. Overrides are runtime state and **MUST** be cleared on a transport reset.

An override is **absolute and instrument-wide**: while one is in force every voice of that instrument takes it, decoded and applied in the *instrument's* filter mode, whatever patch the voice resolved. Clearing it returns each sounding voice to **its own** default — the value in its patch's `x` block when it has one, the base record's otherwise. Dropping every voice onto the base record instead would retune a patched voice's filter, and where the patch and the base record disagree on SoundFont-versus-IT mode it would reinterpret the stored number in the wrong units.

## 10. Mixing

### 10.1 Voice effects

Before the mixer sees a sample, two per-voice effects may act on it, in this order:

1. **Overdrive** (`9`): multiply by `(16 + amount) ÷ 16`, then clip.
2. **Bitcrusher** (`8`): with a depth of 1…7, quantise to `2^depth − 1` levels; with a non-zero skip, hold the sample for `skip + 1` output samples.

Both share a **clip mode**: 0 clamps to ±1, 1 folds (a triangle characteristic), 2 wraps (a sawtooth characteristic). Fold and wrap are what give the effect its character; a plain clamp is the conservative choice.

For a stereo voice the parameters are shared but the crusher's hold state is per channel.

### 10.2 The gain chain

Per voice, per frame:

```
per_voice = envelope_volume            (1.0 when the volume envelope is absent or toggled off)
          × fadeout_multiplier         (smoothed per sample, below)
          × current_mix_volume         (the ramped row × channel volume)
          × (1 + volume_swing_bias ÷ 255)
          × instrument_global_volume ÷ 255
          × (255 − fader) ÷ 255
          × layer_mix_gain
          × initial_attenuation_gain
          × controller_gain            (1 without a route; §5.11)

global    = (song_global_volume ÷ 255) × (mixing_volume ÷ 255) × master_volume ÷ 255

sample_out = sample × per_voice × global × pan_gain × ramp_gain
```

`current_mix_volume` chases `(row_volume ÷ 63) × (channel_volume ÷ 63)` over a **2 ms linear ramp** (64 samples at the reference rate), which is what keeps volume-column edits from clicking. A fresh trigger **snaps** it instead of ramping, so a note's own target volume is reached immediately — the separate `ramp_gain` factor ([§8.6](#8-7-the-attack-ramp)) is what shapes the very start of the attack instead.

The envelope volume is likewise smoothed per sample: at each tick the engine computes a slope `(new_envelope_value − current) ÷ samples_per_tick` and adds it once per frame. Without this, a 50 Hz envelope staircase is audible on sustained material.

The fadeout multiplier is smoothed the same way: at each tick the engine computes a slope `(new_fadeout_multiplier − current) ÷ samples_per_tick` and adds it once per frame, never taking the smoothed value below the tick's own multiplier — which is where the glide ends, and which makes a reset to 1 (a trigger, a re-attack, a retrigger) land at once. Without this a fadeout is a staircase of `fadeout_step ÷ 1024` steps, one per tick, and its last step — down to silence — is a click; a step of `$400` or more is the whole level in one sample. A voice that is copied (a New Note Action ghost) carries the smoothed value and its slope with it.

The **fader** is a host-owned 256-step attenuator per lane (0 = unity, 255 = muted) used for mute and solo. Muting a lane **MUST** also silence the ghosts and layer children it spawned: a background voice's effective fader is the larger of its own and its source lane's.

The host sets a fader outright, so each voice **glides** its effective fader to the new value over the volume-change ramp (2 ms), re-aimed whenever the value moves; a step there clicks on every mute and solo. A voice that is not sounding, and a fresh trigger, take the lane's fader at once, since there is no waveform for a jump to click in. A voice whose effective fader is 255 and whose glide has reached it is **frozen**: from that sample on it is not rendered at all — its sample position and its chip stand still — until the fader moves again.

The song-level gains — global volume, mixing volume and master volume — glide the same way: each walks to its new value over the volume-change ramp, re-aimed whenever it moves, so `V` lands on its value 2 ms after its row instead of in one sample, and a `W` slide is a ramp per tick instead of a staircase. A play starts at the song's levels rather than gliding in from the last play's. A value that has not moved is applied exactly as written above, to the bit.

### 10.3 Panning

In the stereo model, an equal-energy law:

```
pan   = clamp(channel_pan + note_pan + envelope_pan_offset + pan_swing_bias + pitch_pan_bias
              + panbrello_offset + controller_pan, 0, 255)
left  = cos(π · pan ÷ 512)
right = sin(π · pan ÷ 512)
```

where `envelope_pan_offset` is `clamp(round(env_pan × 255), 0, 255) − 128` when the pan envelope is present and enabled, and 0 otherwise, and `panbrello_offset` is the `Y` LFO's signed contribution ([§6](#6-the-tick-pass) step 11), which outlasts its row and is 0 from the next note or pan command on, and `controller_pan` what the lane's controllers add ([§5.11](#5-11-lane-controllers)), 0 without a route. There is no runtime choice of panning law.

`note_pan` is the per-note axis (TAUD_NOTE_EFFECTS.md §3a), a signed offset that is 0 unless an instrument or the panning column has written it — which is why a song that never touches it renders exactly as it did when the engine held one pan register. Note that the clamp is on the SUM: two axes that each sit inside the range can still add to a position outside it, and in a stereo song that saturates. The surround models wrap instead ([§11](#11-the-spatial-model)), so the identity between models holds for a summed position on the front arc.

For the planar and spatial models, see [§11](#11-the-spatial-model).

### 10.4 The post-mix Amiga chain

In Amiga 500 mode the stereo mix passes through a one-pole low-pass:

```
state ← mix × a0 + state × b1,   b1 = e^(−2π × 4420.971 ÷ rate),  a0 = 1 − b1
```

In both Amiga modes, when the LED filter is on, the mix additionally passes through the 3090.533 Hz second-order section. These act on the mix, after every voice has been summed.

## 11. The spatial model

The engine's spatial model is **object-based**: a sounding voice is a source with a direction and a gain, and the mixer knows nothing about output channels. A **renderer** turns those objects into bus channels, so an output format is always a render *target*, never something the engine holds. Playback installs a stereo renderer; an export installs whatever the chosen format wants and re-renders the same song through the same mixer.

The TSVM Audio Adapter's engine does not implement this yet.

### 11.1 Surround models

The song table's immutable `ss` flag selects one of three models, and it is immutable because it changes what the pan column *means*.

| Model | Meaning |
|---|---|
| 0 — stereo | The legacy two-accumulator path. The object bus is not allocated at all |
| 1 — planar | 360° panning on the horizon; elevation is forced to zero |
| 2 — spatial | The full sphere |

A planar or spatial song that uses only ordinary pan **MUST** render bit-identically to the same song in stereo mode. The stereo renderer therefore reuses the mixer's own `cos`/`sin` expression, and the object bus preserves the stereo path's factor order and accumulates in binary64. This is not an optimisation detail; it is the compatibility guarantee that lets a song change model without changing sound.

The guarantee is scoped to a **summed** position on the front arc (`channel_pan + note_pan`, TAUD_NOTE_EFFECTS.md §3a). The two pan spaces genuinely differ past that point — a stereo song's is a segment and saturates at its ends, a surround song's is a circle and turns — so a song that drives the sum beyond `$00`…`$FF` is no longer "using only ordinary pan" and the models are permitted to differ. In a surround song the effective direction is

```
azimuth = wrap(channel_azimuth + note_pan + envelope_pan_offset + pan_swing_bias + pitch_pan_bias
               + panbrello_offset + controller_pan)
elevation = channel_elevation + note_elevation
```

with the same addends as the stereo law, wrapping where that one clamps.

### 11.2 Angles

**Azimuth** is the 9-bit angle of the extended `S $8xxx` command: 512 units to a full turn, 0 = left, 128 = front, 256 = right, 384 = behind, increasing **clockwise** seen from above. Its low 8 bits are exactly the legacy pan byte, so pan `$00` / `$80` / `$FF` still mean left / centre / right and every ordinary pan write lands on the front arc.

**Elevation** is effect `X`'s signed byte: 128 units to 90°, −128 below, +127 ≈ above.

Both are continuous doubles, because the `Z` slide moves through them smoothly. Direction vectors use the AmbiX axes: +x front, +y left, +z up.

Each voice **glides** both, per sample, to the composed value above over the volume-change ramp (2 ms), as the stereo model does its pan: the azimuth the short way round the circle, the elevation in a straight line and re-aimed whenever its value moves. A step in either steps every channel's gain at once and clicks. A fresh trigger snaps both, so a note starts where it is placed.

Two folds matter and are **not** the same operation:

- **Audible downmix.** A full-circle azimuth folds onto the pan byte by *mirroring* the rear arc onto the front: two speakers cannot render front versus back, so the left–right axis is kept and the other dropped. The mapping is the identity on the front arc, which is what makes ordinary pan behave identically in every model.
- **Position display.** The orthogonal projection onto the listener's left–right axis, `−cos(elevation) × sin(azimuth)`, is the *shadow* a source casts on that line: overhead and directly-behind both read centre. A lane-header pan strip draws this, which is why it lines up with a radar dot above it.

### 11.3 The stereo renderer

Sources on the front arc hit the legacy pan law exactly. Behind the listener the image folds forward; elevation collapses it toward the centre, so at ±90° a source is dead centre — the only choice that stays continuous at the poles.

```
p    = fold_to_pan(azimuth)
pan  = (elevation = 0) ? p : 128 + (p − 128) × cos(elevation)
left = cos(π·pan ÷ 512),  right = sin(π·pan ÷ 512)
```

### 11.4 Multi-channel samples

A multi-channel sample is **not** a set of speaker feeds. Each channel is placed as its own source, at an ITU-style angle offset from the source's own direction, as a rigid body aimed at the source — so a stereo pair keeps its 60° width however high the source flies, instead of collapsing at the poles the way a plain azimuth offset would.

| Channels | Offsets from the source direction (WAV channel order) |
|---|---|
| 1 | 0° |
| 2 | −30°, +30° (BS.775's equilateral triangle) |
| 4 | −30°, +30°, −110°, +110° |
| 6 | −30°, +30°, 0°, 0°, −110°, +110° |
| 8 | −30°, +30°, 0°, 0°, −90°, +90°, −135°, +135° |

Only mono and stereo are reachable today, since the sampler plays at most two pool spans; the placement *rule* is what this section pins down.

In the **stereo** model, multi-channel samples take a simpler path: each channel goes through the equal-energy pan law on its own side, so a stereo sample whose channels are identical renders bit-for-bit like the mono sample it was made from, and the pan column behaves as a mixer balance — hard left silences the right channel. A matrix-mode (mid/side) pair decodes to `L = M + S`, `R = M − S` **before** the filter and the voice effects, so those act on speaker feeds.

### 11.5 The `Z` slide

`Z` rotates a source toward the target set by effect `4`, along the **great circle**, at constant angular velocity — a spherical linear interpolation — by at most `argument ÷ 16` azimuth units per tick (the argument is in effect `X`'s units, which are half the engine's).

Identical directions do nothing. **Antipodal** directions, where the great circle is undefined, take the clockwise path, matching effect `P`'s rule; if the source is straight up or down, the rotation goes through its own azimuth instead.

### 11.6 Ambisonic rendering

The reference ambisonic renderer encodes to real spherical harmonics up to order 3, **SN3D normalised and ACN ordered** — the AmbiX convention. A `planar` variant keeps only the **sectoral** harmonics (`|m| = l`), giving 7 channels at order 3 instead of 16.

That variant is an internal scene basis, **not** a file layout: a written AmbiX file **MUST** carry the complete `(order + 1)²` set, encoded from the full basis. Zero-filling the channels the planar variant drops would be a different scene, because a horizontal song still excites the zonal harmonics — ACN 6 is `(3z² − 1) ÷ 2 = −½` at ear level, not zero.

Its stereo monitor decode is the classic coincident cardioid pair at ±90°: `L = (W + Y) ÷ 2`, `R = (W − Y) ÷ 2`.

### 11.7 Other render targets

Everything below is a render *target* in the sense of §11: the same song, the same mixer, a different renderer. None of it changes what a file means, so an implementation **MAY** offer any subset — but where it offers one of these, these are the rules.

**Speaker layouts.** Sources pan pairwise around the horizontal ring — constant power between the two speakers that bracket the azimuth, exact at every speaker — at the BS.775 / BS.2051 angles (±30° front pair, centre ahead, ±110° surrounds; 7.1 splits those into ±90° sides and ±135° rears). Elevation, which no such layout can reproduce, blends the source toward an even spread over the ring as it climbs, reaching fully diffuse at the poles: level-preserving and continuous, the n-speaker generalisation of the stereo fold's collapse toward the centre. The LFE channel receives **nothing**; there is no bass-management stage defined here.

**Binaural monitoring.** An implementation **MAY** monitor a surround song through a head model so that elevation and front/back are audible on headphones — without it, composing a height is composing something the composer cannot hear. It is a *monitor*, not a rendering rule: the stereo output an implementation writes or plays by default is still the fold of §11.3, and nothing about a file depends on the head model chosen.

The reference implementation encodes the objects into an order-3 ambisonic scene — the same SN3D/ACN basis as §11.6, so the monitor bus *is* a B-format scene — and decodes that scene to two ears with a **measured spherical-harmonic HRIR set**: one FIR per ambisonic channel, and both ears out of one pass, because mirroring a listener left↔right negates every harmonic with `m < 0` and leaves the rest alone. So `L = Σ_{m ≥ 0} + Σ_{m < 0}` and `R = Σ_{m ≥ 0} − Σ_{m < 0}`, over the per-channel convolutions. The set used is GoogleVR/SADIE's (16 channels × 256 taps at 48 kHz, Apache-2.0), rate-converted if the engine is not running at 48 kHz. Interaural delay, head shadow and the pinna's spectral cues arrive with the measurements; there is no parametric head model, and no per-source filtering at all.

A planar song decodes only the harmonics that survive on the horizon (`l − |m|` even — 10 of the 16 at order 3). Unlike §11.6's sectoral variant that is not an approximation: the six dropped harmonics are identically zero for every source a planar song can place, so the decode is sample-for-sample the spatial one.

One scalar calibrates the set so that a source dead ahead leaves the head carrying exactly the power the pan law of §11.3 gives it. Every other direction keeps whatever level the measurements say — a real head is a few dB quieter behind and below, and that difference is itself a direction cue, not an artefact to flatten.

## 12. Output stage

The mix accumulates in binary64 — every instrument with a mixing chain through its own bus first ([§12.4](#12-4-instrument-mixing-chains)) — narrows to binary32, passes through the song's mastering chain, is clamped, and is dithered to 8 bits. The order matters: a chain downstream of the clamp would have nothing left to work on, and a chain upstream of the Amiga filter ([§10.4](#10-4-the-post-mix-amiga-chain)) would be shaping a signal the device never delivers.

### 12.1 The mastering chain

The chain is declared per song in the `sMst` Project-Data section (**Taud File Format** §9.12) and a conforming player **MUST** honour it: it is part of how the song sounds, not editor state. A song that declares no chain, or declares one with every stage switched off, renders exactly as it would without this section — implementations **SHOULD** skip the stage entirely in that case, which is also what keeps such a song bit-identical to a render made before this section existed.

Parameters are stored as binary32 and coefficients are computed from them in binary64. Every stage has its own on/off switch, plus one for the chain as a whole, and the order is FIXED:

```
trim → high-pass → equaliser → compressor → stereo width → limiter → output gain
```

**Trim** and **output gain** are plain multiplications by `10^(dB ÷ 20)`. The output gain is applied AFTER the limiter, so it can push the signal back over the ceiling; that is deliberate and is the composer's decision to make.

**High-pass** is a Butterworth response at the declared corner: one RBJ high-pass section at Q = 0.7071 for the 12 dB/octave slope, or two cascaded at Q = 0.5411961001461969 and Q = 1.3065629648763766 for 24 dB/octave.

**Equaliser** is four cascaded RBJ cookbook sections, Direct Form I, normalised to `a0`, with an independent delay line per channel. Band 1 may be a low shelf or a bell, band 4 a high shelf or a bell; bands 2 and 3 are always bells. A band that is switched off is not in the cascade at all.

**Oversampled** by `M` = 2, 4 or 8, the sections are designed for, and run at, `M` times the rate. A digital bell or shelf is squeezed as it nears half the rate it runs at; at 8× a bell keeps within a few hundredths of a decibel of the analogue one it stands for as far as 20 kHz. Each doubling is a half-band low-pass as two branches of first-order all-passes at the lower rate,

```
A0 = Π (a_i + z⁻¹) ÷ (1 + a_i z⁻¹) over the even i,   A1 over the odd i
up:    the input's sample gives A0's output, then A1's
down:  the pair (e, o) gives ½ (A0(o) + A1(e)),   each branch with a state of its own, up and down
1×↔2×:  a = 0.033397507751962825, 0.12629293897816382, 0.2605829484567784, 0.41588588562225604,
            0.5773502691896255, 0.7397073783559771, 0.9084031537541755
2×↔4×:  a = 0.04245470986526752, 0.17073985049749862, 0.39331989319032623, 0.7457135887202139
4×↔8×:  a = 0.05590735369653117, 0.2435296328043717, 0.6471531142902082
```

so that a cascade with nothing in it is an all-pass as far as 20 kHz: the resampling adds no response of its own, and no more than a tenth of a millisecond. A change of the oversampling clears the equaliser's state, and that of the resampling.

**Compressor** has a quadratic soft knee, computed and smoothed in decibels, and is feed-forward unless the feedback flag is set. The detector is **linked** across the pair — one envelope drives both channels, so the stereo image does not move — and reads either the frame's peak, `max(|L|, |R|)`, or its RMS through a 10 ms one-pole average of `(L² + R²) ÷ 2`. With `over = level_dB − threshold` and a knee width `W`:

```
reduction_dB = 0                                             over ≤ −W/2
             = −(1 − 1/ratio) · (over + W/2)² ÷ (2W)         |over| < W/2
             = −over · (1 − 1/ratio)                          over ≥ W/2
```

The running reduction chases that target through a one-pole whose coefficient is `1 − e^(−1 ÷ (ms ÷ 1000 × rate))`, using the attack time when the target is lower than the current reduction and the release time otherwise. The make-up gain multiplies the result. A detector level below −120 dBFS reads as −120 dB.

In **feedback** the detector reads the compressor's own output, before the make-up: the level `x` above, peak or RMS, plus the gain as it stands. Its gain computer is the same curve turned round to that side, so a steady level settles exactly where the feed-forward one does; on the way there, every decibel the gain falls is one the detector no longer hears, and above the knee the loop answers `ratio` times faster than its times say. With `G` the curve above as a function of the input's level, `T` the threshold, `s = 1 − 1/ratio` and the attack or the release coefficient `c` chosen as above (by `G(x)` against the reduction `g`), the step is

```
g ← (1 − c) · g + c · G(u),   u the level that solves  u + k · G(u) = x + k · g,   k = 1 − c
```

— the loop solved for this sample, never run a sample late, which at a high ratio and a short attack would oscillate. With `q = x + k·g − T`:

```
G(u) = 0                                             q ≤ −W/2   (q ≤ 0 with no knee)
     = −b · t²,  b = s ÷ 2W,
         t = 2(q + W/2) ÷ (1 + √(1 − 4kb(q + W/2)))   −W/2 < q < W/2 − k·s·W/2
     = −s · q ÷ (1 − k·s)                             above that
```

**Stereo width** scales the side signal: `M = (L + R) ÷ 2`, `S = (L − R) ÷ 2 × width`, then `L = M + S`, `R = M − S`. A width of exactly 1 **MUST** be the identity rather than that round trip.

**Limiter** is a look-ahead brickwall over a window of `D = round(0.001 × rate)` samples, and the construction is normative because the ceiling is a guarantee rather than a target:

1. For each frame compute the gain it would need to sit at the ceiling: `g = ceiling ÷ peak` when `peak > ceiling`, else 1. `peak` is `max(|L|, |R|)`, or — when the true-peak flag is set — the largest magnitude among the frame and the four points the 4× oversampler below interpolates around it, over both channels.
2. Take the sliding **minimum** of `g` over the last `2D + 1` frames.
3. Rate-limit that envelope's RISE with the release one-pole (falls are instantaneous).
4. Take the moving **average** of the result over the last `D + 1` frames.
5. Apply it to the audio delayed by `2D`.

Steps 2 and 4 together are what make overshoot impossible: every minimum the average covers is taken over a window that still contains the frame being emitted, so the mean can never exceed that frame's required gain, and the rise limit only lowers it further. A moving average alone does not have that property. The chain's latency is therefore `2D` frames whenever the limiter is on, and zero otherwise.

The true-peak oversampler is a 32-tap Hann-windowed sinc split into four 8-tap polyphase branches, each normalised to unity DC gain on its own:

```
h[i] = sinc((i − 15.5) ÷ 4) · (0.5 − 0.5 cos(2πi ÷ 31)),   i = 0…31
branch p uses h[4k + p], k = 0…7, divided by Σ_k h[4k + p]
```

A transport reset clears every delay line and envelope in the chain — see [§15](#15-transport-reset).

Everything above describes the chain acting on the **stereo pair** the output stage delivers. [§12.3](#12-3-multichannel-delivery) defines what the same chain means where the delivery has more channels than that.

### 12.2 Narrowing and dither

After the chain:

1. Convert each lane's frame to **binary32**, then clamp to ±1.0 **in binary32 space**. Clamping before narrowing gives different results at the boundary.
2. Store into a binary32 mix bus.

Quantisation to 8 bits is **noise-shaped dither**, per lane, with second-order error feedback:

```
feedback = 1.5 × e[n−1] − 0.75 × e[n−2]
dither   = 0.2 × (u1 − u2)                     u1, u2 uniform in [0,1)
shaped   = clamp(x + feedback + dither ÷ 127.5, −1, 1)
q        = clamp(round(shaped × 127.5), −128, 127)
out      = (q + 128) & $FF
e[n]     = shaped − q ÷ 127.5
```

Every arithmetic step in this loop **MUST** be evaluated in binary32, and the dither source **MUST** be the engine's own seeded generator, not the host's. Together those two rules are what make 8-bit output reproducible across implementations.

The uniform values are drawn as `(xorshift32() & $FFFFFF) ÷ 16777216`, which is exact in binary32.

### 12.3 Multichannel delivery

A file with more than two channels is not written from the pair of [§12.1](#12-1-the-mastering-chain): it is written from the channel bus of [§11](#11-the-spatial-model) — a speaker layout's feeds, or an ambisonic scene. An implementation that offers such a target and honours `sMst` **MUST** master it there, as a **multichannel master**: one chain, as wide as the bus, carrying the song's own parameters. This section is what that means. Everything not named here is exactly [§12.1](#12-1-the-mastering-chain).

**Trim, high-pass, equaliser and output gain** apply to every channel with the **identical** coefficients, each channel keeping its own delay lines. Identical is not a convenience: a listener's decoder is a fixed linear matrix, so filtering the channels and then decoding gives the same result as decoding and then filtering. A per-channel difference would be a filter on the *direction* rather than on the programme, which is a thing the parameters do not say.

**The compressor** runs one detector over **all** channels. In peak mode the frame's level is `max |x_c|` over every channel `c`; in RMS mode it is the one-pole average of `Σ x_c² ÷ N`. The resulting gain multiplies every channel. A per-channel envelope would pull the sound field about whenever one direction got loud — the same objection as the stereo detector's, and a louder one when the channels are speakers.

**Width becomes surround width on an ambisonic scene, and is skipped on a speaker layout.** The stereo stage keeps what the pair shares and scales how each side differs from it. An ambisonic scene has the same split of its own: **W** (ACN 0) is what every direction shares, and every other harmonic is direction. So on an ambisonic bus the stage — at the same place in the chain, under the same switch, skipped at exactly 1 — multiplies **every channel but W** by the width: 0 leaves the omnidirectional part alone, 1 is the identity, and above 1 every source is pulled further toward its own direction (as a side boost does on the pair, that puts anti-phase into the decoded feeds opposite each source). Scaling every harmonic of order ≥ 1 alike commutes with any rotation of the scene, and through the coincident pair of [§11.6](#11-6-ambisonic-rendering) — `L = (W + Y) ÷ 2`, `R = (W − Y) ÷ 2` — it **is** §12.1's width, so the scene and its stereo decode agree on it exactly. A speaker layout has no such split: a mid/side round trip over any two of its feeds would shear the field rather than widen it, and a mean over all of them is not a neutral middle on a front-heavy layout, so there the stage is skipped, and a chain whose only engaged stage is width leaves a speaker-layout file untouched.

**The limiter** is the construction of [§12.1](#12-1-the-mastering-chain) with `peak` taken as the largest magnitude over **all** channels — over every channel's oversampled points when the true-peak flag is set — and its gain applied to every channel. So the ceiling is a promise about the samples **in the delivered file**. It is not a promise about any particular decode of them: a decoder that sums channels may exceed it, and an ambisonic file's decoded speaker feeds routinely will. The latency is `2D` frames on every channel, as before.

**Numerically**, the channel bus carries binary64 throughout — [§12.2](#12-2-narrowing-and-dither)'s narrowing exists for the 8-bit device, which a multichannel file is not. The chain runs in binary64 and the samples narrow **once**, where the file is written, at whatever depth it is written in. No clamp is defined here; saturation is the writer's quantiser's business.

A multichannel master is **not** the multichannel form of the stereo master, and an implementation **MUST NOT** present it as one. The static stages do agree — identical linear filters commute with the fold of [§11.3](#11-3-the-stereo-renderer), and the width with the coincident decode above — but the dynamics cannot: the pair's detector reads the fold, the bus's detector reads the channels, and the two disagree wherever the fold is quieter or louder than the loudest channel. No single set of dynamics serves both deliveries. What a device **plays** is unaffected either way: that is still the pair.

### 12.4 Instrument mixing chains

An instrument whose record names an `IMix` block (byte 255; **Taud File Format** §9.15) does not mix its voices into the master directly. They sum into a **bus** — the instrument's own, or, in bus mode, the one it shares with every instrument naming the block — the block's chain runs over that bus, and the result joins the master. A conforming player **MUST** honour the chains, as it honours the mastering chain. This section is normative; the parameter ranges are the file format's.

**Engagement.** A block makes a bus only when it is enabled and holds at least one piece of equipment that is known and not bypassed. Any other block — and a byte 255 naming no block, or an invalid one — leaves the instrument on the plain path, and a song whose instruments have no engaged chain **MUST** render bit-for-bit as it would with no `IMix` section. (Routing through a bus changes the order of the additions even when the chain is an identity, which is why engagement is decided by the block's structure and never by its values.)

**Routing.** A voice mixes into the bus of the instrument the **note named**: the slot in the pattern cell (or the lane's last instrument). An FM rack's patch therefore passes through the rack's chain (its operators are operands and are never mixed), a formant instrument's through its own, a release instrument's voices ([§5.10](#5-10-release-triggers)) through the release instrument's, and an NNA ghost through the chain of the note it was. A **layered** metainstrument's voices — layer 0's and every layer child's — pass first through the chain of the **layer** each sounds, then through the named instrument's, then to the master:

```
voice of layer 1 ─▶ [layer 1's chain] ─┐
voice of layer 2 ─▶ [layer 2's chain] ─┼─▶ [named instrument's chain] ─▶ master
voice of layer 3 ─▶ [layer 3's chain] ─┘
```

Either chain may be missing. A layer whose block is not engaged mixes straight into the named instrument's bus. Under a named instrument whose block is not engaged, a layer's voices mix into the layer's own bus — the one its own notes use, in either mode — which joins the master as any instrument bus does. Where both have a chain, the layer's runs on a **layer bus** whose output is added, channel for channel and with no gain, into the named instrument's bus: one layer bus for each named instrument's bus a layer feeds, so a layer under two metainstruments with chains of their own has two, each with its own state; in bus mode one for each block and named instrument's bus, shared by every layer that names the block under it. Which layer a voice sounds is set at its trigger, and an NNA ghost keeps it; an instrument byte with no note, re-binding a sounding voice to an ordinary instrument, ends it, and the voice is routed by the named instrument alone.

**The two modes.** A block's mode decides what its instruments share. In **separate** mode (the status byte's `b` clear) every instrument naming the block has a bus and an instance of the chain of its own, with the same parameters: a compressor on one never reacts to another. In **bus** mode (`b` set) every instrument naming the block mixes into **one** bus, and one instance of the chain runs over their sum — a group bus: the compressor hears all of them together, and they share one delay line and one reverb. A block named by a single instrument sounds the same either way, bit for bit. Each playhead has its own buses and instances in both modes. Changing a block's mode keeps the bus of its lowest-numbered instrument, with its state, so a tail already ringing carries on.

**The gain structure.** A voice adds to its bus exactly what it would add to the master — every per-voice gain, the pan law (or, in a planar or spatial song, its gains into the song's channel layout) and the ramps — **except** the playhead's global × mixing × master volume. The bus's output is multiplied by that product as it is added to the master. The chain is an insert ahead of the master fader. A block's harmonic filter is the one piece that is not on the bus: it filters each voice on its way there (`harm`, below).

**The bus** is in the song's channel layout: the stereo pair in a stereo song, the object bus's channels of [§11](#11-the-spatial-model) in a planar or spatial one, filled with the same gains the voice would have put on the master bus. It is **stereo** — the stereo-only behaviour below applies — when it has two channels that are a left/right pair (a stereo song, or the device's own stereo render of a surround one). On any other bus the channel swap, the unison's spread and the delay's ping-pong are skipped, and the mix tool's width is surround width on an ambisonic bus (its channel 0 being W, as on the object bus) and skipped on any other; every filter runs on every channel with identical coefficients; every dynamics detector reads all channels linked, as [§12.3](#12-3-multichannel-delivery)'s do.

**When it runs.** The mixer cuts a chunk into spans at its ticks ([§2.1](#2-1-ticks-and-rows)). For each span, every voice is mixed first; then every layer bus, ordered by its lowest-numbered layer and then by the slot of the bus it feeds, runs its chain over the span and adds its output to that bus; then every other bus, in **ascending slot order** — a shared bus at the slot of its **lowest-numbered** instrument — runs its chain and adds its output to the master. A chain's output **MUST NOT** depend on where spans are cut: every state, counter and phase below advances per sample. A note that starts on an instrument (a trigger at the span's first frame) is seen by its bus at the top of that span, which is where a retriggering LFO restarts; on a shared bus, a note on **any** of its instruments restarts it, once however many started in the span. A layered note also restarts the LFOs of the bus each of its layer voices mixes into.

**Idle.** A chain is **idle** until a voice first writes a non-zero sample into its bus, and processing starts at that sample. After `M + round(0.05 × rate)` consecutive samples whose input is exactly zero and whose output is below 2⁻²⁴ on every channel — `M` being the sum of the delay memory of every piece in circuit (a tape delay's whole 4-second line, a reverb's lines, diffusers and pre-delay, the unison's window, the limiter's look-ahead) — the chain goes idle again: its state is cleared and its output is exactly zero from the next sample until a voice feeds it. While idle, its LFOs and the tape delay's wow and flutter keep time. This is a rule of the engine, not an optimisation: the tail it removes lies below −144 dBFS, and an implementation **MUST** cut it at the same sample.

**Wet/dry.** Where a piece has one, its output is `wet × (1 − d) + dry × d`, `d = dry amount ÷ 255`, where `dry` is the piece's input — except a multiband compressor's or transient shaper's, whose dry signal is its bands summed **unprocessed** (the input through every crossover's all-pass), so the mix does not comb at the crossovers.

**Bypass.** Bypassed and absent equipment is not processed at all: its state does not advance. A piece coming (back) into the chain starts from a cleared state.

**Determinism.** Everything that accumulates is integer arithmetic on 16.16 quantities, exact in binary64 (and in a 64-bit integer): LFO phases, the unison's sweeps, the tape delay's glide, its wow and flutter. Filters and envelopes are binary64. Coefficients are recomputed from the binary32 parameters in binary64.

**The LFO.** A U32 phase, 2³² per cycle, advanced every sample by

```
Hz:    inc = floor(R · 2^16 / fs)                     R the 16.16 rate in hertz
sync:  inc = floor(2^51 · bpm / (5 · P · fs))          P the 16.16 period in quarter ticks
```

(the second needs 64-bit integers), capped at 2³¹ − 1. A tick is `fs × 2.5 ÷ bpm` samples and a quarter tick a quarter of it. The waveform at phase `φ = phase ÷ 2³²`: sine `sin 2πφ`; triangle `4φ` / `2 − 4φ` / `4φ − 4` over the quarters; square `+1` then `−1`; saw up `2φ − 1`; saw down `1 − 2φ`; random — a value held for a cycle, drawn at each wrap as `2 · x ÷ 2³² − 1` from the LFO's own xorshift32 (13, 17, 5) seeded with `$9E3779B9` at reset; **smooth random** — the same draws, glided between: `from + (held − from) × (1 − cos πφ) ÷ 2`, where `held` is the last value drawn and `from` the value the LFO set out from, so it arrives at each draw as its cycle ends and never jumps. At each wrap smooth random sets `from` to `held` and draws again. A reset sets `from` and `held` to 0 and, on smooth random, draws at once (so it sets out from 0 straight away, where random holds 0 for its first cycle); a change of waveform to smooth random sets `from` to the LFO's value of that moment and draws. A retrigger sets the phase to 0; on smooth random it first sets `from` to the value of that moment, so the glide carries on from there to the same target. The cosine is the engine's own (`js_cos`), so the curve is the same bits everywhere. The modulated parameter is `value × (1 + depth × lfo)`, clamped to its range, re-evaluated every **16 samples** on a free-running per-piece counter.

**`harm`.** Every voice that mixes into a bus whose block holds the harmonic filter in circuit — in either mode — passes through a filter of its **own** on the way: each channel of the voice (one, or a stereo sample's two) as it leaves the voice, after the voice's own filter and colouring and before every gain the mixer applies, so what the voice adds to the bus is computed from the filtered sample where it would have used the sample. The dry taps below keep the unfiltered one. The filter takes each harmonic of the voice's **root** out of the sound, and puts back as much of it as the harmonic's gain says.

The root at a sample is

```
f₀ = 261.6255653005986 · |r| · fs / S · 2^(c / 1200 − d / 4096)
```

evaluated left to right, the power the engine's own — `r` the playback rate the voice read that sample at (every pitch movement and the song's tuning are in it, [§3.2](#3-2-playback-rate)), `S` the rate of its sample (a chip's or a formant source's C2SPD), `d` the sample's detune and `c` the root offset. A detune is how a sample is tuned to the note, so the root is the pitch the voice **plays**, not the recording's. A voice with no rate or no sample rate has no root and passes unfiltered.

Harmonic `n` (1…k) has the **amount** `a = (10^(G ÷ 20) − 1) · (1 − dry ÷ 255)`, `G` its gain (`a = −(1 − dry ÷ 255)` at −∞), and the multiple `m = n · √(1 + B · n²)` (`B` the stretch, the square root exact). An active harmonic keeps a U32 phase `θ`, per channel two complex states `u` and `v`, and three numbers of its own: a power `P`, a **correction** `δ` in hertz and an **age** — all 0 to begin with. At a sample its frequency is `f = m · f₀ + δ`, and it is **active** when `a ≠ 0` and `0 < f < 0.45 fs`, weighted `ω = min(1, (0.45 fs − f) / (0.05 fs))` — so a harmonic gliding up to the top of the band fades out of the filter rather than leaving it at a stroke. A harmonic that is not active is held: its states, `P`, `δ` and age are cleared to 0 and its phase does not move. Each sample, with

```
α = 1 − e^(−(0.3141592653589793 · W / fs) · f₀)            W the width; 0.3141… = 2π · 0.05
s = T[j] + (T[j + 1] − T[j]) · q     j = θ >> 20, q = (θ & $FFFFF) / 2^20
c = the same at θ + 2^30 (mod 2^32)
T[i] = sin((6.283185307179586 · i) / 4096), i = 0…4096, the engine's own sine
```

every channel `x` of the voice becomes `y`, starting at `y = x` and, for each active harmonic in ascending `n` — **in series**, each taking its harmonic from what the ones below it have left —

```
z = (y · c, −(y · s))                    the running sample turned down by the harmonic's phase
u ← u + α · (z − u),  v ← v + α · (u − v)   componentwise
y ← y + (a · ω) · (2 · (v_re · c − v_im · s))
```

after which `θ ← θ + floor(f · 2^32 / fs)` (mod 2^32), evaluated left to right. `v` is the harmonic as heard turned down to 0 Hz and smoothed, and `2 · Re(v · e^(iθ))` that harmonic turned back up; taking it away is a notch that follows the note — through a slide, a vibrato, an envelope — with nothing to recompute. Its width is constant in hertz, a twentieth of the root at width 1, so every harmonic is cut alike and its neighbours are left alone; in series a removed harmonic is an exact zero of the whole, which no other harmonic's filter can leak back.

A recording's partials are seldom exactly where its note says — a sample a few cents out of tune, a string's own stretch — and a notch is only as deep as it is on target. So each harmonic **finds** its partial: when `v` still turns, the partial is off by as much, and the harmonic moves there. After the channels, with `v′` each channel's `v` before this sample's update,

```
X = Σ over the channels of Im(v · conj(v′)) = v_im · v′_re − v_re · v′_im
Q = Σ over the channels of |v|²
P ← P + α · (Q − P),  age ← age + α
if P > 10^−14 and age > 4:  δ ← clamp(δ + ((0.1 · fs) · α) · (X / P), −0.025 · W · f₀, +0.025 · W · f₀)
```

— a frequency-locked loop that listens only once the harmonic's filter has settled (four of its time constants: before that `v` turns as the filter fills, and the loop would chase it), and reaches half the filter's width from the note's harmonic and no further. A partial within reach is taken out some 60 dB deep whether the recording is in tune or a few cents out; one beyond it — far out of tune — is not chased, and a wider filter reaches further. A notch needs a few dozen periods of the root to close, as any filter that can tell neighbouring harmonics apart does: a narrower width cuts deeper and later.

A voice's states and phases are cleared when it triggers a note or retriggers one — not by a glide or a slide — and whenever the filter comes (back) into circuit, as any piece's. An NNA ghost takes its note's on with it. A layer's voice is filtered by its own root, by every harmonic filter on its route ([Routing](#12-4-instrument-mixing-chains)): its layer's, then the named instrument's, each with states of its own, both on the way into the first bus — the filter is the one piece that sees voices, so the named instrument's comes before the layer's bus rather than after it. An FM rack is filtered by the root of the voice it sounds on.

**`itrm`** multiplies by `10^(dB ÷ 20)`.

**`expd`.** A downward expander, and below its floor a gate, over every channel alike. Each sample its **key** is the bus, or — the key-filter bit set — every channel of the bus through an RBJ high-pass at the key low cut and then an RBJ low-pass at the key high cut (both Q = 1/√2; the key is only listened to, never heard). The detector reads the key linked: **peak**, the largest `max |k_c|` of the last `W = max(1, round(0.025 × fs))` samples, this one included (0 before a reset), as `tsh1`'s; or **RMS**, `m ← m + (Σ k_c² ÷ n − m) · onePole(10 ms)` and its square root, as the compressor's. Its level `L = 20 log₁₀ level` (−120 at or below 10⁻⁶). The piece is **shut** from a sample with `L < floor` until one with `L ≥ floor + hysteresis` (open at reset; with a floor of −∞ never shut). The **target** gain is `−range` while shut; otherwise `−min(range, (threshold − L)(ratio − 1))` below the threshold and 0 at or above it. The gain `g` (dB, 0 at reset) then moves: when `target ≥ g`, `g ← g + (target − g) · onePole(attack)` and the hold count is set to `round(hold × fs ÷ 1000)`; otherwise, while the hold count is above 0 it is counted down and `g` stays; once it is 0, `g ← g + (target − g) · onePole(release)`. Every channel is multiplied by `10^(g ÷ 20)`. Silence is below every threshold and floor, so the gain closes on it like on anything quiet — until the chain goes idle (above), which resets it: the first sound after that finds it open, at 0 dB.

**`equ1`, `equ2`** are the enabled bands' RBJ sections in band order (Direct Form I, normalised to `a0`, as in §12.1), oversampled as [§12.1](#12-1-the-mastering-chain)'s equaliser is. A bell, a shelf and a notch are one section at the band's Q; a 12 dB/octave cut is one section at the band's Q; a steeper cut is `k = slope + 1` Butterworth sections at `Q_i = 1 ÷ (2 cos((2i − 1)π ÷ 4k))`, the band's Q unused.

**`comp`.** One band: [§12.1](#12-1-the-mastering-chain)'s compressor, feed-forward or feedback, its detector linked across the bus ([§12.3](#12-3-multichannel-delivery)), make-up included. `k` bands: band 1 is the Linkwitz–Riley 4th-order low-pass (two RBJ low-pass sections at Q = 1/√2) at crossover 1 of the input; the rest is the matching high-pass; band 2 is the low-pass at crossover 2 of that rest, and so on; band `k` is what remains. Band `j < k − 1` then passes through an RBJ all-pass at Q = 1/√2 at every crossover after `j`'s own, so every band carries the same phase. Each enabled band is compressed by its own detector and gain computer; a disabled band passes unprocessed. The bands are summed.

**`tsh1`.** One band is the whole signal; `k` bands are split exactly as `comp`'s are, each enabled band shaped by its own detector and envelopes, a disabled band passing unprocessed, and the bands summed. A band is blind to level: it moves a note's attack and its decay by the same amount however loud the note is. Each sample, its level `ℓ = max |s_c|` over the bus's channels, and its **peak** `P`, the largest `ℓ` of the last `W = max(1, round(0.025 × fs))` samples, this one included (`ℓ` is 0 before a reset) — a window longer than half a cycle of any tone down to 20 Hz, so a steady sound has a steady `P`. Two envelopes follow it, both 0 at reset: `S ← S + (P − S) · a` when `P > S`, else `S ← P`, `a = onePole(attack time)`; `L ← L + (P − L) · r` when `P < L`, else `L ← P`, `r = onePole(sustain time)` — `onePole(t) = 1 − e^(−1 ÷ (t ÷ 1000 × fs))`, as the compressor's. The **transient** is `1 − S ÷ P` (0 when `P = 0`): 1 when a note starts, falling to 0 as `S` catches up. The **sustain** is `1 − P ÷ L` (0 when `L = 0`): 0 while the level holds or rises, growing while it falls away from `L`. The band's dynamic gain `e` (dB, 0 at reset) glides toward `attack × transient + sustain × sustain` through `e ← e + (target − e) · onePole(1 ms)`, and the band is multiplied by `10^((e + output) ÷ 20)`, every channel alike. `e` is what the meter reads.

**`deq1`, `deq2`.** The enabled bands in index order, in series. Each band is a **sidechain** and an **actor**. The SIDECHAIN hears its input through an RBJ low-pass (band 0), high-pass (band 1) or constant-peak band-pass (bands 2…5) at the sidechain frequency and Q, takes the level `max |s_c|` over the channels, `L = 20 log₁₀ level` (−120 below 10⁻⁶), `amount = min(range, (L − threshold)(1 − 1/ratio))` when positive, else 0, and moves the band's dynamic gain `e` toward `−amount` (a cut) or `+amount` (a boost) through a one-pole — the attack coefficient when the target is farther from 0 than `e`, the release otherwise. The ACTOR — RBJ low shelf, high shelf or bell at the band's frequency and Q — has gain `static + e × 10^(actor ÷ 20)` (`actor` the band's actor gain in dB; at 0 the product is `e` exactly), its coefficients recomputed every 16 samples on the piece's counter, and filters every channel. Oversampled by `M` ([§12.1](#12-1-the-mastering-chain)), every channel goes up before the first band and comes down after the last, and the ACTORS run at `M` times the rate. The sidechains, the envelopes and the counter keep to the rate itself: a sidechain hears the first of every `M` samples, which is the signal at that rate, as nothing above it was ever in there.

**`satu`.** `u = x · 10^((input + drive) ÷ 20) + bias` and the output is `(f(u) − f(bias)) · 10^(output ÷ 20)`, with first-order antiderivative anti-aliasing: `f̄ = (F(u[n]) − F(u[n−1])) ÷ (u[n] − u[n−1])`, or `f((u[n] + u[n−1]) ÷ 2)` when `|u[n] − u[n−1]| ≤ 10⁻⁵` (`u[−1] = bias`). Curves, with `F(0) = 0`: tape `f = tanh u`, `F = ln cosh u`; soft `f = 1.5(u − u³/3)` for `|u| < 1` else `±1`, `F = 1.5(u²/2 − u⁴/12)` inside and `|u| − 0.375` outside; hard `f = clamp(u, −1, 1)`, `F = u²/2` inside and `|u| − 0.5` outside; tube `f = tanh u` (`u ≥ 0`), `½ tanh 2u` (`u < 0`), `F = ln cosh u` and `¼ ln cosh 2u`; fold `f = sin u`, `F = 1 − cos u`. Then, after every curve and whatever the bias, the mix tool's DC blocker (`mxtl`, below): `y = x − m`, then `m = a · x + (1 − a) · m`, `a = 6.3 × 3 ÷ fs`, `m` per channel and cleared at reset — before the output gain, so that an offset the curve, the bias or the input itself leaves never reaches a limiter further down the chain.

**`unis`.** Voice `k` of `n` sits at `p_k = (1 − s) · v_k + s · b_k`, with `v_k = 2k ÷ (n − 1) − 1` and `b_k` the `k ÷ (n − 1)` quantile of the raised-cosine distribution `F(x) = (x + 1)/2 + sin(πx) ÷ 2π` (found by 64 bisections); below four voices `s` is 0. Every 16 samples, `c = clamp(detune × (1 + depth × lfo), 0, 100)` and `w = clamp(width × (1 + depth × lfo), 0, 1)` from the two amounts' LFOs, and the **origins** `o_c` and `o_w`, each its own LFO × its depth (0 in a version-0 payload); voice `k` gets ratio `r = 2^((p_k + o_c) c ÷ 1200)`, sweep increment `round((1 − r) · 2³² ÷ W)` (a signed integer) and pan `clamp((p_k + o_w) w, −1, 1)`, so that a copy never passes the side, `W = round(0.025 · fs)`. Each voice is a pitch shifter over a delay line holding the bus: a U32 sweep phase `ψ` (initially `k · 2³² ÷ 8`), two taps at delays `2 + W ψ/2³²` and `2 + W ψ'/2³²` (`ψ' = ψ ± 2³¹`), read by 4-point Hermite interpolation and weighted `sin²(πψ/2³²)` and its complement (from a 4097-entry table, linearly interpolated). On a stereo bus a voice at pan `q ≥ 0` gives `(L(1 − q), R + Lq)`, at `q < 0` `(L + R(−q), R(1 + q))`. The voices sum ×`1/√n`. The origins' random streams are seeded with `$7F4A7C15` (the detune's) and `$3C6EF372` (the width's), so that neither draws the values of the other or of the amounts' LFOs.

**`verb`.** Eight delay lines of `round(N_i × (0.15 + 0.85 size) × fs ÷ 48000)` samples (at least 16), `N = 2473, 2767, 3217, 3557, 3907, 4127, 4639, 4999`, each read, damped by a one-pole `z += (v − z) a`, `a = 1 − e^(−2π damping ÷ fs)`, and scaled by `g_i = 10^(−3 len_i ÷ (decay · fs))` (a version-1 payload changes this step, below), then mixed by the Householder matrix `I − ¼·11ᵀ` and written back with `½ ×` the input. The input first passes a pre-delay of `floor(P · fs ÷ 2^16)` samples and four Schroeder all-passes (`245, 371, 479, 605` samples at 48 kHz, gain ½). A stereo bus feeds L to the even lines and R to the odd ones, each through diffusers of its own, and takes `L = ½(o₀ − o₂ + o₄ − o₆)`, `R = ½(o₁ − o₃ + o₅ − o₇)` from the lines' raw outputs; any other bus feeds the mean of its channels and gives channel `c` `±½ o_(c mod 8)`, negative for `c ≥ 8`.

A version-1 payload has the decay in `k` **bands**, and each line loses every band at the band's own rate: what it reads, `v`, passes, in this order, the high damping if it is in (the one-pole above); the low damping if it is (`z' += (v − z') a'`, `a'` by its frequency, and `v − z'`); the gain `g_i`; and, for each crossover `j` in ascending order, an RBJ high shelf at Q = 1/√2 (Direct Form I, normalised to `a0`) of `d_(j+1) − d_j` decibels, where `d_j = −60 len_i ÷ (decay · fs · time_j)` is the band's loss a pass. `g_i` is `10^(d_0 ÷ 20) ÷ √O`. `O` is the most the gain and the shelves together exceed the slowest band's gain by, as a power ratio — never under 1 — over the frequencies `f = 0.25 · 2^(n ÷ 6)` below `0.49 fs`, each shelf's power gain there being `r(1 + r x²) ÷ (r + x²)` with `r = 10^((d_(j+1) − d_j) ÷ 20)` and `x = (tan(πf ÷ fs) ÷ tan(πF_j ÷ fs))²`, `F_j` its crossover. Shelves of very unequal height whose crossovers nearly touch can add up to more than any band asks for, and a pass that gains would never end; for bands that leave each other room `O` is 1. With one band there are no shelves, and `g_i` is as above.

**`dlay`.** The target delay, in 1/65536 samples, is `T · fs` (seconds) or `floor(P · fs · 5 ÷ (8 · bpm))` (quarter ticks), clamped to 2…(line − 8) samples; the line holds 4 seconds. The current delay `d` glides to it: each sample, `d += trunc((t − d) ÷ 2048)` while `|t − d| ≥ 2048`, then `d = t`. The read position is `d ÷ 65536` plus `wow · (0.002 fs sin 2πθ_w + 0.00015 fs sin 2πθ_f)` (at least 2), `θ_w`, `θ_f` U32 phases at 0.5 and 6.5 Hz (16.16), read by Hermite interpolation. The feedback is the read sample × feedback, through an RBJ high-pass at the low cut and an RBJ low-pass at the high cut (both Q = 1/√2) and `tanh(g x) ÷ g`, `g = 10^(drive ÷ 20)`; each channel writes its input plus its own feedback — or, ping-pong on a stereo bus, L writes `(L + R) ÷ 2 +` R's feedback and R writes L's (the echoes go L-R-L-R); with **right first** the sides trade places, R writing `(L + R) ÷ 2 +` L's feedback and L writing R's (R-L-R-L). The wet output is what was read.

**`limi`** is the input gain, then §12.1's limiter with the declared ceiling, release and peak mode over every channel of the bus. Its `2D` look-ahead delays the instrument by `2D` frames; the engine does **not** compensate the other instruments.

**`mxtl`.** First, when its remove-DC flag is set, every channel passes a DC blocker — the Opus encoder's `dc_reject` at 3 Hz: `y = x − m`, then `m = a · x + (1 − a) · m`, with `a = 6.3 × 3 ÷ fs` (6.3 standing in for 2π, as Opus writes it; the float build's `VERY_SMALL` denormal guard is not part of it) and `m` per channel, cleared at reset. Then, on a stereo bus: swap, then width as §12.1 defines it (skipped at exactly 1), then gain, each channel's negated where its invert flag is set. On an ambisonic bus: surround width as §12.3 defines it (every channel but W × width; skipped at exactly 1), then the gain, negated on every channel when **both** invert flags are set. On any other bus: that gain alone.

What the editor's taps report — a stem export, the master strip's analysis bus — is the voices' dry contribution, before any chain.

## 13. Determinism

The engine has two random streams, and they serve opposite purposes.

- **The dither PRNG** is a 32-bit xorshift seeded to a constant per engine instance. It is deterministic by design: two runs of the same song produce byte-identical 8-bit output.
- **The musical randomness source** backs the random LFO waveform, the per-trigger volume and pan swing, the sample modifications' jumps and scatters, funk repeat's two random walks, and the turns of a random-mode keyboard map ([§5.4](#5-4-patch-resolution)) — so a render of a song with one is reproducible when the source is seeded. In production it is the host's uniform generator, so a song using volume swing sounds slightly different on every play — which is what swing is *for*.

An implementation **MUST NOT** call the host's random generator directly from engine code; both streams **MUST** be injectable, or conformance testing against a reference render becomes impossible. A song that uses neither swing nor the random waveform renders deterministically.

Under those conditions, and with the numeric rules of [§12](#12-output-stage), independent implementations agree **bit-for-bit** — both on the pre-dither float bus and on the dithered 8-bit output. That is the conformance bar this specification sets: with both streams seeded alike, an implementation reproduces the reference implementation's renders exactly.

## 14. Interrupts and the host interface

Note words `$0010`…`$001F` are **interrupt markers**: they produce no sound and have no built-in behaviour. Processing one latches bit *n* in the playhead's pending-interrupt mask, together with a 16-bit **argument** the song chose.

The argument is the `:` effect on the marker's own row ([Note Effects](TAUD_NOTE_EFFECTS.md#xxxx-interrupt-argument-and-argument-extension)), read but not consumed — the same `:` still extends a `J`, `O`, `2` or `3` sharing the row. A row with no `:` fires with argument `0`. Where a row holds a `:` in **both** effect slots, the engine **MUST** take the first slot's and ignore the second's; with only one `:` the slot it sits in makes no difference. Nothing else on the marker's row is the interrupt's business — the instrument byte, the volume and panning columns and any other effect are ignored by it, and still do their own work.

An engine **MUST** keep one argument per interrupt, not one per fire. The host drains the mask with a **read-to-acknowledge** call that returns and clears it, and reads the arguments beside it; only the words whose bit the drain returned mean anything. Latching accumulates, so no fire is lost between drains, but repeated fires of the same interrupt between two drains collapse into one bit **carrying the last argument** — the semantics are edge-triggered and level-collapsed, on the argument exactly as on the bit. A host dispatches its own callbacks from the drained mask.

A sub-row **note delay** (`S $Dx`) defers a marker exactly as it defers a key-off or a note cut ([§5.2](#5-2-note-events)): the marker **MUST** latch at the tick the delay names and not at tick 0, carrying the argument it was written with, and `x ≥ speed` **MUST** discard it with the rest of the row's note event rather than firing it late or carrying it into the next row. One tick is 20 ms at the default tempo, which is well inside what a cue driven by an interrupt can be seen to miss. Either effect slot of a row may carry the delay and the `:` the other (a legacy-format row has only one); where a row names the delay twice, the first slot wins ([Note Effects](TAUD_NOTE_EFFECTS.md#s-dxny-note-delay-for-x-ticks-then-note-action-n-after-y-ticks)).

A transport reset clears the mask **and** the arguments ([§15](#15-transport-reset)); a stale argument outliving its bit would otherwise be delivered with the next fire that carries none.

Interrupts are how a song drives something outside itself: lighting cues, subtitle timing, game events. The reference host binding is taudplay's `setInterrupt(n, fn)`, which calls `fn(argument)`.

## 15. Transport reset

A transport reset restores a well-defined starting state, and getting its scope right prevents a family of "mysteriously lingering" bugs.

A **full reset** sets BPM 125, tick rate 6, global and mixing volume `$80`, clears the tuning, restores the tone and interpolation modes from the file's global behaviour flags, re-installs the surround model, clears the Amiga filter states, returns the mastering chain to neutral, deactivates every voice, empties the background pool, clears every per-voice effect and envelope state (funk repeat's loop window among it), and clears the per-instrument runtime state (invert-loop masks, filter overrides, the PSG instruments' `S $Axxx` overlays, and the keyboard maps' round-robin and random turns, [§5.4](#5-4-patch-resolution)).

A **play-from-row** reset is narrower and deliberately so: it resets row, tick and jump state, deactivates every voice, **empties the background pool**, clears the per-lane pattern-loop and Ditto state, reconstructs the Ditto arm state for the starting row, clears the per-instrument runtime state as the full reset does, returns every lane to its song-start position, volume and colouring (the bitcrusher and the overdrive among it), and clears the mastering chain's delay lines and envelopes and every instrument chain's state ([§12.4](#12-4-instrument-mixing-chains)) — but leaves the playhead's tempo and volumes alone, because a replay must keep the song's tempo. The chain's PARAMETERS are the song's and survive, like the tempo; its STATE is per-play, like the ghost pool. A compressor still holding six decibels of reduction from before a seek, and a look-ahead buffer still holding two milliseconds of the previous playback, are both the lingering-state bug this section exists to prevent.

Returning the LANES is not the same thing as leaving the playhead's tempo alone, and both halves matter. Lane volume and every panning axis (lane position and elevation, the note axis, the spherical slide target), glissando, the bitcrusher and overdrive settings (`8 $xyzz` and `9 $x0zz`, the clipper they share included) the `S $7x` per-note overrides and the lane's controllers ([§5.11](#5-11-lane-controllers)) are all written by the song's own effects and reset by nothing else — a trigger deliberately leaves them, since they belong to the lane rather than the note — so a play that does not clear them starts wherever the last one finished. What a reset **MUST NOT** touch is the host's own mixer: per-lane mute and fader levels belong to whoever is listening, not to the song, and a replay that silently unmutes a lane is its own bug.

Emptying the background pool is the part that is easy to omit and audible when omitted: a stop leaves ghosts active, and a replay resumes them. Both resets, and a stop, also **disarm** every note's release trigger ([§5.10](#5-10-release-triggers)): a note a stop or a seek silences was not let go, and its release does not sound when playback resumes.

Both resets — and the chase below — also return the playhead's **OPL chip clock** ([§5.5.2](#5-5-2-type-8-opl-instruments)) to 0, so a song played from a row meets the chip's envelope counter and LFOs exactly where a render from that row does.

A host loading a new document **MUST** perform a full reset before uploading it, and **MUST** then upload the song's own mastering chain — or the neutral one when the file declares none — and the file's instrument chains, or none. A full reset clears every instrument chain's state; their blocks, like the instruments, are the document's. Nothing in a file describes the lane state the previous song left behind, so a document loaded on top of another inherits its panning, its lane volumes and its mastering otherwise.

### 15.1 The chase

A play-from-row reset returns every lane to the song's start, which is right for a replay and wrong for a listener who asks to hear the song from its middle: a lane the song panned in its first bar plays from the centre, at full volume, at the song's starting tempo. A **chase** starts playback at a row in the state the song itself arrives there with. It runs in four steps.

1. **The song start.** Everything a freshly loaded song begins with: the position at cue 0, row 0, with the per-play state of a play-from-row reset; the song's own tempo, tick rate, global volume and mixing volume, which the host supplies, since the engine holds no song table; the tone and interpolation modes from the file's global behaviour flags; the Amiga LED filter off and the post-mix filter states cleared; every lane at its **power-on** state — every register, the effect memory, every LFO phase and counter as a lane that has never played has them, the three volume registers at the cell format's full scale — except the host's per-lane mute and fader levels; and the per-instrument runtime state (invert-loop masks, sample modifications, filter overrides) cleared. The jam bank, the tuning, the surround model and the mastering parameters are not touched.
2. **The walk.** From there the song runs exactly as playback runs it — the row event, the effects and the clocks of each of its ticks ([§2.1](#2-1-ticks-and-rows), a fine pattern delay's extra ticks included), then the row advance with its jumps, pattern loops, pattern delays and the cues' flow instructions — but **nothing is mixed**: no sample is read, no output frame is produced, and nothing clocked per sample advances (the extended sample-modification clock of [§8.5](#8-5-sample-modifications) among it). The walk stops at the **first** arrival at the target row, before that row's event; a pattern delay repeating a row is not an arrival.
3. **The fallback.** When the song's own path does not reach the row, the engine goes back to the song start and walks the cues **in their order** instead: every row of every cue once, up to the cue's row limit, ignoring the flow instructions, the halts and the `B`, `C` and `S $Bx` jumps, but still repeating a row for a pattern delay, which is not flow. It stops before the target row, or at the end of the target's cue when the row lies beyond it. The song's path has failed to reach the row when a halt cue ends it; when it enters a cue at a row and a speed (tick rate) it has entered that cue at before, for from there it repeats for ever: of all that decides the flow only the speed outlives a cue change, and it does decide it, as a command that `S $Dx` holds back is not reached in a row that is over before its tick; when it goes past the last cue that holds a pattern or an instruction while the target lies before that cue; or when 65 536 rows have gone by, which only pattern loops feeding each other for ever can cause.
4. **The hand-over.** The per-play half of a play-from-row reset: row, tick and jump state, every voice deactivated, the background pool emptied, the interrupt latch and its arguments cleared, the mastering chain's delay lines and envelopes and the OPL chip clock reset. The position is set to the target row, and playback applies that row as its first.

Everything else the walk wrote is kept: lane volume and every panning axis, glissando, the bitcrusher and overdrive, the `S $7x` overrides, the effect memory, the lane's instrument and note registers, its controllers, the pattern-loop and Ditto state of the target's cue, the per-instrument runtime state, and the playhead's tempo, tick rate and global volume. What the walk does not hand over is sound. A note sounding at the target row is not carried over — each lane is silent until its next note — and an interrupt the walk passes is dropped, not delivered.

Because nothing is mixed, the walk never sees a sample run out: a note it starts sounds until the song itself ends it — a cut, a fade, a key-off whose fadeout reaches zero, the next note. A tick-pass effect that acts only on a sounding voice, the lane-volume and panning slides among them, can therefore move a lane during the walk where playback would have found that voice already silent. An implementation **MUST** reproduce this rather than correct it: the chase is defined by the walk, not by a render, so that every implementation lands on the same state.

### 15.2 One row by itself

A host may ask for **one row** to be heard: the cursor's, each time a key is pressed. It names the cue and the row and supplies the song's own tempo, tick rate, global volume and mixing volume, as for a chase.

1. **Where it starts.** When the last row played so is over, or still going, and the row that follows it in the song — by the row advance of [§2.3](#2-3-row-advance), jumps and all — is the one asked for, playback goes on from there: every register stands as that row left it, and notes still ringing ring on into the new row. A row cut short so loses its remaining ticks and repetitions. Otherwise the row is **chased** ([§15.1](#15-1-the-chase)). For a cue that is no part of the song — a host's scratch cue, holding a pattern on its own — the walk is that cue's own rows from its first, in order, and nothing before them.
2. **The row** plays as it does in the song: its event, every tick, and a pattern delay's repetitions.
3. **After it** the position stays where it is, and the transport stops, but the notes do not. An **empty row** is applied on every lane whose cue slot holds a pattern, which ends what belongs to the row — slides, vibrato, retriggers, an arpeggio — as the next row of a song would, and the voices ring on as an audition does ([§2.2](#2-2-order-of-events)): envelopes, fadeouts and samples run to their end. A note that nothing ends rings until the next row asked for, a play or a stop. Pattern Ditto does not reach into it.

It **MUST** sound, to the sample, as the song does from a chase to that row with every other row empty.

## 16. Effects

The effect column is specified in full in the **Note Effects** reference, including per-effect memory cohorts, recall rules and the conversion tables for ProTracker, ScreamTracker 3, FastTracker 2 and ImpulseTracker sources. This document defines only the machinery those commands drive.

Opcodes are base-36 digit values: `0`…`9` are `$00`…`$09` and `A`…`Z` are `$0A`…`$23` — except `:` and the other symbols, which live in a second, ASCII-symbol opcode space (`$A0`…`$FE`, decoded as `opcode − $80`) opened once the base-36 one filled. A few carry engine-scope rather than voice-scope meaning and are worth naming here:

| Opcode | Scope | Engine effect |
|---|---|---|
| `:` | Row | On an interrupt row, that interrupt's argument ([§14](#14-interrupts-and-the-host-interface)); otherwise argument extension — hands its argument to whichever other effect shares the row, resolved once per row before either slot dispatches ([Note Effects](TAUD_NOTE_EFFECTS.md#xxxx-interrupt-argument-and-argument-extension)), and a bare no-op in a legacy-format song |
| `a`…`z` | Lane, the note | Play the note through an articulation of the project ([§5.12](#5-12-articulations)) |
| `/` | Voice | Put the volume and pan envelopes on a node each, and with a `:` beside it the pitch and filter envelopes ([§7.7](#7-7-envelope-position)) |
| `1` | Playhead | Set the global behaviour flags — tone mode and interpolation — from the argument's high byte |
| `5` / `6` | Instrument | Cutoff / resonance override, `$FFFF` to clear |
| `S $Axxx` | Instrument | Instrument Sound Control. On a PSG instrument, a register write into the instrument's run-time overlay ([§5.5.4](#5-5-4-type-9-psg-instruments)); on a formant instrument, `S $Afgr`, the note's vowel; on an FM rack, `S $Apsd`, operator *p*'s auto-vibrato for the note ([§5.5.1](#5-5-1-type-4-fm-racks)) |
| `7` | Lane, row-time | Pattern Ditto ([§5.9](#5-9-pattern-ditto)) |
| `8` / `9` | Voice | Bitcrusher / overdrive ([§10.1](#10-1-voice-effects)) |
| `A` / `T` | Playhead | Tick rate / tempo |
| `B` / `C` | Playhead | Order jump / pattern break, both resolved at row end |
| `V` / `W` | Playhead | Set / slide the song global volume |
| `4` / `X` / `Z $0xxx` | Voice | Spatial target, position and slide — ignored entirely in a stereo song |
| `Z $D000` / `Z $D100` / `Z $D11x` / `Z $DFxx` | Voice | Plumbing for imported songs: pause the tone portamento ([§6](#6-the-tick-pass)), take the row's instrument without a strike or let instrument numbers wait for the loop's end ([§5.2](#5-2-note-events)), place the envelopes ([§5.3.3](#5-3-3-a-strike-that-keeps-the-envelopes)). Every other `Z $Dxyz` **MUST** be ignored |
| `Z $Ffxx` | Voice | Funk repeat: walk the sounding loop window through the sample, `$f` picking the hop ([§8.4](#8-4-invert-loop-and-funk-repeat)) — a sampler command, live in every song |

## 17. Conformance summary

An implementation conforms when all of the following hold.

- Timing is accumulated per sample, with `samples_per_tick` recomputed every frame, so block size is not observable.
- Row events fire at the row boundary. Each tick's effects run as it starts, after the events of its boundary, and its clocks as it ends; the slides rest on a row's first tick, the oscillators, the tremor and the retrigger do not, and an oscillator steps before it is read.
- All playback state reads the trigger-time active views, never the live instrument record.
- The volume and pan envelope walker freezes on zero-duration nodes; the pitch and filter walker skips them, and seeds settle past leading ones.
- Every envelope, the volume one included, is read only when its `P` presence bit is set.
- The volume envelope's cut rule fires on a zero-valued terminator with no active wrap.
- NNA ghosts carry the complete voice state, including both filter topologies' delay lines.
- Duplicate Check runs before the NNA spawn and consults the *existing* voice's instrument; its lane type matches every note arriving on the lane, one without an instrument byte included, and types 1…3 never match such a note.
- A note cut, a delayed note event and its follow-up action fire at the boundary that starts their tick, before that tick's effects: `S $Dx` sounds exactly x ticks into its row.
- Sample ends and envelope cuts ramp out over 8 ms; volume changes ramp over 2 ms, and `current_mix_volume` snaps rather than ramps on a trigger.
- A fresh trigger separately fades `ramp_gain` in from silence over a ~⅔ ms half-cosine attack ramp, inherited by an NNA ghost spawned mid-ramp.
- Pitch glides toward the tick's target on an (interval × time) budget, so a vibrato is smoothed across the tick; an arpeggio's or glissando's step, and a portamento that goes most of the way in its first step, land at once; any other slide's or portamento's step glides over the whole tick however wide it is, a fine slide is heard across its row in equal shares a tick, a row event that moves the note keeps the vibratos and the pitch envelope, and a glide whose target moves restarts from where it stands.
- An OPL voice runs the chip at 49716.05 Hz on its playhead's chip clock, from the stated integer tables, with the note volume in its output operators' attenuation, and is read back by linear interpolation; a retrigger its New Note Action cuts keys the same channel on, envelopes carried.
- A PSG voice runs both oscillators on the same chip clock under the OPL envelope, the noises on their exact cycles, mixes them in volts with a mute a no-op on the other, maps 0…1 V onto the lane's −1…+1 before the gains act, applies the note volume to the finished pair, keeps each oscillator's internal status across notes unless its X flag is set, runs its LFOs from the chip clock's 0 (from the note's first frame under X) and never from an earlier note's origin, and reads its auto-advance, levels and mutes through the instrument's `S $Axxx` overlay, which only a per-instrument runtime reset clears.
- A planar or spatial song that uses only ordinary pan renders bit-identically to the stereo model.
- The mastering chain runs between the narrowing and the clamp, in the order §12.1 fixes, and a song that declares none renders as though the stage did not exist.
- The limiter's ceiling is never exceeded, on any material, in either peak mode.
- An instrument whose block is engaged mixes through its bus — its own in separate mode, the block's one in bus mode — ahead of the song's global gain, routed by the instrument the note named — a layered note's voice through its layer's chain first, into the named instrument's; a song with no engaged block renders as though chains did not exist; a chain's output is independent of span boundaries, and it goes idle at the sample §12.4 names.
- A multichannel delivery masters the channel bus per §12.3: identical filtering on every channel, the dynamics detectors linked across all of them, the width as surround width on an ambisonic scene (every channel but W scaled) and skipped on a speaker layout.
- The output stage narrows to binary32 before clamping, and runs the dither loop entirely in binary32 against a seeded generator.
- Where the source trackers disagree about when an effect acts, Impulse Tracker's rule holds, with two deliberate exceptions: a `Q` restarts a note whose sample has run out, though never one that was cut, faded out or ended by its envelope; and every struck note starts its lane's vibrato over, with a vibrato on its row or without.
- A play-from-row reset returns every lane to the song's start and keeps the playhead's tempo; a chase walks the song's own path from the song start with every row event, effect and clock and nothing mixed, stops at the first arrival, falls back to the cue order when that path never arrives, and keeps the lanes' state while deactivating every voice.
- A note sounds at its whole pitch, the word and the fine nibble below it (§3.1); a sentinel word takes no fraction.
- A note whose instrument has a release instrument sounds it once, as background voices of its lane at the note's pitch and struck volume, `held × decay ÷ 16` dB down, at the first event §5.10 says lets it go; a continued note only with KEY; a silent one never with LIVE; a stop, a seek or the polyphony limit never. A release fired from the lane's own note follows the lane's `E`, `F`, `G` and `L` until the lane strikes a new note; a `G` or `L` with no instrument byte, the lane's voice quiet, bends it and triggers nothing.
- A sample with an `ILup` entry plays its loops in list order, each in its phase and for its count, settling at the trigger, at the release and when a count runs out; an *after release only* loop is taken wherever the playhead is, wrapped into it, and any other loop already passed is passed over (§8.2). A forward loop's crossfade mixes the frames one loop length back over the frames before its end on every pass that will jump, never on the one that goes on.
