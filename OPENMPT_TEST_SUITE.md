# OpenMPT's player test suite in Microtone

A developer's record, not a feature list: how Microtone's converters and its Taud engine play [OpenMPT's player test suite](https://wiki.openmpt.org/Development:_Test_Cases) — the small modules OpenMPT's developers wrote, each exposing one playback rule of ProTracker, Scream Tracker 3, FastTracker 2 or Impulse Tracker. Each test is converted by Microtone's converter for its format, played by the Taud engine, and compared with libopenmpt's rendering of the original, which passes nearly all of them. Both renders stop where the song ends (libopenmpt's 100 ms fade-out past the end is switched off).

Results as of commit `5c444a061a-dirty` (plus uncommitted converter or engine changes) (2026-12-23), libopenmpt 0.8.10 / 0.8.10+r25841.pkg / 1.32.12.00 https://source.openmpt.org/svn/openmpt/tags/libopenmpt-0.8.10@25841 (2026-10-31T18:27:32.287400Z) clean-pkg. Regenerate with `node tools/openmpt-suite.js run --write` and `node tools/openmpt-suite.js doc` (from `microtone-worker/`; the modules are fetched with `node tools/openmpt-suite.js fetch`).

## How a test is judged

Both renders are cut into 10 ms windows. Per side (left, right) and per window the harness measures the level and the magnitude of every semitone band from 40 Hz to 16 kHz, after one level offset per format (the two players mix at different overall levels) and one global shift of up to ±100 ms.

libopenmpt pans MOD, S3M and IT linearly (left and right add up to the same level at every pan), where the Taud engine pans at constant power (their powers do), so a centred voice sits up to 3 dB louder against a hard-panned one in Taud. That is the engine's law and stays so; the harness reads libopenmpt's render of those formats as the same voices panned at constant power, semitone band by semitone band, before comparing. Two channels that play the same thing hard left and hard right read as one centred voice there, up to 3 dB louder than they are; where a test's two sides are alike, it is compared both ways and the nearer counts. XM's square-root law is constant power already.
libopenmpt also draws ProTracker's hard left and right halfway in; mod2taud keeps them wider (32 and 223 of 255), so MODs are rendered with openmpt123's stereo separation at 150 %, where the two agree.

- **Passes**: on average within 2.5 dB of libopenmpt's level, spectra alike (cosine similarity ≥ 0.94), within 30 ms.
- **Approximate**: within 6 dB and ≥ 0.8: the same music with a difference a careful listener hears. Where the difference is understood and accepted, the notes below say so.
- **Fails**: anything further off. **Does not convert**: the converter or the render stopped.
- **… by design**: an intentional deviation. The trackers disagree about the rule the test pins, and Taud keeps Impulse Tracker's (below). It is counted with the others and will not be "fixed".

The thresholds judge sound, not bits: the Taud engine resamples, ramps and dithers in its own way, and the suite itself asks for correct playback, not identical output.

## Rules for fixing what fails

1. The engine stays consistent and simple, without conditional hacks. Inconsistency and hacks stay inside the converters.
2. A correct engine behaviour is never changed to accommodate one format's regression test.
3. Every compatibility exception has a named format, a documented rationale, and a regression test (this suite's recorded verdict is one).

## Summary

| Format | Tests | Passes | Approximate | Fails | Does not convert | Of these, by design |
|---|---:|---:|---:|---:|---:|---:|
| MOD | 23 | 16 | 4 | 3 | 0 | 1 |
| S3M | 22 | 16 | 4 | 2 | 0 | 0 |
| XM | 81 | 35 | 18 | 28 | 0 | 6 |
| IT | 124 | 51 | 29 | 44 | 0 | 0 |

## Off by design: Taud keeps Impulse Tracker's rule

ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker disagree about what happens on a row's first tick, and about how a retrigger counts. One engine plays all four, and it descends from Impulse Tracker: vibrato, tremolo, panbrello and tremor run on every tick, the first included, and a retrigger's countdown is loaded by the note beside it. The converters bring the other formats as near as a cell allows — an oscillator's speed is scaled so that it covers the same ground in a row — but where in its cycle it stands on a given tick stays Impulse Tracker's. There is one deliberate exception to that lineage: a retrigger starts a sample again that has already run out, as ProTracker's and FastTracker 2's do and Impulse Tracker's does not. The Impulse Tracker converter leaves such a retrigger out, and `retrig-short.it`, the test of Impulse Tracker's rule, passes.

- `mod/VibratoReset.mod`: ProTracker drops the vibrato for each row's first tick, back to the note; Taud's runs on through it. Its speed over the row and its depth are ProTracker's.
- `xm/Tremor.xm`: FT2 does not run the tremor on a row's first tick, which keeps the gate of the tick before it: of six ticks its cycle covers five. Taud's covers all six, as Impulse Tracker's does. The on and off times are FT2's.
- `xm/TremorInstr.xm`: As Tremor.xm; an instrument number also starts FT2's tremor over, and Taud's runs on.
- `xm/TremorRecover.xm`: As Tremor.xm: the gate of a row's first tick, which FT2 keeps from the tick before.
- `xm/retrig.xm`: FT2's Rxy counts the tick a note is struck on, and Impulse Tracker's Q does not: R82 beside a note strikes on ticks 1, 3 and 5 in FT2 and on 2 and 4 in Taud. The rows without a note between two such are a tick off with it; the others are exact, a sample that has run out included.
- `xm/PatternDelay-NoteDelay.xm`: The delayed notes repeat with the pattern delay and keep their row's pan. The other side is Rxy through a delayed row of 96 ticks, a tick early throughout: Taud's countdown strikes the row's first tick and FT2's count does not (see retrig.xm).
- `xm/RetrigTick0.xm`: As retrig.xm: every combination of note, instrument and volume beside Rxy, each of which moves FT2's count and not Taud's.

## Left unimplemented, and why

- **MIDI output from Zxx / SFx macros** (IT): Microtone drives no external MIDI devices from a song, so a macro that sends anything but Impulse Tracker's own filter messages is left out. The filter messages themselves ARE supported: the converter evaluates each macro (the song's embedded MIDI configuration, or IT's defaults) and writes the cutoff and resonance as `5 $xx00` and `6 $xx00`.
- **Macro letters that read playback state (u, v, x, y, m, a, b, p)** (IT): They depend on the volume, panning or loop direction at the moment the macro runs, which a converter cannot know. A macro using one is left out (the converter reports it); hex digits and the letters z, c, h, n and o are evaluated.
- `mod/ArpWraparound.mod`: ProTracker's arpeggio wraps round to low notes when it passes the top of its period table; Taud's goes on up, and one cell cannot hold both.
- `it/Volume-Macro-Letters.it`: Built on the u and v macro letters, which read the playing volume; left out (see above).
- `it/GlobalVolume-Macro.it`: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing.

## Approximate on purpose

- `mod/NoteDelay-NextRow.mod`: A note delayed past its row gives its pitch to the next row, as in ProTracker, but there Taud reaches it on the row's second tick; with two ticks a row that is half of it.
- `mod/PTRetrigger.mod`: The strikes are on ProTracker's ticks, on samples that have run out too. The test plays a recording of the right answer beside them, and how loud the two are together depends on how exactly they line up; each alone keeps its level.
- `mod/TempoChange.mod`: At one tick a row the new tempo is now taken on the next row, as in ProTracker. Its first row is longer, and there ProTracker still plays one tick at the old tempo: 50 ms, to the end of the test.
- `s3m/PatternDelaysRetrig.s3m`: The pitches are right at every row's end. Under a row delay Scream Tracker 3 jumps by a fine slide at each repeat; Taud draws a fine slide out over the row, so the steps become a line.
- `s3m/PeriodLimitUpper.s3m`: Notes and slides stop at Scream Tracker 3's longest period, 32767. The sample is two frames long, so at this pitch most of what sounds is the interpolation between them, and the two players' differ.
- `s3m/PortaAfterArp.s3m`: A slide after an arpeggio starts from the arpeggio's last note. Each step is on Scream Tracker 3's tick; Taud glides it over the tick, where the tracker jumps.
- `s3m/TonePortamentoWithAdlibNote.s3m`: The glide's target is heard a row late, as in the versions this test is about. Each step is on the tracker's tick; Taud glides it over the tick, 39 ms at this tempo, where the tracker jumps.
- `it/fltmacro.it`: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds.
- `xm/delay2.xm`: A note delay with no note strikes the lane's last note at the delayed tick, as FT2 calls its trigger with note 0; the converter writes the note in. What is left is level only.
- `xm/delay3.xm`: Same fix as delay2.xm; ED0 does nothing, as in FT2.
- `it/ins-xc.it`: Improved as ins-ox.it. With Compatible Gxx Impulse Tracker also resets the envelopes beside a tone portamento after a note-off and keeps the note released; Taud's instrument byte would lift the key-off and hold the note for ever, so the reset is left out.
- `it/LxxWith0Portamento-Amiga.it`: The volume now matches: a fine K or L slides as a fine D does (written as the motion's continuation plus a D). The pitch still differs where L runs on a portamento memory of 0, an Impulse Tracker quirk the conversion does not keep.
- `it/LxxWith0Portamento-Linear.it`: As LxxWith0Portamento-Amiga.it.
- `it/tickdelay.it`: The pans agree once the comparison maps libopenmpt's linear pan law onto Taud's. What remains: the second note's tail ends one 10 ms window sooner than libopenmpt's, and ours carries a faint −57 dB on the right between the notes.
- `it/ins-xx.it`: The loops now play as Impulse Tracker's: the sustain loop forwards while the key is held, then the regular loop over the same span ping-pong after release, from a loop list. What remains is the right side, about 3 dB quieter for the first 150 ms of every strike while the left matches; not traced yet.

## MOD

Descriptions: [OpenMPT wiki, MOD test cases](https://wiki.openmpt.org/Development:_Test_Cases/MOD).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AmigaLimitsFinetune.mod](https://resources.openmpt.org/player_tests/mod/AmigaLimitsFinetune.mod) | Passes | `5c444a061a` | 0.4 / 0.2 | 0.95 / 0.99 | Fixed: Our two notes are a true octave apart throughout, as the wiki asks; libopenmpt holds the upper one at period 113, 42 cents flat. MODs are converted at the PAL Amiga's clock now, as libopenmpt plays them. |
| [ArpWraparound.mod](https://resources.openmpt.org/player_tests/mod/ArpWraparound.mod) | Fails | `8bb6c97159` | 0.8 / 0.8 | 0.51 / 0.96 | Unimplemented: ProTracker's arpeggio wraps round to low notes when it passes the top of its period table; Taud's goes on up, and one cell cannot hold both. |
| [DelayBreak.mod](https://resources.openmpt.org/player_tests/mod/DelayBreak.mod) | Fails | `8bb6c97159` | 4.5 / 7.8 | 0.97 / 0.88 | The rows are played in ProTracker's order now (a row delay beside a break skips one more row), but ProTracker takes a new tempo one tick later than Taud, which puts the whole test 50 ms apart. |
| [finetune.mod](https://resources.openmpt.org/player_tests/mod/finetune.mod) | Passes | `5c444a061a` | 1.2 / 1.3 | 0.97 / 0.99 | Fixed: `E5x` now replaces the sample's finetune instead of being added to it, its nibble is read as signed, and it counts without a note and beside a tone portamento. |
| [InstrDelay.mod](https://resources.openmpt.org/player_tests/mod/InstrDelay.mod) | Passes | `5c444a061a` | 1.0 / 1.1 | 0.96 / 0.99 | Fixed: The volume and the sample are loaded on the first tick, under a delayed note. |
| [InstrSwapRetrigger.mod](https://resources.openmpt.org/player_tests/mod/InstrSwapRetrigger.mod) | Passes | `5c444a061a` | 0.3 / 0.3 | 1.00 / 1.00 | Fixed: A retrigger beside a lone sample number starts the new sample at once, at the old one's finetune. |
| [NoteDelay-NextRow.mod](https://resources.openmpt.org/player_tests/mod/NoteDelay-NextRow.mod) | Approximate | `5c444a061a` | 2.0 / 1.3 | 0.81 / 0.96 | Accepted: A note delayed past its row gives its pitch to the next row, as in ProTracker, but there Taud reaches it on the row's second tick; with two ticks a row that is half of it. |
| [PatLoop-Break.mod](https://resources.openmpt.org/player_tests/mod/PatLoop-Break.mod) | Passes | `5c444a061a` | 0.3 / 0.2 | 0.98 / 0.98 | Fixed: A pattern break leaves the loop's counter alone: the rows are written out in the order ProTracker plays them where Taud would play them in another. |
| [PatternDelaysRetrig.mod](https://resources.openmpt.org/player_tests/mod/PatternDelaysRetrig.mod) | Passes | `5c444a061a` | 1.1 / 1.2 | 0.99 / 0.99 | Fixed: Fine slides and delayed notes are worked out again for every repeat of a delayed row. |
| [PatternJump.mod](https://resources.openmpt.org/player_tests/mod/PatternJump.mod) | Passes | `37aa163666` | 1.0 / 1.1 | 0.98 / 0.98 | Fixed: Several jump/break commands on one row are now resolved as ProTracker resolves them (a Bxx resets the break row a Dxx to its left set) before conversion; Taud lets the lowest lane win each, which jumped into silence. |
| [PortaSmpChange.mod](https://resources.openmpt.org/player_tests/mod/PortaSmpChange.mod) | Passes | `37aa163666` | 0.8 / 1.5 | 0.99 / 0.99 |  |
| [PortaSwapPT.mod](https://resources.openmpt.org/player_tests/mod/PortaSwapPT.mod) | Passes | `5c444a061a` | 0.4 / 0.5 | 0.99 / 0.99 | Fixed: A tone portamento's speed is now converted from the periods it moves, at the pitch where it is. |
| [PortaTarget.mod](https://resources.openmpt.org/player_tests/mod/PortaTarget.mod) | Passes | `5c444a061a` | 0.0 / 0.0 | 0.99 / 0.99 | Fixed: A tone portamento that has arrived forgets its target, and one without a target stays still. |
| [PTInstrSwap.mod](https://resources.openmpt.org/player_tests/mod/PTInstrSwap.mod) | Passes | `5c444a061a` | 0.8 / 0.6 | 0.98 / 0.98 | Fixed: The converter follows what the Amiga is reading, and writes a lone sample number's swap on the tick the old loop ends. |
| [PTInstrVolume.mod](https://resources.openmpt.org/player_tests/mod/PTInstrVolume.mod) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [ptoffset.mod](https://resources.openmpt.org/player_tests/mod/ptoffset.mod) | Passes | `5c444a061a` | 0.3 / 0.3 | 0.99 / 0.99 | Fixed: The converter follows ProTracker's sample pointer, which `9xx` moves on, twice beside a note, until a sample number brings it back. |
| [PTOffsetRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTOffsetRetrigger.mod) | Passes | `5c444a061a` | 1.8 / 1.8 | 0.95 / 0.95 | Fixed: The retrigger starts from the offset that is still in force. ProTracker takes the first row's tempo one tick later than Taud, which puts everything after it 32 ms apart; a test may be 30 ms out. |
| [PTRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTRetrigger.mod) | Approximate | `5c444a061a` | 4.5 / 2.3 | 0.96 / 0.97 | Accepted: The strikes are on ProTracker's ticks, on samples that have run out too. The test plays a recording of the right answer beside them, and how loud the two are together depends on how exactly they line up; each alone keeps its level. |
| [PTStoppedSwap.mod](https://resources.openmpt.org/player_tests/mod/PTStoppedSwap.mod) | Passes | `5c444a061a` | 0.6 / 0.1 | 0.98 / 0.99 | Fixed: A swap to a stopped or empty sample and back is written where the Amiga's sample pointer takes it. |
| [PTSwapEmpty.mod](https://resources.openmpt.org/player_tests/mod/PTSwapEmpty.mod) | Fails | `8bb6c97159` | 6.3 / 3.6 | 0.97 / 0.98 | The swaps are ProTracker's. Where a sample runs out libopenmpt holds its last value, a silent offset the comparison counts as sound; Taud's voice ends. |
| [PTSwapNoLoop.mod](https://resources.openmpt.org/player_tests/mod/PTSwapNoLoop.mod) | Passes | `5c444a061a` | 0.8 / 1.1 | 0.99 / 0.98 | Fixed: The swaps are ProTracker's, at the PAL Amiga's clock, which this test's recording was made at. |
| [TempoChange.mod](https://resources.openmpt.org/player_tests/mod/TempoChange.mod) | Approximate | `5c444a061a` | 3.7 / 1.7 | 0.94 / 0.99 | Accepted: At one tick a row the new tempo is now taken on the next row, as in ProTracker. Its first row is longer, and there ProTracker still plays one tick at the old tempo: 50 ms, to the end of the test. |
| [VibratoReset.mod](https://resources.openmpt.org/player_tests/mod/VibratoReset.mod) | Approximate by design | `5c444a061a` | 2.3 / 1.3 | 0.96 / 0.95 | By design: ProTracker drops the vibrato for each row's first tick, back to the note; Taud's runs on through it. Its speed over the row and its depth are ProTracker's. |

## S3M

Descriptions: [OpenMPT wiki, S3M test cases](https://wiki.openmpt.org/Development:_Test_Cases/S3M).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AdlibZeroVolumeNote.s3m](https://resources.openmpt.org/player_tests/s3m/AdlibZeroVolumeNote.s3m) | Passes | `5c444a061a` | 0.4 / 0.4 | 1.00 / 1.00 | Fixed: Passes at the measured level offset; the AdLib volume curve was right before. |
| [FreqLimits.s3m](https://resources.openmpt.org/player_tests/s3m/FreqLimits.s3m) | Fails | `8bb6c97159` | 0.1 / 0.1 | 0.62 / 0.63 | The note stops when its period reaches nothing, and only files Scream Tracker 3 saved keep its longest period. The slides are so steep that Taud, which glides each step over its tick where the tracker jumps, is at another pitch for most of it; and the last seconds are a tone of 5 to 7 Hz, below Taud's lowest note and too slow for the comparison's windows. |
| [LoopReset.s3m](https://resources.openmpt.org/player_tests/s3m/LoopReset.s3m) | Passes | `5c444a061a` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: A pattern loop's start is forgotten at the end of the pattern. |
| [NoCombinedSlidesOnFirstTick-Fast.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Fast.s3m) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: `Kxy` and `Lxy` no longer slide on the first tick, with fast volume slides or without. |
| [NoCombinedSlidesOnFirstTick-Normal.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Normal.s3m) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: See NoCombinedSlidesOnFirstTick-Fast.s3m. |
| [NOP.s3m](https://resources.openmpt.org/player_tests/s3m/NOP.s3m) | Passes | `5c444a061a` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: A cell's parameter is remembered even without a command. |
| [OffsetLoopWraparound.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetLoopWraparound.s3m) | Passes | `5c444a061a` | 0.2 / 1.0 | 1.00 / 0.98 | Fixed: An offset past the loop's end wraps round the loop. |
| [OffsetPastSampleEnd.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetPastSampleEnd.s3m) | Passes | `5c444a061a` | 0.3 / 0.2 | 1.00 / 1.00 | Fixed: An offset past the end of a sample without a loop plays nothing. |
| [OxxMemory.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemory.s3m) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: `O00` recalls the last offset, and an offset stays in force until an instrument number. |
| [OxxMemoryWithRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemoryWithRetrig.s3m) | Passes | `5c444a061a` | 0.5 / 0.5 | 1.00 / 1.00 | Fixed: As OxxMemory.s3m, and a retrigger starts from the sample's beginning. |
| [ParamMemory.s3m](https://resources.openmpt.org/player_tests/s3m/ParamMemory.s3m) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: The converter now keeps Scream Tracker 3's memories as it keeps them: one for all commands, one for `H` and `U` by nibble, one for `G`. |
| [PatternDelays.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelays.s3m) | Passes | `5c444a061a` | 0.1 / 0.5 | 1.00 / 1.00 | Fixed: Of several row delays the first in Scream Tracker 3's channel order counts, and OpenMPT's tick delays (`S6x`) are added to the row they are on. |
| [PatternDelaysRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelaysRetrig.s3m) | Approximate | `5c444a061a` | 4.8 / 0.8 | 0.86 / 1.00 | Accepted: The pitches are right at every row's end. Under a row delay Scream Tracker 3 jumps by a fine slide at each repeat; Taud draws a fine slide out over the row, so the steps become a line. |
| [PeriodLimit.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimit.s3m) | Passes | `5c444a061a` | 0.4 / 0.4 | 0.99 / 0.99 | Fixed: Slides stop at the tracker's shortest period, 64. |
| [PeriodLimitUpper.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimitUpper.s3m) | Approximate | `5c444a061a` | 1.4 / 2.4 | 0.84 / 0.99 | Accepted: Notes and slides stop at Scream Tracker 3's longest period, 32767. The sample is two frames long, so at this pitch most of what sounds is the interpolation between them, and the two players' differ. |
| [PortaAfterArp.s3m](https://resources.openmpt.org/player_tests/s3m/PortaAfterArp.s3m) | Approximate | `5c444a061a` | 0.5 / 0.6 | 0.94 / 0.99 | Accepted: A slide after an arpeggio starts from the arpeggio's last note. Each step is on Scream Tracker 3's tick; Taud glides it over the tick, where the tracker jumps. |
| [PortaSmpChange.s3m](https://resources.openmpt.org/player_tests/s3m/PortaSmpChange.s3m) | Passes | `5c444a061a` | 0.3 / 0.3 | 0.99 / 0.99 | Fixed: An instrument number beside a tone portamento gives its volume and leaves the sample. |
| [RetrigAfterNoteCut.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigAfterNoteCut.s3m) | Passes | `5c444a061a` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: After a note cut a retrigger has nothing to strike. |
| [RetrigSlide.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigSlide.s3m) | Passes | `5c444a061a` | 0.6 / 1.5 | 1.00 / 0.99 | Fixed: A strike the converter writes as a note takes the pitch the slides have reached. |
| [TonePortamentoWithAdlibNote.s3m](https://resources.openmpt.org/player_tests/s3m/TonePortamentoWithAdlibNote.s3m) | Approximate | `8bb6c97159` | 1.1 / 1.1 | 0.90 / 0.90 | Accepted: The glide's target is heard a row late, as in the versions this test is about. Each step is on the tracker's tick; Taud glides it over the tick, 39 ms at this tempo, where the tracker jumps. |
| [VibratoTypeChange.s3m](https://resources.openmpt.org/player_tests/s3m/VibratoTypeChange.s3m) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: `H` and `U` share their memory, `K` always plays the plain vibrato, and the depth is taken from the period at each note. |
| [weirdloop.s3m](https://resources.openmpt.org/player_tests/s3m/weirdloop.s3m) | Fails | `8bb6c97159` | 13.1 / 13.2 | 0.90 / 0.90 | Converted as the wiki describes it, 1 and then 4 2 1 2 again and again: a break in the last order goes on in the first, inside the pattern loop. libopenmpt plays 1 4 2 1 4 2 3, and the wiki names no version of OpenMPT that passes. |

## XM

Descriptions: [OpenMPT wiki, XM test cases](https://wiki.openmpt.org/Development:_Test_Cases/XM).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [3xx-no-old-samp.xm](https://resources.openmpt.org/player_tests/xm/3xx-no-old-samp.xm) | Fails | `8bb6c97159` | 29.8 / 20.6 | 0.32 / 0.61 |  |
| [3xxins.xm](https://resources.openmpt.org/player_tests/xm/3xxins.xm) | Passes | `37aa163666` | 1.1 / 0.3 | 0.99 / 1.00 |  |
| [Arpeggio.xm](https://resources.openmpt.org/player_tests/xm/Arpeggio.xm) | Fails | `8bb6c97159` | 0.2 / 0.5 | 0.61 / 0.98 | FT2 counts a row's ticks down, so an arpeggio's order depends on the speed; the converter follows it where the speed divides by 3. This test runs at speeds of 19, 18 and 17, where FT2 also reads past the end of its table for the first ticks, and no J starts on another tick than the row's first. |
| [ArpeggioClamp.xm](https://resources.openmpt.org/player_tests/xm/ArpeggioClamp.xm) | Fails | `8bb6c97159` | 0.5 / 0.3 | 0.17 / 1.00 |  |
| [ArpSlide.xm](https://resources.openmpt.org/player_tests/xm/ArpSlide.xm) | Fails | `8bb6c97159` | 1.2 / 1.0 | 0.76 / 0.94 |  |
| [AutoVibratoSweepKeyOff.xm](https://resources.openmpt.org/player_tests/xm/AutoVibratoSweepKeyOff.xm) | Passes | `8bb6c97159` | 0.5 / 0.3 | 0.99 / 1.00 |  |
| [BidiPrecision.xm](https://resources.openmpt.org/player_tests/xm/BidiPrecision.xm) | Fails | `8bb6c97159` | 23.3 / 23.3 | 0.68 / 0.68 |  |
| [delay1.xm](https://resources.openmpt.org/player_tests/xm/delay1.xm) | Approximate | `37aa163666` | 5.6 / 1.4 | 0.93 / 1.00 |  |
| [delay2.xm](https://resources.openmpt.org/player_tests/xm/delay2.xm) | Approximate | `37aa163666` | 2.8 / 2.8 | 1.00 / 1.00 | Accepted: A note delay with no note strikes the lane's last note at the delayed tick, as FT2 calls its trigger with note 0; the converter writes the note in. What is left is level only. |
| [delay3.xm](https://resources.openmpt.org/player_tests/xm/delay3.xm) | Approximate | `37aa163666` | 3.5 / 2.0 | 0.98 / 0.98 | Accepted: Same fix as delay2.xm; ED0 does nothing, as in FT2. |
| [DelayCombination.xm](https://resources.openmpt.org/player_tests/xm/DelayCombination.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [delaycut.xm](https://resources.openmpt.org/player_tests/xm/delaycut.xm) | Fails | `8bb6c97159` | 6.6 / 0.9 | 0.99 / 0.99 |  |
| [DelayVolume.xm](https://resources.openmpt.org/player_tests/xm/DelayVolume.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [E90.xm](https://resources.openmpt.org/player_tests/xm/E90.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: E90 is not a retrigger every 0 ticks: FT2 strikes the lane's last note at once. The converter writes that note into the cell and drops the effect, which Taud would read as a recall of Q. |
| [EnvLoops.xm](https://resources.openmpt.org/player_tests/xm/EnvLoops.xm) | Approximate | `8bb6c97159` | 3.5 / 0.9 | 0.99 / 0.99 |  |
| [EnvOff.xm](https://resources.openmpt.org/player_tests/xm/EnvOff.xm) | Passes | `37aa163666` | 2.1 / 0.7 | 0.99 / 1.00 |  |
| [envretrig.xm](https://resources.openmpt.org/player_tests/xm/envretrig.xm) | Fails | `8bb6c97159` | 15.0 / 0.4 | 0.68 / 1.00 |  |
| [FadeoutPickup.xm](https://resources.openmpt.org/player_tests/xm/FadeoutPickup.xm) | Fails | `37aa163666` | 6.0 / 0.2 | 0.99 / 1.00 |  |
| [Finetune-Precision.xm](https://resources.openmpt.org/player_tests/xm/Finetune-Precision.xm) | Passes | `37aa163666` | 0.2 / 0.5 | 0.99 / 1.00 |  |
| [finetune.xm](https://resources.openmpt.org/player_tests/xm/finetune.xm) | Approximate | `8bb6c97159` | 0.3 / 0.4 | 0.92 / 0.99 |  |
| [FineVol-LinkMem.xm](https://resources.openmpt.org/player_tests/xm/FineVol-LinkMem.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [FreqWraparound.xm](https://resources.openmpt.org/player_tests/xm/FreqWraparound.xm) | Fails | `8bb6c97159` | 12.3 / 2.4 | 0.64 / 0.84 |  |
| [FT2PanLaw.xm](https://resources.openmpt.org/player_tests/xm/FT2PanLaw.xm) | Passes | `37aa163666` | 0.5 / 0.5 | 1.00 / 0.99 | Fixed: Every pan the converter sets goes through FT2's square-root pan law: the Taud pan whose sine and cosine have the same ratio gives FT2's two gains exactly. |
| [Glissando.xm](https://resources.openmpt.org/player_tests/xm/Glissando.xm) | Passes | `8bb6c97159` | 1.5 / 1.1 | 0.99 / 0.99 |  |
| [GlobalVolume.xm](https://resources.openmpt.org/player_tests/xm/GlobalVolume.xm) | Passes | `37aa163666` | 0.7 / 2.5 | 1.00 / 1.00 |  |
| [key_off.xm](https://resources.openmpt.org/player_tests/xm/key_off.xm) | Passes | `37aa163666` | 1.4 / 0.5 | 1.00 / 1.00 | Fixed: A key-off on an instrument without a volume envelope no longer zeroes the volume when the row also carries an instrument number or a volume SET — FT2 applies those after the key-off. |
| [keyoff+instr.xm](https://resources.openmpt.org/player_tests/xm/keyoff%2Binstr.xm) | Approximate | `37aa163666` | 4.9 / 2.0 | 0.98 / 0.97 |  |
| [KeyOff2.xm](https://resources.openmpt.org/player_tests/xm/KeyOff2.xm) | Passes | `37aa163666` | 0.5 / 1.6 | 0.99 / 0.97 | Fixed: A delayed key-off (Kxx) on an instrument without a volume envelope also mutes the note at that tick (S $Cx00 beside the key-off), as FT2's keyOff zeroes the volume. |
| [lowest.xm](https://resources.openmpt.org/player_tests/xm/lowest.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.95 / 0.95 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [NoteLimit.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit.xm) | Approximate | `8bb6c97159` | 2.4 / 0.8 | 0.92 / 0.99 |  |
| [NoteLimit2.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit2.xm) | Approximate | `8bb6c97159` | 1.7 / 0.6 | 0.87 / 1.00 |  |
| [NoteOff.xm](https://resources.openmpt.org/player_tests/xm/NoteOff.xm) | Passes | `5c444a061a` | 0.7 / 0.6 | 0.96 / 1.00 |  |
| [NoteOff2.xm](https://resources.openmpt.org/player_tests/xm/NoteOff2.xm) | Approximate | `37aa163666` | 1.3 / 1.4 | 0.99 / 0.93 | Fixed: Improved by the key-off fix (see key_off.xm) and by XM sample panning now being applied. |
| [NoteOffFadeNoEnv.xm](https://resources.openmpt.org/player_tests/xm/NoteOffFadeNoEnv.xm) | Passes | `37aa163666` | 1.3 / 1.7 | 0.99 / 0.99 |  |
| [NoteOffInstrChange.xm](https://resources.openmpt.org/player_tests/xm/NoteOffInstrChange.xm) | Passes | `37aa163666` | 0.8 / 0.6 | 1.00 / 1.00 |  |
| [NoteOffVolume.xm](https://resources.openmpt.org/player_tests/xm/NoteOffVolume.xm) | Passes | `37aa163666` | 0.4 / 0.3 | 1.00 / 1.00 | Fixed: Same fix as key_off.xm: a volume command beside the key-off (volume column or Cxx) keeps the note sounding. |
| [Off-Porta.xm](https://resources.openmpt.org/player_tests/xm/Off-Porta.xm) | Approximate | `37aa163666` | 4.2 / 0.3 | 0.92 / 1.00 |  |
| [OffDelay.xm](https://resources.openmpt.org/player_tests/xm/OffDelay.xm) | Passes | `37aa163666` | 2.2 / 1.7 | 0.99 / 0.97 |  |
| [OffsetRange.xm](https://resources.openmpt.org/player_tests/xm/OffsetRange.xm) | Fails | `8bb6c97159` | 26.0 / 21.4 | 0.69 / 0.58 |  |
| [OffsetWithoutNote.xm](https://resources.openmpt.org/player_tests/xm/OffsetWithoutNote.xm) | Passes | `37aa163666` | 0.7 / 0.7 | 1.00 / 1.00 |  |
| [PanMemory.xm](https://resources.openmpt.org/player_tests/xm/PanMemory.xm) | Fails | `8bb6c97159` | 10.6 / 13.4 | 0.99 / 0.99 | The reference disagrees with FT2: libopenmpt renders row 4 centred, where the wiki and ft2-clone put it hard right. The conversion follows FT2. |
| [PanMemory2.xm](https://resources.openmpt.org/player_tests/xm/PanMemory2.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [PanOff.xm](https://resources.openmpt.org/player_tests/xm/PanOff.xm) | Approximate | `37aa163666` | 4.5 / 3.8 | 0.93 / 0.94 |  |
| [PanSlideMem.xm](https://resources.openmpt.org/player_tests/xm/PanSlideMem.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [PanSlideZero.xm](https://resources.openmpt.org/player_tests/xm/PanSlideZero.xm) | Passes | `37aa163666` | 1.4 / 1.8 | 0.95 / 0.94 |  |
| [PanSustainRelease.xm](https://resources.openmpt.org/player_tests/xm/PanSustainRelease.xm) | Fails | `8bb6c97159` | 26.4 / 34.5 | 0.40 / 0.19 |  |
| [pathead.xm](https://resources.openmpt.org/player_tests/xm/pathead.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.98 / 0.98 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [PatLoop-Break.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Break.xm) | Fails | `8bb6c97159` | 23.6 / 23.6 | 0.55 / 0.55 |  |
| [PatLoop-Infinite.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Infinite.xm) | Approximate | `37aa163666` | 4.7 / 0.2 | 0.99 / 1.00 |  |
| [PatLoop-Jumps.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Jumps.xm) | Fails | `8bb6c97159` | 15.4 / 13.1 | 0.80 / 0.60 |  |
| [PatLoop-Nested.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Nested.xm) | Approximate | `37aa163666` | 5.3 / 4.8 | 0.82 / 0.88 |  |
| [PatLoop-Overflow.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Overflow.xm) | Approximate | `8bb6c97159` | 2.8 / 2.8 | 1.00 / 1.00 |  |
| [PatLoop-Various.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Various.xm) | Fails | `8bb6c97159` | 39.1 / 39.1 | 0.13 / 0.13 |  |
| [PatLoop-Weird.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Weird.xm) | Fails | `8bb6c97159` | 33.5 / 33.5 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [PatternDelay-NoteDelay.xm](https://resources.openmpt.org/player_tests/xm/PatternDelay-NoteDelay.xm) | Fails by design | `8bb6c97159` | 25.1 / 1.2 | 0.64 / 1.00 | By design: The delayed notes repeat with the pattern delay and keep their row's pan. The other side is Rxy through a delayed row of 96 ticks, a tick early throughout: Taud's countdown strikes the row's first tick and FT2's count does not (see retrig.xm). |
| [PatternDelays.xm](https://resources.openmpt.org/player_tests/xm/PatternDelays.xm) | Passes | `37aa163666` | 0.5 / 1.0 | 1.00 / 1.00 | Fixed: ModPlug's X6x fine pattern delay becomes S $6x00 (OpenMPT plays it in XM), the rightmost EEx on a row wins, and the engine no longer strikes a repeated row's notes again — which is what its own specification said. |
| [PatternDelaysRetrig.xm](https://resources.openmpt.org/player_tests/xm/PatternDelaysRetrig.xm) | Passes | `37aa163666` | 0.4 / 0.3 | 0.95 / 1.00 |  |
| [Pickup.xm](https://resources.openmpt.org/player_tests/xm/Pickup.xm) | Fails | `8bb6c97159` | 9.8 / 1.3 | 0.98 / 1.00 |  |
| [porta-delay.xm](https://resources.openmpt.org/player_tests/xm/porta-delay.xm) | Passes | `37aa163666` | 0.5 / 0.6 | 0.98 / 1.00 |  |
| [Porta-LinkMem.xm](https://resources.openmpt.org/player_tests/xm/Porta-LinkMem.xm) | Passes | `37aa163666` | 0.2 / 0.2 | 0.99 / 0.99 |  |
| [porta-offset.xm](https://resources.openmpt.org/player_tests/xm/porta-offset.xm) | Passes | `37aa163666` | 0.5 / 1.1 | 1.00 / 0.99 |  |
| [Porta-Pickup.xm](https://resources.openmpt.org/player_tests/xm/Porta-Pickup.xm) | Fails | `8bb6c97159` | 11.5 / 0.3 | 0.73 / 1.00 |  |
| [PortaDelay.xm](https://resources.openmpt.org/player_tests/xm/PortaDelay.xm) | Approximate | `5c444a061a` | 5.9 / 0.3 | 0.80 / 1.00 |  |
| [PortaJustStoppedNote.xm](https://resources.openmpt.org/player_tests/xm/PortaJustStoppedNote.xm) | Passes | `8bb6c97159` | 0.3 / 0.3 | 1.00 / 1.00 |  |
| [PortaResetDirection.xm](https://resources.openmpt.org/player_tests/xm/PortaResetDirection.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Passes since XM lanes are centred and each note takes its sample's panning, as in FastTracker 2 (the converter used to give XM channels an Amiga-style L/R/R/L pan and ignored sample panning). |
| [retrig.xm](https://resources.openmpt.org/player_tests/xm/retrig.xm) | Fails by design | `8bb6c97159` | 21.0 / 11.4 | 0.70 / 0.80 | By design: FT2's Rxy counts the tick a note is struck on, and Impulse Tracker's Q does not: R82 beside a note strikes on ticks 1, 3 and 5 in FT2 and on 2 and 4 in Taud. The rows without a note between two such are a tick off with it; the others are exact, a sample that has run out included. |
| [RetrigFade.xm](https://resources.openmpt.org/player_tests/xm/RetrigFade.xm) | Approximate | `8bb6c97159` | 1.0 / 0.5 | 0.87 / 0.99 |  |
| [RetrigTick0.xm](https://resources.openmpt.org/player_tests/xm/RetrigTick0.xm) | Fails by design | `8bb6c97159` | 7.1 / 3.0 | 0.89 / 0.85 | By design: As retrig.xm: every combination of note, instrument and volume beside Rxy, each of which moves FT2's count and not Taud's. |
| [SampleChange.xm](https://resources.openmpt.org/player_tests/xm/SampleChange.xm) | Approximate | `37aa163666` | 5.5 / 0.5 | 0.99 / 1.00 |  |
| [SamplePortaInInstrument.xm](https://resources.openmpt.org/player_tests/xm/SamplePortaInInstrument.xm) | Fails | `8bb6c97159` | 36.5 / 36.5 | 0.52 / 0.52 |  |
| [SetEnvPos.xm](https://resources.openmpt.org/player_tests/xm/SetEnvPos.xm) | Fails | `8bb6c97159` | 39.4 / 22.7 | 0.57 / 0.57 |  |
| [TonePortamentoMemory.xm](https://resources.openmpt.org/player_tests/xm/TonePortamentoMemory.xm) | Passes | `5c444a061a` | 0.2 / 0.4 | 0.95 / 0.99 | Fixed: The speeds are FT2's (Mx beside 3xx doubles Mx's speed and ignores 3xx's; the shared memory is followed), and every step lands on FT2's tick. |
| [TremoloVibrato.xm](https://resources.openmpt.org/player_tests/xm/TremoloVibrato.xm) | Fails | `8bb6c97159` | 11.8 / 1.0 | 0.94 / 0.99 | An FT2 bug: the tremolo's ramp-down waveform is inverted while the VIBRATO position is past half its cycle. Not reproduced. |
| [TremoloWaveforms.xm](https://resources.openmpt.org/player_tests/xm/TremoloWaveforms.xm) | Fails | `8bb6c97159` | 8.9 / 0.6 | 0.98 / 0.99 | FastTracker 2's tremolo ramp tests the VIBRATO's position to find its second half (an FT2 bug): with no vibrato running it rises from the note's volume to the top, then falls from it to the bottom, a shape Taud does not have. The conversion keeps the ramp down. |
| [Tremor.xm](https://resources.openmpt.org/player_tests/xm/Tremor.xm) | Fails by design | `8bb6c97159` | 16.3 / 0.9 | 0.75 / 0.99 | By design: FT2 does not run the tremor on a row's first tick, which keeps the gate of the tick before it: of six ticks its cycle covers five. Taud's covers all six, as Impulse Tracker's does. The on and off times are FT2's. |
| [TremorInstr.xm](https://resources.openmpt.org/player_tests/xm/TremorInstr.xm) | Fails by design | `8bb6c97159` | 31.0 / 2.7 | 0.51 / 1.00 | By design: As Tremor.xm; an instrument number also starts FT2's tremor over, and Taud's runs on. |
| [TremorRecover.xm](https://resources.openmpt.org/player_tests/xm/TremorRecover.xm) | Fails by design | `8bb6c97159` | 13.1 / 0.3 | 0.99 / 1.00 | By design: As Tremor.xm: the gate of a row's first tick, which FT2 keeps from the tick before. |
| [VibratoCombinations.xm](https://resources.openmpt.org/player_tests/xm/VibratoCombinations.xm) | Passes | `37aa163666` | 0.5 / 0.3 | 0.99 / 1.00 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [VibratoDouble.xm](https://resources.openmpt.org/player_tests/xm/VibratoDouble.xm) | Passes | `5c444a061a` | 0.5 / 0.3 | 1.00 / 1.00 | Fixed: With a vibrato in the volume column and in the effect column FT2's oscillator steps twice a tick; the converter writes twice the speed. |
| [VibratoWaveforms.xm](https://resources.openmpt.org/player_tests/xm/VibratoWaveforms.xm) | Passes | `5c444a061a` | 0.3 / 0.3 | 0.95 / 1.00 | Fixed: FastTracker 2's shapes are Taud's half a cycle on, and its depth is a number of its periods, 1/64 semitone each; both are converted so. |
| [VolColDelay.xm](https://resources.openmpt.org/player_tests/xm/VolColDelay.xm) | Approximate | `37aa163666` | 5.4 / 0.3 | 0.97 / 1.00 |  |

## IT

Descriptions: [OpenMPT wiki, IT test cases](https://wiki.openmpt.org/Development:_Test_Cases/IT).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [Autovibrato-Reset.it](https://resources.openmpt.org/player_tests/it/Autovibrato-Reset.it) | Passes | `8bb6c97159` | 0.1 / 0.2 | 1.00 / 0.99 |  |
| [Bidi-Loops.it](https://resources.openmpt.org/player_tests/it/Bidi-Loops.it) | Approximate | `8bb6c97159` | 0.3 / 0.3 | 0.82 / 0.82 |  |
| [BidiPrecision.it](https://resources.openmpt.org/player_tests/it/BidiPrecision.it) | Fails | `8bb6c97159` | 23.1 / 23.1 | 0.67 / 0.67 |  |
| [CarryCompatGxxPortaWithIns.it](https://resources.openmpt.org/player_tests/it/CarryCompatGxxPortaWithIns.it) | Fails | `8bb6c97159` | 0.3 / 0.9 | 0.24 / 0.96 |  |
| [CarryNNA.it](https://resources.openmpt.org/player_tests/it/CarryNNA.it) | Fails | `8bb6c97159` | 6.0 / 0.4 | 0.78 / 1.00 |  |
| [cut-carry.it](https://resources.openmpt.org/player_tests/it/cut-carry.it) | Approximate | `71b7a27d7e` | 5.6 / 5.7 | 0.99 / 0.99 | Fixed: SCx now cuts the note (S $D01x) instead of becoming ScreamTracker's mute S $Cx00, which a later volume brings back. |
| [dct_smp_note_test.it](https://resources.openmpt.org/player_tests/it/dct_smp_note_test.it) | Fails | `8bb6c97159` | 24.1 / 24.1 | 0.59 / 0.59 |  |
| [DNA-NoInstr.it](https://resources.openmpt.org/player_tests/it/DNA-NoInstr.it) | Fails | `5c444a061a` | 4.4 / 4.4 | 0.73 / 0.73 |  |
| [DoubleSlide.it](https://resources.openmpt.org/player_tests/it/DoubleSlide.it) | Fails | `8bb6c97159` | 3.3 / 3.5 | 0.65 / 0.94 |  |
| [DoubleSlideCompatGxx.it](https://resources.openmpt.org/player_tests/it/DoubleSlideCompatGxx.it) | Approximate | `5c444a061a` | 2.4 / 2.8 | 0.80 / 0.97 |  |
| [empty_sample_offset.it](https://resources.openmpt.org/player_tests/it/empty_sample_offset.it) | Passes | `71b7a27d7e` | 0.4 / 0.3 | 1.00 / 1.00 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it, so its sample offset no longer reaches the sounding note. |
| [emptyslot.it](https://resources.openmpt.org/player_tests/it/emptyslot.it) | Passes | `71b7a27d7e` | 0.3 / 0.4 | 1.00 / 1.00 | Fixed: A key that maps to an empty sample slot now plays silence (a one-frame silent patch) instead of falling through to the instrument's base sample, and a cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [env-flt-max.it](https://resources.openmpt.org/player_tests/it/env-flt-max.it) | Passes | `8bb6c97159` | 1.1 / 1.5 | 0.98 / 0.97 |  |
| [EnvLoopEscape.it](https://resources.openmpt.org/player_tests/it/EnvLoopEscape.it) | Approximate | `5c444a061a` | 0.3 / 0.2 | 0.83 / 0.99 |  |
| [EnvLoops.it](https://resources.openmpt.org/player_tests/it/EnvLoops.it) | Passes | `71b7a27d7e` | 2.3 / 0.9 | 1.00 / 0.99 | Fixed: Patterns no longer open with the channel's pan written on row 0, which on a row striking a note overrode the instrument's own default pan; Impulse Tracker's channel pan is now written only where a note needs it. |
| [EnvOffLength.it](https://resources.openmpt.org/player_tests/it/EnvOffLength.it) | Fails | `8bb6c97159` | 38.2 / 38.2 | 0.16 / 0.16 |  |
| [EnvReset.it](https://resources.openmpt.org/player_tests/it/EnvReset.it) | Passes | `71b7a27d7e` | 0.2 / 0.1 | 1.00 / 1.00 | Fixed: A lone instrument number now strikes the last note again when that note has stopped by itself (here its volume envelope ran out to 0), timed from the song's ticks; Taud's instrument byte alone never strikes, so the note is written in. |
| [extreme-filter-test-1.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-1.it) | Passes | `5c444a061a` | 1.1 / 1.1 | 0.96 / 0.96 |  |
| [extreme-filter-test-2.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-2.it) | Approximate | `8bb6c97159` | 3.1 / 3.1 | 0.98 / 0.98 |  |
| [Fade-Porta.it](https://resources.openmpt.org/player_tests/it/Fade-Porta.it) | Passes | `71b7a27d7e` | 0.6 / 0.1 | 0.98 / 0.99 | Fixed: The fade-out now starts where the volume envelope ends, not at the key-off: Z $E000 beside the key-off, the instrument's fade-out step where the envelope ends, and a note fade where an unreleased note's envelope ends above 0. A tone portamento onto a note that has stopped strikes it. |
| [filter-7F.it](https://resources.openmpt.org/player_tests/it/filter-7F.it) | Passes | `8bb6c97159` | 0.2 / 0.4 | 1.00 / 1.00 |  |
| [filter-nna.it](https://resources.openmpt.org/player_tests/it/filter-nna.it) | Approximate | `5c444a061a` | 3.4 / 2.2 | 1.00 / 1.00 |  |
| [filter-reset-carry.it](https://resources.openmpt.org/player_tests/it/filter-reset-carry.it) | Passes | `8bb6c97159` | 0.4 / 0.1 | 0.99 / 1.00 |  |
| [filter-reset-envelope.it](https://resources.openmpt.org/player_tests/it/filter-reset-envelope.it) | Fails | `8bb6c97159` | 13.3 / 13.3 | 0.89 / 0.89 |  |
| [filter-reset.it](https://resources.openmpt.org/player_tests/it/filter-reset.it) | Passes | `8bb6c97159` | 0.1 / 0.1 | 0.99 / 1.00 |  |
| [FilterEnvReset.it](https://resources.openmpt.org/player_tests/it/FilterEnvReset.it) | Approximate | `37aa163666` | 0.7 / 0.7 | 0.85 / 1.00 |  |
| [FilterPortaSmpChange-InsMode.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange-InsMode.it) | Fails | `8bb6c97159` | 37.6 / 37.6 | 0.86 / 0.86 |  |
| [FilterPortaSmpChange.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange.it) | Fails | `8bb6c97159` | 34.6 / 34.6 | 0.62 / 0.62 |  |
| [FilterResetPatDelay.it](https://resources.openmpt.org/player_tests/it/FilterResetPatDelay.it) | Fails | `8bb6c97159` | 23.7 / 23.7 | 0.87 / 0.87 |  |
| [FineVolColSlide.it](https://resources.openmpt.org/player_tests/it/FineVolColSlide.it) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [flt-env-carry.it](https://resources.openmpt.org/player_tests/it/flt-env-carry.it) | Passes | `71b7a27d7e` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: The header's initial channel volumes below 64 are now written as an M on each channel's first row; Taud has no starting lane volume. |
| [fltmacro.it](https://resources.openmpt.org/player_tests/it/fltmacro.it) | Passes | `8bb6c97159` | 0.6 / 0.3 | 0.98 / 1.00 | Accepted: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds. |
| [freqreset-noins.it](https://resources.openmpt.org/player_tests/it/freqreset-noins.it) | Passes | `71b7a27d7e` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: An instrument's sample ranges now start at the pitch word their first key is written in; rounding put some keys half a word below their range, and they played the instrument's base sample. |
| [globalvol-invalid.it](https://resources.openmpt.org/player_tests/it/globalvol-invalid.it) | Passes | `71b7a27d7e` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: V81...VFF are out of range and change nothing in Impulse Tracker; they are now dropped instead of setting the global volume to full. |
| [GlobalVolFirstTick.it](https://resources.openmpt.org/player_tests/it/GlobalVolFirstTick.it) | Passes | `5c444a061a` | 0.1 / 0.1 | 1.00 / 1.00 |  |
| [GlobalVolume-Macro.it](https://resources.openmpt.org/player_tests/it/GlobalVolume-Macro.it) | Fails | `5c444a061a` | 6.9 / 3.6 | 0.90 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated. Unimplemented: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing. |
| [gxsmp.it](https://resources.openmpt.org/player_tests/it/gxsmp.it) | Passes | `71b7a27d7e` | 0.3 / 0.3 | 1.00 / 1.00 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [gxsmp2.it](https://resources.openmpt.org/player_tests/it/gxsmp2.it) | Approximate | `5c444a061a` | 2.3 / 0.2 | 0.94 / 1.00 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. |
| [gxxtest.it](https://resources.openmpt.org/player_tests/it/gxxtest.it) | Approximate | `5c444a061a` | 0.7 / 1.1 | 0.84 / 0.99 |  |
| [InitialNoteMemory.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [InitialNoteMemoryInstrMode.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemoryInstrMode.it) | Passes | `71b7a27d7e` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: A note without an instrument number, on a channel whose instrument maps it to no sample, now strikes nothing; and a lone instrument number strikes the channel's last note (C-0 at the start) when it names another instrument. |
| [ins-flt-porta-reset.it](https://resources.openmpt.org/player_tests/it/ins-flt-porta-reset.it) | Passes | `37aa163666` | 0.9 / 0.4 | 0.97 / 1.00 |  |
| [ins-oc.it](https://resources.openmpt.org/player_tests/it/ins-oc.it) | Fails | `8bb6c97159` | 14.0 / 1.9 | 0.77 / 0.94 |  |
| [ins-ox.it](https://resources.openmpt.org/player_tests/it/ins-ox.it) | Fails | `8bb6c97159` | 10.1 / 1.6 | 0.83 / 0.95 | Fixed: Improved: without Old Effects an instrument number beside or after a note-off sets only the volume, and a lone one naming the instrument the channel holds only resets the volume. What still differs is not yet investigated. |
| [ins-xc.it](https://resources.openmpt.org/player_tests/it/ins-xc.it) | Fails | `8bb6c97159` | 16.7 / 1.9 | 0.89 / 0.95 | Accepted: Improved as ins-ox.it. With Compatible Gxx Impulse Tracker also resets the envelopes beside a tone portamento after a note-off and keeps the note released; Taud's instrument byte would lift the key-off and hold the note for ever, so the reset is left out. |
| [ins-xx.it](https://resources.openmpt.org/player_tests/it/ins-xx.it) | Approximate | `dbb307036a` | 0.5 / 1.5 | 0.92 / 0.97 | Accepted: The loops now play as Impulse Tracker's: the sustain loop forwards while the key is held, then the regular loop over the same span ping-pong after release, from a loop list. What remains is the right side, about 3 dB quieter for the first 150 ms of every strike while the left matches; not traced yet. |
| [InstrAfterMultisamplePorta.it](https://resources.openmpt.org/player_tests/it/InstrAfterMultisamplePorta.it) | Fails | `8bb6c97159` | 37.3 / 37.3 | 0.29 / 0.29 |  |
| [InstrumentNumberChange.it](https://resources.openmpt.org/player_tests/it/InstrumentNumberChange.it) | Approximate | `71b7a27d7e` | 4.1 / 0.4 | 0.99 / 1.00 | Fixed: An instrument number naming no instrument now voids the cell's note and instrument, and a lone instrument number strikes the last note again when it names another instrument. |
| [JxxTicks.it](https://resources.openmpt.org/player_tests/it/JxxTicks.it) | Passes | `5c444a061a` | 0.1 / 0.2 | 1.00 / 0.97 |  |
| [LinearSlides.it](https://resources.openmpt.org/player_tests/it/LinearSlides.it) | Passes | `8bb6c97159` | 0.1 / 0.1 | 1.00 / 1.00 |  |
| [LoopBreak.it](https://resources.openmpt.org/player_tests/it/LoopBreak.it) | Fails | `8bb6c97159` | 21.3 / 30.1 | 0.90 / 0.57 |  |
| [LoopStartAfterPatternEnd.it](https://resources.openmpt.org/player_tests/it/LoopStartAfterPatternEnd.it) | Fails | `8bb6c97159` | 30.0 / 30.0 | 0.17 / 0.17 |  |
| [LxxWith0Portamento-Amiga.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Amiga.it) | Fails | `8bb6c97159` | 0.1 / 0.3 | 0.78 / 0.98 | Accepted: The volume now matches: a fine K or L slides as a fine D does (written as the motion's continuation plus a D). The pitch still differs where L runs on a portamento memory of 0, an Impulse Tracker quirk the conversion does not keep. |
| [LxxWith0Portamento-Linear.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Linear.it) | Fails | `8bb6c97159` | 0.1 / 0.3 | 0.77 / 0.98 | Accepted: As LxxWith0Portamento-Amiga.it. |
| [macro-lastnote.it](https://resources.openmpt.org/player_tests/it/macro-lastnote.it) | Fails | `8bb6c97159` | 20.5 / 20.5 | 0.35 / 0.35 | The n letter is evaluated from the last note the converter saw in play order; the test needs Impulse Tracker's exact notion of the last note (cuts and offs excluded) and a per-channel filter, where Taud's filter commands are instrument-wide. |
| [MacroExtendedParam.it](https://resources.openmpt.org/player_tests/it/MacroExtendedParam.it) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Zxx macros are now evaluated, the letter z included in a fixed macro (Z80–ZFF), and become Taud's filter commands. |
| [MultiZxx.it](https://resources.openmpt.org/player_tests/it/MultiZxx.it) | Fails | `8bb6c97159` | 17.8 / 17.8 | 0.51 / 0.51 | The macros now convert correctly (Z90 writes both cutoff and resonance), but this test cancels against a copy rendered by Impulse Tracker, and at cutoff 0 the engine's IT filter passes about 19 dB more than Impulse Tracker's did; under investigation. |
| [NoMap.it](https://resources.openmpt.org/player_tests/it/NoMap.it) | Passes | `71b7a27d7e` | 0.6 / 0.2 | 0.98 / 1.00 | Fixed: A key that maps to no sample, or to a sample with no data, now plays nothing instead of falling through to the instrument's base sample. |
| [NoMapEffects.it](https://resources.openmpt.org/player_tests/it/NoMapEffects.it) | Passes | `71b7a27d7e` | 0.9 / 0.2 | 1.00 / 0.99 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it, effects included; and without Old Effects an instrument number beside a note-off sets only the volume. |
| [NoSlide.it](https://resources.openmpt.org/player_tests/it/NoSlide.it) | Passes | `8bb6c97159` | 0.1 / 0.2 | 1.00 / 1.00 |  |
| [NoteFade-InsMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-InsMode.it) | Approximate | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [NoteFade-SmpMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-SmpMode.it) | Passes | `5c444a061a` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [noteoff2.it](https://resources.openmpt.org/player_tests/it/noteoff2.it) | Passes | `8bb6c97159` | 0.7 / 0.5 | 1.00 / 1.00 |  |
| [noteoff3.it](https://resources.openmpt.org/player_tests/it/noteoff3.it) | Approximate | `37aa163666` | 5.7 / 0.4 | 1.00 / 1.00 |  |
| [NoteOffInstr.it](https://resources.openmpt.org/player_tests/it/NoteOffInstr.it) | Fails | `8bb6c97159` | 30.3 / 0.0 | 0.77 / 1.00 | Improved: an instrument number beside a note-off sets only the volume. Ours now stays silent, as the test asks; libopenmpt's own render clicks at −25 dB for 20 ms at 0.48 s, and those two windows are all the comparison counts. |
| [Off-Porta-CompatGxx.it](https://resources.openmpt.org/player_tests/it/Off-Porta-CompatGxx.it) | Approximate | `71b7a27d7e` | 5.9 / 0.3 | 0.98 / 1.00 | Fixed: The fade-out now starts where the volume envelope ends, as in Impulse Tracker, rather than at the key-off. |
| [Off-Porta.it](https://resources.openmpt.org/player_tests/it/Off-Porta.it) | Approximate | `37aa163666` | 3.6 / 0.2 | 0.99 / 1.00 |  |
| [OffsetWithInstr.it](https://resources.openmpt.org/player_tests/it/OffsetWithInstr.it) | Fails | `8bb6c97159` | 30.9 / 30.9 | 0.49 / 0.49 |  |
| [PanbrelloHold.it](https://resources.openmpt.org/player_tests/it/PanbrelloHold.it) | Fails | `8bb6c97159` | 22.3 / 23.4 | 0.88 / 0.89 | The panbrello holds until a note or a pan command, as Impulse Tracker's does. The test cancels it against a stereo recording of Impulse Tracker's own linear panning, which Taud's constant-power pan law cannot do; and an S5x starts Impulse Tracker's panbrello over, which Taud cannot say. |
| [PanReset.it](https://resources.openmpt.org/player_tests/it/PanReset.it) | Passes | `71b7a27d7e` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Impulse Tracker's one pan per channel is now written as pan-column SETs on Taud's centred lanes, so a lone instrument number no longer moves the pan. |
| [PanResetInstr.it](https://resources.openmpt.org/player_tests/it/PanResetInstr.it) | Fails | `8bb6c97159` | 31.5 / 31.6 | 0.66 / 0.65 | Not the pan law: the comparison maps libopenmpt's linear law onto Taud's constant power. The test cancels two channels to silence. Ours cancels where libopenmpt does, except for about 0.7 s from 5.75 s, where ours sounds at −21 dB, and 0.5 s from 2.5 s, where the residue sits on the other side. Not yet traced. |
| [PatternDelay-NoteDelay.it](https://resources.openmpt.org/player_tests/it/PatternDelay-NoteDelay.it) | Passes | `71b7a27d7e` | 1.1 / 0.2 | 1.00 / 1.00 | Fixed: SD0 beside a note on a row with a pattern delay now becomes SD1, so the note is struck on every repetition of the row as Impulse Tracker strikes it (a tick late). |
| [PatternDelays.it](https://resources.openmpt.org/player_tests/it/PatternDelays.it) | Passes | `37aa163666` | 0.0 / 0.2 | 1.00 / 1.00 |  |
| [PatternDelaysRetrig.it](https://resources.openmpt.org/player_tests/it/PatternDelaysRetrig.it) | Passes | `5c444a061a-dirty` | 0.1 / 0.1 | 0.96 / 1.00 | Fixed: With Amiga slides Impulse Tracker's periods are those of the sample's own C5Speed; slides, glides and vibratos are counted in them now. |
| [PitchPanReset.it](https://resources.openmpt.org/player_tests/it/PitchPanReset.it) | Passes | `71b7a27d7e` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Pitch-pan separation is each struck note's own offset in the engine now, as in Impulse Tracker, so the next note starts from the channel pan again. |
| [porta-offset.it](https://resources.openmpt.org/player_tests/it/porta-offset.it) | Approximate | `5c444a061a` | 1.9 / 3.0 | 0.95 / 0.94 |  |
| [PortaCutCompat.it](https://resources.openmpt.org/player_tests/it/PortaCutCompat.it) | Passes | `37aa163666` | 0.2 / 0.2 | 1.00 / 1.00 |  |
| [PortaInsNum.it](https://resources.openmpt.org/player_tests/it/PortaInsNum.it) | Approximate | `71b7a27d7e` | 1.2 / 0.4 | 0.92 / 1.00 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [PortaInsNumCompat.it](https://resources.openmpt.org/player_tests/it/PortaInsNumCompat.it) | Approximate | `8bb6c97159` | 0.3 / 0.2 | 0.85 / 1.00 |  |
| [PortaJustStoppedNote.it](https://resources.openmpt.org/player_tests/it/PortaJustStoppedNote.it) | Passes | `71b7a27d7e` | 0.2 / 0.1 | 1.00 / 1.00 | Fixed: A tone portamento onto a note that has stopped by itself (a sample without a loop played to its end) now strikes the note instead of gliding. |
| [PortaReset.it](https://resources.openmpt.org/player_tests/it/PortaReset.it) | Passes | `5c444a061a` | 0.2 / 0.2 | 0.98 / 0.98 |  |
| [PortaResetAfterRetrigger.it](https://resources.openmpt.org/player_tests/it/PortaResetAfterRetrigger.it) | Fails | `8bb6c97159` | 18.9 / 18.6 | 0.36 / 0.35 |  |
| [PortaSample.it](https://resources.openmpt.org/player_tests/it/PortaSample.it) | Passes | `5c444a061a` | 0.2 / 0.1 | 0.96 / 1.00 |  |
| [PortaSampleCompat.it](https://resources.openmpt.org/player_tests/it/PortaSampleCompat.it) | Approximate | `37aa163666` | 2.5 / 0.2 | 0.90 / 1.00 |  |
| [RandomPan.it](https://resources.openmpt.org/player_tests/it/RandomPan.it) | Fails | `8bb6c97159` | 17.2 / 16.8 | 0.95 / 0.75 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [RandomWaveform.it](https://resources.openmpt.org/player_tests/it/RandomWaveform.it) | Approximate | `5c444a061a-dirty` | 4.8 / 5.0 | 0.99 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [ResetEnvNoteOffOldFx.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx.it) | Fails | `8bb6c97159` | 16.5 / 9.2 | 0.99 / 0.99 |  |
| [ResetEnvNoteOffOldFx2.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx2.it) | Approximate | `dbb307036a` | 3.0 / 0.5 | 1.00 / 0.99 |  |
| [retrig-short.it](https://resources.openmpt.org/player_tests/it/retrig-short.it) | Passes | `5c444a061a` | 0.3 / 0.3 | 1.00 / 1.00 | Fixed: Impulse Tracker's Q strikes nothing once the sample has run out. Taud's does, its one deliberate departure from Impulse Tracker's rules, so the converter leaves such a Q out. |
| [retrig.it](https://resources.openmpt.org/player_tests/it/retrig.it) | Approximate | `8bb6c97159` | 3.7 / 1.6 | 0.90 / 0.93 |  |
| [s77.it](https://resources.openmpt.org/player_tests/it/s77.it) | Fails | `8bb6c97159` | 10.7 / 0.8 | 0.74 / 1.00 |  |
| [S7B_StillAppliesFilter.it](https://resources.openmpt.org/player_tests/it/S7B_StillAppliesFilter.it) | Fails | `8bb6c97159` | 37.1 / 37.1 | 0.42 / 0.42 |  |
| [s7xinsnum.it](https://resources.openmpt.org/player_tests/it/s7xinsnum.it) | Passes | `8bb6c97159` | 0.4 / 0.6 | 0.99 / 0.99 |  |
| [SampleNumberChange.it](https://resources.openmpt.org/player_tests/it/SampleNumberChange.it) | Passes | `8bb6c97159` | 0.3 / 0.2 | 0.99 / 1.00 |  |
| [SampleSustainAfterPorta.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPorta.it) | Passes | `5c444a061a` | 0.3 / 0.5 | 0.94 / 0.99 |  |
| [SampleSustainAfterPortaCompatGxx.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaCompatGxx.it) | Approximate | `dbb307036a` | 3.0 / 0.4 | 0.87 / 0.99 |  |
| [SampleSustainAfterPortaInstrMode.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaInstrMode.it) | Approximate | `71b7a27d7e` | 4.1 / 0.3 | 0.85 / 0.99 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. |
| [sbx-priority.it](https://resources.openmpt.org/player_tests/it/sbx-priority.it) | Fails | `8bb6c97159` | 36.8 / 31.8 | 1.00 / 1.00 |  |
| [SCx-Reset.it](https://resources.openmpt.org/player_tests/it/SCx-Reset.it) | Fails | `8bb6c97159` | 14.4 / 14.4 | 0.93 / 0.93 | Fixed: Improved: SCx beside a note and a volume-column tone portamento cuts nothing, and a lone instrument number naming the instrument the channel holds no longer looks its sample up again at the slid pitch. What still differs is not yet investigated. |
| [scx.it](https://resources.openmpt.org/player_tests/it/scx.it) | Approximate | `71b7a27d7e` | 1.8 / 1.7 | 1.00 / 0.94 | Fixed: SCx now cuts the note (S $D01x) instead of muting it, and a lone instrument number after a cut strikes the last note again. |
| [SlideDelay.it](https://resources.openmpt.org/player_tests/it/SlideDelay.it) | Fails | `8bb6c97159` | 24.4 / 24.4 | 0.35 / 0.35 |  |
| [SmpInsPanSurround.it](https://resources.openmpt.org/player_tests/it/SmpInsPanSurround.it) | Passes | `5c444a061a` | 1.1 / 0.0 | 1.00 / 1.00 | Fixed: A surround channel (header pan 100, or S91) now plays at the centre, as libopenmpt renders it, and its notes without a default pan go back there. |
| [StoppedInstrSwap.it](https://resources.openmpt.org/player_tests/it/StoppedInstrSwap.it) | Fails | `8bb6c97159` | 12.7 / 12.7 | 0.65 / 0.65 | Fixed: Improved: an instrument number after a note-off is remembered for the next note without one, and a lone one strikes the last note again when the note has stopped. What still differs is not yet investigated. |
| [surround-pan.it](https://resources.openmpt.org/player_tests/it/surround-pan.it) | Approximate | `5c444a061a` | 1.8 / 5.4 | 0.99 / 0.90 | Panbrello on a surround channel is now dropped, but pan swing still moves a note there; in Impulse Tracker a surround channel ignores every pan. |
| [SusAfterLoop.it](https://resources.openmpt.org/player_tests/it/SusAfterLoop.it) | Passes | `dbb307036a` | 0.8 / 1.0 | 0.99 / 0.98 |  |
| [SwapNNA.it](https://resources.openmpt.org/player_tests/it/SwapNNA.it) | Fails | `8bb6c97159` | 24.6 / 24.6 | 0.31 / 0.31 |  |
| [swaptest.it](https://resources.openmpt.org/player_tests/it/swaptest.it) | Fails | `8bb6c97159` | 20.5 / 20.5 | 0.88 / 0.88 |  |
| [swing1.it](https://resources.openmpt.org/player_tests/it/swing1.it) | Approximate | `5c444a061a-dirty` | 5.9 / 5.9 | 0.99 / 0.99 |  |
| [swing2.it](https://resources.openmpt.org/player_tests/it/swing2.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [swing3.it](https://resources.openmpt.org/player_tests/it/swing3.it) | Fails | `8bb6c97159` | 8.5 / 8.5 | 0.95 / 0.95 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing4.it](https://resources.openmpt.org/player_tests/it/swing4.it) | Fails | `8bb6c97159` | 7.1 / 7.1 | 0.99 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing5.it](https://resources.openmpt.org/player_tests/it/swing5.it) | Fails | `8bb6c97159` | 8.4 / 8.4 | 0.98 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [tickdelay.it](https://resources.openmpt.org/player_tests/it/tickdelay.it) | Approximate | `71b7a27d7e` | 0.7 / 5.5 | 1.00 / 1.00 | Accepted: The pans agree once the comparison maps libopenmpt's linear pan law onto Taud's. What remains: the second note's tail ends one 10 ms window sooner than libopenmpt's, and ours carries a faint −57 dB on the right between the notes. |
| [tremolo.it](https://resources.openmpt.org/player_tests/it/tremolo.it) | Approximate | `5c444a061a` | 5.9 / 2.4 | 0.99 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated. Fixed: The tremolo is as deep as Impulse Tracker's; it was converted twice as deep. It runs a tick ahead of libopenmpt's, which reads the wave before it steps; Impulse Tracker's own source steps first, as Taud does. |
| [vibrato-oldfx.it](https://resources.openmpt.org/player_tests/it/vibrato-oldfx.it) | Passes | `5c444a061a` | 0.6 / 0.7 | 0.96 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [vibrato.it](https://resources.openmpt.org/player_tests/it/vibrato.it) | Passes | `71b7a27d7e` | 0.4 / 0.6 | 0.98 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [VibratoDouble.it](https://resources.openmpt.org/player_tests/it/VibratoDouble.it) | Passes | `8bb6c97159` | 0.0 / 0.1 | 1.00 / 1.00 | Fixed: Vibrato in both columns is applied twice a tick; the converter writes one, twice as fast and as deep as the two together. |
| [VibratoSweep0.it](https://resources.openmpt.org/player_tests/it/VibratoSweep0.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [vol-env-carry.it](https://resources.openmpt.org/player_tests/it/vol-env-carry.it) | Fails | `8bb6c97159` | 7.2 / 0.2 | 0.84 / 1.00 |  |
| [VolColMemory.it](https://resources.openmpt.org/player_tests/it/VolColMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [VolColNoSlideMemoryPropagation.it](https://resources.openmpt.org/player_tests/it/VolColNoSlideMemoryPropagation.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [Volume-Macro-Letters.it](https://resources.openmpt.org/player_tests/it/Volume-Macro-Letters.it) | Fails | `8bb6c97159` | 16.3 / 16.3 | 0.75 / 0.75 | Unimplemented: Built on the u and v macro letters, which read the playing volume; left out (see above). |
| [weirdloop.it](https://resources.openmpt.org/player_tests/it/weirdloop.it) | Fails | `8bb6c97159` | 33.2 / 33.2 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [ZxxSecrets.it](https://resources.openmpt.org/player_tests/it/ZxxSecrets.it) | Fails | `8bb6c97159` | 31.5 / 31.5 | 0.47 / 0.47 | Its macros rely on the m letter (loop direction) and on FA/FC/FF filter resets that take effect only on the next note; the converter leaves m out and applies a reset at once. |

## Licence

The test modules and their descriptions are OpenMPT's, from the OpenMPT wiki, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); neither is copied into this repository. This page links to them and records only Microtone's own results.
