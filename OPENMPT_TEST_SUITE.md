# OpenMPT's player test suite in Microtone

A developer's record, not a feature list: how Microtone's converters and its Taud engine play [OpenMPT's player test suite](https://wiki.openmpt.org/Development:_Test_Cases) — the small modules OpenMPT's developers wrote, each exposing one playback rule of ProTracker, Scream Tracker 3, FastTracker 2 or Impulse Tracker. Each test is converted by Microtone's converter for its format, played by the Taud engine, and compared with libopenmpt's rendering of the original, which passes nearly all of them.

Results as of commit `8bb6c97159-dirty` (plus uncommitted converter or engine changes) (2026-12-08), libopenmpt 0.8.10 / 0.8.10+r25841.pkg / 1.32.12.00 https://source.openmpt.org/svn/openmpt/tags/libopenmpt-0.8.10@25841 (2026-10-31T18:27:32.287400Z) clean-pkg. Regenerate with `node tools/openmpt-suite.js run --write` and `node tools/openmpt-suite.js doc` (from `microtone-worker/`; the modules are fetched with `node tools/openmpt-suite.js fetch`).

## How a test is judged

Both renders are cut into 10 ms windows. Per side (left, right) and per window the harness measures the level and the magnitude of every semitone band from 40 Hz to 16 kHz, after one level offset per format (the two players mix at different overall levels) and one global shift of up to ±100 ms.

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
| MOD | 23 | 1 | 7 | 15 | 0 |
| S3M | 22 | 0 | 5 | 17 | 0 |
| XM | 81 | 11 | 16 | 54 | 0 |
| IT | 124 | 19 | 19 | 86 | 0 |

## Left unimplemented, and why

- **MIDI output from Zxx / SFx macros** (IT): Microtone drives no external MIDI devices from a song, so a macro that sends anything but Impulse Tracker's own filter messages is left out. The filter messages themselves ARE supported: the converter evaluates each macro (the song's embedded MIDI configuration, or IT's defaults) and writes the cutoff and resonance as `5 $xx00` and `6 $xx00`.
- **Macro letters that read playback state (u, v, x, y, m, a, b, p)** (IT): They depend on the volume, panning or loop direction at the moment the macro runs, which a converter cannot know. A macro using one is left out (the converter reports it); hex digits and the letters z, c, h, n and o are evaluated.
- `it/Volume-Macro-Letters.it`: Built on the u and v macro letters, which read the playing volume; left out (see above).
- `it/GlobalVolume-Macro.it`: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing.

## Approximate on purpose

- `it/fltmacro.it`: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds.

## MOD

Descriptions: [OpenMPT wiki, MOD test cases](https://wiki.openmpt.org/Development:_Test_Cases/MOD).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AmigaLimitsFinetune.mod](https://resources.openmpt.org/player_tests/mod/AmigaLimitsFinetune.mod) | Fails | `8bb6c97159` | 1.2 / 1.1 | 0.48 / 0.96 |  |
| [ArpWraparound.mod](https://resources.openmpt.org/player_tests/mod/ArpWraparound.mod) | Fails | `8bb6c97159` | 1.8 / 3.0 | 0.41 / 0.78 |  |
| [DelayBreak.mod](https://resources.openmpt.org/player_tests/mod/DelayBreak.mod) | Fails | `8bb6c97159` | 16.6 / 17.1 | 0.71 / 0.37 |  |
| [finetune.mod](https://resources.openmpt.org/player_tests/mod/finetune.mod) | Approximate | `8bb6c97159` | 1.6 / 1.7 | 0.87 / 0.95 |  |
| [InstrDelay.mod](https://resources.openmpt.org/player_tests/mod/InstrDelay.mod) | Approximate | `8bb6c97159` | 5.3 / 4.5 | 0.96 / 0.97 |  |
| [InstrSwapRetrigger.mod](https://resources.openmpt.org/player_tests/mod/InstrSwapRetrigger.mod) | Approximate | `8bb6c97159` | 5.9 / 2.7 | 0.96 / 0.96 |  |
| [NoteDelay-NextRow.mod](https://resources.openmpt.org/player_tests/mod/NoteDelay-NextRow.mod) | Fails | `8bb6c97159` | 7.1 / 11.3 | 0.43 / 0.69 |  |
| [PatLoop-Break.mod](https://resources.openmpt.org/player_tests/mod/PatLoop-Break.mod) | Fails | `8bb6c97159` | 27.9 / 28.8 | 0.29 / 0.32 |  |
| [PatternDelaysRetrig.mod](https://resources.openmpt.org/player_tests/mod/PatternDelaysRetrig.mod) | Fails | `8bb6c97159` | 31.1 / 31.1 | 0.24 / 0.43 |  |
| [PatternJump.mod](https://resources.openmpt.org/player_tests/mod/PatternJump.mod) | Approximate | `8bb6c97159-dirty` | 2.8 / 2.8 | 0.96 / 0.96 | Fixed: Several jump/break commands on one row are now resolved as ProTracker resolves them (a Bxx resets the break row a Dxx to its left set) before conversion; Taud lets the lowest lane win each, which jumped into silence. The remaining difference is level only. |
| [PortaSmpChange.mod](https://resources.openmpt.org/player_tests/mod/PortaSmpChange.mod) | Approximate | `8bb6c97159` | 1.9 / 2.5 | 0.95 / 0.92 |  |
| [PortaSwapPT.mod](https://resources.openmpt.org/player_tests/mod/PortaSwapPT.mod) | Approximate | `8bb6c97159` | 3.6 / 2.1 | 0.90 / 0.95 |  |
| [PortaTarget.mod](https://resources.openmpt.org/player_tests/mod/PortaTarget.mod) | Approximate | `8bb6c97159` | 1.5 / 4.0 | 0.86 / 0.86 |  |
| [PTInstrSwap.mod](https://resources.openmpt.org/player_tests/mod/PTInstrSwap.mod) | Fails | `8bb6c97159` | 17.3 / 19.4 | 0.40 / 0.39 |  |
| [PTInstrVolume.mod](https://resources.openmpt.org/player_tests/mod/PTInstrVolume.mod) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [ptoffset.mod](https://resources.openmpt.org/player_tests/mod/ptoffset.mod) | Fails | `8bb6c97159` | 9.5 / 8.5 | 0.62 / 0.94 |  |
| [PTOffsetRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTOffsetRetrigger.mod) | Fails | `8bb6c97159` | 21.1 / 15.3 | 0.35 / 0.41 |  |
| [PTRetrigger.mod](https://resources.openmpt.org/player_tests/mod/PTRetrigger.mod) | Fails | `8bb6c97159` | 14.5 / 10.5 | 0.73 / 0.86 |  |
| [PTStoppedSwap.mod](https://resources.openmpt.org/player_tests/mod/PTStoppedSwap.mod) | Fails | `8bb6c97159` | 7.7 / 1.1 | 0.97 / 0.98 |  |
| [PTSwapEmpty.mod](https://resources.openmpt.org/player_tests/mod/PTSwapEmpty.mod) | Fails | `8bb6c97159` | 17.8 / 4.9 | 0.97 / 0.98 |  |
| [PTSwapNoLoop.mod](https://resources.openmpt.org/player_tests/mod/PTSwapNoLoop.mod) | Fails | `8bb6c97159` | 7.3 / 6.1 | 0.81 / 0.90 |  |
| [TempoChange.mod](https://resources.openmpt.org/player_tests/mod/TempoChange.mod) | Fails | `8bb6c97159` | 7.6 / 4.3 | 0.95 / 0.98 |  |
| [VibratoReset.mod](https://resources.openmpt.org/player_tests/mod/VibratoReset.mod) | Fails | `8bb6c97159` | 4.3 / 8.2 | 0.74 / 0.85 |  |

## S3M

Descriptions: [OpenMPT wiki, S3M test cases](https://wiki.openmpt.org/Development:_Test_Cases/S3M).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [AdlibZeroVolumeNote.s3m](https://resources.openmpt.org/player_tests/s3m/AdlibZeroVolumeNote.s3m) | Approximate | `8bb6c97159` | 3.7 / 3.4 | 1.00 / 1.00 |  |
| [FreqLimits.s3m](https://resources.openmpt.org/player_tests/s3m/FreqLimits.s3m) | Fails | `8bb6c97159` | 7.0 / 3.2 | 0.62 / 0.62 |  |
| [LoopReset.s3m](https://resources.openmpt.org/player_tests/s3m/LoopReset.s3m) | Approximate | `8bb6c97159` | 1.6 / 5.5 | 1.00 / 1.00 |  |
| [NoCombinedSlidesOnFirstTick-Fast.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Fast.s3m) | Fails | `8bb6c97159` | 37.5 / 34.0 | 0.21 / 0.21 |  |
| [NoCombinedSlidesOnFirstTick-Normal.s3m](https://resources.openmpt.org/player_tests/s3m/NoCombinedSlidesOnFirstTick-Normal.s3m) | Fails | `8bb6c97159` | 36.8 / 32.4 | 0.21 / 0.20 |  |
| [NOP.s3m](https://resources.openmpt.org/player_tests/s3m/NOP.s3m) | Fails | `8bb6c97159` | 6.8 / 6.5 | 0.99 / 0.99 |  |
| [OffsetLoopWraparound.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetLoopWraparound.s3m) | Approximate | `8bb6c97159` | 3.5 / 5.2 | 0.92 / 0.91 |  |
| [OffsetPastSampleEnd.s3m](https://resources.openmpt.org/player_tests/s3m/OffsetPastSampleEnd.s3m) | Fails | `8bb6c97159` | 7.5 / 9.8 | 0.93 / 0.95 |  |
| [OxxMemory.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemory.s3m) | Fails | `8bb6c97159` | 38.3 / 39.4 | 0.14 / 0.14 |  |
| [OxxMemoryWithRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/OxxMemoryWithRetrig.s3m) | Fails | `8bb6c97159` | 6.9 / 5.8 | 0.93 / 0.93 |  |
| [ParamMemory.s3m](https://resources.openmpt.org/player_tests/s3m/ParamMemory.s3m) | Fails | `8bb6c97159` | 38.3 / 37.2 | 0.45 / 0.50 |  |
| [PatternDelays.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelays.s3m) | Fails | `8bb6c97159` | 29.0 / 29.0 | 0.82 / 0.81 |  |
| [PatternDelaysRetrig.s3m](https://resources.openmpt.org/player_tests/s3m/PatternDelaysRetrig.s3m) | Fails | `8bb6c97159` | 13.3 / 12.8 | 0.72 / 0.73 |  |
| [PeriodLimit.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimit.s3m) | Fails | `8bb6c97159` | 34.6 / 34.6 | 0.15 / 0.34 |  |
| [PeriodLimitUpper.s3m](https://resources.openmpt.org/player_tests/s3m/PeriodLimitUpper.s3m) | Fails | `8bb6c97159` | 3.7 / 18.2 | 0.59 / 0.72 |  |
| [PortaAfterArp.s3m](https://resources.openmpt.org/player_tests/s3m/PortaAfterArp.s3m) | Fails | `8bb6c97159` | 1.1 / 3.9 | 0.45 / 0.69 |  |
| [PortaSmpChange.s3m](https://resources.openmpt.org/player_tests/s3m/PortaSmpChange.s3m) | Approximate | `8bb6c97159` | 4.5 / 3.7 | 0.86 / 0.92 |  |
| [RetrigAfterNoteCut.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigAfterNoteCut.s3m) | Fails | `8bb6c97159` | 15.5 / 13.0 | 0.88 / 0.80 |  |
| [RetrigSlide.s3m](https://resources.openmpt.org/player_tests/s3m/RetrigSlide.s3m) | Fails | `8bb6c97159` | 16.7 / 14.3 | 0.92 / 0.89 |  |
| [TonePortamentoWithAdlibNote.s3m](https://resources.openmpt.org/player_tests/s3m/TonePortamentoWithAdlibNote.s3m) | Approximate | `8bb6c97159` | 3.1 / 2.8 | 0.83 / 0.83 |  |
| [VibratoTypeChange.s3m](https://resources.openmpt.org/player_tests/s3m/VibratoTypeChange.s3m) | Fails | `8bb6c97159` | 40.0 / 40.0 | 0.29 / 0.29 |  |
| [weirdloop.s3m](https://resources.openmpt.org/player_tests/s3m/weirdloop.s3m) | Fails | `8bb6c97159` | 34.8 / 34.7 | 0.98 / 0.98 | A break in the last order wraps the tracker back to the first order at the break's row, inside a pattern loop (SB0/SB1); Taud's C advances to the next cue, and after the last cue the song ends. Adding a jump to the first cue on the break's row was tried and did not make it pass; the interplay with the pattern loop is not understood yet. |

## XM

Descriptions: [OpenMPT wiki, XM test cases](https://wiki.openmpt.org/Development:_Test_Cases/XM).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [3xx-no-old-samp.xm](https://resources.openmpt.org/player_tests/xm/3xx-no-old-samp.xm) | Fails | `8bb6c97159` | 29.9 / 0.6 | 0.28 / 1.00 |  |
| [3xxins.xm](https://resources.openmpt.org/player_tests/xm/3xxins.xm) | Fails | `8bb6c97159` | 4.2 / 0.3 | 0.69 / 1.00 |  |
| [Arpeggio.xm](https://resources.openmpt.org/player_tests/xm/Arpeggio.xm) | Fails | `8bb6c97159` | 0.6 / 0.6 | 0.53 / 0.98 |  |
| [ArpeggioClamp.xm](https://resources.openmpt.org/player_tests/xm/ArpeggioClamp.xm) | Fails | `8bb6c97159` | 4.3 / 0.7 | 0.11 / 1.00 |  |
| [ArpSlide.xm](https://resources.openmpt.org/player_tests/xm/ArpSlide.xm) | Fails | `8bb6c97159` | 1.8 / 1.4 | 0.67 / 0.94 |  |
| [AutoVibratoSweepKeyOff.xm](https://resources.openmpt.org/player_tests/xm/AutoVibratoSweepKeyOff.xm) | Passes | `8bb6c97159` | 0.7 / 0.3 | 0.99 / 1.00 |  |
| [BidiPrecision.xm](https://resources.openmpt.org/player_tests/xm/BidiPrecision.xm) | Fails | `8bb6c97159` | 23.6 / 23.6 | 0.68 / 0.68 |  |
| [delay1.xm](https://resources.openmpt.org/player_tests/xm/delay1.xm) | Fails | `8bb6c97159` | 13.5 / 1.6 | 0.88 / 1.00 |  |
| [delay2.xm](https://resources.openmpt.org/player_tests/xm/delay2.xm) | Fails | `8bb6c97159` | 6.7 / 6.7 | 1.00 / 1.00 |  |
| [delay3.xm](https://resources.openmpt.org/player_tests/xm/delay3.xm) | Fails | `8bb6c97159` | 13.1 / 2.0 | 0.93 / 0.98 |  |
| [DelayCombination.xm](https://resources.openmpt.org/player_tests/xm/DelayCombination.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [delaycut.xm](https://resources.openmpt.org/player_tests/xm/delaycut.xm) | Fails | `8bb6c97159` | 9.7 / 0.9 | 0.99 / 0.99 |  |
| [DelayVolume.xm](https://resources.openmpt.org/player_tests/xm/DelayVolume.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [E90.xm](https://resources.openmpt.org/player_tests/xm/E90.xm) | Fails | `8bb6c97159` | 36.8 / 36.8 | 0.27 / 0.27 |  |
| [EnvLoops.xm](https://resources.openmpt.org/player_tests/xm/EnvLoops.xm) | Approximate | `8bb6c97159` | 4.3 / 1.0 | 0.99 / 0.99 |  |
| [EnvOff.xm](https://resources.openmpt.org/player_tests/xm/EnvOff.xm) | Approximate | `8bb6c97159-dirty` | 4.6 / 1.0 | 0.99 / 1.00 |  |
| [envretrig.xm](https://resources.openmpt.org/player_tests/xm/envretrig.xm) | Fails | `8bb6c97159` | 15.1 / 0.3 | 0.68 / 1.00 |  |
| [FadeoutPickup.xm](https://resources.openmpt.org/player_tests/xm/FadeoutPickup.xm) | Fails | `8bb6c97159-dirty` | 6.0 / 0.2 | 0.99 / 1.00 |  |
| [Finetune-Precision.xm](https://resources.openmpt.org/player_tests/xm/Finetune-Precision.xm) | Approximate | `8bb6c97159` | 3.1 / 0.7 | 0.99 / 1.00 |  |
| [finetune.xm](https://resources.openmpt.org/player_tests/xm/finetune.xm) | Approximate | `8bb6c97159` | 0.9 / 0.5 | 0.90 / 0.99 |  |
| [FineVol-LinkMem.xm](https://resources.openmpt.org/player_tests/xm/FineVol-LinkMem.xm) | Fails | `8bb6c97159` | 35.3 / 35.3 | 0.24 / 0.24 |  |
| [FreqWraparound.xm](https://resources.openmpt.org/player_tests/xm/FreqWraparound.xm) | Fails | `8bb6c97159` | 15.7 / 2.5 | 0.58 / 0.84 |  |
| [FT2PanLaw.xm](https://resources.openmpt.org/player_tests/xm/FT2PanLaw.xm) | Approximate | `8bb6c97159` | 5.5 / 3.5 | 1.00 / 0.99 |  |
| [Glissando.xm](https://resources.openmpt.org/player_tests/xm/Glissando.xm) | Passes | `8bb6c97159` | 1.9 / 1.3 | 0.97 / 0.98 |  |
| [GlobalVolume.xm](https://resources.openmpt.org/player_tests/xm/GlobalVolume.xm) | Fails | `8bb6c97159` | 6.8 / 2.5 | 1.00 / 1.00 |  |
| [key_off.xm](https://resources.openmpt.org/player_tests/xm/key_off.xm) | Passes | `8bb6c97159-dirty` | 1.3 / 0.6 | 1.00 / 1.00 | Fixed: A key-off on an instrument without a volume envelope no longer zeroes the volume when the row also carries an instrument number or a volume SET — FT2 applies those after the key-off. |
| [keyoff+instr.xm](https://resources.openmpt.org/player_tests/xm/keyoff%2Binstr.xm) | Fails | `8bb6c97159` | 16.2 / 2.6 | 0.97 / 0.97 |  |
| [KeyOff2.xm](https://resources.openmpt.org/player_tests/xm/KeyOff2.xm) | Fails | `8bb6c97159` | 9.4 / 1.6 | 0.80 / 0.97 |  |
| [lowest.xm](https://resources.openmpt.org/player_tests/xm/lowest.xm) | Passes | `8bb6c97159-dirty` | 1.5 / 0.5 | 0.95 / 0.96 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [NoteLimit.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit.xm) | Approximate | `8bb6c97159` | 4.1 / 1.3 | 0.92 / 0.99 |  |
| [NoteLimit2.xm](https://resources.openmpt.org/player_tests/xm/NoteLimit2.xm) | Approximate | `8bb6c97159` | 2.3 / 1.3 | 0.86 / 0.98 |  |
| [NoteOff.xm](https://resources.openmpt.org/player_tests/xm/NoteOff.xm) | Approximate | `8bb6c97159` | 5.1 / 0.6 | 0.84 / 1.00 |  |
| [NoteOff2.xm](https://resources.openmpt.org/player_tests/xm/NoteOff2.xm) | Approximate | `8bb6c97159-dirty` | 1.6 / 1.4 | 0.95 / 0.93 | Fixed: Improved by the key-off fix (see key_off.xm) and by XM sample panning now being applied. |
| [NoteOffFadeNoEnv.xm](https://resources.openmpt.org/player_tests/xm/NoteOffFadeNoEnv.xm) | Fails | `8bb6c97159-dirty` | 15.5 / 1.9 | 0.99 / 0.99 |  |
| [NoteOffInstrChange.xm](https://resources.openmpt.org/player_tests/xm/NoteOffInstrChange.xm) | Fails | `8bb6c97159-dirty` | 10.9 / 0.7 | 0.99 / 1.00 |  |
| [NoteOffVolume.xm](https://resources.openmpt.org/player_tests/xm/NoteOffVolume.xm) | Approximate | `8bb6c97159` | 2.6 / 0.7 | 1.00 / 1.00 | Fixed: Same fix as key_off.xm: a volume command beside the key-off (volume column or Cxx) keeps the note sounding. |
| [Off-Porta.xm](https://resources.openmpt.org/player_tests/xm/Off-Porta.xm) | Fails | `8bb6c97159-dirty` | 6.1 / 0.5 | 0.94 / 1.00 |  |
| [OffDelay.xm](https://resources.openmpt.org/player_tests/xm/OffDelay.xm) | Approximate | `8bb6c97159` | 2.9 / 1.7 | 0.99 / 0.97 |  |
| [OffsetRange.xm](https://resources.openmpt.org/player_tests/xm/OffsetRange.xm) | Fails | `8bb6c97159` | 18.7 / 22.1 | 0.68 / 0.56 |  |
| [OffsetWithoutNote.xm](https://resources.openmpt.org/player_tests/xm/OffsetWithoutNote.xm) | Fails | `8bb6c97159` | 28.2 / 28.2 | 0.13 / 0.13 |  |
| [PanMemory.xm](https://resources.openmpt.org/player_tests/xm/PanMemory.xm) | Fails | `8bb6c97159` | 38.1 / 14.6 | 0.97 / 0.96 |  |
| [PanMemory2.xm](https://resources.openmpt.org/player_tests/xm/PanMemory2.xm) | Fails | `8bb6c97159` | 40.0 / 39.5 | 0.31 / 0.14 |  |
| [PanOff.xm](https://resources.openmpt.org/player_tests/xm/PanOff.xm) | Fails | `8bb6c97159` | 6.7 / 6.0 | 0.93 / 0.94 |  |
| [PanSlideMem.xm](https://resources.openmpt.org/player_tests/xm/PanSlideMem.xm) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [PanSlideZero.xm](https://resources.openmpt.org/player_tests/xm/PanSlideZero.xm) | Fails | `8bb6c97159` | 4.8 / 10.2 | 0.94 / 0.86 |  |
| [PanSustainRelease.xm](https://resources.openmpt.org/player_tests/xm/PanSustainRelease.xm) | Fails | `8bb6c97159` | 21.6 / 25.7 | 0.38 / 0.20 |  |
| [pathead.xm](https://resources.openmpt.org/player_tests/xm/pathead.xm) | Passes | `8bb6c97159-dirty` | 0.3 / 0.3 | 0.98 / 0.98 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [PatLoop-Break.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Break.xm) | Fails | `8bb6c97159` | 23.6 / 23.6 | 0.55 / 0.55 |  |
| [PatLoop-Infinite.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Infinite.xm) | Fails | `8bb6c97159` | 9.7 / 1.3 | 0.99 / 1.00 |  |
| [PatLoop-Jumps.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Jumps.xm) | Fails | `8bb6c97159` | 19.7 / 13.5 | 0.80 / 0.60 |  |
| [PatLoop-Nested.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Nested.xm) | Approximate | `8bb6c97159-dirty` | 5.5 / 4.8 | 0.81 / 0.88 |  |
| [PatLoop-Overflow.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Overflow.xm) | Approximate | `8bb6c97159` | 3.1 / 3.1 | 1.00 / 1.00 |  |
| [PatLoop-Various.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Various.xm) | Fails | `8bb6c97159` | 39.1 / 39.1 | 0.13 / 0.13 |  |
| [PatLoop-Weird.xm](https://resources.openmpt.org/player_tests/xm/PatLoop-Weird.xm) | Fails | `8bb6c97159` | 33.5 / 33.5 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [PatternDelay-NoteDelay.xm](https://resources.openmpt.org/player_tests/xm/PatternDelay-NoteDelay.xm) | Fails | `8bb6c97159` | 6.0 / 39.0 | 0.90 / 0.02 |  |
| [PatternDelays.xm](https://resources.openmpt.org/player_tests/xm/PatternDelays.xm) | Fails | `8bb6c97159` | 13.7 / 17.1 | 0.87 / 0.76 |  |
| [PatternDelaysRetrig.xm](https://resources.openmpt.org/player_tests/xm/PatternDelaysRetrig.xm) | Fails | `8bb6c97159` | 1.1 / 3.2 | 0.47 / 0.91 |  |
| [Pickup.xm](https://resources.openmpt.org/player_tests/xm/Pickup.xm) | Fails | `8bb6c97159` | 10.7 / 2.2 | 0.92 / 0.95 |  |
| [porta-delay.xm](https://resources.openmpt.org/player_tests/xm/porta-delay.xm) | Approximate | `8bb6c97159` | 2.9 / 1.2 | 0.95 / 1.00 |  |
| [Porta-LinkMem.xm](https://resources.openmpt.org/player_tests/xm/Porta-LinkMem.xm) | Fails | `8bb6c97159` | 30.3 / 0.5 | 0.56 / 0.57 |  |
| [porta-offset.xm](https://resources.openmpt.org/player_tests/xm/porta-offset.xm) | Fails | `8bb6c97159-dirty` | 4.5 / 1.1 | 0.79 / 0.99 |  |
| [Porta-Pickup.xm](https://resources.openmpt.org/player_tests/xm/Porta-Pickup.xm) | Fails | `8bb6c97159` | 11.7 / 0.8 | 0.71 / 0.99 |  |
| [PortaDelay.xm](https://resources.openmpt.org/player_tests/xm/PortaDelay.xm) | Fails | `8bb6c97159` | 8.5 / 0.5 | 0.77 / 1.00 |  |
| [PortaJustStoppedNote.xm](https://resources.openmpt.org/player_tests/xm/PortaJustStoppedNote.xm) | Passes | `8bb6c97159` | 0.5 / 0.3 | 1.00 / 1.00 |  |
| [PortaResetDirection.xm](https://resources.openmpt.org/player_tests/xm/PortaResetDirection.xm) | Passes | `8bb6c97159-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Passes since XM lanes are centred and each note takes its sample's panning, as in FastTracker 2 (the converter used to give XM channels an Amiga-style L/R/R/L pan and ignored sample panning). |
| [retrig.xm](https://resources.openmpt.org/player_tests/xm/retrig.xm) | Fails | `8bb6c97159` | 37.9 / 11.4 | 0.82 / 0.80 |  |
| [RetrigFade.xm](https://resources.openmpt.org/player_tests/xm/RetrigFade.xm) | Approximate | `8bb6c97159` | 2.0 / 0.8 | 0.87 / 0.99 |  |
| [RetrigTick0.xm](https://resources.openmpt.org/player_tests/xm/RetrigTick0.xm) | Fails | `8bb6c97159` | 10.7 / 2.9 | 0.77 / 0.85 |  |
| [SampleChange.xm](https://resources.openmpt.org/player_tests/xm/SampleChange.xm) | Fails | `8bb6c97159` | 3.9 / 0.7 | 0.62 / 0.99 |  |
| [SamplePortaInInstrument.xm](https://resources.openmpt.org/player_tests/xm/SamplePortaInInstrument.xm) | Fails | `8bb6c97159` | 35.8 / 35.8 | 0.52 / 0.52 |  |
| [SetEnvPos.xm](https://resources.openmpt.org/player_tests/xm/SetEnvPos.xm) | Fails | `8bb6c97159` | 39.5 / 22.9 | 0.57 / 0.57 |  |
| [TonePortamentoMemory.xm](https://resources.openmpt.org/player_tests/xm/TonePortamentoMemory.xm) | Fails | `8bb6c97159` | 0.7 / 0.5 | 0.70 / 0.99 |  |
| [TremoloVibrato.xm](https://resources.openmpt.org/player_tests/xm/TremoloVibrato.xm) | Fails | `8bb6c97159` | 18.1 / 1.2 | 0.89 / 0.99 |  |
| [TremoloWaveforms.xm](https://resources.openmpt.org/player_tests/xm/TremoloWaveforms.xm) | Fails | `8bb6c97159` | 8.8 / 0.7 | 0.98 / 0.99 |  |
| [Tremor.xm](https://resources.openmpt.org/player_tests/xm/Tremor.xm) | Fails | `8bb6c97159` | 14.7 / 1.0 | 0.71 / 0.99 |  |
| [TremorInstr.xm](https://resources.openmpt.org/player_tests/xm/TremorInstr.xm) | Fails | `8bb6c97159` | 27.5 / 3.0 | 0.43 / 0.99 |  |
| [TremorRecover.xm](https://resources.openmpt.org/player_tests/xm/TremorRecover.xm) | Fails | `8bb6c97159` | 16.4 / 1.7 | 0.99 / 1.00 |  |
| [VibratoCombinations.xm](https://resources.openmpt.org/player_tests/xm/VibratoCombinations.xm) | Passes | `8bb6c97159-dirty` | 1.2 / 0.5 | 0.96 / 1.00 | Fixed: Passes since XM lanes are centred and sample panning is applied (see PortaResetDirection.xm). |
| [VibratoDouble.xm](https://resources.openmpt.org/player_tests/xm/VibratoDouble.xm) | Approximate | `8bb6c97159` | 1.3 / 0.5 | 0.88 / 1.00 |  |
| [VibratoWaveforms.xm](https://resources.openmpt.org/player_tests/xm/VibratoWaveforms.xm) | Fails | `8bb6c97159-dirty` | 0.8 / 0.5 | 0.79 / 1.00 |  |
| [VolColDelay.xm](https://resources.openmpt.org/player_tests/xm/VolColDelay.xm) | Fails | `8bb6c97159-dirty` | 6.4 / 0.3 | 0.96 / 1.00 |  |

## IT

Descriptions: [OpenMPT wiki, IT test cases](https://wiki.openmpt.org/Development:_Test_Cases/IT).

| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |
|---|---|---|---|---|---|
| [Autovibrato-Reset.it](https://resources.openmpt.org/player_tests/it/Autovibrato-Reset.it) | Passes | `8bb6c97159` | 0.4 / 0.1 | 1.00 / 0.99 |  |
| [Bidi-Loops.it](https://resources.openmpt.org/player_tests/it/Bidi-Loops.it) | Approximate | `8bb6c97159` | 3.1 / 3.1 | 0.82 / 0.82 |  |
| [BidiPrecision.it](https://resources.openmpt.org/player_tests/it/BidiPrecision.it) | Fails | `8bb6c97159` | 33.2 / 33.2 | 0.06 / 0.06 |  |
| [CarryCompatGxxPortaWithIns.it](https://resources.openmpt.org/player_tests/it/CarryCompatGxxPortaWithIns.it) | Fails | `8bb6c97159` | 0.3 / 0.8 | 0.23 / 0.96 |  |
| [CarryNNA.it](https://resources.openmpt.org/player_tests/it/CarryNNA.it) | Fails | `8bb6c97159` | 9.2 / 0.4 | 0.76 / 1.00 |  |
| [cut-carry.it](https://resources.openmpt.org/player_tests/it/cut-carry.it) | Fails | `8bb6c97159` | 16.7 / 5.5 | 0.99 / 0.99 |  |
| [dct_smp_note_test.it](https://resources.openmpt.org/player_tests/it/dct_smp_note_test.it) | Fails | `8bb6c97159` | 34.3 / 34.3 | 0.20 / 0.20 |  |
| [DNA-NoInstr.it](https://resources.openmpt.org/player_tests/it/DNA-NoInstr.it) | Fails | `8bb6c97159` | 9.0 / 9.0 | 0.63 / 0.63 |  |
| [DoubleSlide.it](https://resources.openmpt.org/player_tests/it/DoubleSlide.it) | Fails | `8bb6c97159` | 3.3 / 3.4 | 0.65 / 0.94 |  |
| [DoubleSlideCompatGxx.it](https://resources.openmpt.org/player_tests/it/DoubleSlideCompatGxx.it) | Fails | `8bb6c97159` | 2.5 / 2.8 | 0.79 / 0.97 |  |
| [empty_sample_offset.it](https://resources.openmpt.org/player_tests/it/empty_sample_offset.it) | Fails | `8bb6c97159` | 18.0 / 0.5 | 0.63 / 1.00 |  |
| [emptyslot.it](https://resources.openmpt.org/player_tests/it/emptyslot.it) | Fails | `8bb6c97159` | 13.1 / 0.3 | 0.77 / 1.00 |  |
| [env-flt-max.it](https://resources.openmpt.org/player_tests/it/env-flt-max.it) | Passes | `8bb6c97159` | 1.4 / 1.5 | 0.97 / 0.97 |  |
| [EnvLoopEscape.it](https://resources.openmpt.org/player_tests/it/EnvLoopEscape.it) | Fails | `8bb6c97159` | 0.8 / 0.2 | 0.80 / 0.99 |  |
| [EnvLoops.it](https://resources.openmpt.org/player_tests/it/EnvLoops.it) | Approximate | `8bb6c97159` | 5.4 / 5.4 | 0.91 / 0.91 |  |
| [EnvOffLength.it](https://resources.openmpt.org/player_tests/it/EnvOffLength.it) | Fails | `8bb6c97159` | 38.7 / 38.7 | 0.16 / 0.16 |  |
| [EnvReset.it](https://resources.openmpt.org/player_tests/it/EnvReset.it) | Fails | `8bb6c97159` | 23.9 / 0.5 | 1.00 / 1.00 |  |
| [extreme-filter-test-1.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-1.it) | Approximate | `8bb6c97159` | 3.6 / 3.6 | 0.96 / 0.96 |  |
| [extreme-filter-test-2.it](https://resources.openmpt.org/player_tests/it/extreme-filter-test-2.it) | Approximate | `8bb6c97159` | 3.6 / 3.6 | 0.98 / 0.98 |  |
| [Fade-Porta.it](https://resources.openmpt.org/player_tests/it/Fade-Porta.it) | Fails | `8bb6c97159` | 7.8 / 7.8 | 0.92 / 0.92 |  |
| [filter-7F.it](https://resources.openmpt.org/player_tests/it/filter-7F.it) | Passes | `8bb6c97159` | 1.5 / 0.6 | 1.00 / 1.00 |  |
| [filter-nna.it](https://resources.openmpt.org/player_tests/it/filter-nna.it) | Passes | `8bb6c97159` | 1.7 / 0.6 | 1.00 / 1.00 |  |
| [filter-reset-carry.it](https://resources.openmpt.org/player_tests/it/filter-reset-carry.it) | Passes | `8bb6c97159` | 2.0 / 0.4 | 0.99 / 1.00 |  |
| [filter-reset-envelope.it](https://resources.openmpt.org/player_tests/it/filter-reset-envelope.it) | Fails | `8bb6c97159` | 16.6 / 16.6 | 0.82 / 0.82 |  |
| [filter-reset.it](https://resources.openmpt.org/player_tests/it/filter-reset.it) | Passes | `8bb6c97159` | 0.7 / 0.2 | 0.99 / 1.00 |  |
| [FilterEnvReset.it](https://resources.openmpt.org/player_tests/it/FilterEnvReset.it) | Approximate | `8bb6c97159-dirty` | 2.4 / 1.1 | 0.84 / 1.00 |  |
| [FilterPortaSmpChange-InsMode.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange-InsMode.it) | Fails | `8bb6c97159` | 37.6 / 37.6 | 0.86 / 0.86 |  |
| [FilterPortaSmpChange.it](https://resources.openmpt.org/player_tests/it/FilterPortaSmpChange.it) | Fails | `8bb6c97159` | 35.6 / 35.6 | 0.69 / 0.69 |  |
| [FilterResetPatDelay.it](https://resources.openmpt.org/player_tests/it/FilterResetPatDelay.it) | Fails | `8bb6c97159` | 31.4 / 31.4 | 0.85 / 0.85 |  |
| [FineVolColSlide.it](https://resources.openmpt.org/player_tests/it/FineVolColSlide.it) | Fails | `8bb6c97159` | 23.1 / 0.5 | 1.00 / 1.00 |  |
| [flt-env-carry.it](https://resources.openmpt.org/player_tests/it/flt-env-carry.it) | Approximate | `8bb6c97159` | 4.2 / 0.5 | 0.98 / 1.00 |  |
| [fltmacro.it](https://resources.openmpt.org/player_tests/it/fltmacro.it) | Passes | `8bb6c97159` | 0.7 / 0.3 | 0.97 / 1.00 | Accepted: Passes although its two Zxx that run SF1 ("F0F000u": the cutoff from the playing volume, letter u) are left out; the difference stays inside the thresholds. |
| [freqreset-noins.it](https://resources.openmpt.org/player_tests/it/freqreset-noins.it) | Approximate | `8bb6c97159` | 4.2 / 4.2 | 0.88 / 0.88 |  |
| [globalvol-invalid.it](https://resources.openmpt.org/player_tests/it/globalvol-invalid.it) | Fails | `8bb6c97159` | 40.0 / 40.0 | 0.00 / 0.00 |  |
| [GlobalVolFirstTick.it](https://resources.openmpt.org/player_tests/it/GlobalVolFirstTick.it) | Approximate | `8bb6c97159` | 4.0 / 4.0 | 0.99 / 0.99 |  |
| [GlobalVolume-Macro.it](https://resources.openmpt.org/player_tests/it/GlobalVolume-Macro.it) | Fails | `8bb6c97159-dirty` | 6.3 / 0.9 | 0.88 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated. Unimplemented: Built on the u and v macro letters (left out, see above); libopenmpt's render also varies with volume swing. |
| [gxsmp.it](https://resources.openmpt.org/player_tests/it/gxsmp.it) | Fails | `8bb6c97159` | 8.9 / 1.1 | 0.88 / 1.00 |  |
| [gxsmp2.it](https://resources.openmpt.org/player_tests/it/gxsmp2.it) | Fails | `8bb6c97159` | 14.2 / 0.8 | 0.76 / 1.00 |  |
| [gxxtest.it](https://resources.openmpt.org/player_tests/it/gxxtest.it) | Fails | `8bb6c97159` | 0.6 / 7.0 | 0.88 / 0.99 |  |
| [InitialNoteMemory.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [InitialNoteMemoryInstrMode.it](https://resources.openmpt.org/player_tests/it/InitialNoteMemoryInstrMode.it) | Fails | `8bb6c97159` | 39.9 / 39.9 | 0.21 / 0.21 |  |
| [ins-flt-porta-reset.it](https://resources.openmpt.org/player_tests/it/ins-flt-porta-reset.it) | Approximate | `8bb6c97159` | 2.9 / 0.9 | 0.97 / 1.00 |  |
| [ins-oc.it](https://resources.openmpt.org/player_tests/it/ins-oc.it) | Fails | `8bb6c97159` | 18.8 / 1.9 | 0.84 / 0.94 |  |
| [ins-ox.it](https://resources.openmpt.org/player_tests/it/ins-ox.it) | Fails | `8bb6c97159` | 27.9 / 1.6 | 0.57 / 0.95 |  |
| [ins-xc.it](https://resources.openmpt.org/player_tests/it/ins-xc.it) | Fails | `8bb6c97159` | 17.3 / 1.9 | 0.83 / 0.95 |  |
| [ins-xx.it](https://resources.openmpt.org/player_tests/it/ins-xx.it) | Fails | `8bb6c97159` | 26.9 / 1.5 | 0.52 / 0.96 |  |
| [InstrAfterMultisamplePorta.it](https://resources.openmpt.org/player_tests/it/InstrAfterMultisamplePorta.it) | Fails | `8bb6c97159` | 35.2 / 35.2 | 0.44 / 0.44 |  |
| [InstrumentNumberChange.it](https://resources.openmpt.org/player_tests/it/InstrumentNumberChange.it) | Fails | `8bb6c97159` | 31.3 / 0.8 | 0.97 / 1.00 |  |
| [JxxTicks.it](https://resources.openmpt.org/player_tests/it/JxxTicks.it) | Fails | `8bb6c97159` | 1.6 / 0.2 | 0.40 / 0.97 |  |
| [LinearSlides.it](https://resources.openmpt.org/player_tests/it/LinearSlides.it) | Passes | `8bb6c97159` | 1.6 / 0.5 | 1.00 / 1.00 |  |
| [LoopBreak.it](https://resources.openmpt.org/player_tests/it/LoopBreak.it) | Fails | `8bb6c97159` | 22.2 / 0.1 | 0.97 / 1.00 |  |
| [LoopStartAfterPatternEnd.it](https://resources.openmpt.org/player_tests/it/LoopStartAfterPatternEnd.it) | Fails | `8bb6c97159` | 31.2 / 31.2 | 0.17 / 0.17 |  |
| [LxxWith0Portamento-Amiga.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Amiga.it) | Fails | `8bb6c97159` | 23.9 / 0.4 | 0.85 / 0.98 |  |
| [LxxWith0Portamento-Linear.it](https://resources.openmpt.org/player_tests/it/LxxWith0Portamento-Linear.it) | Fails | `8bb6c97159` | 23.9 / 0.3 | 0.85 / 0.98 |  |
| [macro-lastnote.it](https://resources.openmpt.org/player_tests/it/macro-lastnote.it) | Fails | `8bb6c97159` | 30.2 / 30.2 | 0.34 / 0.34 | The n letter is evaluated from the last note the converter saw in play order; the test needs Impulse Tracker's exact notion of the last note (cuts and offs excluded) and a per-channel filter, where Taud's filter commands are instrument-wide. |
| [MacroExtendedParam.it](https://resources.openmpt.org/player_tests/it/MacroExtendedParam.it) | Passes | `8bb6c97159-dirty` | 0.0 / 0.0 | 1.00 / 1.00 | Fixed: Zxx macros are now evaluated, the letter z included in a fixed macro (Z80–ZFF), and become Taud's filter commands. |
| [MultiZxx.it](https://resources.openmpt.org/player_tests/it/MultiZxx.it) | Fails | `8bb6c97159` | 30.0 / 30.0 | 0.42 / 0.42 | The macros now convert correctly (Z90 writes both cutoff and resonance), but this test cancels against a copy rendered by Impulse Tracker, and at cutoff 0 the engine's IT filter passes about 19 dB more than Impulse Tracker's did; under investigation. |
| [NoMap.it](https://resources.openmpt.org/player_tests/it/NoMap.it) | Fails | `8bb6c97159` | 10.8 / 0.1 | 0.61 / 1.00 |  |
| [NoMapEffects.it](https://resources.openmpt.org/player_tests/it/NoMapEffects.it) | Fails | `8bb6c97159` | 40.0 / 38.8 | 0.30 / 0.28 |  |
| [NoSlide.it](https://resources.openmpt.org/player_tests/it/NoSlide.it) | Passes | `8bb6c97159` | 0.1 / 0.1 | 1.00 / 1.00 |  |
| [NoteFade-InsMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-InsMode.it) | Approximate | `8bb6c97159` | 2.4 / 2.4 | 1.00 / 1.00 |  |
| [NoteFade-SmpMode.it](https://resources.openmpt.org/player_tests/it/NoteFade-SmpMode.it) | Approximate | `8bb6c97159` | 3.9 / 3.9 | 1.00 / 1.00 |  |
| [noteoff2.it](https://resources.openmpt.org/player_tests/it/noteoff2.it) | Passes | `8bb6c97159` | 2.3 / 0.4 | 1.00 / 1.00 |  |
| [noteoff3.it](https://resources.openmpt.org/player_tests/it/noteoff3.it) | Fails | `8bb6c97159` | 6.8 / 0.6 | 0.99 / 1.00 |  |
| [NoteOffInstr.it](https://resources.openmpt.org/player_tests/it/NoteOffInstr.it) | Fails | `8bb6c97159` | 37.5 / 35.3 | 0.40 / 0.68 |  |
| [Off-Porta-CompatGxx.it](https://resources.openmpt.org/player_tests/it/Off-Porta-CompatGxx.it) | Fails | `8bb6c97159` | 8.3 / 0.7 | 0.91 / 1.00 |  |
| [Off-Porta.it](https://resources.openmpt.org/player_tests/it/Off-Porta.it) | Fails | `8bb6c97159` | 6.7 / 0.4 | 0.93 / 1.00 |  |
| [OffsetWithInstr.it](https://resources.openmpt.org/player_tests/it/OffsetWithInstr.it) | Fails | `8bb6c97159` | 33.5 / 33.5 | 0.49 / 0.49 |  |
| [PanbrelloHold.it](https://resources.openmpt.org/player_tests/it/PanbrelloHold.it) | Fails | `8bb6c97159` | 25.6 / 26.9 | 0.91 / 0.91 |  |
| [PanReset.it](https://resources.openmpt.org/player_tests/it/PanReset.it) | Fails | `8bb6c97159` | 33.7 / 39.7 | 0.22 / 0.14 |  |
| [PanResetInstr.it](https://resources.openmpt.org/player_tests/it/PanResetInstr.it) | Fails | `8bb6c97159` | 36.0 / 38.0 | 0.23 / 0.14 |  |
| [PatternDelay-NoteDelay.it](https://resources.openmpt.org/player_tests/it/PatternDelay-NoteDelay.it) | Fails | `8bb6c97159` | 10.8 / 0.2 | 0.79 / 1.00 |  |
| [PatternDelays.it](https://resources.openmpt.org/player_tests/it/PatternDelays.it) | Fails | `8bb6c97159` | 0.1 / 8.8 | 0.99 / 0.87 |  |
| [PatternDelaysRetrig.it](https://resources.openmpt.org/player_tests/it/PatternDelaysRetrig.it) | Fails | `8bb6c97159` | 0.8 / 0.2 | 0.47 / 0.96 |  |
| [PitchPanReset.it](https://resources.openmpt.org/player_tests/it/PitchPanReset.it) | Fails | `8bb6c97159` | 26.2 / 39.7 | 0.32 / 0.32 |  |
| [porta-offset.it](https://resources.openmpt.org/player_tests/it/porta-offset.it) | Fails | `8bb6c97159` | 4.1 / 6.2 | 0.92 / 0.90 |  |
| [PortaCutCompat.it](https://resources.openmpt.org/player_tests/it/PortaCutCompat.it) | Fails | `8bb6c97159` | 9.9 / 9.9 | 0.97 / 0.97 |  |
| [PortaInsNum.it](https://resources.openmpt.org/player_tests/it/PortaInsNum.it) | Fails | `8bb6c97159` | 2.0 / 0.4 | 0.80 / 1.00 |  |
| [PortaInsNumCompat.it](https://resources.openmpt.org/player_tests/it/PortaInsNumCompat.it) | Approximate | `8bb6c97159` | 1.0 / 0.2 | 0.81 / 1.00 |  |
| [PortaJustStoppedNote.it](https://resources.openmpt.org/player_tests/it/PortaJustStoppedNote.it) | Fails | `8bb6c97159` | 16.4 / 16.1 | 0.96 / 0.96 |  |
| [PortaReset.it](https://resources.openmpt.org/player_tests/it/PortaReset.it) | Approximate | `8bb6c97159` | 3.5 / 3.5 | 0.87 / 0.87 |  |
| [PortaResetAfterRetrigger.it](https://resources.openmpt.org/player_tests/it/PortaResetAfterRetrigger.it) | Fails | `8bb6c97159` | 38.7 / 38.7 | 0.08 / 0.10 |  |
| [PortaSample.it](https://resources.openmpt.org/player_tests/it/PortaSample.it) | Fails | `8bb6c97159` | 7.0 / 2.2 | 0.80 / 1.00 |  |
| [PortaSampleCompat.it](https://resources.openmpt.org/player_tests/it/PortaSampleCompat.it) | Fails | `8bb6c97159` | 8.9 / 1.7 | 0.80 / 1.00 |  |
| [RandomPan.it](https://resources.openmpt.org/player_tests/it/RandomPan.it) | Fails | `8bb6c97159` | 13.8 / 20.5 | 0.88 / 0.77 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [RandomWaveform.it](https://resources.openmpt.org/player_tests/it/RandomWaveform.it) | Fails | `8bb6c97159` | 10.8 / 13.4 | 0.96 / 0.94 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [ResetEnvNoteOffOldFx.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx.it) | Fails | `8bb6c97159` | 17.3 / 9.6 | 0.99 / 0.99 |  |
| [ResetEnvNoteOffOldFx2.it](https://resources.openmpt.org/player_tests/it/ResetEnvNoteOffOldFx2.it) | Fails | `8bb6c97159` | 17.8 / 1.0 | 0.99 / 0.99 |  |
| [retrig-short.it](https://resources.openmpt.org/player_tests/it/retrig-short.it) | Approximate | `8bb6c97159` | 5.2 / 5.2 | 0.99 / 0.99 |  |
| [retrig.it](https://resources.openmpt.org/player_tests/it/retrig.it) | Approximate | `8bb6c97159` | 5.2 / 1.7 | 0.89 / 0.92 |  |
| [s77.it](https://resources.openmpt.org/player_tests/it/s77.it) | Fails | `8bb6c97159` | 10.8 / 0.7 | 0.73 / 1.00 |  |
| [S7B_StillAppliesFilter.it](https://resources.openmpt.org/player_tests/it/S7B_StillAppliesFilter.it) | Fails | `8bb6c97159` | 39.8 / 39.8 | 0.42 / 0.42 |  |
| [s7xinsnum.it](https://resources.openmpt.org/player_tests/it/s7xinsnum.it) | Passes | `8bb6c97159` | 0.4 / 0.6 | 0.99 / 0.99 |  |
| [SampleNumberChange.it](https://resources.openmpt.org/player_tests/it/SampleNumberChange.it) | Passes | `8bb6c97159` | 1.9 / 0.1 | 0.99 / 1.00 |  |
| [SampleSustainAfterPorta.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPorta.it) | Fails | `8bb6c97159` | 11.1 / 0.4 | 0.79 / 0.99 |  |
| [SampleSustainAfterPortaCompatGxx.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaCompatGxx.it) | Fails | `8bb6c97159` | 13.2 / 0.4 | 0.77 / 0.99 |  |
| [SampleSustainAfterPortaInstrMode.it](https://resources.openmpt.org/player_tests/it/SampleSustainAfterPortaInstrMode.it) | Fails | `8bb6c97159` | 8.7 / 0.4 | 0.71 / 0.99 |  |
| [sbx-priority.it](https://resources.openmpt.org/player_tests/it/sbx-priority.it) | Fails | `8bb6c97159` | 36.8 / 31.9 | 1.00 / 1.00 |  |
| [SCx-Reset.it](https://resources.openmpt.org/player_tests/it/SCx-Reset.it) | Fails | `8bb6c97159` | 35.9 / 35.9 | 0.31 / 0.31 |  |
| [scx.it](https://resources.openmpt.org/player_tests/it/scx.it) | Fails | `8bb6c97159` | 16.7 / 1.8 | 0.71 / 0.94 |  |
| [SlideDelay.it](https://resources.openmpt.org/player_tests/it/SlideDelay.it) | Fails | `8bb6c97159` | 32.4 / 32.4 | 0.31 / 0.31 |  |
| [SmpInsPanSurround.it](https://resources.openmpt.org/player_tests/it/SmpInsPanSurround.it) | Fails | `8bb6c97159` | 4.3 / 11.3 | 1.00 / 0.87 |  |
| [StoppedInstrSwap.it](https://resources.openmpt.org/player_tests/it/StoppedInstrSwap.it) | Fails | `8bb6c97159` | 24.1 / 24.1 | 0.29 / 0.29 |  |
| [surround-pan.it](https://resources.openmpt.org/player_tests/it/surround-pan.it) | Fails | `8bb6c97159-dirty` | 5.1 / 8.8 | 0.99 / 0.92 | Pan swing still moves a note on a surround channel; in Impulse Tracker swing, panbrello and pan envelopes have no effect there. |
| [SusAfterLoop.it](https://resources.openmpt.org/player_tests/it/SusAfterLoop.it) | Approximate | `8bb6c97159` | 3.3 / 1.1 | 0.86 / 0.98 |  |
| [SwapNNA.it](https://resources.openmpt.org/player_tests/it/SwapNNA.it) | Fails | `8bb6c97159` | 25.9 / 25.9 | 0.35 / 0.35 |  |
| [swaptest.it](https://resources.openmpt.org/player_tests/it/swaptest.it) | Fails | `8bb6c97159` | 23.3 / 23.3 | 0.77 / 0.77 |  |
| [swing1.it](https://resources.openmpt.org/player_tests/it/swing1.it) | Approximate | `8bb6c97159-dirty` | 5.8 / 5.8 | 0.99 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing2.it](https://resources.openmpt.org/player_tests/it/swing2.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [swing3.it](https://resources.openmpt.org/player_tests/it/swing3.it) | Fails | `8bb6c97159` | 8.9 / 8.9 | 0.95 / 0.95 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing4.it](https://resources.openmpt.org/player_tests/it/swing4.it) | Fails | `8bb6c97159` | 8.5 / 8.5 | 0.98 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [swing5.it](https://resources.openmpt.org/player_tests/it/swing5.it) | Fails | `8bb6c97159` | 8.1 / 8.1 | 0.95 / 0.95 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [tickdelay.it](https://resources.openmpt.org/player_tests/it/tickdelay.it) | Fails | `8bb6c97159` | 0.6 / 8.3 | 1.00 / 1.00 |  |
| [tremolo.it](https://resources.openmpt.org/player_tests/it/tremolo.it) | Fails | `8bb6c97159` | 12.1 / 0.9 | 0.96 / 0.99 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [vibrato-oldfx.it](https://resources.openmpt.org/player_tests/it/vibrato-oldfx.it) | Approximate | `8bb6c97159` | 0.6 / 0.5 | 0.80 / 0.96 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [vibrato.it](https://resources.openmpt.org/player_tests/it/vibrato.it) | Approximate | `8bb6c97159` | 0.6 / 0.5 | 0.92 / 0.98 | Random by design: libopenmpt's own renders differ from run to run, so this one is not gated.  |
| [VibratoDouble.it](https://resources.openmpt.org/player_tests/it/VibratoDouble.it) | Passes | `8bb6c97159` | 1.0 / 0.3 | 0.97 / 1.00 |  |
| [VibratoSweep0.it](https://resources.openmpt.org/player_tests/it/VibratoSweep0.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [vol-env-carry.it](https://resources.openmpt.org/player_tests/it/vol-env-carry.it) | Fails | `8bb6c97159` | 10.1 / 0.5 | 0.83 / 1.00 |  |
| [VolColMemory.it](https://resources.openmpt.org/player_tests/it/VolColMemory.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [VolColNoSlideMemoryPropagation.it](https://resources.openmpt.org/player_tests/it/VolColNoSlideMemoryPropagation.it) | Passes | `8bb6c97159` | 0.0 / 0.0 | 1.00 / 1.00 |  |
| [Volume-Macro-Letters.it](https://resources.openmpt.org/player_tests/it/Volume-Macro-Letters.it) | Fails | `8bb6c97159` | 18.9 / 18.9 | 0.68 / 0.68 | Unimplemented: Built on the u and v macro letters, which read the playing volume; left out (see above). |
| [weirdloop.it](https://resources.openmpt.org/player_tests/it/weirdloop.it) | Fails | `8bb6c97159` | 33.5 / 33.5 | 1.00 / 1.00 | As weirdloop.s3m: a break in the last order, inside a pattern loop, should wrap to the first order; the song ends instead. |
| [ZxxSecrets.it](https://resources.openmpt.org/player_tests/it/ZxxSecrets.it) | Fails | `8bb6c97159` | 33.6 / 33.6 | 0.47 / 0.47 | Its macros rely on the m letter (loop direction) and on FA/FC/FF filter resets that take effect only on the next note; the converter leaves m out and applies a reset at once. |

## Licence

The test modules and their descriptions are OpenMPT's, from the OpenMPT wiki, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); neither is copied into this repository. This page links to them and records only Microtone's own results.
