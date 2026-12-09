# OpenMPT's player test suite in Microtone

A developer's record, not a feature list: how Microtone's converters and its Taud engine play [OpenMPT's player test suite](https://wiki.openmpt.org/Development:_Test_Cases) — the small modules OpenMPT's developers wrote, each exposing one playback rule of ProTracker, Scream Tracker 3, FastTracker 2 or Impulse Tracker. Each test is converted by Microtone's converter for its format, played by the Taud engine, and compared with libopenmpt's rendering of the original, which passes nearly all of them. Both renders stop where the song ends (libopenmpt's 100 ms fade-out past the end is switched off).

Results as of commit `37aa163666-dirty` (plus uncommitted converter or engine changes) (2026-12-09), libopenmpt 0.8.10 / 0.8.10+r25841.pkg / 1.32.12.00 https://source.openmpt.org/svn/openmpt/tags/libopenmpt-0.8.10@25841 (2026-10-31T18:27:32.287400Z) clean-pkg. Regenerate with `node tools/openmpt-suite.js run --write` and `node tools/openmpt-suite.js doc` (from `microtone-worker/`; the modules are fetched with `node tools/openmpt-suite.js fetch`).

## How a test is judged

Both renders are cut into 10 ms windows. Per side (left, right) and per window the harness measures the level and the magnitude of every semitone band from 40 Hz to 16 kHz, after one level offset per format (the two players mix at different overall levels) and one global shift of up to ±100 ms.

libopenmpt pans MOD, S3M and IT linearly (left and right add up to the same level at every pan), where the Taud engine pans at constant power (their powers do), so a centred voice sits up to 3 dB louder against a hard-panned one in Taud. That is the engine's law and stays so; the harness reads libopenmpt's render of those formats as the same voices panned at constant power, semitone band by semitone band, before comparing. XM's square-root law is constant power already.

- **Passes**: on average within 2.5 dB of libopenmpt's level, spectra alike (cosine similarity ≥ 0.94), within 30 ms.
- **Approximate**: within 6 dB and ≥ 0.8: the same music with a difference a careful listener hears. Where the difference is understood and accepted, the notes below say so.
- **Fails**: anything further off. **Does not convert**: the converter or the render stopped.

The thresholds judge sound, not bits: the Taud engine resamples, ramps and dithers in its own way, and the suite itself asks for correct playback, not identical output.

## Rules for fixing what fails

1. The engine stays consistent and simple, without conditional hacks. Inconsistency and hacks stay inside the converters.
2. A correct engine behaviour is never changed to accommodate one format's regression test.
3. Every compatibility exception has a named format, a documented rationale, and a regression test (this suite's recorded verdict is one).

## Summary

| Format | Tests | Passes | Approximate | Fails | Does not convert |
|---|---:|---:|---:|---:|---:|
| MOD | 23 | 3 | 5 | 15 | 0 |
| S3M | 22 | 0 | 5 | 17 | 0 |
| XM | 81 | 31 | 20 | 30 | 0 |
| IT | 124 | 38 | 29 | 57 | 0 |

## Left unimplemented, and why

- **MIDI output from Zxx / SFx macros** (IT): Microtone drives no external MIDI devices from a song, so a macro that sends anything but Impulse Tracker's own filter messages is left out. The filter messages themselves ARE supported: the converter evaluates each macro (the song's embedded MIDI configuration, or IT's defaults) and writes the cutoff and resonance as `5 $xx00` and `6 $xx00`.
- **Macro letters that read playback state (u, v, x, y, m, a, b, p)** (IT): They depend on the volume, panning or loop direction at the moment the macro runs, which a converter cannot know. A macro using one is left out (the converter reports it); hex digits and the letters z, c, h, n and o are evaluated.
- `it/Volume-Macro-Letters.it`: Built on the u and v macro letters, which read the playing volume; left out (see above).
- `it/GlobalVolume-Macro.it`: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing.

## Approximate on purpose

- `it/fltmacro.it`: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds.
- `xm/delay2.xm`: A note delay with no note strikes the lane's last note at the delayed tick, as FT2 calls its trigger with note 0; the converter writes the note in. What is left is level only.
- `xm/delay3.xm`: Same fix as delay2.xm; ED0 does nothing, as in FT2.
- `xm/VibratoWaveforms.xm`: FastTracker 2's vibrato bends the pitch down first and Taud's up: every FT2 shape is Taud's half a cycle on, which Taud cannot start at, so the sine and square run the other way round and the ramp (E41) comes in as the ramp up (S $3800), the nearer shape. The shapes and their speed and depth are right.
- `it/ins-xc.it`: Improved as ins-ox.it. With Compatible Gxx Impulse Tracker also resets the envelopes beside a tone portamento after a note-off and keeps the note released; Taud's instrument byte would lift the key-off and hold the note for ever, so the reset is left out.
- `it/LxxWith0Portamento-Amiga.it`: The volume now matches: a fine K or L slides as a fine D does (written as the motion's continuation plus a D). The pitch still differs where L runs on a portamento memory of 0, an Impulse Tracker quirk the conversion does not keep.
- `it/LxxWith0Portamento-Linear.it`: As LxxWith0Portamento-Amiga.it.
- `it/tickdelay.it`: The pans agree once the comparison maps libopenmpt's linear pan law onto Taud's. What remains: the second note's tail ends one 10 ms window sooner than libopenmpt's, and ours carries a faint −57 dB on the right between the notes.
- `it/ins-xx.it`: Taud carries one loop per sample. Where a sample has both, the regular loop is kept when it contains the sustain loop, so a held note loops a wider region than in Impulse Tracker and the spectrum differs; a released note goes on looping, as it should.

## MOD

Descriptions: [OpenMPT wiki, MOD test cases](https://wiki.openmpt.org/Development:_Test_Cases/MOD).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AmigaLimitsFinetune.mod](https://resources.openmpt.org/player_tests/mod/AmigaLimitsFinetune.mod) | Fails | `8bb6c97159` | 1.4 / 1.5 | 0.51 / 0.94 |  |
| [ArpWraparound.mod](https://resources.openmpt.org/player_tests/mod/ArpWraparound.mod) | Fails | `8bb6c97159` | 0.8 / 2.1 | 0.42 / 0.80 |  |
| [DelayBreak.mod](https://resources.openmpt.org/player_tests/mod/DelayBreak.mod) | Fails | `8bb6c97159` | 15.7 / 16.3 | 0.72 / 0.39 |  |
| [finetune.mod](https://resources.openmpt.org/player_tests/mod/finetune.mod) | Approximate | `8bb6c97159` | 1.7 / 1.8 | 0.88 / 0.95 |  |
| [InstrDelay.mod](https://resources.openmpt.org/player_tests/mod/InstrDelay.mod) | Approximate | `8bb6c97159` | 5.4 / 4.6 | 0.96 / 0.97 |  |
| [InstrSwapRetrigger.mod](https://resources.openmpt.org/player_tests/mod/InstrSwapRetrigger.mod) | Approximate | `8bb6c97159` | 5.9 / 2.7 | 0.96 / 0.96 |  |
| [NoteDelay-NextRow.mod](https://resources.openmpt.org/player_tests/mod/NoteDelay-NextRow.mod) | Fails | `8bb6c97159` | 6.3 / 10.8 | 0.43 / 0.69 |  |
| [PatLoop-Break.mod](https://resources.openmpt.org/player_tests/mod/PatLoop-Break.mod) | Fails | `8bb6c97159` | 28.3 / 29.0 | 0.31 / 0.32 |  |
| [PatternDelaysRetrig.mod](https://resources.openmpt.org/player_tests/mod/PatternDelaysRetrig.mod) | Fails | `8bb6c97159` | 31.2 / 30.5 | 0.26 / 0.61 |  |
| [PatternJump.mod](https://resources.openmpt.org/player_tests/mod/PatternJump.mod) | Passes | `37aa163666` | 1.7 / 1.7 | 0.96 / 0.96 | Fixed: Several jump/break commands on one row are now resolved as ProTracker resolves them (a Bxx resets the break row a Dxx to its left set) before conversion; Taud lets the lowest lane win each, which jumped into silence. The remaining difference is level only. |
| [PortaSmpChange.mod](https://resources.openmpt.org/player_tests/mod/PortaSmpChange.mod) | Passes | `37aa163666` | 1.5 / 2.0 | 0.97 / 0.95 |  |
| [PortaSwapPT.mod](https://resources.openmpt.org/player_tests/mod/PortaSwapPT.mod) | Approximate | `8bb6c97159` | 3.2 / 1.6 | 0.90 / 0.95 |  |
| [PortaTarget.mod](https://resources.openmpt.org/player_tests/mod/PortaTarget.mod) | Approximate | `8bb6c97159` | 2.2 / 4.2 | 0.86 / 0.86 |  |
| [PTInstrSwap.mod](https://resources.openmpt.org/player_tests/mod/PTInstrSwap.mod) | Fails | `8bb6c97159` | 17.5 / 19.8 | 0.41 / 0.39 |  |
| [PTInstrVolume.mod](https://resources.openmpt.org/player_tests/mod/PTInstrVolume.mod) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [ptoffset.mod](https://resources.openmpt.org/player_tests/mod/ptoffset.mod) | Fails | `8bb6c97159` | 9.5 / 8.5 | 0.62 / 0.94 |  |
| [PTOffsetRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTOffsetRetrigger.mod) | Fails | `8bb6c97159` | 21.1 / 15.3 | 0.35 / 0.41 |  |
| [PTRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTRetrigger.mod) | Fails | `8bb6c97159` | 13.6 / 9.6 | 0.74 / 0.88 |  |
| [PTStoppedSwap.mod](https://resources.openmpt.org/player_tests/mod/PTStoppedSwap.mod) | Fails | `8bb6c97159` | 7.6 / 1.5 | 0.97 / 0.98 |  |
| [PTSwapEmpty.mod](https://resources.openmpt.org/player_tests/mod/PTSwapEmpty.mod) | Fails | `8bb6c97159` | 17.8 / 4.8 | 0.97 / 0.98 |  |
| [PTSwapNoLoop.mod](https://resources.openmpt.org/player_tests/mod/PTSwapNoLoop.mod) | Fails | `8bb6c97159` | 7.3 / 6.2 | 0.81 / 0.90 |  |
| [TempoChange.mod](https://resources.openmpt.org/player_tests/mod/TempoChange.mod) | Fails | `8bb6c97159` | 7.8 / 4.3 | 0.95 / 0.98 |  |
| [VibratoReset.mod](https://resources.openmpt.org/player_tests/mod/VibratoReset.mod) | Fails | `8bb6c97159` | 4.2 / 8.0 | 0.74 / 0.85 |  |

## S3M

Descriptions: [OpenMPT wiki, S3M test cases](https://wiki.openmpt.org/Development:_Test_Cases/S3M).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AdlibZeroVolumeNote.s3m](https://resources.openmpt.org/player_tests/s3m/AdlibZeroVolumeNote.s3m) | Approximate | `8bb6c97159` | 3.3 / 3.0 | 1.00 / 1.00 |  |
| [FreqLimits.s3m](https://resources.openmpt.org/player_tests/s3m/FreqLimits.s3m) | Fails | `8bb6c97159` | 6.0 / 2.9 | 0.62 / 0.62 |  |
| [LoopReset.s3m](https://resources.openmpt.org/player_tests/s3m/LoopReset.s3m) | Approximate | `8bb6c97159` | 1.6 / 4.8 | 1.00 / 1.00 |  |
| [NoCombinedSlidesOnFirstTick-Fast.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Fast.s3m) | Fails | `8bb6c97159` | 37.2 / 33.5 | 0.22 / 0.22 |  |
| [NoCombinedSlidesOnFirstTick-Normal.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Normal.s3m) | Fails | `8bb6c97159` | 36.2 / 31.6 | 0.23 / 0.23 |  |
| [NOP.s3m](https://resources.openmpt.org/player_tests/s3m/NOP.s3m) | Fails | `8bb6c97159` | 6.0 / 5.7 | 0.99 / 0.99 |  |
| [OffsetLoopWraparound.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetLoopWraparound.s3m) | Approximate | `8bb6c97159` | 2.8 / 5.6 | 0.93 / 0.91 |  |
| [OffsetPastSampleEnd.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetPastSampleEnd.s3m) | Fails | `8bb6c97159` | 7.3 / 10.2 | 0.93 / 0.95 |  |
| [OxxMemory.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemory.s3m) | Fails | `8bb6c97159` | 38.2 / 39.4 | 0.14 / 0.14 |  |
| [OxxMemoryWithRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemoryWithRetrig.s3m) | Fails | `8bb6c97159` | 6.6 / 6.1 | 0.93 / 0.93 |  |
| [ParamMemory.s3m](https://resources.openmpt.org/player_tests/s3m/ParamMemory.s3m) | Fails | `8bb6c97159` | 38.0 / 37.0 | 0.45 / 0.51 |  |
| [PatternDelays.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelays.s3m) | Fails | `8bb6c97159` | 28.6 / 28.5 | 0.84 / 0.86 |  |
| [PatternDelaysRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelaysRetrig.s3m) | Fails | `8bb6c97159` | 10.6 / 11.7 | 0.79 / 0.95 |  |
| [PeriodLimit.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimit.s3m) | Fails | `8bb6c97159` | 34.6 / 34.6 | 0.15 / 0.34 |  |
| [PeriodLimitUpper.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimitUpper.s3m) | Fails | `8bb6c97159` | 4.1 / 18.1 | 0.59 / 0.71 |  |
| [PortaAfterArp.s3m](https://resources.openmpt.org/player_tests/s3m/PortaAfterArp.s3m) | Fails | `8bb6c97159` | 1.0 / 3.8 | 0.45 / 0.69 |  |
| [PortaSmpChange.s3m](https://resources.openmpt.org/player_tests/s3m/PortaSmpChange.s3m) | Approximate | `8bb6c97159` | 4.3 / 2.9 | 0.86 / 0.92 |  |
| [RetrigAfterNoteCut.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigAfterNoteCut.s3m) | Fails | `8bb6c97159` | 15.3 / 13.3 | 0.88 / 0.80 |  |
| [RetrigSlide.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigSlide.s3m) | Fails | `8bb6c97159` | 16.3 / 14.3 | 0.92 / 0.90 |  |
| [TonePortamentoWithAdlibNote.s3m](https://resources.openmpt.org/player_tests/s3m/TonePortamentoWithAdlibNote.s3m) | Approximate | `8bb6c97159` | 2.8 / 2.5 | 0.83 / 0.83 |  |
| [VibratoTypeChange.s3m](https://resources.openmpt.org/player_tests/s3m/VibratoTypeChange.s3m) | Fails | `8bb6c97159` | 40.0 / 40.0 | 0.29 / 0.29 |  |
| [weirdloop.s3m](https://resources.openmpt.org/player_tests/s3m/weirdloop.s3m) | Fails | `8bb6c97159` | 34.8 / 34.5 | 0.98 / 0.98 | A break in the last order wraps the tracker back to the first order at the break's row, inside a pattern loop (SB0/SB1); Taud's C advances to the next cue, and after the last cue the song ends. Adding a jump to the first cue on the break's row was tried and did not make it pass; the interplay with the pattern loop is not understood yet. |

## XM

Descriptions: [OpenMPT wiki, XM test cases](https://wiki.openmpt.org/Development:_Test_Cases/XM).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [3xx-no-old-samp.xm](https://resources.openmpt.org/player_tests/xm/3xx-no-old-samp.xm) | Fails | `8bb6c97159` | 29.8 / 20.6 | 0.32 / 0.61 |  |
| [3xxins.xm](https://resources.openmpt.org/player_tests/xm/3xxins.xm) | Passes | `37aa163666` | 1.1 / 0.3 | 0.99 / 1.00 |  |
| [Arpeggio.xm](https://resources.openmpt.org/player_tests/xm/Arpeggio.xm) | Fails | `8bb6c97159` | 0.2 / 0.5 | 0.55 / 0.98 |  |
| [ArpeggioClamp.xm](https://resources.openmpt.org/player_tests/xm/ArpeggioClamp.xm) | Fails | `8bb6c97159` | 0.4 / 0.3 | 0.16 / 1.00 |  |
| [ArpSlide.xm](https://resources.openmpt.org/player_tests/xm/ArpSlide.xm) | Fails | `8bb6c97159` | 1.3 / 1.0 | 0.68 / 0.94 |  |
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
| [FreqWraparound.xm](https://resources.openmpt.org/player_tests/xm/FreqWraparound.xm) | Fails | `8bb6c97159` | 12.1 / 2.4 | 0.61 / 0.84 |  |
| [FT2PanLaw.xm](https://resources.openmpt.org/player_tests/xm/FT2PanLaw.xm) | Passes | `37aa163666` | 0.5 / 0.5 | 1.00 / 0.99 | Fixed: Every pan the converter sets goes through FT2's square-root pan law: the Taud pan whose sine and cosine have the same ratio gives FT2's two gains exactly. |
| [Glissando.xm](https://resources.openmpt.org/player_tests/xm/Glissando.xm) | Passes | `8bb6c97159` | 1.0 / 1.5 | 0.99 / 0.99 |  |
| [GlobalVolume.xm](https://resources.openmpt.org/player_tests/xm/GlobalVolume.xm) | Passes | `37aa163666` | 0.7 / 2.5 | 1.00 / 1.00 |  |
| [key_off.xm](https://resources.openmpt.org/player_tests/xm/key_off.xm) | Passes | `37aa163666` | 1.4 / 0.5 | 1.00 / 1.00 | Fixed: A key-off on an instrument without a volume envelope no longer zeroes the volume when the row also carries an instrument number or a volume SET — FT2 applies those after the key-off. |
| [keyoff+instr.xm](https://resources.openmpt.org/player_tests/xm/keyoff%2Binstr.xm) | Approximate | `37aa163666` | 4.9 / 2.0 | 0.98 / 0.97 |  |
| [KeyOff2.xm](https://resources.openmpt.org/player_tests/xm/KeyOff2.xm) | Passes | `37aa163666` | 0.5 / 1.6 | 0.99 / 0.97 | Fixed: A delayed key-off (Kxx) on an instrument without a volume envelope also mutes the note at that tick (S $Cx00 beside the key-off), as FT2's keyOff zeroes the volume. |
| [lowest.xm](https://resources.openmpt.org/player_tests/xm/lowest.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.95 / 0.95 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [NoteLimit.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit.xm) | Approximate | `8bb6c97159` | 2.4 / 0.8 | 0.92 / 0.99 |  |
| [NoteLimit2.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit2.xm) | Approximate | `8bb6c97159` | 1.7 / 0.6 | 0.87 / 1.00 |  |
| [NoteOff.xm](https://resources.openmpt.org/player_tests/xm/NoteOff.xm) | Approximate | `8bb6c97159` | 1.0 / 0.6 | 0.85 / 1.00 |  |
| [NoteOff2.xm](https://resources.openmpt.org/player_tests/xm/NoteOff2.xm) | Approximate | `37aa163666` | 1.4 / 1.4 | 0.95 / 0.93 | Fixed: Improved by the key-off fix (see key_off.xm) and by XM sample panning now being applied. |
| [NoteOffFadeNoEnv.xm](https://resources.openmpt.org/player_tests/xm/NoteOffFadeNoEnv.xm) | Passes | `37aa163666` | 1.3 / 1.7 | 0.99 / 0.99 |  |
| [NoteOffInstrChange.xm](https://resources.openmpt.org/player_tests/xm/NoteOffInstrChange.xm) | Passes | `37aa163666` | 0.8 / 0.6 | 1.00 / 1.00 |  |
| [NoteOffVolume.xm](https://resources.openmpt.org/player_tests/xm/NoteOffVolume.xm) | Passes | `37aa163666` | 0.4 / 0.3 | 1.00 / 1.00 | Fixed: Same fix as key_off.xm: a volume command beside the key-off (volume column or Cxx) keeps the note sounding. |
| [Off-Porta.xm](https://resources.openmpt.org/player_tests/xm/Off-Porta.xm) | Approximate | `37aa163666` | 4.2 / 0.3 | 0.95 / 1.00 |  |
| [OffDelay.xm](https://resources.openmpt.org/player_tests/xm/OffDelay.xm) | Passes | `37aa163666` | 2.2 / 1.7 | 0.99 / 0.97 |  |
| [OffsetRange.xm](https://resources.openmpt.org/player_tests/xm/OffsetRange.xm) | Fails | `8bb6c97159` | 26.0 / 21.4 | 0.69 / 0.58 |  |
| [OffsetWithoutNote.xm](https://resources.openmpt.org/player_tests/xm/OffsetWithoutNote.xm) | Passes | `37aa163666` | 0.7 / 0.7 | 1.00 / 1.00 |  |
| [PanMemory.xm](https://resources.openmpt.org/player_tests/xm/PanMemory.xm) | Fails | `8bb6c97159` | 11.7 / 14.3 | 0.97 / 0.96 | The reference disagrees with FT2: libopenmpt renders row 4 centred, where the wiki and ft2-clone put it hard right. The conversion follows FT2. |
| [PanMemory2.xm](https://resources.openmpt.org/player_tests/xm/PanMemory2.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [PanOff.xm](https://resources.openmpt.org/player_tests/xm/PanOff.xm) | Approximate | `37aa163666` | 4.5 / 3.8 | 0.93 / 0.94 |  |
| [PanSlideMem.xm](https://resources.openmpt.org/player_tests/xm/PanSlideMem.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [PanSlideZero.xm](https://resources.openmpt.org/player_tests/xm/PanSlideZero.xm) | Passes | `37aa163666` | 1.6 / 2.4 | 0.95 / 0.95 |  |
| [PanSustainRelease.xm](https://resources.openmpt.org/player_tests/xm/PanSustainRelease.xm) | Fails | `8bb6c97159` | 26.4 / 34.5 | 0.40 / 0.19 |  |
| [pathead.xm](https://resources.openmpt.org/player_tests/xm/pathead.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.98 / 0.98 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [PatLoop-Break.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Break.xm) | Fails | `8bb6c97159` | 23.6 / 23.6 | 0.55 / 0.55 |  |
| [PatLoop-Infinite.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Infinite.xm) | Approximate | `37aa163666` | 4.7 / 0.2 | 0.99 / 1.00 |  |
| [PatLoop-Jumps.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Jumps.xm) | Fails | `8bb6c97159` | 15.4 / 13.1 | 0.80 / 0.60 |  |
| [PatLoop-Nested.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Nested.xm) | Approximate | `37aa163666` | 5.3 / 4.8 | 0.82 / 0.88 |  |
| [PatLoop-Overflow.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Overflow.xm) | Approximate | `8bb6c97159` | 2.8 / 2.8 | 1.00 / 1.00 |  |
| [PatLoop-Various.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Various.xm) | Fails | `8bb6c97159` | 39.1 / 39.1 | 0.13 / 0.13 |  |
| [PatLoop-Weird.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Weird.xm) | Fails | `8bb6c97159` | 33.5 / 33.5 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [PatternDelay-NoteDelay.xm](https://resources.openmpt.org/player_tests/xm/PatternDelay-NoteDelay.xm) | Fails | `8bb6c97159` | 16.0 / 4.8 | 0.91 / 0.91 | The delayed notes now repeat with the pattern delay and keep their row's pan (the engine applies a delayed note's pan column after its trigger); what is left is Rxy on a sample that has played out, as retrig.xm. |
| [PatternDelays.xm](https://resources.openmpt.org/player_tests/xm/PatternDelays.xm) | Passes | `37aa163666` | 0.5 / 1.0 | 1.00 / 1.00 | Fixed: ModPlug's X6x fine pattern delay becomes S $6x00 (OpenMPT plays it in XM), the rightmost EEx on a row wins, and the engine no longer strikes a repeated row's notes again — which is what its own specification said. |
| [PatternDelaysRetrig.xm](https://resources.openmpt.org/player_tests/xm/PatternDelaysRetrig.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.96 / 1.00 |  |
| [Pickup.xm](https://resources.openmpt.org/player_tests/xm/Pickup.xm) | Fails | `8bb6c97159` | 9.8 / 1.3 | 0.98 / 1.00 |  |
| [porta-delay.xm](https://resources.openmpt.org/player_tests/xm/porta-delay.xm) | Passes | `37aa163666` | 0.5 / 0.6 | 0.98 / 1.00 |  |
| [Porta-LinkMem.xm](https://resources.openmpt.org/player_tests/xm/Porta-LinkMem.xm) | Passes | `37aa163666` | 0.2 / 0.2 | 0.99 / 0.99 |  |
| [porta-offset.xm](https://resources.openmpt.org/player_tests/xm/porta-offset.xm) | Passes | `37aa163666` | 0.4 / 1.1 | 1.00 / 0.99 |  |
| [Porta-Pickup.xm](https://resources.openmpt.org/player_tests/xm/Porta-Pickup.xm) | Fails | `8bb6c97159` | 11.5 / 0.3 | 0.73 / 1.00 |  |
| [PortaDelay.xm](https://resources.openmpt.org/player_tests/xm/PortaDelay.xm) | Fails | `8bb6c97159` | 5.8 / 0.3 | 0.80 / 1.00 |  |
| [PortaJustStoppedNote.xm](https://resources.openmpt.org/player_tests/xm/PortaJustStoppedNote.xm) | Passes | `8bb6c97159` | 0.3 / 0.3 | 1.00 / 1.00 |  |
| [PortaResetDirection.xm](https://resources.openmpt.org/player_tests/xm/PortaResetDirection.xm) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Passes since XM lanes are centred and each note takes its sample's panning, as in FastTracker 2 (the converter used to give XM channels an Amiga-style L/R/R/L pan and ignored sample panning). |
| [retrig.xm](https://resources.openmpt.org/player_tests/xm/retrig.xm) | Fails | `8bb6c97159` | 25.5 / 11.4 | 0.82 / 0.80 | Rxy on a short sample that has played to its end: FT2 restarts it, Taud's Q only retriggers a voice that is still sounding — an open engine question. |
| [RetrigFade.xm](https://resources.openmpt.org/player_tests/xm/RetrigFade.xm) | Approximate | `8bb6c97159` | 1.0 / 0.5 | 0.87 / 0.99 |  |
| [RetrigTick0.xm](https://resources.openmpt.org/player_tests/xm/RetrigTick0.xm) | Fails | `8bb6c97159` | 10.7 / 3.0 | 0.77 / 0.85 |  |
| [SampleChange.xm](https://resources.openmpt.org/player_tests/xm/SampleChange.xm) | Approximate | `37aa163666` | 5.6 / 0.5 | 0.99 / 1.00 |  |
| [SamplePortaInInstrument.xm](https://resources.openmpt.org/player_tests/xm/SamplePortaInInstrument.xm) | Fails | `8bb6c97159` | 36.2 / 36.2 | 0.52 / 0.52 |  |
| [SetEnvPos.xm](https://resources.openmpt.org/player_tests/xm/SetEnvPos.xm) | Fails | `8bb6c97159` | 39.4 / 22.7 | 0.57 / 0.57 |  |
| [TonePortamentoMemory.xm](https://resources.openmpt.org/player_tests/xm/TonePortamentoMemory.xm) | Fails | `8bb6c97159` | 0.2 / 0.4 | 0.79 / 0.99 | The speeds are now FT2's (Mx beside 3xx doubles Mx's speed and ignores 3xx's; the shared memory is followed), and every slide step lands one tick after FT2's: Taud's tick-pass effects run a tick behind the classic trackers, an open engine question. |
| [TremoloVibrato.xm](https://resources.openmpt.org/player_tests/xm/TremoloVibrato.xm) | Fails | `8bb6c97159` | 14.7 / 1.0 | 0.91 / 0.99 | An FT2 bug: the tremolo's ramp-down waveform is inverted while the VIBRATO position is past half its cycle. Not reproduced. |
| [TremoloWaveforms.xm](https://resources.openmpt.org/player_tests/xm/TremoloWaveforms.xm) | Fails | `8bb6c97159` | 9.6 / 0.6 | 0.97 / 0.99 | FastTracker 2's tremolo ramp tests the VIBRATO's position to find its second half (an FT2 bug): with no vibrato running it rises from the note's volume to the top, then falls from it to the bottom, a shape Taud does not have. The conversion keeps the ramp down. |
| [Tremor.xm](https://resources.openmpt.org/player_tests/xm/Tremor.xm) | Fails | `8bb6c97159` | 14.3 / 0.9 | 0.75 / 0.99 | Txy now converts to the right on/off times (it was written with the two swapped), and the engine's tremor no longer stays off for the rest of a row after its first off tick. FT2 does not run tremor on a row's first tick, so its gate falls differently from Taud's, which runs it on every tick as Impulse Tracker does. |
| [TremorInstr.xm](https://resources.openmpt.org/player_tests/xm/TremorInstr.xm) | Fails | `8bb6c97159` | 26.3 / 2.7 | 0.50 / 1.00 | As Tremor.xm; an instrument number also resets FT2's tremor counter, which Taud's does not. |
| [TremorRecover.xm](https://resources.openmpt.org/player_tests/xm/TremorRecover.xm) | Fails | `8bb6c97159` | 13.1 / 0.3 | 0.99 / 1.00 | As Tremor.xm: FT2's tremor skips a row's first tick, which moves where its gate falls; the recovery itself is not yet checked. |
| [VibratoCombinations.xm](https://resources.openmpt.org/player_tests/xm/VibratoCombinations.xm) | Passes | `37aa163666` | 0.3 / 0.3 | 0.97 / 1.00 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [VibratoDouble.xm](https://resources.openmpt.org/player_tests/xm/VibratoDouble.xm) | Approximate | `8bb6c97159` | 0.4 / 0.3 | 0.89 / 1.00 |  |
| [VibratoWaveforms.xm](https://resources.openmpt.org/player_tests/xm/VibratoWaveforms.xm) | Approximate | `37aa163666` | 0.3 / 0.3 | 0.81 / 1.00 | Accepted: FastTracker 2's vibrato bends the pitch down first and Taud's up: every FT2 shape is Taud's half a cycle on, which Taud cannot start at, so the sine and square run the other way round and the ramp (E41) comes in as the ramp up (S $3800), the nearer shape. The shapes and their speed and depth are right. |
| [VolColDelay.xm](https://resources.openmpt.org/player_tests/xm/VolColDelay.xm) | Approximate | `37aa163666` | 5.4 / 0.3 | 0.97 / 1.00 |  |

## IT

Descriptions: [OpenMPT wiki, IT test cases](https://wiki.openmpt.org/Development:_Test_Cases/IT).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [Autovibrato-Reset.it](https://resources.openmpt.org/player_tests/it/Autovibrato-Reset.it) | Passes | `8bb6c97159` | 0.1 / 0.2 | 1.00 / 0.99 |  |
| [Bidi-Loops.it](https://resources.openmpt.org/player_tests/it/Bidi-Loops.it) | Approximate | `8bb6c97159` | 3.0 / 3.0 | 0.82 / 0.82 |  |
| [BidiPrecision.it](https://resources.openmpt.org/player_tests/it/BidiPrecision.it) | Fails | `8bb6c97159` | 32.2 / 32.2 | 0.44 / 0.44 |  |
| [CarryCompatGxxPortaWithIns.it](https://resources.openmpt.org/player_tests/it/CarryCompatGxxPortaWithIns.it) | Fails | `8bb6c97159` | 0.3 / 0.9 | 0.23 / 0.96 |  |
| [CarryNNA.it](https://resources.openmpt.org/player_tests/it/CarryNNA.it) | Fails | `8bb6c97159` | 6.0 / 0.4 | 0.79 / 1.00 |  |
| [cut-carry.it](https://resources.openmpt.org/player_tests/it/cut-carry.it) | Approximate | `37aa163666-dirty` | 5.6 / 5.7 | 0.99 / 0.99 | Fixed: SCx now cuts the note (S $D01x) instead of becoming ScreamTracker's mute S $Cx00, which a later volume brings back. |
| [dct_smp_note_test.it](https://resources.openmpt.org/player_tests/it/dct_smp_note_test.it) | Fails | `8bb6c97159` | 29.2 / 29.2 | 0.53 / 0.53 |  |
| [DNA-NoInstr.it](https://resources.openmpt.org/player_tests/it/DNA-NoInstr.it) | Approximate | `37aa163666` | 5.0 / 5.0 | 0.82 / 0.82 |  |
| [DoubleSlide.it](https://resources.openmpt.org/player_tests/it/DoubleSlide.it) | Fails | `8bb6c97159` | 3.2 / 3.4 | 0.65 / 0.94 |  |
| [DoubleSlideCompatGxx.it](https://resources.openmpt.org/player_tests/it/DoubleSlideCompatGxx.it) | Fails | `8bb6c97159` | 2.4 / 2.8 | 0.79 / 0.97 |  |
| [empty_sample_offset.it](https://resources.openmpt.org/player_tests/it/empty_sample_offset.it) | Passes | `37aa163666-dirty` | 0.5 / 0.5 | 1.00 / 1.00 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it, so its sample offset no longer reaches the sounding note. |
| [emptyslot.it](https://resources.openmpt.org/player_tests/it/emptyslot.it) | Passes | `37aa163666-dirty` | 0.3 / 0.4 | 1.00 / 1.00 | Fixed: A key that maps to an empty sample slot now plays silence (a one-frame silent patch) instead of falling through to the instrument's base sample, and a cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [env-flt-max.it](https://resources.openmpt.org/player_tests/it/env-flt-max.it) | Passes | `8bb6c97159` | 1.2 / 1.5 | 0.97 / 0.97 |  |
| [EnvLoopEscape.it](https://resources.openmpt.org/player_tests/it/EnvLoopEscape.it) | Fails | `8bb6c97159` | 0.3 / 0.2 | 0.80 / 0.99 |  |
| [EnvLoops.it](https://resources.openmpt.org/player_tests/it/EnvLoops.it) | Passes | `37aa163666-dirty` | 2.4 / 1.0 | 1.00 / 0.99 | Fixed: Patterns no longer open with the channel's pan written on row 0, which on a row striking a note overrode the instrument's own default pan; Impulse Tracker's channel pan is now written only where a note needs it. |
| [EnvOffLength.it](https://resources.openmpt.org/player_tests/it/EnvOffLength.it) | Fails | `8bb6c97159` | 38.7 / 38.7 | 0.16 / 0.16 |  |
| [EnvReset.it](https://resources.openmpt.org/player_tests/it/EnvReset.it) | Passes | `37aa163666-dirty` | 0.3 / 0.2 | 1.00 / 1.00 | Fixed: A lone instrument number now strikes the last note again when that note has stopped by itself (here its volume envelope ran out to 0), timed from the song's ticks; Taud's instrument byte alone never strikes, so the note is written in. |
| [extreme-filter-test-1.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-1.it) | Approximate | `8bb6c97159` | 3.1 / 3.1 | 0.96 / 0.96 |  |
| [extreme-filter-test-2.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-2.it) | Approximate | `8bb6c97159` | 3.1 / 3.1 | 0.98 / 0.98 |  |
| [Fade-Porta.it](https://resources.openmpt.org/player_tests/it/Fade-Porta.it) | Passes | `37aa163666-dirty` | 0.6 / 0.1 | 0.97 / 0.98 | Fixed: The fade-out now starts where the volume envelope ends, not at the key-off: Z $E000 beside the key-off, the instrument's fade-out step where the envelope ends, and a note fade where an unreleased note's envelope ends above 0. A tone portamento onto a note that has stopped strikes it. |
| [filter-7F.it](https://resources.openmpt.org/player_tests/it/filter-7F.it) | Passes | `8bb6c97159` | 0.2 / 0.4 | 1.00 / 1.00 |  |
| [filter-nna.it](https://resources.openmpt.org/player_tests/it/filter-nna.it) | Passes | `8bb6c97159` | 0.4 / 0.8 | 1.00 / 1.00 |  |
| [filter-reset-carry.it](https://resources.openmpt.org/player_tests/it/filter-reset-carry.it) | Passes | `8bb6c97159` | 0.5 / 0.1 | 0.99 / 1.00 |  |
| [filter-reset-envelope.it](https://resources.openmpt.org/player_tests/it/filter-reset-envelope.it) | Fails | `8bb6c97159` | 16.3 / 16.3 | 0.83 / 0.83 |  |
| [filter-reset.it](https://resources.openmpt.org/player_tests/it/filter-reset.it) | Passes | `8bb6c97159` | 0.1 / 0.1 | 0.99 / 1.00 |  |
| [FilterEnvReset.it](https://resources.openmpt.org/player_tests/it/FilterEnvReset.it) | Approximate | `37aa163666` | 0.6 / 0.6 | 0.84 / 1.00 |  |
| [FilterPortaSmpChange-InsMode.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange-InsMode.it) | Fails | `8bb6c97159` | 37.5 / 37.5 | 0.86 / 0.86 |  |
| [FilterPortaSmpChange.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange.it) | Fails | `8bb6c97159` | 36.0 / 36.0 | 0.62 / 0.62 |  |
| [FilterResetPatDelay.it](https://resources.openmpt.org/player_tests/it/FilterResetPatDelay.it) | Fails | `8bb6c97159` | 27.1 / 27.1 | 0.87 / 0.87 |  |
| [FineVolColSlide.it](https://resources.openmpt.org/player_tests/it/FineVolColSlide.it) | Fails | `8bb6c97159` | 32.3 / 0.0 | 1.00 / 1.00 |  |
| [flt-env-carry.it](https://resources.openmpt.org/player_tests/it/flt-env-carry.it) | Passes | `37aa163666-dirty` | 0.1 / 0.1 | 0.98 / 1.00 | Fixed: The header's initial channel volumes below 64 are now written as an M on each channel's first row; Taud has no starting lane volume. |
| [fltmacro.it](https://resources.openmpt.org/player_tests/it/fltmacro.it) | Passes | `8bb6c97159` | 0.7 / 0.3 | 0.97 / 1.00 | Accepted: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds. |
| [freqreset-noins.it](https://resources.openmpt.org/player_tests/it/freqreset-noins.it) | Passes | `37aa163666-dirty` | 0.1 / 0.1 | 1.00 / 1.00 | Fixed: An instrument's sample ranges now start at the pitch word their first key is written in; rounding put some keys half a word below their range, and they played the instrument's base sample. |
| [globalvol-invalid.it](https://resources.openmpt.org/player_tests/it/globalvol-invalid.it) | Passes | `37aa163666-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: V81...VFF are out of range and change nothing in Impulse Tracker; they are now dropped instead of setting the global volume to full. |
| [GlobalVolFirstTick.it](https://resources.openmpt.org/player_tests/it/GlobalVolFirstTick.it) | Approximate | `8bb6c97159` | 3.9 / 3.9 | 1.00 / 1.00 |  |
| [GlobalVolume-Macro.it](https://resources.openmpt.org/player_tests/it/GlobalVolume-Macro.it) | Approximate | `37aa163666` | 4.8 / 1.1 | 0.90 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated. Unimplemented: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing. |
| [gxsmp.it](https://resources.openmpt.org/player_tests/it/gxsmp.it) | Passes | `37aa163666-dirty` | 0.3 / 0.3 | 0.99 / 1.00 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [gxsmp2.it](https://resources.openmpt.org/player_tests/it/gxsmp2.it) | Approximate | `37aa163666-dirty` | 2.3 / 0.3 | 0.94 / 1.00 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. |
| [gxxtest.it](https://resources.openmpt.org/player_tests/it/gxxtest.it) | Fails | `8bb6c97159` | 0.8 / 7.0 | 0.83 / 0.99 |  |
| [InitialNoteMemory.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [InitialNoteMemoryInstrMode.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemoryInstrMode.it) | Passes | `37aa163666-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: A note without an instrument number, on a channel whose instrument maps it to no sample, now strikes nothing; and a lone instrument number strikes the channel's last note (C-0 at the start) when it names another instrument. |
| [ins-flt-porta-reset.it](https://resources.openmpt.org/player_tests/it/ins-flt-porta-reset.it) | Passes | `37aa163666` | 0.9 / 0.4 | 0.97 / 1.00 |  |
| [ins-oc.it](https://resources.openmpt.org/player_tests/it/ins-oc.it) | Fails | `8bb6c97159` | 14.1 / 1.8 | 0.72 / 0.94 |  |
| [ins-ox.it](https://resources.openmpt.org/player_tests/it/ins-ox.it) | Fails | `8bb6c97159` | 10.1 / 1.6 | 0.61 / 0.95 | Fixed: Improved: without Old Effects an instrument number beside or after a note-off sets only the volume, and a lone one naming the instrument the channel holds only resets the volume. What still differs is not yet investigated. |
| [ins-xc.it](https://resources.openmpt.org/player_tests/it/ins-xc.it) | Fails | `8bb6c97159` | 16.6 / 1.8 | 0.75 / 0.95 | Accepted: Improved as ins-ox.it. With Compatible Gxx Impulse Tracker also resets the envelopes beside a tone portamento after a note-off and keeps the note released; Taud's instrument byte would lift the key-off and hold the note for ever, so the reset is left out. |
| [ins-xx.it](https://resources.openmpt.org/player_tests/it/ins-xx.it) | Fails | `8bb6c97159` | 0.5 / 1.5 | 0.62 / 0.96 | Accepted: Taud carries one loop per sample. Where a sample has both, the regular loop is kept when it contains the sustain loop, so a held note loops a wider region than in Impulse Tracker and the spectrum differs; a released note goes on looping, as it should. |
| [InstrAfterMultisamplePorta.it](https://resources.openmpt.org/player_tests/it/InstrAfterMultisamplePorta.it) | Fails | `8bb6c97159` | 39.8 / 39.8 | 0.29 / 0.29 |  |
| [InstrumentNumberChange.it](https://resources.openmpt.org/player_tests/it/InstrumentNumberChange.it) | Approximate | `37aa163666-dirty` | 4.0 / 0.4 | 0.99 / 1.00 | Fixed: An instrument number naming no instrument now voids the cell's note and instrument, and a lone instrument number strikes the last note again when it names another instrument. |
| [JxxTicks.it](https://resources.openmpt.org/player_tests/it/JxxTicks.it) | Fails | `8bb6c97159` | 0.1 / 0.2 | 0.40 / 0.97 |  |
| [LinearSlides.it](https://resources.openmpt.org/player_tests/it/LinearSlides.it) | Passes | `8bb6c97159` | 0.1 / 0.1 | 1.00 / 1.00 |  |
| [LoopBreak.it](https://resources.openmpt.org/player_tests/it/LoopBreak.it) | Fails | `8bb6c97159` | 22.2 / 30.1 | 0.90 / 0.57 |  |
| [LoopStartAfterPatternEnd.it](https://resources.openmpt.org/player_tests/it/LoopStartAfterPatternEnd.it) | Fails | `8bb6c97159` | 31.2 / 31.2 | 0.17 / 0.17 |  |
| [LxxWith0Portamento-Amiga.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Amiga.it) | Fails | `8bb6c97159` | 0.1 / 0.3 | 0.78 / 0.98 | Accepted: The volume now matches: a fine K or L slides as a fine D does (written as the motion's continuation plus a D). The pitch still differs where L runs on a portamento memory of 0, an Impulse Tracker quirk the conversion does not keep. |
| [LxxWith0Portamento-Linear.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Linear.it) | Fails | `8bb6c97159` | 0.1 / 0.3 | 0.77 / 0.98 | Accepted: As LxxWith0Portamento-Amiga.it. |
| [macro-lastnote.it](https://resources.openmpt.org/player_tests/it/macro-lastnote.it) | Fails | `8bb6c97159` | 20.0 / 20.0 | 0.36 / 0.36 | The n letter is evaluated from the last note the converter saw in play order; the test needs Impulse Tracker's exact notion of the last note (cuts and offs excluded) and a per-channel filter, where Taud's filter commands are instrument-wide. |
| [MacroExtendedParam.it](https://resources.openmpt.org/player_tests/it/MacroExtendedParam.it) | Passes | `37aa163666` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Zxx macros are now evaluated, the letter z included in a fixed macro (Z80–ZFF), and become Taud's filter commands. |
| [MultiZxx.it](https://resources.openmpt.org/player_tests/it/MultiZxx.it) | Fails | `8bb6c97159` | 21.2 / 21.2 | 0.49 / 0.49 | The macros now convert correctly (Z90 writes both cutoff and resonance), but this test cancels against a copy rendered by Impulse Tracker, and at cutoff 0 the engine's IT filter passes about 19 dB more than Impulse Tracker's did; under investigation. |
| [NoMap.it](https://resources.openmpt.org/player_tests/it/NoMap.it) | Passes | `37aa163666-dirty` | 0.7 / 0.2 | 0.98 / 1.00 | Fixed: A key that maps to no sample, or to a sample with no data, now plays nothing instead of falling through to the instrument's base sample. |
| [NoMapEffects.it](https://resources.openmpt.org/player_tests/it/NoMapEffects.it) | Passes | `37aa163666-dirty` | 1.0 / 0.2 | 0.94 / 0.99 | Fixed: A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it, effects included; and without Old Effects an instrument number beside a note-off sets only the volume. |
| [NoSlide.it](https://resources.openmpt.org/player_tests/it/NoSlide.it) | Passes | `8bb6c97159` | 0.1 / 0.2 | 1.00 / 1.00 |  |
| [NoteFade-InsMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-InsMode.it) | Approximate | `8bb6c97159` | 2.4 / 2.4 | 1.00 / 1.00 |  |
| [NoteFade-SmpMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-SmpMode.it) | Approximate | `8bb6c97159` | 3.0 / 3.0 | 1.00 / 1.00 |  |
| [noteoff2.it](https://resources.openmpt.org/player_tests/it/noteoff2.it) | Passes | `8bb6c97159` | 0.8 / 0.5 | 1.00 / 1.00 |  |
| [noteoff3.it](https://resources.openmpt.org/player_tests/it/noteoff3.it) | Approximate | `37aa163666` | 5.7 / 0.4 | 1.00 / 1.00 |  |
| [NoteOffInstr.it](https://resources.openmpt.org/player_tests/it/NoteOffInstr.it) | Fails | `8bb6c97159` | 27.3 / 0.0 | 0.77 / 1.00 | Improved: an instrument number beside a note-off sets only the volume. Ours now stays silent, as the test asks; libopenmpt's own render clicks at −25 dB for 20 ms at 0.48 s, and those two windows are all the comparison counts. |
| [Off-Porta-CompatGxx.it](https://resources.openmpt.org/player_tests/it/Off-Porta-CompatGxx.it) | Approximate | `37aa163666-dirty` | 5.8 / 0.1 | 0.91 / 1.00 | Fixed: The fade-out now starts where the volume envelope ends, as in Impulse Tracker, rather than at the key-off. |
| [Off-Porta.it](https://resources.openmpt.org/player_tests/it/Off-Porta.it) | Approximate | `37aa163666` | 3.6 / 0.1 | 0.93 / 1.00 |  |
| [OffsetWithInstr.it](https://resources.openmpt.org/player_tests/it/OffsetWithInstr.it) | Fails | `8bb6c97159` | 33.4 / 33.4 | 0.49 / 0.49 |  |
| [PanbrelloHold.it](https://resources.openmpt.org/player_tests/it/PanbrelloHold.it) | Fails | `8bb6c97159` | 25.8 / 26.8 | 0.91 / 0.91 |  |
| [PanReset.it](https://resources.openmpt.org/player_tests/it/PanReset.it) | Passes | `37aa163666-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Impulse Tracker's one pan per channel is now written as pan-column SETs on Taud's centred lanes, so a lone instrument number no longer moves the pan. |
| [PanResetInstr.it](https://resources.openmpt.org/player_tests/it/PanResetInstr.it) | Fails | `8bb6c97159` | 34.5 / 34.6 | 0.66 / 0.65 | Not the pan law: the comparison maps libopenmpt's linear law onto Taud's constant power. The test cancels two channels to silence. Ours cancels where libopenmpt does, except for about 0.7 s from 5.75 s, where ours sounds at −21 dB, and 0.5 s from 2.5 s, where the residue sits on the other side. Not yet traced. |
| [PatternDelay-NoteDelay.it](https://resources.openmpt.org/player_tests/it/PatternDelay-NoteDelay.it) | Passes | `37aa163666-dirty` | 1.5 / 0.2 | 1.00 / 1.00 | Fixed: SD0 beside a note on a row with a pattern delay now becomes SD1, so the note is struck on every repetition of the row as Impulse Tracker strikes it (a tick late). |
| [PatternDelays.it](https://resources.openmpt.org/player_tests/it/PatternDelays.it) | Passes | `37aa163666` | 0.1 / 0.3 | 1.00 / 1.00 |  |
| [PatternDelaysRetrig.it](https://resources.openmpt.org/player_tests/it/PatternDelaysRetrig.it) | Fails | `8bb6c97159` | 0.1 / 0.2 | 0.52 / 1.00 |  |
| [PitchPanReset.it](https://resources.openmpt.org/player_tests/it/PitchPanReset.it) | Passes | `37aa163666-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Pitch-pan separation is each struck note's own offset in the engine now, as in Impulse Tracker, so the next note starts from the channel pan again. |
| [porta-offset.it](https://resources.openmpt.org/player_tests/it/porta-offset.it) | Fails | `8bb6c97159` | 2.8 / 6.1 | 0.92 / 0.90 |  |
| [PortaCutCompat.it](https://resources.openmpt.org/player_tests/it/PortaCutCompat.it) | Passes | `37aa163666` | 0.2 / 0.2 | 1.00 / 1.00 |  |
| [PortaInsNum.it](https://resources.openmpt.org/player_tests/it/PortaInsNum.it) | Approximate | `37aa163666-dirty` | 1.2 / 0.4 | 0.92 / 1.00 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. A cell whose instrument maps its note to no sample is now skipped whole, as Impulse Tracker skips it. |
| [PortaInsNumCompat.it](https://resources.openmpt.org/player_tests/it/PortaInsNumCompat.it) | Approximate | `8bb6c97159` | 0.3 / 0.2 | 0.85 / 1.00 |  |
| [PortaJustStoppedNote.it](https://resources.openmpt.org/player_tests/it/PortaJustStoppedNote.it) | Passes | `37aa163666-dirty` | 0.2 / 0.9 | 1.00 / 1.00 | Fixed: A tone portamento onto a note that has stopped by itself (a sample without a loop played to its end) now strikes the note instead of gliding. |
| [PortaReset.it](https://resources.openmpt.org/player_tests/it/PortaReset.it) | Approximate | `8bb6c97159` | 3.2 / 3.2 | 0.87 / 0.87 |  |
| [PortaResetAfterRetrigger.it](https://resources.openmpt.org/player_tests/it/PortaResetAfterRetrigger.it) | Fails | `8bb6c97159` | 20.9 / 22.8 | 0.34 / 0.38 |  |
| [PortaSample.it](https://resources.openmpt.org/player_tests/it/PortaSample.it) | Approximate | `37aa163666` | 0.2 / 0.2 | 0.80 / 1.00 |  |
| [PortaSampleCompat.it](https://resources.openmpt.org/player_tests/it/PortaSampleCompat.it) | Approximate | `37aa163666` | 2.5 / 0.2 | 0.80 / 1.00 |  |
| [RandomPan.it](https://resources.openmpt.org/player_tests/it/RandomPan.it) | Fails | `8bb6c97159` | 14.8 / 21.3 | 0.94 / 0.72 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [RandomWaveform.it](https://resources.openmpt.org/player_tests/it/RandomWaveform.it) | Fails | `8bb6c97159` | 10.9 / 13.2 | 0.96 / 0.94 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [ResetEnvNoteOffOldFx.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx.it) | Fails | `8bb6c97159` | 16.5 / 9.3 | 0.99 / 0.99 |  |
| [ResetEnvNoteOffOldFx2.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx2.it) | Fails | `8bb6c97159` | 17.6 / 0.5 | 0.99 / 0.99 |  |
| [retrig-short.it](https://resources.openmpt.org/player_tests/it/retrig-short.it) | Approximate | `8bb6c97159` | 3.8 / 3.8 | 0.99 / 0.99 |  |
| [retrig.it](https://resources.openmpt.org/player_tests/it/retrig.it) | Approximate | `8bb6c97159` | 5.2 / 1.6 | 0.89 / 0.93 |  |
| [s77.it](https://resources.openmpt.org/player_tests/it/s77.it) | Fails | `8bb6c97159` | 10.7 / 0.8 | 0.74 / 1.00 |  |
| [S7B_StillAppliesFilter.it](https://resources.openmpt.org/player_tests/it/S7B_StillAppliesFilter.it) | Fails | `8bb6c97159` | 39.8 / 39.8 | 0.42 / 0.42 |  |
| [s7xinsnum.it](https://resources.openmpt.org/player_tests/it/s7xinsnum.it) | Passes | `8bb6c97159` | 0.4 / 0.6 | 0.99 / 0.99 |  |
| [SampleNumberChange.it](https://resources.openmpt.org/player_tests/it/SampleNumberChange.it) | Passes | `8bb6c97159` | 0.3 / 0.3 | 0.99 / 1.00 |  |
| [SampleSustainAfterPorta.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPorta.it) | Fails | `8bb6c97159` | 0.3 / 0.5 | 0.77 / 0.99 |  |
| [SampleSustainAfterPortaCompatGxx.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaCompatGxx.it) | Fails | `8bb6c97159` | 2.9 / 0.4 | 0.79 / 0.99 |  |
| [SampleSustainAfterPortaInstrMode.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaInstrMode.it) | Approximate | `37aa163666-dirty` | 1.1 / 0.3 | 0.80 / 0.99 | Fixed: Without Compatible Gxx, a tone portamento onto a key that maps to another sample switches to that sample in Impulse Tracker, where a Taud glide keeps the sounding note's sample; such a row is now struck as a note, with the right sample but without the glide into it. |
| [sbx-priority.it](https://resources.openmpt.org/player_tests/it/sbx-priority.it) | Fails | `8bb6c97159` | 36.8 / 31.9 | 1.00 / 1.00 |  |
| [SCx-Reset.it](https://resources.openmpt.org/player_tests/it/SCx-Reset.it) | Fails | `8bb6c97159` | 16.9 / 16.9 | 0.88 / 0.88 | Fixed: Improved: SCx beside a note and a volume-column tone portamento cuts nothing, and a lone instrument number naming the instrument the channel holds no longer looks its sample up again at the slid pitch. What still differs is not yet investigated. |
| [scx.it](https://resources.openmpt.org/player_tests/it/scx.it) | Approximate | `37aa163666-dirty` | 1.6 / 1.9 | 1.00 / 0.94 | Fixed: SCx now cuts the note (S $D01x) instead of muting it, and a lone instrument number after a cut strikes the last note again. |
| [SlideDelay.it](https://resources.openmpt.org/player_tests/it/SlideDelay.it) | Fails | `8bb6c97159` | 32.4 / 32.4 | 0.31 / 0.31 |  |
| [SmpInsPanSurround.it](https://resources.openmpt.org/player_tests/it/SmpInsPanSurround.it) | Approximate | `37aa163666-dirty` | 4.1 / 3.0 | 1.00 / 1.00 | Fixed: A surround channel (header pan 100, or S91) now plays at the centre, as libopenmpt renders it, and its notes without a default pan go back there. |
| [StoppedInstrSwap.it](https://resources.openmpt.org/player_tests/it/StoppedInstrSwap.it) | Fails | `8bb6c97159` | 15.7 / 15.7 | 0.65 / 0.65 | Fixed: Improved: an instrument number after a note-off is remembered for the next note without one, and a lone one strikes the last note again when the note has stopped. What still differs is not yet investigated. |
| [surround-pan.it](https://resources.openmpt.org/player_tests/it/surround-pan.it) | Fails | `37aa163666` | 4.5 / 7.8 | 0.99 / 0.92 | Panbrello on a surround channel is now dropped, but pan swing still moves a note there; in Impulse Tracker a surround channel ignores every pan. |
| [SusAfterLoop.it](https://resources.openmpt.org/player_tests/it/SusAfterLoop.it) | Approximate | `8bb6c97159` | 2.7 / 1.0 | 0.86 / 0.98 |  |
| [SwapNNA.it](https://resources.openmpt.org/player_tests/it/SwapNNA.it) | Fails | `8bb6c97159` | 27.6 / 27.6 | 0.31 / 0.31 |  |
| [swaptest.it](https://resources.openmpt.org/player_tests/it/swaptest.it) | Fails | `8bb6c97159` | 22.6 / 22.6 | 0.88 / 0.88 |  |
| [swing1.it](https://resources.openmpt.org/player_tests/it/swing1.it) | Fails | `37aa163666-dirty` | 13.0 / 13.0 | 0.99 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing2.it](https://resources.openmpt.org/player_tests/it/swing2.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [swing3.it](https://resources.openmpt.org/player_tests/it/swing3.it) | Fails | `8bb6c97159` | 9.2 / 9.2 | 0.98 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing4.it](https://resources.openmpt.org/player_tests/it/swing4.it) | Fails | `8bb6c97159` | 7.6 / 7.6 | 0.95 / 0.95 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing5.it](https://resources.openmpt.org/player_tests/it/swing5.it) | Fails | `8bb6c97159` | 8.0 / 8.0 | 0.98 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [tickdelay.it](https://resources.openmpt.org/player_tests/it/tickdelay.it) | Approximate | `37aa163666-dirty` | 0.7 / 5.5 | 1.00 / 1.00 | Accepted: The pans agree once the comparison maps libopenmpt's linear pan law onto Taud's. What remains: the second note's tail ends one 10 ms window sooner than libopenmpt's, and ours carries a faint −57 dB on the right between the notes. |
| [tremolo.it](https://resources.openmpt.org/player_tests/it/tremolo.it) | Fails | `8bb6c97159` | 12.0 / 1.1 | 0.96 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [vibrato-oldfx.it](https://resources.openmpt.org/player_tests/it/vibrato-oldfx.it) | Approximate | `8bb6c97159` | 0.4 / 0.5 | 0.81 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [vibrato.it](https://resources.openmpt.org/player_tests/it/vibrato.it) | Approximate | `8bb6c97159` | 0.4 / 0.5 | 0.92 / 0.98 |  |
| [VibratoDouble.it](https://resources.openmpt.org/player_tests/it/VibratoDouble.it) | Passes | `8bb6c97159` | 0.0 / 0.1 | 0.97 / 1.00 |  |
| [VibratoSweep0.it](https://resources.openmpt.org/player_tests/it/VibratoSweep0.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [vol-env-carry.it](https://resources.openmpt.org/player_tests/it/vol-env-carry.it) | Fails | `8bb6c97159` | 7.2 / 0.2 | 0.83 / 1.00 |  |
| [VolColMemory.it](https://resources.openmpt.org/player_tests/it/VolColMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [VolColNoSlideMemoryPropagation.it](https://resources.openmpt.org/player_tests/it/VolColNoSlideMemoryPropagation.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [Volume-Macro-Letters.it](https://resources.openmpt.org/player_tests/it/Volume-Macro-Letters.it) | Fails | `8bb6c97159` | 18.9 / 18.9 | 0.68 / 0.68 | Unimplemented: Built on the u and v macro letters, which read the playing volume; left out (see above). |
| [weirdloop.it](https://resources.openmpt.org/player_tests/it/weirdloop.it) | Fails | `8bb6c97159` | 33.5 / 33.5 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [ZxxSecrets.it](https://resources.openmpt.org/player_tests/it/ZxxSecrets.it) | Fails | `8bb6c97159` | 33.7 / 33.7 | 0.47 / 0.47 | Its macros rely on the m letter (loop direction) and on FA/FC/FF filter resets that take effect only on the next note; the converter leaves m out and applies a reset at once. |

## Licence

The test modules and their descriptions are OpenMPT's, from the OpenMPT wiki, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); neither is copied into this repository. This page links to them and records only Microtone's own results.
