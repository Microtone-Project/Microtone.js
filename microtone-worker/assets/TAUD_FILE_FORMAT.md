# Taud File Format Specification

This document defines the **Taud** container family — the on-disk representation of TSVM tracker music — and every structure a conforming reader or writer must understand. Three file kinds share one container: `.taud` (a complete project), `.tsii` (a sample and instrument bank alone) and `.tpif` (patterns and songs alone). They differ only in which sections are present, so this specification describes them together.

Companion documents: the **Taud Engine Specification** defines how the data described here is *played*; the **Note Effects** reference defines the effect column; the **Conversion Notes** describe how other tracker and MIDI formats map onto these structures.

- **Created** by CuriousTorvald, 2026-04-19 (`.tsii` / `.tpif`: 2026-06-15).
- **Endianness** — little, everywhere, without exception.
- **Character encoding** — UTF-8 for Project Data strings unless a field says otherwise. Fixed-width byte fields (the file signature, notation tables) are raw bytes.

## Conformance language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY** and **OPTIONAL** are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals and bold. Lowercase uses carry their ordinary English meaning and impose no requirement.

Four further terms classify malformed or unused encodings:

- **INVALID.** Blame the encoder. A decoder **MUST** stop decoding and report an error.
- **UNDEFINED BEHAVIOUR.** An encoder **MAY** produce it; a decoder **MAY** do anything in response.
- **IGNORED.** An encoder **MAY** produce it; a decoder **MUST** skip past it without complaint.
- **RESERVED.** An encoder **MUST NOT** produce it; a decoder **MUST** skip past it.

Field tables use these type names: `U8`/`U16`/`U24`/`U32` for unsigned integers, `S8`/`S16` for two's-complement signed integers, `F32` for IEEE 754 binary32, and `Byte[n]` for a raw run of *n* bytes.

## 1. File structure

Every file begins with the same 8-byte magic and 32-byte header. What follows depends on the container kind encoded in the header's version byte.

```
\x1F T S V M a u d
[HEADER]                                  32 bytes total, including the magic
[SAMPLE+INSTRUMENT IMAGE]                 compressed; absent in .tpif
[SONG TABLE]                              32 bytes per song; absent in .tsii
[PATTERN BIN for song 0]                  compressed
[CUE SHEET  for song 0]                   compressed
[PATTERN BIN for song 1]
[CUE SHEET  for song 1]
...
[PROJECT DATA]                            optional; FourCC-tagged blocks
```

The song table sits immediately after the sample and instrument image, so its offset is `32 + (compressed size of that image)`. Each song table entry carries an absolute file offset to its own pattern bin; the cue sheet follows the pattern bin directly, at `song_offset + pattern_bin_compressed_size`. Project Data is located by an absolute offset in the header, not by position, so a writer **MAY** place it anywhere after the song bins.

### 1.1 Container kinds

| Kind | Version bits `kk` | Sample+inst image | Song table | Typical use |
|---|---|---|---|---|
| `.taud` | `00` | present | present | A complete, self-contained project |
| `.tsii` | `10` | present | **empty** (song count 0) | A shared instrument bank |
| `.tpif` | `11` | **absent** (size 0) | present | One song against a shared bank |

Bits `01` are **RESERVED**; a file carrying them is **INVALID**.

`.tsii` and `.tpif` are not separate formats — they are *specialised interpretations* of this one, so a general Taud reader parses them with no extra code. A `.tpif` is played by first loading its companion `.tsii`: the pattern image loads over the **resident** bank, exactly as the device behaves. See [§8](#8-tsii-and-tpif).

### 1.2 Compression

Four payloads are compressed independently: the sample and instrument image, and each song's pattern bin and cue sheet. Each is a self-contained stream whose codec is identified by its own leading magic:

| Codec | Magic | Notes |
|---|---|---|
| gzip | `1F 8B 08` | Universally supported; the safe default for writers |
| zstd | `28 B5 2F FD` | Usually smaller, especially on sample images |

A decoder **MUST** sniff the magic rather than assume a codec, because a single file **MAY** mix them — the reference [compilers](TAUD_CONVERSION_NOTES.md#why-a-compiler) compress each payload both ways and keep whichever came out smaller. A writer **MAY** emit either; gzip is **RECOMMENDED** when the reading side is unknown.

Decompressed sizes are implied by the surrounding structures (see each section), so a decoder that needs to pre-allocate can do so without trial decompression.

## 2. Header

Fixed 32 bytes, always at file offset 0.

| Offset | Type | Field |
|---|---|---|
| 0 | `Byte[8]` | Magic — `1F 54 53 56 4D 61 75 64` (`\x1FTSVMaud`) |
| 8 | `U8` | Version and container kind (below) |
| 9 | `U8` | Number of songs in the song table (0 for `.tsii`) |
| 10 | `U32` | Compressed size of the sample and instrument image (0 for `.tpif`) |
| 14 | `U32` | Absolute offset to Project Data; 0 when absent |
| 18 | `Byte[14]` | Tracker / compiler signature, space-padded |

A file whose magic does not match is **INVALID**.

### 2.1 Version byte

```
0b kk x vvvvv
```

- `vvvvv` — **format version**, 1 to 3. Versions 1 and 2 are the **legacy format** ([§5.2](#5-2-legacy-format-the-8-byte-cell)).
  - **1** — legacy cue sheet: 20 lanes, 12-bit pattern numbers, 32 bytes per cue.
  - **2** — extended cue sheet (2026-07-01): 32 lanes, 15-bit pattern numbers, 64 bytes per cue with sign-bit instruction words.
  - **3** — the current format (2026-07-31): the 16-byte pattern cell of [§5.1](#5-1-the-pattern-cell) — 65536-TET pitch, 8-bit volume, spherical panning column, a second effect. Cue sheets are as version 2.
- `x` (`$20`) — the Project Data carries an `xHDR` section, which the reader **MUST** also parse. If this bit is clear but an `xHDR` section is present, the file is **INVALID**.
- `kk` — container kind, per the table in [§1.1](#1-1-container-kinds).

A version-2 reader **MUST** accept version-1 files and translate their cue images into the version-2 layout on load (see [§6.3](#6-3-legacy-version-1-cue-sheet)). Writers **SHOULD** emit version 3; an editor **SHOULD** upgrade a legacy file to it as it opens it ([§5.2](#upgrading-a-legacy-song)).

Version numbers above 3 are unassigned; a decoder that does not recognise a version **MUST** stop rather than guess. It can still say which application wrote the file, where the file does ([§9.24](#9-24-xver-saving-application)).

### 2.2 Signature

Fourteen bytes naming the producer, used for diagnostics only and otherwise **IGNORED**. Known values include `mod2taud/TSVM `, `s3m2taud/TSVM `, `it2taud/TSVM  `, `xm2taud/TSVM  `, `mon2taud/TSVM `, `midi2taud/TSVM`, `Microtone.js  ` (the web app), `MicrotoneTouch` (Microtone Touch) and `MicrotoneQtWin`, `MicrotoneQtMac`, `MicrotoneQtLnx` (the desktop app on Windows, macOS and Linux). A writer that re-saves an existing file **MAY** preserve the original signature or stamp its own; neither choice affects playback.

## 3. Sample and instrument image

One compressed blob that decompresses to exactly *N* + **262 144 bytes**, where *N*, the **pool size**, is one of 8, 16, 32, 64, 128 or 256 MiB:

| Range | Size | Contents |
|---|---|---|
| `0`…*N* − 1 | *N* | Sample pool — raw unsigned 8-bit PCM, no headers |
| *N*…*N* + `$3FFFF` | 256 KiB | Instrument bin — 1024 records of 256 bytes |

With the smallest pool — what every file had before larger ones existed, and still the size of most — that is **8 650 752 bytes**: the pool at `$000000`–`$7FFFFF`, the instrument bin at `$800000`–`$83FFFF`. The largest pool, 256 MiB, is two gigabits of sample memory.

A reader finds *N* from the decompressed length: it is the **largest of the six sizes that is smaller than the image**. A writer **MUST** write the whole image, *N* + 262 144 bytes, and **SHOULD** choose the smallest pool that holds every byte its instruments, patches and regions ([§9.9](#9-9-srgn-sample-pool-regions)) point at. A reader that only knows the 8 MiB pool reads a larger image wrongly, which is why a writer **SHOULD NOT** write a larger pool than it needs. A player **MAY** hold a pool smaller than 256 MiB and read the bytes past its end as zero; nothing in the image may point past *N*.

The sample pool is a flat byte array. Nothing in it is self-describing: an instrument record (or Ixmp patch) supplies the pointer, length and loop points of every sample, and two instruments **MAY** address overlapping spans. Sample data is unsigned, with `$80` as the zero level.

The instrument bin holds records for instrument indices 0…1023:

- **0** — always silent. A pattern cell's instrument byte of 0 means "no instrument change", so index 0 is never playable.
- **1…255** — directly addressable: a pattern cell's 8-bit instrument byte selects these.
- **256…1023** — the **auxiliary bin**, reachable only as a Metainstrument layer (a 10-bit index). Pattern cells cannot address it. It exists so that layered instruments do not consume the scarce directly-addressable slots.

A decoder **SHOULD** tolerate a short image by zero-padding to the full size; older files sometimes carry fewer than 1024 records. The rule for *N* above is what makes that safe: a short image keeps the pool its length says, and only its records are missing. A `.tpif` has no image at all, and its instruments come from the bank already resident.

## 4. Song table

Present in `.taud` and `.tpif`; the entry count is the header's song count. Each entry is 32 bytes, and entries are contiguous.

| Offset | Type | Field |
|---|---|---|
| 0 | `U32` | Absolute file offset of this song's pattern bin |
| 4 | `U8` | Number of lanes |
| 5 | `U16` | Number of patterns; **0 is INVALID**. Decompressed pattern bin length = `numPatterns × 512` |
| 7 | `U8` | Initial BPM, low 8 bits, biased by −25 (`$00` = 25 BPM, `$FF` = 280 BPM) |
| 8 | `U8` | bit 7 = BPM bit 8; bits 0…6 = initial tick rate (**0 is INVALID**) |
| 9 | `U16` | Tuning base note, 1…65533 — a note word ([note words](#note-words)); 0 = "use the default" ([§4.3](#4-3-tuning)) |
| 11 | `F32` | Frequency in Hz at the base note; 0 = "use the default" ([§4.3](#4-3-tuning)) |
| 15 | `U8` | Global behaviour flags (below) |
| 16 | `U8` | Song global volume, 0…255 |
| 17 | `U8` | Song mixing volume, 0…255 |
| 18 | `U32` | Compressed size of this song's pattern bin |
| 22 | `U32` | Compressed size of this song's cue sheet |
| 26 | `U16` | Number of cues stored in the cue sheet (version 2); 0 in a version-1 file |
| 28 | `U8` | Immutable song flags (below); bit 7 = BPM bit 9 |
| 29 | `Byte[3]` | **RESERVED** |

The BPM field is split across three bytes — the low 8 bits at offset 7, bit 8 at offset 8, bit 9 at offset 28 — giving a 10-bit range of 25…1048. Values above 280 are reachable only from the file or from the extended set-tempo effect (`T $FFxx` … `T $FCxx`, [Note Effects](TAUD_NOTE_EFFECTS.md#t-xxyy-tempo-set-or-tempo-slide)).

Bit 9 came later than the other nine: a reader that predates it ignores it, and so plays a song stored at 537 BPM or faster exactly 512 BPM too slowly.

The cue count at offset 26 exists so a loader can size the cue image without deriving it from the decompressed length. When it is 0 (a version-1 file, or a version-2 writer that omitted it), a reader **MUST** fall back to `decompressed_length ÷ cue_size`.

### 4.1 Global behaviour flags (byte 15)

This byte is the file-level form of effect `1` and is applied before the first row.

```
0b 000 rrr ff
```

| Bits | Field | Values |
|---|---|---|
| `ff` (0…1) | Tone mode | 0 = linear pitch slides (in note-word units), 1 = Amiga period slides, 2 = linear-frequency (Hz) slides, 3 = **RESERVED** |
| `rrr` (2…4) | Interpolation | 0 = default (4-point Hermite), 1 = none, 2 = Amiga 500, 3 = Amiga 1200, 4 = SNES 4-tap Gaussian, 5 = NES DPCM simulation |
| 5…7 | — | **RESERVED** |

Effect `1` may change these at runtime, but the change does not persist: starting a song re-applies the file's byte.

### 4.2 Immutable song flags (byte 28)

```
0b p000 00ss
```

`ss` selects the **surround model**: 0 = stereo, 1 = planar (360° panning), 2 = spatial (full sphere), 3 = **RESERVED**. It is immutable because it changes what the pan column *means*; no effect can alter it mid-song. Bits 2…6 are **RESERVED**.

`p` is not a flag: it is **bit 9 of the initial BPM** ([above](#4-song-table)), lodged here for want of room in bytes 7 and 8. A reader **MUST** fold it into the tempo and **MUST NOT** read it as part of the surround model.

### 4.3 Tuning

The pair at offsets 9 and 11 declares "note *N* sounds at *F* Hz", and the engine scales the whole song accordingly. Either field reading 0 means "assume the default", which is **C9 (`$A000`) at 8363.0 Hz**: A4 at roughly 439.53 Hz, about 1.87 cents flat of concert pitch. No tracker is tuned so; a file **SHOULD** state the tuning it means.

Well-known declarations:

| Declaration | Meaning |
|---|---|
| A4 (`$5C00`) @ 440 Hz | ISO concert pitch — renders as an exact identity, disturbing no bits |
| A4 @ 435 Hz | Former French standard (1859) |
| A4 @ 452 Hz | Old Philharmonic pitch (19th-century Britain) |
| C4 (`$5000`) @ 256 Hz | Scientific / power-of-two pitch |
| C4 @ 262 Hz | Modern Chinese *a-ak* convention |
| C4 @ 311 Hz | Korean *hyang-ak* standard (ROK National Gugak Center) |
| C9 (`$A000`) @ 8372.02 Hz | FastTracker 2 and Impulse Tracker: a sample plays at its own rate, which is concert pitch |
| C9 @ 8371.78 Hz | ScreamTracker 3 |
| C9 @ 8296.07 Hz | ProTracker on a PAL Amiga |
| C9 @ 8372.44 Hz | ProTracker on an NTSC Amiga |

A tracker's figure is `8372.01809 × R ÷ 8363`, where `R` is the rate in Hz at which it reads, on its C-4, a sample whose rate is written as 8363. The Amiga's is its clock over period 428, 3546895 or 3579545 ÷ 428, and ScreamTracker 3's 14317056 ÷ 1712.

## 5. Pattern bin

A song's pattern bin decompresses to `numPatterns × 64 × 16` bytes: one 1024-byte image per pattern, back to back, each 64 rows of the 16-byte cell of [§5.1](#5-1-the-pattern-cell). A Taud pattern is **single-lane** — 64 rows — which is why a cue names one pattern *per lane* rather than one pattern for the whole song. A file in the legacy format (versions 1 and 2) has an 8-byte cell instead ([§5.2](#5-2-legacy-format-the-8-byte-cell)), so its pattern image is 512 bytes and the same bin holds twice as many patterns.

### 5.1 The pattern cell

| Offset | Type | Field |
|---|---|---|
| 0 | `U16` | Note word — the pitch's top sixteen bits ([note words](#note-words)) |
| 2 | `U8` | Instrument, 0…255; 0 = no instrument change |
| 3 | `U8` | Volume column **value**, 0…255 |
| 4 | `U8` | Panning column **azimuth**, low 8 bits |
| 5 | `U8` | Effect 1 opcode — a base-36 digit value (`0`…`9` = `$00`…`$09`, `A`…`Z` = `$0A`…`$23`), OR, in `$A0`…`$FE`, an ASCII-symbol opcode: the byte minus `$80` is the effect's own character, e.g. `:` (`$3A`) is `$BA` |
| 6 | `U16` | Effect 1 argument |
| 8 | `U8` | Column selectors: `0b Avvv pppp` — `A` = azimuth bit 8, `vvv` = volume selector, `pppp` = panning selector |
| 9 | `S8` | Panning column **elevation** |
| 10 | `U8` | Effect 2 opcode |
| 11 | `U16` | Effect 2 argument |
| 13 | `U8` | bits 4…7: the pitch's **fine nibble** ([note words](#note-words)); bits 0…3 **RESERVED** |
| 14 | `Byte[2]` | **RESERVED** |

Rendered by a tracker's display, one row reads:

```
rr || NOTE  | Ins | E.Vol | E.ElAzm | EE.ffff |
63 || FFFFF |  FF | 7 FF  | F FF1FF | FF FFFF |
```

The cell is a **whole-file** property, because the version byte is: every song in a file has the same cell, whatever its surround model. The model ([§4.2](#4-2-immutable-song-flags-byte-28)) says only how the panning column reads, and a stereo song simply never reads the spatial fields.

A writer **SHOULD** write this cell for every song, and a reader **MUST** accept any well-formed file that has it. There is no conversion to the legacy cell: this one can express pitches, positions, volumes and second effects that the 8-byte cell cannot, so the conversion would be lossy and is **NOT** defined. (An exporter to another format — a module — may still read a song the legacy way, by the inverse of the table in [Upgrading a legacy song](#upgrading-a-legacy-song), and say what it could not carry.)

#### Note words

Pitch is **65536 tone-equal temperament**: 65536 steps to the octave, `$10000` per octave. `$50000` is C4 (middle C); `$10000` is C0 and `$F0000` is C14. A cell's pitch is **20 bits**: the **note word** (bytes 0–1) above the **fine nibble** (byte 13, bits 4…7) — `word × 16 + fine`. Written in hex the octave digit comes first and the place within the octave after it: in `$50000` the `5` is the octave and the `0000` the pitch within it. The note word alone is the pitch rounded down to a whole word, `$5000` for C4 and `$1000` an octave, and it is how the format holds a pitch in sixteen bits everywhere else: an instrument's pitch fields are note words, or offsets in **note-word units** that count sixteen steps a unit, and the `IPit` section gives them their own four low bits ([§9.18](#9-18-ipit-pitch-extensions)). A reader **MUST** take the fine nibble as the pitch's four low bits: the engine plays the whole pitch wherever it would have played the word, and every slide, arpeggio and effect argument counts in note-word units, sixteen steps each ([Engine Spec §3](TAUD_ENGINE_SPEC.md#3-pitch)).

The playable range is the words `$0020`…`$FFFF`. Words `$0000`…`$001F` are reserved for sentinels — a word below `$0020` is a sentinel whatever the fine nibble holds, the nibble is then **RESERVED**, and a writer **MUST** write it 0:

| Value | Name | Meaning |
|---|---|---|
| `$0000` | — | No note event on this row |
| `$0001` | Key off | Release the sustain region; the release stage of the envelope plays |
| `$0002` | Note cut | Silence the voice immediately |
| `$0003` | Note fade | Begin the fadeout without releasing sustain |
| `$0004` | Fast fade | Fast fadeout (~0.3 s) — the SoundFont *exclusiveClass* choke |
| `$0005`–`$000F` | — | **RESERVED** |
| `$0010`–`$001F` | Int0…IntF | Interrupt markers 0…15: produce no sound, latch a host-visible flag carrying the row's `: $xxxx` as its 0…65535 argument ([Engine Spec §14](TAUD_ENGINE_SPEC.md#14-interrupts-and-the-host-interface)) |

Actual sounding pitch also depends on the instrument's sampling rate and detune; the note alone is not a frequency. See the Engine Specification. A notation stated at this resolution is a version-'b' definition ([§9.7](#9-7-nota-custom-notation-definitions)).

#### Volume and panning columns

Each column is a selector and a value: 0 SET, 1 SLIDE UP, 2 SLIDE DOWN, 3 FINE, and selectors 4 and above **RESERVED** in both. The volume selector is three bits, so its display digit only ever reaches **7**; the panning selector is a full nibble.

Both columns address the **per-note** axis of their quantity, never the per-lane one: the volume column writes `note_vol` and the panning column writes `note_pan`, while `channel_vol` belongs to M / N and `channel_pan` to S $80xx / P / X / 4 / Z (TAUD_NOTE_EFFECTS.md §3, §3a). A pan column SET therefore places the note within the lane rather than moving the lane, and composes with a set-pan effect on the same row instead of losing to it.

#### Volume column

The value is a plain byte, 0…255. Note volume, row volume and lane volume are all 0…255, so the column reaches the engine's own resolution.

- **SET** — note volume = *value*.
- **SLIDE UP / SLIDE DOWN** — by *value* per tick, in the same 0…255 units, so a slide can move by one unit per tick.
- **FINE** — a one-shot delta on tick 0: **bit 7** = direction (set = up), bits 0…6 = magnitude.

A FINE selector with a value of 0 is the **no-op**, and the canonical "this column is empty" encoding: a fine slide by zero is meaningless. An untouched cell therefore has selector byte `$33` — FINE in both columns — with its value, azimuth and elevation bytes zero, so a cell with no volume or pan intent does not disturb running state.

**An instrument's volume ranges.** An Ixmp patch's velocity rectangle, a metainstrument entry's volume range and a controller item's are on the same axis, 0…255, in a song of either cell: they live in the *instrument*, which the cell does not change, and the same `.tsii` loads into a project of either. Each **MAY** be kept in **steps of four**, six bits to a bound: a low bound *k* is the volume 4*k*, a high bound *k* is 4*k* + 3, so 0…63 is every volume. Where one needs single volumes, a patch flags its two bytes as whole ones ([§9.11](#9-11-ixmp-patch-records)), a metainstrument entry takes two more bits a bound from `IPit` ([§9.18](#the-volume-group)), and a controller item flags its two bytes ([§9.25](#9-25-imod-lane-controllers)); a writer **SHOULD** keep to steps of four wherever they say it all, which every player reads. The volume envelope is 0…63 unless its instrument says otherwise: byte 14's `V` bit makes it 0…255 ([§7.2](#7-2-envelopes)). Effect-column volume slides (`D`, `K`, `L`, `N`, the retrigger volume modifiers) are nibble-packed and keep the legacy cell's arguments; the engine multiplies their per-tick step by 4, so `D $01` moves at the rate it does in a legacy song. Effects that set an absolute volume LEVEL from a byte — lane volume `M` — use the full 0…255 range.

#### Panning column

The azimuth is nine bits: byte 4 plus the `A` bit, in the units of `S $8xxx` (0 = left, 128 = front, 256 = right, 384 = behind, clockwise). The elevation is byte 9, signed, in effect `X`'s units (128 = 90°). Together they place a source anywhere on the sphere from the column alone.

The column is the **per-note** axis — exactly as the volume column is `note_vol` — so the pair it writes is a direction OFFSET from wherever the lane is pointing. With the lane at its front default the two coincide, and the column places the source exactly where it says.

- **SET** — offset the source by (azimuth, elevation) from the lane's direction. A planar song forces the elevation to zero; a stereo song folds the azimuth as it folds every other one.
- **SLIDE UP / SLIDE DOWN** — rotate the note's azimuth right / left by the **low byte** per tick, wrapping in a surround song and clamping in a stereo one. The elevation byte is **RESERVED** for these selectors and **MUST** be zero.
- **FINE** — a one-shot rotation on tick 0: `A` = direction (set = right), low byte = magnitude, elevation **RESERVED**.

Two rules for a row that also moves the lane:

- A **`Z` slide on the same row** turns a pan column SET into the slide's TARGET rather than an immediate jump — the column then says the same thing effect `4` would have, and the source travels there instead of appearing there. A target is an absolute direction for the LANE to travel to, so on those rows, and only those, the column speaks for the lane axis. If the row carries both `4` and a pan SET, the column wins, being the more specific statement.
- `S $8xxx` on the same row does **not** suppress a pan column SET. The two write different registers (the lane's direction and the note's offset within it), so both apply and the mixer adds them.

#### Effect 2

A second effect, with the same opcode and 16-bit argument encoding as the first, applied **after** it on every pass — the row pass and each tick pass alike. Where two effects would write the same lane state, the second therefore lands last. A command does the same in either slot, with one exception: an `E`, `F` or `G` beside an instrument number and no note strikes the note again from the first slot, and only bends it from the second ([Engine Spec §5.2](TAUD_ENGINE_SPEC.md#5-2-note-events)). It exists so that a compiler is not forced to discard one of two simultaneous source commands.

An editor **MAY** leave it out of its display — it is the only cell field that carries no meaning unless a song actually writes one, and it costs a sixth column in the widest row on screen. An editor that hides it **MUST** still preserve it through every copy, paste and block operation the hidden column is not part of; silently dropping a command the file declares is **NOT** conforming. Microtone.js hides it by default and exposes it per lane.

### 5.2 Legacy format — the 8-byte cell

Format versions 1 and 2 — the **legacy format** — have an 8-byte cell with one effect, a note word with no fine nibble, and six-bit volume and panning columns. A reader **MUST** still read it; a writer **SHOULD NOT** write it, and an editor **SHOULD** upgrade a legacy song to the cell of [§5.1](#5-1-the-pattern-cell) as it opens it ([below](#upgrading-a-legacy-song)). Everything this section does not mention is as §5.1 has it.

| Offset | Type | Field |
|---|---|---|
| 0 | `U16` | Note word |
| 2 | `U8` | Instrument, 0…255; 0 = no instrument change |
| 3 | `U8` | Volume column: bits 0…5 value, bits 6…7 selector |
| 4 | `U8` | Panning column: bits 0…5 value, bits 6…7 selector |
| 5 | `U8` | Effect opcode, encoded as effect 1's in [§5.1](#5-1-the-pattern-cell) |
| 6 | `U16` | Effect argument |

Rendered by a tracker's display, one row reads:

```
rr || NOTE | Ins | E.Vol | E.Pan | EE.ffff |
63 || FFFF |  FF | 3 3F  | 3 3F  | FF FFFF |
```

**The note** is the note word alone, so a legacy cell's pitch is `word × 16`: whole note words only, with the same sentinels.

**The volume and panning columns** share one encoding: a 6-bit value plus a 2-bit selector.

| Selector | Name | Volume column | Panning column |
|---|---|---|---|
| 0 | SET | Set note volume to *value* (0…63) | Set note pan to *value* scaled to 0…255 |
| 1 | SLIDE UP | Slide volume up by *value* per tick | Slide note pan right by *value* per tick |
| 2 | SLIDE DOWN | Slide volume down by *value* per tick | Slide note pan left by *value* per tick |
| 3 | FINE | One-shot delta on tick 0: bit 5 = direction (set = up/right), bits 0…4 = magnitude | Same |

A FINE selector with a value of 0 is the no-op here too, written as byte `$C0` into both columns of an untouched cell. Note volume, row volume and lane volume are 0…63 in a legacy song, and the effect-column volume slides move by their arguments as written. The panning column's SET is a front-arc value even in a surround song — six bits cannot express a full turn — and it is always an immediate set; effects `S $8xxx` and `X` are the commands that place a source anywhere on the circle or the sphere.

#### Upgrading a legacy song

| Field | Mapping |
|---|---|
| Note | the word, fine nibble 0 — the same pitch. An editor **MAY** move a word that sits exactly on a degree of the song's notation onto that degree's 65536-TET pitch (at most eight steps away), so that the old notes and the new are one grid; Microtone does |
| Volume SET / slides | `round(value × 255 ÷ 63)` — the column's units quadrupled |
| Volume FINE | magnitude scaled the same way; the direction flag moves bit 5 → bit 7 |
| Panning SET | azimuth = `(value << 2) \| (value >> 4)`, the same byte the legacy engine derived from a 6-bit SET; elevation 0 |
| Panning slides | magnitude **verbatim** — a pan-byte step and an azimuth step are the same unit |
| Panning FINE | magnitude verbatim; the direction flag moves bit 5 → `A` |
| Effect columns | copied verbatim into effect 1; effect 2 empty |
| Lane volume `M` | argument scaled `round(× 255 ÷ 63)` — it sets an absolute level, not a delta |

Everything else copies across unchanged. Note that only the volume column is rescaled: the panning column's old value was a *fraction of the front arc* and its new one is an angle on the same arc, so the numbers already agree. Nibble-packed effect arguments are never touched — the engine scales their per-tick step instead ([§5.1 volume column](#volume-column)) — so a converted song sounds as it did.

## 6. Cue sheet

The cue sheet is the song's order list. Unlike most trackers, one cue names a pattern **for every lane** independently, plus up to two flow instructions. A song is therefore a sequence of cues, and lanes never diverge.

### 6.1 Version 2 and 3 layout

Each cue is an array of `S16` lane words: 32 words (64 bytes) normally, or 64 words (128 bytes) in 64-lane mode. Cues are stored back to back; the count comes from the song table (or from the decompressed length divided by the stride).

Each lane word:

| Bits | Field |
|---|---|
| 0…14 | Pattern number, 0…`$7FFE`; `$7FFF` = no pattern on this lane |
| 15 | One bit of an instruction word (below) |

A song may therefore carry up to 32 767 patterns, and the cue sheet holds up to 8192 cues (4096 in 64-lane mode).

### 6.2 Instruction words

The sign bits of the lane words are harvested into two 16-bit instruction words:

- **Word 0** — sign bits of lanes 0…15; lane *c* contributes bit *c*.
- **Word 1** — sign bits of lanes 16…31; lane *c* contributes bit *c* − 16.

In 64-lane mode a cue spans two 64-byte rows and the sign bits of lanes 32…63 encode nothing; the two-instruction limit is unchanged.

A word decodes from `b30 = word >> 8` and `b31 = word & $FF`:

| `b30` | `b31` | Instruction | Meaning |
|---|---|---|---|
| `$00` | `$00` | NOP | No operation — a plain 64-row cue |
| `1000xxxx` | `yyyyyyyy` | BAK | Go back `0bxxxxyyyyyyyy` cues |
| `1001xxxx` | `yyyyyyyy` | FWD | Skip forward `0bxxxxyyyyyyyy` cues |
| `1111xxxx` | `yyyyyyyy` | JMP | Jump to absolute cue `0bxxxxyyyyyyyy` (this is how a song loops) |
| `00000010` | `00xxxxxx` | LEN | This cue is `xxxxxx + 1` rows long (1…64) |
| `00000001` | `00000000` | HALT | Play the whole pattern, then stop |
| `00000001` | `01xxxxxx` | HALT AT | Play `x` rows, then stop; `x` = 0 behaves as plain HALT |

Because a cue carries two words it can hold two instructions — LEN together with JMP, for instance.

BAK, FWD and JMP arguments remain 12-bit (0…4095) even though the sheet addresses 8192 cues. A song that must loop beyond cue 4095 cannot express it with JMP.

Reader rules:

- A cue's effective row count is the **minimum** of what each word implies (64 unless the word is LEN or HALT AT).
- The cue halts playback if **either** word is HALT or HALT AT.
- The flow instruction is word 0's if word 0 carries one, otherwise word 1's.
- `b30 == $01` with `b31` not matching `01xxxxxx` decodes as a plain HALT. Historic documentation assigned `00000001 00xxxxxx` to a "fade out then stop" instruction; it was never implemented and is now **RESERVED**.

Compilers place the HALT on the **last active cue**, not in an empty cue appended after it, so playback stops as the last row completes rather than after a silent 64-row gap.

### 6.3 Legacy version-1 cue sheet

Version-1 files store 32 bytes per cue for 20 lanes, with 12-bit pattern numbers spread across three nibble planes:

| Bytes | Contents |
|---|---|
| 0…9 | Low nibble of the pattern number for lanes 1…20, two lanes per byte (high nibble first) |
| 10…19 | Middle nibble, same packing |
| 20…29 | High nibble, same packing |
| 30…31 | Instruction word: byte 30 is the high byte, byte 31 the low byte |

The pattern-empty sentinel is `$FFF`. A version-2 reader **MUST** translate: reassemble each 12-bit number, map `$FFF` to `$7FFF`, place the instruction word's bit *c* into lane *c*'s sign bit for lanes 0…15, and leave lanes 20…31 empty. Instruction decoding is identical.

### 6.4 Trailing-cue trimming

A cue is *empty* when every lane word is `$7FFF` and both instruction words are NOP — that is, every byte of its stride is `FF 7F`. Writers **SHOULD** drop the trailing run of empty cues (keeping at least one cue) so that deleting content past a point actually shrinks the file. Interior empty cues are meaningful rests and **MUST** be preserved.

## 7. Instrument records

Each instrument occupies 256 bytes in the instrument bin. Envelopes are described by three independent regions per envelope, and the record carries two pitch-or-filter envelope slots, which is what lets a single instrument hold both.

If the record's `U32` at offset 0 has its **bit 31** set — a value no real sample pointer can take, since no pool reaches 2 GiB — the record is a **Metainstrument** and bytes 0…3 are reinterpreted per [§7.4](#7-4-metainstrument-records). Three kinds keep this byte map for everything but their first four bytes and their second pitch/filter slot: the OPL and PSG instruments ([§7.8](#7-8-metainstrument-type-8-opl-instruments), [§7.9](#7-9-metainstrument-type-9-psg-instruments)), which have no sample, and the formant instrument ([§7.6](#7-6-metainstrument-type-1-formant-instruments)), whose sample is a glottal source.

### 7.1 Byte map

| Offset | Type | Field |
|---|---|---|
| 0 | `U32` | Sample pointer into the pool (or the Metainstrument sentinel) |
| 4 | `U16` | Sample length in bytes |
| 6 | `U16` | Sampling rate at C4 (note `$5000`) |
| 8 | `U16` | Play start — where a fresh trigger begins (usually 0) |
| 10 | `U16` | Loop start (**MAY** be smaller than play start) |
| 12 | `U16` | Loop end |
| 14 | `U8` | Instrument / sample flags (below) |
| 15 | `U16` | Volume envelope LOOP word |
| 17 | `U16` | Panning envelope LOOP word |
| 19 | `U16` | Pitch/filter envelope LOOP word, slot 1 |
| 21 | `U16 × 25` | Volume envelope nodes — value 0…63 (0…255 when byte 14 bit 6 is set), then offset |
| 71 | `U16 × 25` | Panning envelope nodes — value 0…255 (`$80` centre), then offset |
| 121 | `U16 × 25` | Pitch/filter envelope nodes, slot 1 — value 0…255, then offset. Pitch: `$80` is no change and a step an eighth of a semitone. Filter: `$FF` is the whole default cutoff |
| 171 | `U8` | Instrument global volume, 0…255 |
| 172 | `U8` | Volume fadeout, low 8 bits |
| 173 | `U8` | Fadeout high nibble, filter interpretation mode, and whether the fadeout waits for the volume envelope (below) |
| 174 | `U8` | Volume swing, 0…255; it goes no louder than a global volume (byte 171) of 255 would sound ([Engine Spec §4.3](TAUD_ENGINE_SPEC.md#4-3-instrument-scope-scalars)) |
| 175 | `U8` | Auto-vibrato speed — the source tracker's 0…64 field × 4 (a full LFO cycle is 1024 ÷ speed ticks) |
| 176 | `U8` | Auto-vibrato sweep — FT2 convention, ticks to reach full depth |
| 177 | `U8` | Default pan value, 0…255 (enabled by the pan LOOP word's `p` bit). In surround/spatial mode, the positive half of the azimuth |
| 178 | `U16` | Pitch-pan centre, as a note word |
| 180 | `S8` | Pitch-pan separation, −128…127, in Impulse Tracker's units: each note is offset by `(note − centre) × separation ÷ 2` pan units a semitone, six an octave per unit ([Engine Specification §4.3](TAUD_ENGINE_SPEC.md#4-3-instrument-scope-scalars)) |
| 181 | `U8` | Pan swing, 0…255 |
| 182 | `U8` | Default cutoff — 0…254, 255 = filter off |
| 183 | `U8` | Default resonance — 0…254, 255 = off |
| 184 | `S16` | Sample detune, in note-word units |
| 186 | `U8` | Instrument flag: NNA, vibrato waveform, retrigger action |
| 187 | `U8` | Auto-vibrato depth, 0…255 — the source tracker's 0…64 field × 4; 255 is ±1 semitone |
| 188 | `U8` | Auto-vibrato rate, 0…255 — IT convention, ramp acceleration |
| 189 | `U16` | Volume envelope SUSTAIN word |
| 191 | `U16` | Panning envelope SUSTAIN word |
| 193 | `U16` | Pitch/filter envelope SUSTAIN word, slot 1 |
| 195 | `U8` | Duplicate Check Type and Action (below) |
| 196 | `U8` | Default note volume, 0…255 |
| 197 | `U16` | Pitch/filter envelope LOOP word, slot 2 |
| 199 | `U16` | Pitch/filter envelope SUSTAIN word, slot 2 |
| 201 | `U16 × 25` | Pitch/filter envelope nodes, slot 2 |
| 251 | `U8` | Initial attenuation, as a decibel octet ([§7.10](#7-10-the-decibel-octet-table)); 0 = unity |
| 252 | `U8` | Default cutoff, low bits (SoundFont mode only) |
| 253 | `U8` | Default resonance, low bits (SoundFont mode only) |
| 254 | `S8` | Panning elevation, ignored in stereo mode |
| 255 | `U8` | IMix id — the mixing chain the instrument's voices pass through ([§9.15](#9-15-imix-instrument-mixing-chains)); 0 = none |

**The instrument's default position.** In a stereo song byte 177 is the pan value it has always been. In a surround song the same byte is the **low eight bits of a 9-bit azimuth** — byte 14's `A` bit supplies the ninth — read in the units of `S $8xxx` (0 = left, 128 = front, 256 = right, 384 = behind), and byte 254 is the elevation in effect `X`'s signed units (128 = 90°). This is the same relationship `S $80xx` has with `S $8xxx`, so every file written before these bits existed stays valid: `A` clear puts the default on the front arc, which is exactly what its pan byte always meant, and a stereo song never reads either extra field.

A planar song forces the elevation to zero, as it does for every other source of elevation. **These base-record fields** are consumed only when the pan envelope's `p` bit ("use default pan") is set, and an **Ixmp patch overrides them**: a patch that carries a pan (its own `$FF` sentinel being the only gate — **not** `p`, see [§9.11](#9-11-ixmp-patch-records)) is the more specific statement of the same thing, so it wins and the base record's fields do not also apply. A patch record has no elevation field, so a patch override moves the azimuth alone and the instrument's elevation stands.

**The instrument's default position is a `note_pan` offset, not a lane pan** (TAUD_NOTE_EFFECTS.md §3a): the position it names is measured from wherever the lane is pointing, so it lands exactly where it says when the lane sits at its `$80` / front default, and it ROTATES with the lane when `S $80xx`, `P`, `X` or `Z` has moved it. An instrument never writes the lane's own position. The pan ENVELOPE offsets the azimuth on top of both and leaves the elevation alone.

#### Byte 14 — instrument / sample flags

```
0b 0VAP 0spp
```

| Bits | Field |
|---|---|
| `pp` (0…1) | Loop mode: 0 = none, 1 = forward loop, 2 = ping-pong, 3 = one-shot (plays to the end regardless of note length) |
| `s` (2) | The loop is a **sustain** loop: key-off escapes it |
| `P` (4) | This instrument is **percussion**; a retuner or transposer **MUST NOT** touch its notes |
| `A` (5) | The panning azimuth is behind the listener: bit 8 of the 9-bit azimuth, i.e. **add $100** to byte 177's value |
| `V` (6) | The volume envelopes are **8-bit**: a node value is 0…255, 255 being full volume, instead of 0…63 ([§7.2](#7-2-envelopes)). It covers the record's own volume envelope and every Ixmp patch's of this instrument |

Bits 3 and 7 are **RESERVED** and **MUST** be written as 0.

#### Byte 173 — fadeout high bits and filter mode

```
0b 00wm ffff
```

`ffff` is the high nibble of the 12-bit volume fadeout (combined with byte 172). `m` selects how the filter fields are read:

- `m = 0` — **ImpulseTracker units.** Cutoff is byte 182 alone and resonance is byte 183 alone, each 0…254 (255 = off). The IT range 0…127 maps to 0…254 here.
- `m = 1` — **SoundFont units.** Cutoff is `(byte 182 << 8) | byte 252` in absolute cents; resonance is `(byte 183 << 8) | byte 253` in centibels above the DC gain.

`w` says when a key-off starts the fadeout: 0, at once; 1, only when the volume envelope has been played to its end, as in Impulse Tracker, where a note still held begins to fade as well ([Engine Spec §7.6](TAUD_ENGINE_SPEC.md#7-6-when-the-fade-out-begins)). A reader that does not know the bit plays such an instrument with the fadeout beginning at the key-off, as every instrument did before 2026-12-24. Bits 6 and 7 are **RESERVED** and **MUST** be written as 0.

#### Volume fadeout (bytes 172–173)

The combined 12-bit value drives a per-tick decay of the voice's fadeout multiplier once the voice is in key-off or note-fade state (or, with `w` above, at the end of its volume envelope): `fadeout −= stored ÷ 1024` per tick, clamped to 0, at which point the voice deactivates. There is no separate "use fadeout" flag; like IT and XM, both extremes live in the same field:

| Stored | Behaviour |
|---|---|
| 0 | **No fade.** The voice rings until the envelope, the sample end or a note cut ends it |
| 1…1023 | Graduated fade, completing in `1024 ÷ stored` ticks |
| 1024 | Exactly one tick — the canonical "kill on key-off" |
| 1025…4095 | Also a one-tick cut; the headroom lets compilers pass through out-of-range source values without saturating early |

At the default 50 Hz tick rate: stored 1 ≈ 20.5 s, stored 32 ≈ 640 ms, stored 1024 ≈ 20 ms.

#### Byte 186 — instrument flag

```
0b HR N www nn
```

| Bits | Field |
|---|---|
| `Nnn` (0…1, 5) | New Note Action: 0 = key-off, 1 = note cut, 2 = continue, 3 = note fade, 4 = release (see below) |
| `www` (2…4) | Auto-vibrato waveform: 0 = sine, 1 = ramp down, 2 = square, 3 = random, 4 = ramp up, 5 = square up only, 6 = square down only, 7 = smooth random ([Engine Specification §6.2](TAUD_ENGINE_SPEC.md#6-2-the-lfo)) |
| `H` (7) | The auto-vibrato waveform starts **half a cycle on**: the sine down first, a ramp from the middle line, a square from the trough. Ignored with random |
| `R` (6) | On retrigger (`Q`): 0 = note cut, the note restarts in place; 1 = follow the New Note Action, the outgoing sound ghosted as a fresh note would ghost it ([Engine Specification §5.7](TAUD_ENGINE_SPEC.md)) |

**`Nnn` is ONE three-bit number, not two bits and a flag.** Bit 5 is its high bit, and the auto-vibrato waveform happens to sit between the halves; the five values above are the whole of it. An implementation that reads bit 5 as an independent "release" flag beside a two-bit action mints combinations the format does not define — "note cut with release" — which no editor can show and no writer has any way to mean. Values 5…7 are undefined and **MUST** read as 0, key-off.

**Release** is the fifth action, Taud's own beside ImpulseTracker's four. It is a key-off that additionally jumps the volume envelope straight to the sustain-end node on key-off, so the release nodes play at once instead of the playhead walking the remaining pre-sustain nodes first. This is exactly a MIDI key release; instruments with no volume-envelope sustain region are unaffected. Being one of the five, it is a **choice against** the other four: an instrument cannot both cut and lift, and one that wants a MIDI-shaped release is saying its New Note Action is a release.

#### Byte 195 — Duplicate Check

```
0b AATT aatt
```

| Bits | Field |
|---|---|
| `TTtt` (4…5, 0…1) | Duplicate Check **Type**, a four-bit number: 0 = off, 1 = note, 2 = sample, 3 = instrument, 4 = lane |
| `AAaa` (6…7, 2…3) | Duplicate Check **Action**, a four-bit number: 0 = note cut, 1 = key-off, 2 = note fade |

**Each field is ONE four-bit number split in two**, its low two bits where the field's two bits always were (`tt` at bits 0…1, `aa` at bits 2…3) and its high two bits above them (`TT` at bits 4…5, `AA` at bits 6…7): Type = `TT << 2 | tt`, Action = `AA << 2 | aa`. A record written before the fields were widened has zeros where the high bits now sit and reads exactly as it did. Types 5…15 are undefined and **MUST** read as 0, off; Actions 3…15 are undefined, and a voice the check matches under one is left alone.

Types 0…3 and the three Actions are ImpulseTracker's; FT2-sourced instruments leave the byte 0. Type 4, **lane**, is Taud's own: every note arriving on the lane is a duplicate, whatever instrument plays it ([Engine Specification §5.6](TAUD_ENGINE_SPEC.md)). The values consulted at trigger time belong to the *existing* voice's instrument, not the incoming note's, so two instruments on one lane can behave asymmetrically — which is IT-correct.

#### Byte 171 versus byte 196

These are two different volume axes and compilers routinely get them confused:

- **Byte 171, instrument global volume**, is a continuous multiplier on every output sample of the voice. It is orthogonal to the volume column and to `Mxx`/`Nxx`.
- **Byte 196, default note volume**, seeds the *per-note* volume axis at trigger time, and any explicit volume-column SET on the trigger row overrides it. The stored 0…255 rescales to the engine's 0…63 note-volume range.

Files written before 2026-05-09 folded the source's per-sample volume into byte 171 and left byte 196 zero. A reader **SHOULD** treat `byte 196 == 0` as "field not present" and fall back to a default note volume of 63, which preserves those files' balance.

### 7.2 Envelopes

Every envelope is 25 nodes. Each node is two bytes: a **value** and an **offset** — the time until the next node, encoded as a 3.5 unsigned minifloat (3-bit exponent, 5-bit mantissa) covering 0…15.75 s with a smallest non-zero step of 1/256 s ≈ 3.91 ms. That step was chosen so a single tracker tick resolves at every supported tempo. **An offset of 0 means "hold at this node indefinitely"** — it is the terminator.

Given a minifloat index *i*, with `e = i >> 5` and `m = i & 31`:

```
seconds = (e == 0) ? m / 256                      (denormal)
                   : (32 + m) * 2^(e - 1) / 256
```

Every value is an exact binary fraction, so the table is reproducible on any platform without a lookup table.

**The volume envelope's values** are 0…63, 63 being full volume, unless byte 14's `V` bit is set: then they are 0…255, the units of a note volume ([§5.1](#volume-column)), and 255 is full volume. The bit belongs to the instrument, so an Ixmp patch's volume envelope ([§9.11](#9-11-ixmp-patch-records)) is in the units of the instrument that carries it; a patch has no bit of its own. A value above full volume plays at full volume. The pan and pitch/filter envelopes are 0…255 either way.

A record without the bit is as valid as one with it, in a file of any version, and a bank (`.tsii`) may hold both. An editor that keeps every volume of a song in 0…255 converts a record when it takes it in: each value *v* becomes `round(v × 255 ÷ 63)`, so 63 becomes 255, and the bit is set. Converting back, for a format that has only 0…63, is `round(v × 63 ÷ 255)`, which returns every converted value exactly.

Each envelope has two 16-bit control words, at different offsets, which is what makes sustain versus loop a structural distinction rather than a flag bit.

**LOOP word** — an always-active wrap region:

```
0b 00P sssss Xcb eeeee
```

| Bits | Field |
|---|---|
| 0…4 (`e`) | Loop end node index, 0…24 |
| 5 (`b`) | Enable the loop wrap |
| 6 (`c`) | Envelope **carry** — a new note continues this envelope instead of rewinding it (TAUD_ENGINE_SPEC §5.3.2) |
| 7 (`X`) | Role-specific: pan envelope = `p` ("use default pan", byte 177); pitch/filter envelope = `m` (0 = pitch, 1 = filter); volume envelope = **RESERVED** |
| 8…12 (`s`) | Loop start node index, 0…24 |
| 13 (`P`) | **Envelope present in the source** |
| 14…15 | **RESERVED** |

**SUSTAIN word** — a wrap region active only while the key is on:

```
0b 000 sssss 00b eeeee
```

Bits 0…4, 5 and 8…12 carry the same meaning as in the LOOP word; bits 6…7 and 13…15 are **RESERVED** (the carry bit lives in the LOOP word).

Wrap priority, evaluated every tick:

1. If SUSTAIN is enabled and the key is on — wrap between sustain start and sustain end.
2. Otherwise, if LOOP is enabled — wrap between loop start and loop end.
3. Otherwise — walk forward and hold at the last node.

A single-point sustain (the FT2 idiom) is encoded as `sus_start == sus_end`. A sustain *loop* (the IT idiom) uses `sus_start <= sus_end`. There is no separate "release loop": once sustain releases, the LOOP region — if any — captures the playhead when it walks into that range.

The **`P` bit is the sole presence signal.** A compiler or a converter **MUST** set `P = 1` whenever it emits envelope nodes, regardless of whether the source enables any wrap. `P = 0` means the source had no envelope of this kind at all: the node array is **IGNORED**, and the engine plays at unity envelope volume, reads pan from the lane value and cutoff/pitch from the sample defaults. `P = 1` means the envelope is evaluated every tick even when neither wrap is enabled — that is the IT idiom for envelope-driven decay tails and shaped attacks. Files written before 2026-05-06 predate the `P` bit and will not have their envelopes evaluated; they need re-converting from source. The volume envelope was read regardless of `P` until 2026-10-06, so a volume envelope an editor let be shaped without setting the bit now plays flat until it is marked present.

The two pitch/filter slots (bytes 19/121/193 and 197/201/199) are distinguished by their own `m` bits. A record whose two slots claim the same role is **INVALID**. IT and XM instruments fill one slot and leave the other absent; SoundFont instruments, whose single modulation envelope drives pitch *and* filter simultaneously, use both.

### 7.3 Ixmp patches

The base record can describe exactly one sample. An instrument that needs a keyboard map, velocity layers, per-sample envelopes or a stereo pair carries an **Ixmp** ("instrument extra samples") patch list in the Project Data. See [§9.10](#9-10-ixmp-instrument-extra-samples).

### 7.4 Metainstrument records

A **Metainstrument** is an instrument whose record carries a **table of other instruments** where an ordinary one carries a sample. It occupies an ordinary 256-byte slot and a pattern cell references it exactly like any instrument; what it sounds is built out of the instruments its table names.

*Metainstrument* is the **family**, not one behaviour. Byte 0's type nibble says which **kind** this record is, and the kinds are different machines assembled from the same table:

| `t` | Kind | The table is | What sounds |
|---|---|---|---|
| 0 | **Layered** | a list of **layers** | every layer whose rectangle contains the trigger, **in parallel**, one voice each — [§7.5](#7-5-metainstrument-type-0-layered-instruments) |
| 1 | **Formant** | **absent** — the record is an ordinary instrument whose sample is a glottal source, with a vocal tract where its second pitch/filter slot would be | **one voice**: a sung syllable — [§7.6](#7-6-metainstrument-type-1-formant-instruments) |
| 4 | **FM Rack** | an **operator rack**, with an RPN algorithm packed after it | **one voice**: the value the algorithm produces — [§7.7](#7-7-metainstrument-type-4-fm-operator-racks) |
| 8 | **OPL** | **absent** — the record is an ordinary instrument with an OPL patch where its sample would be | **one voice**: one channel of a YM3812 / YMF262 FM chip — [§7.8](#7-8-metainstrument-type-8-opl-instruments) |
| 9 | **PSG** | **absent** — the record is an ordinary instrument with two oscillators where its sample would be | **one voice**: two programmable-sound-generator oscillators, added or multiplied — [§7.9](#7-9-metainstrument-type-9-psg-instruments) |

Every other value is **RESERVED**. A reader that does not know a type **MUST** treat the record as sounding nothing, not as type 0 — the table's *entries* have the same shape in every kind, but what they mean does not.

The nibble is split in two ranges, and the split says what a kind may name as a source:

| `t` | The kinds | Defined |
|---|---|---|
| 0…7 | built **out of sources** — the instruments a table names, or a formant instrument's glottal source | Layered, Formant, FM Rack |
| 8…13 | that **make a sound of their own**, standing where an ordinary instrument's sample stands; they hold no table and name nothing | OPL, PSG |
| 14…15 | **RESERVED** | — |

Every kind of types 0…7 **MUST** be able to take every kind of types 8…13 as a source, as it takes an ordinary instrument: as a layer, as an operator, and as a formant instrument's source. Since a kind of types 8…13 names nothing, nothing it is part of can recurse. A future kind is given a type from the range that says what it is, so a reader knows which way round it can be used before it knows the kind.

Types 1, 8 and 9 are the kinds with no table. Everything this section says about the header's byte 1 and about entries — the table below, the two rules after it, the Layered and rack semantics of [§7.5](#7-5-metainstrument-type-0-layered-instruments) and [§7.7](#7-7-metainstrument-type-4-fm-operator-racks) — is about the kinds that have one; a type-1 record's own layout is [§7.6](#7-6-metainstrument-type-1-formant-instruments), a type-8 record's [§7.8](#7-8-metainstrument-type-8-opl-instruments), a type-9 record's [§7.9](#7-9-metainstrument-type-9-psg-instruments).

#### The header, and the table

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Type and flags: `0b tttt_00Ps` |
| 1 | `U8` | Entry count — layers 1…25, operators 1…16 |
| 2 | `U8` | Sentinel — **MUST** be `$FF` |
| 3 | `U8` | Sentinel — **MUST** be `$FF` |
| 4 | — | Entry records, 10 bytes each |

Bytes 0…3 alias the base record's sample pointer, and the two `$FF` sentinels are what put `$FFFF` in its high half. A reader tests **bit 31 alone** — byte 3's bit 7 ([§7](#7-instrument-records)) — so the other fifteen bits of bytes 2 and 3 are free for a later version to give a meaning; until one does, a writer **MUST** write `$FF` in both, which is what a reader that tests for `$FFFF` (every reader before pools larger than 8 MiB existed) looks for. In byte 0: `t` is the **type**, `P` marks the instrument as percussion, and `s` selects **strict layering** (a type-0 rule, [§7.5](#7-5-metainstrument-type-0-layered-instruments)); in a type-4 rack the same bit is the **Easy Mode** mark, an editor's note that players ignore, and a rack gives bit 2 a meaning of its own, **random phase** ([§7.7](#7-7-metainstrument-type-4-fm-operator-racks)). Bits 2 and 3 are otherwise clear. Legacy files leave byte 0 as `$00`, which is why type 0 is the Layered kind.

Each entry — a *layer* in a type-0 record, an *operator* in a type-4 one:

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | Entry instrument index, low 8 bits |
| +1 | `U8` | Mix volume as a decibel octet ([§7.10](#7-10-the-decibel-octet-table)) |
| +2 | `S16` | Sample detune, in note-word units |
| +4 | `U16` | Pitch range low (full range = `$0000`) |
| +6 | `U16` | Pitch range high, inclusive (full range = `$FFFF`) |
| +8 | `U8` | bits 0…5 = volume range low, in steps of four volumes (0…63; single volumes: [§9.18](#the-volume-group)); bits 6…7 = entry instrument index bits 8…9 |
| +9 | `U8` | bits 0…5 = volume range high, inclusive; bit 6 = **fixed pitch** (a layer's, [§7.5](#7-5-metainstrument-type-0-layered-instruments); an operator's fixed frequency, [§7.7](#7-7-metainstrument-type-4-fm-operator-racks)); bit 7 **RESERVED** |

The four range fields define a rectangle over the same pitch × volume space as an Ixmp patch, tested by the same rule ([§9.11](#9-11-ixmp-patch-records): the pitch range runs through the whole of its last unit). An entry fires only when the trigger falls inside its rectangle, which is how key- and velocity-conditional layering — and, in a rack, velocity-switched brightness — is expressed.

The two remaining fields are the ones each kind reads its own way: in a Layered record the mix octet is the layer's **mix level** and the detune is its **detune**, while in a rack they are the operator's **output level** and its **frequency ratio** ([§7.7](#7-7-metainstrument-type-4-fm-operator-racks)). The bytes are identical; the meaning is the kind's.

Byte +9's bit 6, **fixed pitch**, means one thing in both: the entry sounds one pitch whatever note triggered it, and its detune field is then not an offset (a layer's detune, an operator's ratio) but that pitch — an **unsigned** `U16` note word ([note words](#note-words)), the same units a pattern cell writes. A reader **MUST** read the field as unsigned when the bit is set and as `S16` when it is not; a value below `$0020` is in the cell's sentinel space and is clamped to it. What each kind makes of it is in [§7.5](#7-5-metainstrument-type-0-layered-instruments) and [§7.7](#7-7-metainstrument-type-4-fm-operator-racks).

Two rules hold for **every** kind:

- **Recursion is forbidden.** An entry index **MUST** resolve to an ordinary instrument in `$001`…`$3FF`, or to a kind of types 8…13. An entry pointing at any other Metainstrument, or at instrument 0, is skipped by the engine. The one exception is a kind that holds no table and so cannot recurse although it is of types 0…7: a **layer** of a type-0 record **MAY** name a type-1 instrument, and sounds it like any other. An **operator** of a type-4 rack **MUST NOT**: a formant instrument is a sound made out of a source rather than one, and the engine skips it as it skips any other Metainstrument. An operator **MAY** name a type-8 or a type-9 instrument; how a rack reads a chip channel is the engine's business ([Engine Specification §5.5.1](TAUD_ENGINE_SPEC.md)).
- Entry indices are 10 bits, so a Metainstrument **MAY** name instruments in the auxiliary bin (`$100`…`$3FF`), which a pattern cell cannot reach.

### 7.5 Metainstrument type 0 — layered instruments

A type-0 Metainstrument is a **Layered** instrument: the first kind of the family defined in [§7.4](#7-4-metainstrument-records), and the kind every legacy Metainstrument is. Its record is the [§7.4](#7-4-metainstrument-records) header and table and nothing more. The table is a list of layers, and every layer whose rectangle contains the trigger sounds **at the same time**, each on its own voice.

- Layer rectangles **MAY** overlap; that is the entire point. (Overlapping patches of one ordinary instrument's Ixmp list are **alternatives** — one sounds per trigger, [§9.11](#round-robin-and-random) — so layering lives here instead.)
- The same ordinary instrument **MAY** be listed several times at different detune and mix level, which reproduces SoundFont detune stacks without spending extra instrument slots.
- Mix volume **scales** the layer's output; it multiplies with the trigger's velocity rather than replacing it. Sample detune is **added** to the trigger note and to the layer instrument's own detune.
- A single Layered trigger costs up to *layer count* voices against the mixer's pool.

**Fixed pitch** (entry byte +9, bit 6, [§7.4](#7-4-metainstrument-records)) makes a layer **non-melodic**: it sounds the same pitch whatever note triggered it, and its sample detune field is then not an offset but that pitch.

What the flag does *not* change is which triggers reach the layer: the rectangle still gates it, so a fixed-pitch layer can be given a key range like any other and simply plays its own note within it. Nor does it change the layer instrument's own patch resolution — the zone that sounds is the one covering the pitch the layer *plays*, not the one the trigger struck.

This is how a layer that carries a **sound** rather than a note is written: a key click, a breath, a noise bed under the low register. Without it the same effect costs a one-note sample per key, since a layer's only pitch is the trigger's.

**Strict layering** (byte 0, bit 0) addresses a subtle failure. A layer's rectangle is a single bounding box, but the layer instrument's own Ixmp zones may cover only part of it — a drum layer holding scattered keys has a box spanning the gaps between them. Under legacy semantics a trigger landing in such a gap still fires the layer and, matching no patch, falls through to that instrument's base sample, sounding a wrong instrument (a closed hi-hat under an open one). With strict layering the engine drops the layer for that note instead. A producer setting this bit **MUST** also place each layer instrument's canonical zone in its own Ixmp patch list, so that a non-match unambiguously means "no zone covers this trigger".

### 7.6 Metainstrument type 1 — formant instruments

A type-1 Metainstrument is a **formant instrument**: an ordinary instrument whose sample is a **glottal source** — the buzz a singer's vocal folds make — played through a model of the **vocal tract** that shapes it into a sung syllable: up to two consonants, a glide, a vowel that may be nasalised or r-coloured — or no vowel at all, the last consonant held in its place — and a consonant spoken when the key is released. It is the second kind of the family defined in [§7.4](#7-4-metainstrument-records), and like the OPL and PSG kinds ([§7.8](#7-8-metainstrument-type-8-opl-instruments), [§7.9](#7-9-metainstrument-type-9-psg-instruments)) it has no table. Apart from its first four bytes and its second pitch/filter envelope slot, a type-1 record **is an ordinary instrument record**, field for field: its sample fields describe the source, and its volume, panning and pitch-or-filter envelopes, fadeout, New Note Action, Duplicate Check, global and default note volume, default pan, pitch-pan separation, swing, auto-vibrato, filter and detune all mean exactly what [§7.1](#7-1-byte-map) says.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | `0b 0001_00hh` — type 1; `hh` the **source instrument**'s bits 8…9 (below). Bits 2…3 are **RESERVED** |
| 1 | `U8` | The **source instrument**, bits 0…7: 0 for none — the sample is the source — or an OPL or PSG instrument (below) |
| 2 | `U8` | Sentinel — **MUST** be `$FF` |
| 3 | `U8` | Sentinel — **MUST** be `$FF` |
| 4…14 | — | As [§7.1](#7-1-byte-map): the source's length, rate at C4, play start, loop start, loop end and flags. Its **pointer** is at byte 197 |
| 15…196 | — | As [§7.1](#7-1-byte-map) |
| 197…250 | — | The **tract block** (below) |
| 251…255 | — | As [§7.1](#7-1-byte-map) |

A formant instrument that an `ILyr` entry names ([§9.17](#9-17-ilyr-lyric-instruments)) is a **lyric instrument**: it sings that entry's syllables one a note, its record holding what every syllable shares.

The block takes the place of the **second pitch/filter envelope slot**, as an OPL patch does, so a formant instrument has exactly one: bytes 19, 121 and 193, playing the pitch or the filter role as its `m` bit says. A formant instrument has **no Ixmp patch list**: its one source is its sample, and an `Ixmp` entry naming a type-1 instrument is **IGNORED**.

#### The source instrument

Bytes 0 and 1 name a **source instrument**, a 10-bit index: 0, or the record's own index, for none. When it names a type-8 or a type-9 instrument the vowel is sung from that instrument's voice instead of the sample — its patch, at its own C2SPD standing for the rate at C4 — and the sample fields are not read, though a writer **SHOULD** keep them: setting the field back to 0 sings the sample again. Any kind of types 8…13 may stand here, as it may as a layer or an operator ([§7.4](#7-4-metainstrument-records)); a reader that cannot sound the kind named, or finds anything else there — an ordinary instrument, a Metainstrument of types 0…7 — sings the sample. How the engine runs and measures a chip source is [Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md). Records written before the field existed have 0 there, which is what they always meant.

The source instrument is a reference like a layer's: an editor that renumbers, deletes or copies instruments **MUST** follow it, as it follows a layer table.

#### The sampled source

The source's rate at C4 **MUST** be the rate at which note `$5000` sounds middle C, 261.63 Hz — for a single-cycle loop, the loop's length times 261.63. The engine reads the voice's fundamental from it to make the vowel follow the note ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md)), so a source tuned elsewhere has formants that follow the wrong pitch. A looped source rich in overtones — a sawtooth is the textbook one — is what the tract expects. Its level and its spectrum do not matter: the engine calibrates the source by its RMS to a full-scale sawtooth's, and its filters keep the loudness of what passes through them, so no vowel and no pitch is heard louder or quieter than another. A looped source **SHOULD** play from its loop — play start = loop start: the loop is what sustains the vowel, and what comes before it, in a window of a recording, is whatever was said before.

#### The tract block

Offsets are from byte 197.

| Offset | Type | Field |
|---|---|---|
| +0 | `U24` | The source's **pointer** into the pool |
| +3 | `U8` | Vowel: **frontness** of the tongue — 0 back, 255 front |
| +4 | `U8` | Vowel: **openness** of the tongue (its height, inverted) — 0 close, 255 open |
| +5 | `U8` | Vowel: **roundness** of the lips — 0 spread, 255 rounded |
| +6 | `U8` | **Size tracking**: the formants rise with the note as its (byte ÷ 256)th power. 64 is ¼; 0 holds one size at every pitch |
| +7 | `U16` | **Reference word**. Bits 0–14, the **reference note**: the note word at which the vowels' formants (a man's) are sung unscaled — `$4000` (C3) is a man's speaking pitch — or **0: the syllable has no vowel** ([below](#the-nucleus)). Bit 15, **nasalised**: the vowel is said with the velum lowered ([below](#nasalisation)) |
| +9 | `U8` | **Vowel glide**, in 2 ms units: how long `S $Afgr`, or an instrument change, takes to move the vowel, and `S $90kx` to nasalise it or r-colour it (`S $91xx` sets it for one note) |
| +10 | `U8` | **Consonant timing**: every consonant time is multiplied by 2^((byte − 128) ÷ 64), so 128 is as written, 64 twice as quick and 192 twice as slow |
| +11 | `U24` | **Pool range**, start |
| +14 | `U24` | Pool range, end, exclusive |
| +17 | 12 bytes × 3 | **Consonant slots**: onset 1, onset 2, coda |
| +53 | `U8` | **Glide, articulations and r-colouring**: bits 0–2 the glide G ([below](#the-glide-and-r-colouring)) — 0 none, 1 [j], 2 [ɥ], 3 [ɰ], 4 [w], 5–7 **RESERVED** and sounding as none; bits 3–4 the onset's **secondary articulation** and bits 5–6 the coda's **release** ([below](#the-articulations)); bit 7 R, the vowel r-coloured |

```
[0 1 2] [3 4] [5 6] [7]
 glide   2nd   coda  R
         art.  rel.
```

The **onset** is slots 0 and 1, in that order, whichever of them name a consonant, its last carrying the secondary articulation; then the **glide** (byte +53), the **vowel**, nasalised or not (byte +7's bit 15), r-coloured or not (byte +53 again); the **coda** is slot 2, spoken on a key-off and released as byte +53 says. So a note is one syllable, CCGVRC at most. Records written before byte +53's bits 3–6 and byte +7's bit 15 had a meaning have them 0 — no articulation, a plain release, an oral vowel — which is what those records always meant.

Each consonant slot:

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | Consonant id ([below](#consonant-ids)); 0 = none |
| +1 | `U24` | Noise sample: pointer into the pool |
| +4 | `U16` | Noise sample: length in bytes |
| +6 | `U16` | Offset into it where the noise starts |
| +8 | `U16` | The rate it is read at, in Hz |
| +10 | `S8` | **Tilt**: positive brightens, negative darkens; \|tilt\| ÷ 128 is the filter's coefficient |
| +11 | `U8` | Gain, as a decibel octet ([§7.10](#7-10-the-decibel-octet-table)); 0 = unity |

The sample fields are the consonant's **recipe**: which span of the pool sounds its hiss, its burst or its breath, from where, how fast, and how coloured — chosen by an editor for the job, since nothing in a pool is made to be a consonant. The consonant itself (its tract, its timing, the shape of its frication) is the engine's, by id. Only plosives, affricates, fricatives and the aspirates `h ɦ ħ ʕ` read their noise; a slot naming any other consonant **SHOULD** carry a zero length, and a reader **MUST** ignore its sample fields.

A slot whose consonant reads noise but which has **no sample** — fewer than two bytes from its offset to its end, or a rate of 0 — sounds the engine's own **noise generator**: white noise at the level the source is brought to, through the slot's tilt and gain ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md)). Its pointer, length, offset and rate **SHOULD** then all be 0. White noise is what the consonants' frication was modelled on, so the generator is the natural default; a sample earns its place by what it has that white noise has not — a click for a stop, a recorded breath's own colour. A sample's gain **SHOULD** bring its noise to the generator's density in the band its consonant uses, so that a recipe changes the noise's colour and not its loudness.

#### The vowel

A vowel is where the **tongue** is — how open and how front — and what the **lips** do: the three things the IPA describes a vowel by, and bytes +3…+5. What they sound like is read off the sixteen **cardinal vowels** as Catford measures them for a man's speech (*A Practical Introduction to Phonetics*, 2nd ed., p. 154), which give every tongue position twice, lips spread and lips rounded:

| Openness | Front, spread | Front, rounded | Back, spread | Back, rounded |
|---|---|---|---|---|
| 0 — close | [i] 240, 2400 | [y] 235, 2100 | [ɯ] 300, 1390 | [u] 250, 595 |
| 85 — close-mid | [e] 390, 2300 | [ø] 370, 1900 | [ɤ] 460, 1310 | [o] 360, 640 |
| 170 — open-mid | [ɛ] 610, 1900 | [œ] 585, 1710 | [ʌ] 600, 1170 | [ɔ] 500, 700 |
| 255 — open | [a] 850, 1610 | [ɶ] 820, 1530 | [ɑ] 750, 940 | [ɒ] 700, 760 |

(F1, F2 in Hz.) Front is frontness 255, back 0; spread is roundness 0, rounded 255. Between them F1 and F2 are interpolated in **log frequency**: linearly in openness between the two rows it lies between, and bilinearly in frontness × roundness across the four columns:

```
x = frontness ÷ 255      r = roundness ÷ 255      h = openness ÷ 85,  row i = min(2, ⌊h⌋),  u = h − i
log Fn(column c) = log Fn[i][c] + u × (log Fn[i+1][c] − log Fn[i][c])          n = 1, 2
log Fn = x(1−r)·log Fn(front spread) + x·r·log Fn(front rounded)
       + (1−x)(1−r)·log Fn(back spread) + (1−x)·r·log Fn(back rounded)
```

So every cardinal vowel is exactly where Catford measured it, and rounding the lips lowers a vowel's formants by what his pairs say rounding does: a little for [i] → [y], a great deal for [ɯ] → [u]. The three higher formants follow:

```
F3 = F3u × (F3r ÷ F3u)^r      F3u = max(2500, F2 + 700)      F3r = max(2200, F2 + 250)
F4 = max(3500, F3 + 400)      F5  = max(4500, F4 + 500)
```

Spread, F3 rides above a front vowel's F2 as American English's do (Hillenbrand et al. 1995); rounded, it closes in on F2, as in French [y] and Klatt's [u]. The engine then moves the whole vowel with the note ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md)).

**R-coloured**, the vowel's F3 falls to that of an [ɝ] and F2 is held under it in an [ɝ]'s proportion — so a front vowel r-coloured is drawn back — with F4 held under an [ɝ]'s too. The [ɝ] is Hillenbrand et al.'s (1995, *heard*, the mean of 45 men: F1 475, F2 1379, F3 1711, F4 3335 Hz):

```
F3 = min(F3, 1711)      F2 = min(F2, F3 × 1379 ÷ 1711)      F4 = min(max(3500, F3 + 400), 3335)
```

applied before F4 and F5 are derived; F1 stays the vowel's own. [ə] r-coloured is that [ɚ]/[ɝ].

An editor shows the vowel on **Lindsey's acoustic vowel chart** — the first formant down, the second right to left, both on a log scale, the plane Praat's vowel editor draws, on which Geoff Lindsey proposed a sound-based vowel chart to replace the IPA's quadrilateral — at the F1 and F2 these bytes sound. The tongue's square then maps to a region of that plane that moves with the lips.

#### The glide and r-colouring

The syllable's **G** is a semivowel between the onset and the vowel: a vowel said without being the syllable's peak. Each starts ON its syllabic counterpart's point of the chart, at that vowel's formants (unrounded or rounded as it is, never r-coloured), and glides into the syllable's vowel; its timing and its quieter voicing are those of the approximant of the same name in the consonant table ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md)).

| Code | Glide | Counterpart | Frontness, openness, roundness | Approximant id |
|---|---|---|---|---|
| 1 | [j] | [i] | 255, 0, 0 | 83 |
| 2 | [ɥ] | [y] | 255, 0, 255 | 86 |
| 3 | [ɰ] | [ɯ] | 0, 0, 0 | 84 |
| 4 | [w] | [u] | 0, 0, 255 | 85 |

The same four remain consonants too (ids 83…86), for a slot; as G they are the vowel's own glide, after the slots' consonants.

**R** r-colours the vowel the whole note through, as [ɚ], [ɝ] or [a˞] are written ([above](#the-vowel)).

#### Nasalisation

Byte +7's bit 15 **nasalises** the vowel — French [ɑ̃] [ɔ̃] [ɛ̃], Portuguese [ɐ̃] — the velum lowered the whole vowel through: its first formant rises a little, and a nasal pole and zero beside it take its strength, as Klatt synthesises a nasalised vowel. The consonants before and after it lower and raise the velum on their way in and out ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md)). It applies to the vowel alone: a syllable with no vowel ignores it.

#### The nucleus

A reference note of **0** says the syllable has **no vowel**: a **syllabic consonant** is its peak. The last onset consonant is the **nucleus** — or, with no onset consonant, the coda's, which then leaves no coda — and it is **held** as long as the key is, as a vowel would be: a nasal or an approximant its voicing (a hummed [ŋ̍], [m̩], [n̩], [ɴ̩], a [l̩] or [ɹ̩]), a trill its trilling ([r̩]), a fricative or an affricate its frication ([s̩], [t͡ʃ̩]), an aspirate its breath ([h̩]), a voiceless stop its aspiration, a voiced stop its voicing at its place. A key-off speaks the coda from it. With no consonant at all, the syllable says nothing.

The formants such a syllable is sized by are taken at C3 (`$4000`), the default reference; the glide G, R and the nasal bit say nothing without a vowel; the vowel bytes +3…+5 still say where the tongue rests, so a consonant whose tract is "the vowel's" ([h], say) takes its colour from them.

#### The articulations

Bits 3–4 of byte +53 add a **secondary articulation** to the onset's last consonant — before the glide, as [pʲa] or [kˀa] are written:

| Code | Mark | Articulation | What it does |
|---|---|---|---|
| 0 | | none | |
| 1 | ʲ | palatalised | the tongue body raised as for [i], behind the consonant — its second and third formants [i]'s |
| 2 | ˠ / ˤ | velarised or pharyngealised | the back of the tongue drawn back — its second and third formants those of a tongue between [ʌ] and [ɑ], F2 about 1.05 kHz: a dark [ɫ], an Arabic emphatic |
| 3 | ˀ | glottalised | a glottal closure with the consonant: no aspiration, the voicing held off and then in at once — after a stop's burst, an affricate's or a fricative's frication, or before a sonorant, which is said after a glottal stop. Korean's tense ㄲ ㄸ ㅃ ㅆ ㅉ |

There is no labialised articulation: a [kʷ] is made with the glide [w] and a shorter consonant timing.

Bits 5–6 say how the **coda** is released:

| Code | Mark | Release | What it does |
|---|---|---|---|
| 0 | | released | as the consonant has it |
| 1 | ◌̚ | unreleased | a stop's or an affricate's closure is made and never opened: no burst, no breath. Every Korean final stop is said so. Other consonants are released as written |
| 2 | ˠ / ˤ | velarised or pharyngealised | as the onset's code 2, on the coda |
| 3 | ˀ | glottalised | the voicing ends in a glottal stop where it would otherwise fade, and a stop breathes no aspiration |

#### Consonant ids

The ids are the format's: a record stores one per slot, and an id never moves or changes meaning. Ids not listed here, up to 255, are **RESERVED** and sound as no consonant.

| Ids | Manner | Consonants |
|---|---|---|
| 1…21 | Plosives | 1 [p] · 2 [b] · 3 [t] · 4 [d] · 5 [ʈ] · 6 [ɖ] · 7 [c] · 8 [ɟ] · 9 [k] · 10 [ɡ] · 11 [q] · 12 [ɢ] · 13 [ʔ] · 14 [pʰ] · 15 [tʰ] · 16 [kʰ] · 17 [ʈʰ] · 18 [bʱ] · 19 [dʱ] · 20 [ɖʱ] · 21 [ɡʱ] |
| 32…38 | Nasals | 32 [m] · 33 [ɱ] · 34 [n] · 35 [ɳ] · 36 [ɲ] · 37 [ŋ] · 38 [ɴ] |
| 40…42 | Trills | 40 [ʙ] · 41 [r] · 42 [ʀ] |
| 44…46 | Taps | 44 [ⱱ] · 45 [ɾ] · 46 [ɽ] |
| 48…75 | Fricatives | 48 [ɸ] · 49 [β] · 50 [f] · 51 [v] · 52 [θ] · 53 [ð] · 54 [s] · 55 [z] · 56 [ʃ] · 57 [ʒ] · 58 [ʂ] · 59 [ʐ] · 60 [ç] · 61 [ʝ] · 62 [x] · 63 [ɣ] · 64 [χ] · 65 [ʁ] · 66 [ħ] · 67 [ʕ] · 68 [h] · 69 [ɦ] · 70 [ɬ] · 71 [ɮ] · 72 [ɕ] · 73 [ʑ] · 74 [ʍ] · 75 [sʰ] |
| 80…91 | Approximants | 80 [ʋ] · 81 [ɹ] · 82 [ɻ] · 83 [j] · 84 [ɰ] · 85 [w] · 86 [ɥ] · 88 [l] · 89 [ɭ] · 90 [ʎ] · 91 [ʟ] |
| 96…111 | Affricates | 96 [t͡s] · 97 [d͡z] · 98 [t͡ʃ] · 99 [d͡ʒ] · 100 [t͡ɕ] · 101 [d͡ʑ] · 102 [ʈ͡ʂ] · 103 [ɖ͡ʐ] · 104 [p͡f] · 105 [k͡x] · 106 [c͡ç] · 107 [ɟ͡ʝ] · 108 [t͡θ] · 109 [d͡ð] · 110 [ɡ͡ɣ] · 111 [ʔ͡h] |

What each sounds like — its tract, its timing, its frication — is [Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md).

#### The pool range

Bytes +11…+16 name the span of the pool the instrument is **made from**. Playback reads them in one place only: the Duplicate Check's *sample* type, which for formant instruments matches those made from the same range ([Engine Specification §5.6](TAUD_ENGINE_SPEC.md)). Otherwise they are an editor's: the source and every slot's recipe are chosen among the samples lying wholly inside the range, and from whatever part of a pool region ([§9.9](#9-9-srgn-sample-pool-regions)) it covers — a long recording is used a window at a time, an instrument's span being at most 65535 bytes, and each window a record points at becomes a census span of its own. A producer **SHOULD** keep the source and every slot's sample within the range. A writer with no range writes 0 and 0, which an editor may read as the whole pool.

Any other **empty** range — end ≤ start — says the instrument is made from **nothing in the pool**: it is sung from its source instrument, and every consonant that reads noise sounds the generator. Such a record **SHOULD** have no source sample (length 0, pointer 0) and no slot sample, so it claims no pool bytes, and a writer **SHOULD** write `$800000` for both ends. It is how a formant instrument is made in a project with no samples at all, from an OPL or a PSG instrument. For the Duplicate Check, two such records are made from the same range.

#### Pool references

**Every pool pointer of a type-1 record is 24 bits** — the source's, the pool range's and the consonant slots', like a lyric recipe's ([§9.17](#9-17-ilyr-lyric-instruments)) — so a formant instrument is made from the **first 16 MiB** of the pool: everything it points at **MUST** end at or below `$FFFFFF`, the largest end its pool range can say, whatever the pool's size ([§3](#3-sample-and-instrument-image)). An editor that places or moves the samples a formant instrument uses keeps them there.

A type-1 record points into the pool at up to **four** places — the source and the three slots — where every other record points at one; a lyric instrument's `ILyr` entry adds one for each of its recipes ([§9.17](#9-17-ilyr-lyric-instruments)). Each is a span of the census exactly as an instrument's sample is ([§9.4](#9-4-snam-sample-name-table)): a producer deriving the census **MUST** count all four, and an editor that moves, frees or copies pool bytes **MUST** follow all four. Bytes 0…3 are the header, never a pointer: an editor that writes a moved sample's pointer there destroys the record.

#### Where a formant instrument may stand

A **layer** of a type-0 record **MAY** name a type-1 instrument, which sounds like any other; under strict layering, having no keyboard map, it resolves no patch and is dropped. An **operator** of a type-4 rack **MUST NOT**: a formant instrument is a sound made out of a source rather than one — the engine skips it as it skips a Metainstrument. Nor may it be another formant instrument's source.

### 7.7 Metainstrument type 4 — FM operator racks

A type-4 Metainstrument is an **FM Rack**: the third kind of the family defined in [§7.4](#7-4-metainstrument-records), sharing its header and its 10-byte table entry field for field. What differs is what the entries are and what follows them — they are **operators**, not layers sounding side by side, and the bytes after the table say how they feed each other. The whole rack is **one voice**.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | `0b 0100_0RPE` — type 4, `R` = **random phase** (below), `P` = percussion, `E` = **Easy Mode** (below) |
| 1 | `U8` | Operator count, 1…16 |
| 2…3 | `U8`×2 | Sentinels, `$FF $FF` |
| 4 | — | Operator records, 10 bytes each — the [§7.4](#7-4-metainstrument-records) entry layout, field for field |
| 4 + 10·*n* | `U16`… | The **algorithm**: RPN words, terminated by `$FFFF` |

An operator is an ordinary instrument, an OPL instrument ([§7.8](#7-8-metainstrument-type-8-opl-instruments)) or a PSG instrument ([§7.9](#7-9-metainstrument-type-9-psg-instruments)), never a formant instrument ([§7.4](#7-4-metainstrument-records)). The operator's mix octet is its **output level**, and its sample detune is its **frequency ratio** — one octave up is `+4096`, a perfect twelfth `+6485`. Those are the two numbers an FM operator has always had; the pitch and volume rectangles are the third thing, and they gate the operator exactly as they gate a layer: an operator whose rectangle excludes the trigger is **silent** for that note, which is how key scaling and velocity-switched brightness are written.

An operator whose entry sets **fixed pitch** (byte +9, bit 6, [§7.4](#7-4-metainstrument-records)) is a **fixed-frequency** operator — the FIXED mode of the Yamaha DX7 and its kin. It runs at one pitch whatever key is struck, and its detune field is that pitch, an unsigned note word, rather than a ratio. The rectangle still gates it on the trigger, as it gates a fixed-pitch layer, and the operator instrument's own patch resolution is done at the pitch it plays. A fixed modulator puts a formant, a resonance or a noise band in the same place on every key; operator 0 may be fixed too, and then the whole note sounds at its pitch.

Both halves live in the **250 bytes** the record has between its header and its last two bytes — bytes 4…253, 10 an operator, 2 a word, 2 for the terminator. Byte 255 is the instrument's IMix id, as in every record ([§7.1](#7-1-byte-map)), and byte 254 stays clear so no word straddles it. More operators means less room for the algorithm, and an editor **SHOULD** show that as one figure rather than two limits.

#### Random phase

Byte 0's bit 2 — `R` — asks for every note of the rack to start a **random fraction of a period** into its sound rather than at the same point of it every time. A sound that starts identically on every note reinforces or cancels itself the same way wherever two of its notes, or it and another instrument, overlap at the same pitch; starting each note somewhere else in its cycle spreads that out, as the random oscillator phase of a synthesiser does.

The shift is in **time**, for the patch as a whole: every operator moves by as much of its own waveform as it would have played in that time, so the operators keep their places against each other and the rack's timbre is the one it has without the bit. How far, and which operators move, is the engine's business ([Engine Specification §5.5.1](TAUD_ENGINE_SPEC.md)). An editor **SHOULD** set the bit on a rack it creates, and **SHOULD NOT** set it on an existing rack the person did not ask about: it changes how that rack's notes start.

#### Words

The algorithm is Reverse Polish. A word is either an **operand**, which names an operator, or an **operator**, which combines what is on the stack.

| Word | Class | Effect |
|---|---|---|
| `$0000`…`$03FF` | operand | Push operator *n*, read free-running |
| `$0400`…`$07FF` | operand | Pop a value; push operator *n*−`$400` read with that value as its **phase modulation** |
| `$0800`…`$0BFF` | operand | Push what operator *n*−`$800` produced on the **previous** output sample (a z⁻¹ tap) |
| `$FF00` | operator | **Add** — pop *b*, *a*; push *a* + *b* |
| `$FF01` | operator | **Ring-modulate** — pop *b*, *a*; push *a* × *b* |
| `$FF02` | operator | **Invert** — pop *a*; push −*a* |
| `$FF03` | operator | **Duplicate** — pop *a*; push *a*, *a* |
| `$FF04` | operator | **Swap** — pop *b*, *a*; push *b*, *a* |
| `$FFFF` | — | **End**. The stack top is the patch's output. |

Everything else is **RESERVED**. Operand words carry a 10-bit index, which is what keeps them clear of the `$FFxx` operator space.

The `$04xx` class is what makes an RPN program able to express FM at all. A modulator has to be *computed before* the carrier it modulates is *read*, and postfix notation puts a subtree's whole value on the stack before the word that consumes it — so "operator 6 modulates operator 5" is written `$0006 $0405`, in that order, and a chain is just more of the same. That is also why there is no binary "FM" operator: by the time a plain `$0005` had been evaluated the carrier would already have been read unmodulated, and there would be nothing left to modulate.

#### Validity

A reader **MUST** verify the algorithm before playing it, and a rack whose algorithm does not verify **MUST** sound nothing. An algorithm verifies when, reading words in order from the first to the terminator or the end of byte 253:

- every word is a defined operand or operator, and every operand's index is below the operator count;
- no word pops more than the stack holds, and the stack never exceeds **16** entries;
- at least one value remains at the end.

The strictness is deliberate. The tail of a 256-byte record is whatever the writer left there, so a program a reader cannot fully verify is not a patch that sounds slightly wrong — it is a stack machine running on unrelated bytes.

#### Evaluation

- An operator is evaluated **at most once per output sample**. Naming one twice — the ordinary way to write "operator 5 modulates both 4 and 2" — reads the same value both times, because an operator is one oscillator with one phase and not a function that can be called again.
- An operator the algorithm never names by a `$00xx` or `$04xx` word is not sounded at all: it costs no voice and its phase does not advance. A `$08xx` tap on such an operator reads 0.
- **Operator 0 is the principal.** It sounds on the lane's own voice, so its envelope, its fadeout, its instrument global volume and its sample ending belong to the whole note; its own mix octet applies to its operand alone. A rack whose operator 0 is gated out, or points at nothing, sounds nothing.

The rest of what the words mean at playback — the unit phase modulation is measured in, and what a rack costs the mixer — is the engine's business: [Engine Specification §5.5.1](TAUD_ENGINE_SPEC.md).

#### Easy Mode

Byte 0's bit 0 — strict layering in a type-0 record — is in a rack the **Easy Mode** mark: an editor's note that this rack is laid out in the fixed shape below and is to be shown as one. A player **MUST** ignore it; nothing about playback depends on it, and clearing it changes no sound.

| Entries | What they are |
|---|---|
| 0 | The **principal**: DSP-only ([Engine Specification §5.5.1](TAUD_ENGINE_SPEC.md)) — the program ends `$0000 $FF01` and names it nowhere else. Its instrument is a constant 1.0, so its envelopes, filter, pan, fadeout and note actions are the whole instrument's, and its output level the instrument's level |
| 1 … *n* | The **operators**, numbered 0 … *n* − 1 from entry 1: oscillators, each on an instrument of its own, so each has its own volume envelope. An operator's frequency is its **ratio** — the detune field with its `IPit` extension ([§9.18](#9-18-ipit-pitch-extensions)), read as the **multiplier** nearest it and what is left over (below) — or, on a fixed-frequency operator, the note it plays; times the **harmonic** its oscillator carries, which is 1 for every oscillator an editor writes now. The operator's **phase** is its oscillator's play start (below) |
| after them | The **constants**: one per feedback loop deeper or shallower than one cycle — a constant 1.0 read only as `a′ × c`, the loop from operator *a*. The loop's depth is the constant's level |

A loop's depth is counted in the classic unit — 0, π/16, π/8, π/4, π/2, π, 2π, 4π radians of phase per unit of output, numbered 0…7. The rack measures phase in cycles, so these are 1/32 … 2, and an editor writes the decibel octets nearest them: `$00`, `$39`, `$3F`, `$4B`, `$57`, `$6F`, `$9F`, `$CF` (within 1.2 %). Depth 6 is exactly one cycle and is written as a bare tap, with no constant.

#### The oscillator's harmonic and phase

An Easy operator's **multiplier** is in its ratio, not in its oscillator. An editor writes multiplier *m* — a whole number 1 … 31, or a power of two from 1/256 to 256 — as `65536 × log₂ m` rounded to the nearest step, the field and its `IPit` extension byte ([§9.18](#9-18-ipit-pitch-extensions)) holding it together, with any detune added: within 0.002 cent of *m* for every multiplier, on every kind of operator, and as far past the ±8 octaves of the sixteen-bit field as the octave nibble reaches. It reads a ratio back as the multiplier whose `65536 × log₂ m` is nearest (a tie going to the smaller), and the rest as the detune — so a detune that reaches past halfway to a neighbouring multiplier reads back from that one.

Two things an Easy operator has live on its oscillator's own instrument record rather than in the rack, in fields every instrument has ([§7.1](#7-1-byte-map)); a player reads them as it reads any instrument, and nothing about them is Easy Mode's to play. An editor reads them only from an oscillator that is **one looped cycle**: a forward loop starting at frame 0, a non-zero sampling rate, and no Ixmp patches to override its fields. The cycle is the loop, *L* frames long.

- The **harmonic** is how an editor before the `IPit` section wrote a multiplier's odd factor, and a reader still honours it: an odd whole number *k*, 1 … 31, carried by the sampling rate. The oscillator is tuned as a looped cycle is tuned to sound C at C-4 — the rate *R* = `target`, halved until it fits 16 bits, where `target` = *L* × 440 × 2^(−9/12) Hz (middle C, 261.6255653… Hz), and the detune *D* = `round(4096 × log₂(target ÷ R))` — and then *R* × *k* is halved *e* times until it fits 16 bits, and *D* + 4096 *e* is written beside it. That is **exact** wherever *R* × *k* ÷ 2^*e* is a whole number and *D* + 4096 *e* fits its field — for every power-of-two cycle from 16 to 1024 frames, every odd *k* to 31 — and an editor **MUST NOT** offer a harmonic where it is not. An editor reads the harmonic back as the tuning's ratio to the C-4 tuning, `(rate ÷ R) × 2^((detune − D) ÷ 4096)`, when that is *k* × 2^*j* (to within 5 × 10⁻⁵) for an odd *k* ≤ 31; the octaves *j* add to the entry's. A multiplier is then *k* × 2^octaves, times the ratio's own. An editor **SHOULD NOT** write a harmonic any longer, and **SHOULD** fold one it reads into the ratio — and retune the oscillator to *k* = 1 — the next time that operator's multiplier or detune is edited.
- The **phase** is the play start, 0 … *L* − 1 frames into the cycle: every note starts that far round it.

The mark is a promise the editor keeps, not one a reader may rely on: a record whose mark is set but which does not read in this shape is an ordinary rack, and an editor **SHOULD** say so rather than guess. What reads in this shape is decided the engine's way — every operator defined where the program first names it — so the words may come in any order, a modulator shared by DUP or by naming it again, the constants anywhere in the table; an editor that rewrites the rack **MAY** put them back in a canonical order, since that changes nothing that sounds.

### 7.8 Metainstrument type 8 — OPL instruments

A type-8 Metainstrument is an **OPL instrument**: one channel of a Yamaha YM3812 (OPL2) or YMF262 (OPL3) FM synthesis chip, sounding where an ordinary instrument sounds its sample. It is the fourth kind of the family defined in [§7.4](#7-4-metainstrument-records), and the first of types 8…13: like a formant instrument, it has no table. Apart from its first four bytes and its second pitch/filter envelope slot, a type-8 record **is an ordinary instrument record**, field for field — its volume, panning and pitch-or-filter envelopes, fadeout, New Note Action, Duplicate Check, global and default note volume, default pan, pitch-pan separation, swing, auto-vibrato and detune all mean exactly what [§7.1](#7-1-byte-map) says. What the chip replaces is the sample.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | `$80` — type 8. The low nibble is **RESERVED** |
| 1 | `U8` | **RESERVED**, 0 |
| 2 | `U8` | Sentinel — **MUST** be `$FF` |
| 3 | `U8` | Sentinel — **MUST** be `$FF` |
| 4 | `U16` | **RESERVED**, 0 |
| 6 | `U16` | The voice's **C2SPD**: the rate at which note `$5000` sounds middle C, read exactly as a sample's rate is. 8363 sounds concert C4, 261.63 Hz; 0 reads as 8363 |
| 8 | `U16 × 3` | **RESERVED**, 0 |
| 14 | `U8` | As [§7.1](#7-1-byte-map), except that the loop bits `pp` and `s` are **RESERVED** |
| 15…196 | — | As [§7.1](#7-1-byte-map) |
| 197 | `U8` | Kind and chip switches (below) |
| 198 | `U8` | Channel A's register `$C0`: feedback in bits 1…3, connection in bit 0 |
| 199 | `U8` | Channel B's register `$C0`, for a four-operator patch: connection in bit 0 |
| 200 | `U8` | Rhythm partner's multiplier, bits 0…3 (below) |
| 201 | `S16` | Rhythm partner's channel pitch, in note-word units from the voice's own (below) |
| 203 | `U8 × 5` | Operator 1: registers `$20`, `$40`, `$60`, `$80`, `$E0` |
| 208 | `U8 × 5` | Operator 2 |
| 213 | `U8 × 5` | Operator 3 |
| 218 | `U8 × 5` | Operator 4 |
| 223…250 | — | **RESERVED**, 0 |
| 251…255 | — | As [§7.1](#7-1-byte-map) |

The patch takes the place of the **second pitch/filter envelope slot**, so an OPL instrument has exactly one: bytes 19, 121 and 193, playing the pitch or the filter role as its `m` bit says. An OPL instrument has **no Ixmp patch list**: its sound is its one patch, and an `Ixmp` entry naming a type-8 instrument is **IGNORED**.

#### Byte 197 — kind and chip switches

```
0b 0LNV Tkkk
```

| Bits | Field |
|---|---|
| `kkk` (0…2) | **Kind**: 0 = two operators, 1 = four operators, 2 = bass drum, 3 = snare drum, 4 = tom-tom, 5 = top cymbal, 6 = hi-hat. 7 is **RESERVED** and sounds nothing |
| `T` (3) | Deep tremolo — register `$BD` bit 7: tremolo is 4.8 dB rather than 1 dB |
| `V` (4) | Deep vibrato — register `$BD` bit 6: vibrato is 14 cents rather than 7 |
| `N` (5) | NOTE SEL — register `$08` bit 6: which F-number bit the key-scale rate reads |
| `L` (6) | **Low F-number range**: the chip is driven with F-numbers 343…685 a block rather than 512…1023 (below) |
| 7 | **RESERVED** |

The three chip switches are registers a real chip holds once for all its channels. A patch carries the setting it was voiced against, so that two patches meant for two different chips can share a song.

`L` exists because a pitch can be written to the chip in more than one way — F-number 686 at block 3 and 343 at block 4 are the same frequency — and the chip's key scaling reads the block and the F-number, not the frequency. Most drivers write the lowest block whose F-number fits the register (512…1023), and that is what a clear `L` means. Note, the editor `.sop` files come from, starts every block at C on F-number 343; a patch voiced on it sets `L`.

#### Operators

Each operator is the five register bytes the chip takes for it, bit for bit:

| Register | Bits |
|---|---|
| `$20` | AM (7), VIB (6), EGT (5, sustaining), KSR (4), MULT (0…3) |
| `$40` | KSL (6…7), TL (0…5) |
| `$60` | AR (4…7), DR (0…3) |
| `$80` | SL (4…7), RR (0…3) |
| `$E0` | Waveform (0…2), the YMF262's eight; bits 3…7 **RESERVED** |

In the two `$C0` bytes, bits 4…7 — the chip's stereo switches, and channel B's feedback — are **RESERVED**: an OPL voice is panned like any other voice, and channel B's feedback has nowhere to act. An operator the kind does not play is **RESERVED**, and a writer **SHOULD** zero it.

#### Kinds

| Kind | Operators | How they connect |
|---|---|---|
| 0 two operators | 1, 2 | Channel A's connection: 0 = operator 1 modulates 2; 1 = the two are added. Channel A's feedback acts on operator 1 |
| 1 four operators | 1…4 | The two connection bits pick one of four chains, below. Channel A's feedback acts on operator 1 |
| 2 bass drum | 1, 2 | As kind 0, at **twice** a melodic channel's level |
| 3 snare drum | 1 | A rhythm voice (below), twice the level |
| 4 tom-tom | 1 | A plain operator with no feedback, twice the level |
| 5 top cymbal | 1 | A rhythm voice, twice the level |
| 6 hi-hat | 1 | A rhythm voice, twice the level |

The four chains of a four-operator patch, by (channel A, channel B) connection. Channel A is the chip's channel *n* and holds operators 1 and 2; channel B is channel *n* + 3 and holds operators 3 and 4. These are the four connection figures of Yamaha's YMF262 data sheet (catalogue 4MF262A6, November 1994, p. 13), where A is `CNT(Cn)` and B is `CNT(Cn+3)`:

| A, B | Chain |
|---|---|
| 0, 0 | 1 → 2 → 3 → 4 |
| 0, 1 | 1 → 2, and 3 → 4 |
| 1, 0 | 1, and 2 → 3 → 4 |
| 1, 1 | 1, and 2 → 3, and 4 |

The five drums are the chip's rhythm mode, one instrument each. A single-operator drum is written in operator 1 whichever operator slot it occupies on the chip — the convention every AdLib bank follows.

#### The rhythm partner

The snare drum, top cymbal and hi-hat are not oscillators. The chip builds their phase out of single bits of **two** accumulators — the hi-hat operator's (channel 7's modulator) and the top cymbal operator's (channel 8's carrier) — and a noise register. On the chip each of those accumulators runs at its own channel's pitch and its own operator's multiplier, so a drum sounds the way it does partly because of a channel and an operator that are not its own. A rhythm voice's **note is its own channel's pitch** — channel 7 for the snare and hi-hat, channel 8 for the top cymbal — and bytes 200…202 supply the rest:

| Kind | Byte 200 is the multiplier of | Bytes 201…202 are the pitch of |
|---|---|---|
| Snare drum | the hi-hat operator, which shares the snare's channel | — (**RESERVED**: the snare reads only channel 7) |
| Top cymbal | the hi-hat operator | channel 7, from channel 8 |
| Hi-hat | the top cymbal operator | channel 8, from channel 7 |

The AdLib driver keeps channel 7 seven semitones above channel 8, which is `+2389` for the cymbal and `−2389` for the hi-hat. In every other kind bytes 200…202 are **RESERVED**.

How the chip runs all of this — the envelope generator, the phase, the key scaling, the drums' phase equations, the clock it all keeps — is the engine's business: [Engine Specification §5.5.2](TAUD_ENGINE_SPEC.md).

### 7.9 Metainstrument type 9 — PSG instruments

A type-9 Metainstrument is a **PSG instrument**: two **programmable-sound-generator** oscillators, A and B, sounding where an ordinary instrument sounds its sample, and mixed either by adding them or by multiplying them. It is the second kind of types 8…13 ([§7.4](#7-4-metainstrument-records)) and is laid out as the OPL kind is: apart from its first four bytes and its second pitch/filter envelope slot, a type-9 record **is an ordinary instrument record**, field for field, and what the oscillators replace is the sample.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | `$90` — type 9. The low nibble is **RESERVED** |
| 1 | `U8` | **RESERVED**, 0 |
| 2 | `U8` | Sentinel — **MUST** be `$FF` |
| 3 | `U8` | Sentinel — **MUST** be `$FF` |
| 4 | `U16` | **RESERVED**, 0 |
| 6 | `U16` | The voice's **C2SPD**, as an OPL instrument's ([§7.8](#7-8-metainstrument-type-8-opl-instruments)): 8363 sounds note `$5000` at concert C4; 0 reads as 8363 |
| 8 | `U16 × 3` | **RESERVED**, 0 |
| 14 | `U8` | As [§7.1](#7-1-byte-map), except that the loop bits `pp` and `s` are **RESERVED** |
| 15…196 | — | As [§7.1](#7-1-byte-map) |
| 197 | `U8` | Instrument flags: `0b 0000_XY0m` (below) |
| 198 | `U8` | **RESERVED**, 0 |
| 199 | `U8 × 12` | Oscillator A (below) |
| 211 | `U8 × 12` | Oscillator B, laid out as A |
| 223…250 | — | **RESERVED**, 0 |
| 251…255 | — | As [§7.1](#7-1-byte-map) |

As with the OPL kind, the patch takes the place of the **second pitch/filter envelope slot**, so a PSG instrument has exactly one, and it has **no Ixmp patch list**: an `Ixmp` entry naming a type-9 instrument is **IGNORED**.

#### Byte 197 — the mixer

| Bit | Field |
|---|---|
| `m` (0) | **Mix model**: 0 = additive, A + B; 1 = multiplicative, A × B, taken in volts (below) |
| 1 | **RESERVED** |
| `Y` (2) | **Mute oscillator B** |
| `X` (3) | **Mute oscillator A** |
| 4…7 | **RESERVED** |

A muted oscillator is left out of the mix, and the mixer **MUST** then be a no-op: with one oscillator muted, the output is the other one, unchanged, in either model. With both muted the instrument is silent. A muted oscillator keeps running, so lifting the mute mid-note ([`S $Axxx`](TAUD_NOTE_EFFECTS.md)) brings it back where it would have been.

#### An oscillator's twelve bytes

| Byte | Bits | Field |
|---|---|---|
| +0 | `wwww_aaaa` | `w` **waveform** (below); `a` **attack rate** |
| +1 | `dddd_ssss` | `d` **decay rate**; `s` **sustain level** |
| +2 | `rrrr_mmmm` | `r` **release rate**; `m` **multiplier** |
| +3 | `KKLL_LLLL` | `K` **key-scale level**; `L` **level** (total level, as attenuation) |
| +4 | `VVTT_IXsR` | `R` **key-scale rate**; `s` **sustain** (the envelope holds at the sustain level while the key is down); `X` **reset on trigger** (below); `I` **invert** (`1 − v`, below); `TT` **tremolo** depth; `VV` **vibrato** depth |
| +5 | `U8` | **Auto-advance** speed, in **quarter ticks**: a pulse waveform (`$1`…`$7`) takes the next step of its pattern (+6) every this many quarter ticks — 4 is once a tick, 1 four times a tick, 255 every 63¾ ticks. 0 = off. DC and every other waveform hold |
| +6 | `0000_00pp` | `p` **auto-advance pattern** (below); bits 2…7 **RESERVED** |
| +7…+11 | — | **RESERVED**, 0 |

Attack, decay, sustain level, release, multiplier, level, key-scale level, key-scale rate and sustain follow the **OPL operator's semantics exactly** — the same fields as registers `$20`…`$80` of [§7.8](#7-8-metainstrument-type-8-opl-instruments), with the same values meaning the same rates, steps and levels. `TT` and `VV` are the chip's tremolo and vibrato, taken one oscillator at a time: tremolo 0 off, 1 = 1 dB, 2 = 4.8 dB, at 3.7 Hz; vibrato 0 off, 1 = 7 cents, 2 = 14 cents, at 6.1 Hz; the value 3 is **RESERVED** for both and reads as off. **Invert** turns the waveform over within its 0…1 range.

#### Auto-advance patterns

The pattern is a list of **offsets from the record's waveform** `w` (byte +0's high nibble), not of waveforms: offset `k` plays waveform `((w − 1 + k − 1) mod 7) + 1`, counting among the seven pulses only — DC is not a pulse width, so the walk wraps from `$7` to `$1` and never reaches it — so 1 is `w` itself and 7 is six steps on. An oscillator walks its pattern from the first entry, one entry each step, and starts it again after the last.

| `p` | Offsets | From `w = $4` |
|---|---|---|
| 0 | `1 2 3 4 5 6 7 6 5 4 3 2` | `4 5 6 7 1 2 3 2 1 7 6 5` |
| 1 | `1 3 5 7 5 3` | `4 6 1 3 1 6` |
| 2 | `1 4 7 4` | `4 7 3 7` |
| 3 | `1 4` | `4 7` |

#### Waveforms

An oscillator is a **0-to-1-volt generator**: every waveform spans 0 V to 1 V, as a PSG's DAC does. **Invert** turns a value `v` into `1 − v`, so DC and silence are each other's inverse and an inverted pulse is the complementary pulse. The pair is mixed **in volts** — multiplied, A × B is the product of the two voltages, so DC (1 V) leaves the other oscillator as it is and 0 V on either side is 0 V — and the result is mapped onto the lane's **full range**: 0 V is −1.0, 1 V is +1.0. Each oscillator's envelope and level scale the mapped signal, not the volts, so an oscillator its envelope has silenced is at 0.0 on the lane while a full-level `$F` holds −1.0. How the engine composes the two is [Engine Specification §5.5.4](TAUD_ENGINE_SPEC.md).

| `w` | Waveform |
|---|---|
| `$0` | **DC**: 1 V, +1.0 on the lane (0 V inverted, which is `$F`) |
| `$1`…`$7` | **Pulse**: 1 for (8 − `w`) eighths of the cycle, then 0 for `w` eighths — `$1` is `‾‾‾‾‾‾‾_`, `$4` the square `‾‾‾‾____`, `$7` is `‾_______` |
| `$8` | **Saw**, falling from 1 to 0 |
| `$9` | **Triangle**, rising from 0 to 1 and falling back |
| `$A` | **1-bit noise** repeating every **32767** steps — slightly tonal |
| `$B` | **1-bit noise** repeating every **2047** steps — more tonal |
| `$C` | **1-bit noise** repeating every **127** steps — metallic rather than noisy |
| `$D` | **4-bit saw**: the saw on sixteen levels |
| `$E` | **4-bit triangle**: the triangle on sixteen levels, as the Famicom's |
| `$F` | **Silence**: 0 V, −1.0 on the lane (1 V inverted, which is `$0`) |

The noises' actual bit sequences are **implementation-defined**. An implementation **MAY** run a linear-feedback shift register or read a pregenerated table, as long as each sequence is statistically white and repeats on **exactly** its stated cycle. A noise is clocked by its oscillator's phase, sixteen steps a cycle, so it moves with the note it is played at.

#### Internal status

An oscillator has an **internal status**: its phase, its noise generator's position, its auto-advance (where it stands in its pattern, and how many quarter ticks it has counted toward the next step), and the point its tremolo and vibrato run from. With `X` clear, the status carries from note to note on the lane, as a real PSG's counters keep running between key-ons. With `X` set, every note trigger resets it. The status runs whatever the waveform, silence included: a silent oscillator's tremolo and vibrato keep moving.

`S $Axxx` writes an oscillator's auto-advance and level and the two mutes at run time ([Note Effects](TAUD_NOTE_EFFECTS.md)). Those writes are not stored in the record. How the engine runs all of this is [Engine Specification §5.5.4](TAUD_ENGINE_SPEC.md).

### 7.10 The decibel octet table

Two fields — Metainstrument layer mix volume and instrument/patch initial attenuation — encode gain as an octet on a *perceptually significant* scale rather than a linear one. Octet **159 is 0 dB (unity)**; the scale is finest near unity and coarsens outward:

| Octet range | Step | dB at the range's edges |
|---|---|---|
| 255…232 | 0.5 dB | +24 down to +12.5 |
| 231…208 | 0.25 dB | +12 down to +6.25 |
| 207…112 | 0.125 dB | +6 down to −5.875 |
| 111…88 | 0.25 dB | −6 down to −11.75 |
| 87…64 | 0.5 dB | −12 down to −23.5 |
| 63…2 | 1 dB | −24 down to −85 |
| 1 | — | −86 dB |
| 0 | — | −∞ (silence) |

Linear amplitude is `10^(dB ÷ 20)`. **Octet 0 means unity, not silence, in the two *initial attenuation* fields** (byte 251 and the Ixmp `x` block), where it is the unset sentinel that keeps legacy files — whose reserved bytes were zero — unaffected. In the Metainstrument layer mix field, 0 is genuine silence.

## 8. `.tsii` and `.tpif`

Both are the same container with parts omitted.

**`.tsii` — Taud Sample and Instrument Image.** Stores a bank alone, for several `.tpif` songs that share it.

- The song count is 0 and there is no song table.
- The version byte's kind bits are `10`.
- Project Data carries only instrument- and sample-scoped sections — those whose FourCC begins with `I` or `S` — and, **OPTIONALLY**, `PNam`, `PCpr` and `PMsg` (§9.2), and `xVer` ([§9.24](#9-24-xver-saving-application)).

A `.tsii` that is an instrument pack in its own right **MAY** carry `PNam`, `PCpr` and `PMsg`: the pack's name, copyright notice and message, encoded as §9.2 describes. They belong to the PACK, not to any project: they are not the strings of the project the bank was taken from, and a reader that loads a `.tsii` into a project, or starts a project from one, **MUST NOT** take them as that project's. No other `P` section **MAY** appear in a `.tsii`.

**`.tpif` — Taud Pattern Image.** Stores patterns and songs alone.

- The compressed size of the sample and instrument image is 0 and the image is absent.
- The version byte's kind bits are `11`.
- Project Data carries only pattern- and song-scoped sections — those whose FourCC begins with `p` or `s` — and the file's own, `xHDR` and `xVer`.

The intended use case is compiling a collection of MIDI files against one SoundFont: the SoundFont becomes one `.tsii`, and each MIDI becomes a `.tpif`. Loading a `.tpif` applies it over whatever bank is currently resident, so the two must be loaded in order. A `.tsii` plus a `.tpif` combine to exactly the `.taud` that a single-file conversion of the same source would have produced.

## 9. Project Data

Project Data is the extension mechanism: a concatenation of FourCC-tagged blocks that a Taud reader may skip entirely and still play the song. This is what makes the format forward- and backward-compatible — Microtone project data rides along in a file the TSVM device plays without understanding it.

```
Byte[8]  Magic — \x1E T a u d P r J  (1E 54 61 75 64 50 72 4A)
Byte[8]  RESERVED
* repetition of:
  Byte[4]  Section FourCC
  U32      Section payload length
  Byte[*]  Payload
```

A reader walks sections until it runs out of file. An unrecognised FourCC **MUST** be skipped using its length field. Sections **MAY** appear in any order; duplicate sections are **UNDEFINED BEHAVIOUR**.

FourCC prefixes indicate scope, and `.tsii`/`.tpif` splitting relies on them:

| Prefix | Scope |
|---|---|
| `P` | Project |
| `I` | Instrument |
| `p` | Pattern |
| `S` | Sample |
| `s` | Song |
| `x` | The file itself |

Following FourCC are reserved and **MUST NOT** be used: `RIFF`, `RIFX`, `LIST`, `FORM`, `PROP`, `JUNK`, `PAD `, `CAT `, and `INFO`.

### 9.1 `xHDR` — extended header

Only a format-version-2 (or later) file **MAY** carry this section; otherwise the file is **INVALID**. Its presence **MUST** be mirrored by the header version byte's `x` bit.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Flags1: bit 0 = 64-lane mode |
| 1 | `Byte[255]` | **RESERVED** |

64-lane mode changes the cue stride to 128 bytes and the per-cue lane count to 64. A reader **MUST** consult this section *before* parsing cue sheets.

### 9.2 `PNam`, `PCom`, `PCpr`, `PMsg` — project strings

Each holds one UTF-8 string: the project name, author, copyright notice and free-form message respectively. A terminating `NUL` is **OPTIONAL**; a reader **MUST** stop at the first `NUL` when one is present and otherwise consume the whole payload.

`PMsg` is the only one of the four that **MAY** carry line breaks. They are `LF` (`$0A`); a producer converting from a format whose message separates lines with `CR` (ImpulseTracker) or `CRLF` **MUST** translate them, and **SHOULD** trim the trailing padding those formats write.

### 9.3 `INam` — instrument name table

Instrument names, separated by `$1E`, in instrument-index order. UTF-8.

### 9.4 `SNam` — sample name table

Sample names, separated by `$1E`, in sample-pool order. UTF-8. Taud has no sample records — a "sample" is a span in the pool referenced by instruments — so this table is ordered by the deduplicated census of spans that a producer derives from the instrument bin and the Ixmp patches. A formant instrument contributes its source and each consonant slot's noise sample ([§7.6](#7-6-metainstrument-type-1-formant-instruments)).

Pool regions ([§9.9](#9-9-srgn-sample-pool-regions)) are **not** part of that census and contribute no entry here: nothing references them, and they carry their own names.

### 9.5 `pNam` — pattern name table

Pattern names, separated by `$1E`, in pattern-index order. UTF-8.

### 9.6 `sMet` — song metadata table

Per-song display metadata. Repetition of:

| Type | Field |
|---|---|
| `U8` | Song index |
| `U32` | Size of the remainder of this entry |
| `U16` | Notation index (below) |
| `U8` | Primary beat division, in rows (default 4) |
| `U8` | Secondary beat division, in rows (default 16) |
| `Byte[*]` | Song name, NUL-terminated, UTF-8 |
| `Byte[*]` | Composer, NUL-terminated, UTF-8 |
| `Byte[*]` | Copyright, NUL-terminated, UTF-8 |

The beat divisions drive a tracker's row banding and are purely cosmetic; a third one, inside the beat, is in [§9.21](#9-21-sedt-song-editor-state). The **notation index** selects how note words are *displayed* — it never changes pitch. Registered values:

| Index | Notation |
|---|---|
| 0 | Raw numbers (hex note words) |
| 1 | ProTracker pitch (period-based) |
| 2 | Raw Amiga periods: each note as the period that plays it, period 428 at C4 (`%1AC`) |
| 10 × *n* | *n*-tone equal temperament — 12-TET is 120, 24-TET is 240, and so on |
| 360, 410, 430, 530, 720, 960 | 36-, 41-, 43-, 53-, 72- and 96-TET in Kite notation |
| 531 | 53-TET Pythagorean notation |
| 10121 | Pythagorean diminished fifth (12 tones) |
| 10122 | Pythagorean augmented fourth (12 tones) |
| 10123 | Shi'er lü — East Asian traditional tuning (12 tones) |
| 10128 | General MIDI drum names: 12-tone equal temperament with no interval system, one degree per MIDI key from C0 (key 12) to G9 (key 127), MIDI key 60 at C4; a key General MIDI or Roland GS names a drum on (27…87) is shown as that drum's name in up to five characters (`Kick1`, `HHCls`, `Snar2`), every other key as its 12-tone name |
| 20351, 20638, 20780 | Carlos gamma, beta and alpha: 35, 19 and 16 equal steps of 35.1, 63.8 and 78.0 cents, repeating at the stretched octave those steps make (2 followed by the step in tenths of a cent) |
| 35130 | Bohlen–Pierce, equal-tempered variant (13 equal divisions of the tritave) |
| 65520…65535 | Custom notations defined by the `nota` section, index 0 = 65535 downwards |

An unknown index **SHOULD** fall back to 12-TET display.

### 9.7 `nota` — custom notation definitions

Defines notations beyond the registered set. Repetition of:

| Type | Field |
|---|---|
| `U8` | Notation index, counting from 0 (internally mapped to 65535 − index) |
| `U32` | Size of the remainder of this entry |
| `U16` | Flags: bits 0…4 the **pitch resolution** `n` (below); bit 5 **spelled** (below); bits 6…15 **RESERVED** |
| `U16` | Interval size in note-word units — octave = `$1000`, tritave = `$195C`. **0** when the notation is not an interval system (and therefore names every note it can express explicitly) |
| `U16` | **RESERVED** |
| `U16` | Notes between intervals **minus one** — 12-TET stores 11 |
| `U16` | Base note the frequency table is offset against, as an absolute note word (C4 = `$5000`); 0 = the default |
| `Byte[6]` | **RESERVED** |
| `Byte[*]` | Name, NUL-terminated, UTF-8 |
| `Byte[*]` | Notation table — `$FF`-separated, NUL-terminated, in the Taud character set |
| `U16[*]` | Frequency table — relative pitch offsets in note-word units; index 0 **MUST** be 0 |

That is a **version-'a'** definition, `n` = 0. A definition with `n` from 16 to 31 is **version 'b'**: every pitch in it is a `U32` in **2^(n−4)-TET** — `n` bits of pitch across sixteen octaves, so 16 is the note word's own resolution and **20 is 65536-TET**, a pattern cell's own resolution ([§5.1](#note-words)). The fields are the same fields, widened in place:

| Offset in the entry body | Version 'a' (`n` = 0) | Version 'b' (`n` = 16…31) |
|---|---|---|
| 0 | `U16` flags | `U16` flags |
| 2 | `U16` interval, `U16` **RESERVED** | `U32` interval |
| 6 | `U16` notes − 1 | `U16` notes − 1 |
| 8 | `U16` base note, `Byte[6]` **RESERVED** | `U32` base note, `Byte[4]` **RESERVED** |
| 16 | name, notation table | name, notation table |
| … | `U16[*]` frequency table | `U32[*]` frequency table |

A reader that knows only version 'a' **MUST** skip an entry whose `n` is not 0 (its size field says how far). A writer **SHOULD** write version 'a' whenever every pitch of the definition is a whole number of note-word units (a multiple of sixteen steps), and version 'b' with `n` = 20 otherwise.

Frequency-table offsets are unsigned, so an interval-less notation that must name notes below C4 declares its lowest note in the base-note field. For an interval system the base note is the root of the root interval and the field **MUST** be 0.

**A spelled definition** (flags bit 5) names its notes outright rather than with letters and accidentals. Each string of its notation table is that degree's **spelling**: zero to five printable ASCII characters (`$20`…`$7E`), shown as written in place of the whole note — no octave digit follows it. An empty string leaves its degree to be named as the reader would name it without the definition (Microtone: its nearest 12-tone name). A definition can only be spelled when it is not an interval system, where every degree is one note: on an interval system a reader **MUST** ignore the bit, and a writer **MUST NOT** set it. A reader that does not know the bit reads the spellings as ordinary notation strings, which it will mostly fail to decode — the definition still plays, since a notation only ever changes how notes are shown.

Note tuning proceeds in five steps:

1. Derive "base note at C4" from the song table's tuning pair. A declaration of A4 @ 440 Hz becomes C4 @ 261.6255653 Hz.
2. The frequency at C5 is the C4 frequency times the interval size.
3. Distribute 65536 steps logarithmically between C4 and C5; this builds the frequency-offset table.
4. Apply the frequency-offset table against the base note at C4 — or the notation's own base-note field when non-zero — to construct the notation's notes.
5. Continue outside the root interval to build a complete note-to-frequency table.

A notation definition **MAY** also be stored standalone, for a notation editor to exchange:

```
Byte[8]  Magic — \x1E T a u d n o t
U8       Version — ASCII 'a' (every definition version 'a') or 'b' (any may be version 'b')
Bytes    Notation definitions, as above
```

If your samples are already pre-tuned for your system, leave the project's tuning at the defaults; you still **MUST** specify the interval size if you are not working in octaves.

### 9.8 Reading Project Data on a device that ignores it

Nothing in Project Data is required to play a song correctly, with ten exceptions that a conforming *player* **MUST** honour:

- `xHDR`, because it changes the cue stride.
- `Ixmp`, because it changes which samples an instrument plays.
- `sMst`, because it is the chain the song is delivered through ([§9.12](#9-12-smst-song-mastering)).
- `IMix`, because it is the chains the instruments are mixed through ([§9.15](#9-15-imix-instrument-mixing-chains)).
- `ILyr`, because it is which syllable a lyric instrument's note sings ([§9.17](#9-17-ilyr-lyric-instruments)).
- `IPit`, because it is the rest of an instrument's pitches ([§9.18](#9-18-ipit-pitch-extensions)): a reader without it plays an extended field at its sixteen bits — at most fifteen steps out where only the fraction is extended, and **sixteen octaves or more away** where the octave is — and a layer or an operator answers up to three volumes too many at either end of its range.
- `IRel`, because it is the sounds a note makes as it is let go ([§9.22](#9-22-irel-release-triggers)).
- `ILup`, because it is the loops a sample plays ([§9.23](#9-23-ilup-sample-loops)): a reader without it plays the one loop the sixteen-bit fields keep, and a sample longer than 65535 frames cut short.
- `IMod`, because it is which of an instrument's sounds play under the lane's controllers, and what those controllers move ([§9.25](#9-25-imod-lane-controllers)).
- `PEfc`, because it is what the commands `a`…`z` play ([§9.26](#9-26-pefc-articulations)).

Everything else is naming, display and editor state — including `INtn` ([§9.20](#9-20-intn-instrument-notations)) and `sLan` ([§9.19](#9-19-slan-lane-settings)), which only change how notes are shown and typed, `sEdt` ([§9.21](#9-21-sedt-song-editor-state)), the editor's marker, transport reading and per-cue row highlights, `PKey` ([§9.13](#9-13-pkey-project-keymap)), which decides which key on a typing keyboard sounds which degree and so cannot reach playback at all, and `PMtf` ([§9.14](#9-14-pmtf-motif-source)), the program a project was built from.

### 9.9 `SRgn` — sample-pool regions

A **region** is a span of the sample pool that carries a name and a rate and that **no instrument claims**.

It exists because `sample length` (bytes 4–5 of an instrument record, and the same field in an Ixmp patch) is a `U16`: no instrument and no patch can address more than 65535 bytes, so the deduplicated census of spans that `SNam` is ordered by ([§9.4](#9-4-snam-sample-name-table)) has no way to describe a recording longer than that. The pool is 8 to 256 MiB ([§3](#3-sample-and-instrument-image)). This section is how a producer says *these bytes are one long recording, and the instruments are windows cut out of it*.

The payload is a repetition of entries:

| Type | Field |
|---|---|
| `U32` | Pool pointer of channel 0 |
| `U32` | Length in bytes, **per channel** |
| `U16` | Sampling rate at C4 |
| `U8` | Channel count, 1…8 |
| `U8` | **RESERVED** (0) |
| `Byte[*]` | Name, NUL-terminated, UTF-8 |

Channel *k* begins at `pointer + k × length`, so a region is one contiguous block of `length × channels` bytes.

Entries **SHOULD** be written in ascending pointer order. An entry whose length is zero, whose channel count is outside 1…8, or whose block runs past the end of the pool is **INVALID**; a reader **MUST** drop such an entry rather than repair it, because a region that lies about its extent reserves the wrong bytes.

Regions **MAY** overlap the spans instruments claim, and normally do — that overlap is the point. Two regions **MUST NOT** overlap each other.

Nothing about playback depends on this section ([§9.8](#9-8-reading-project-data-on-a-device-that-ignores-it)): a player that skips it hears the same song. An EDITOR that honours it **MUST**:

- keep a region's bytes out of whatever it allocates new samples from, since nothing claims them; and
- keep them out of whatever it sweeps when freeing unreferenced pool bytes, for the same reason.

An editor that ignores the section while still writing the pool will overwrite the recording.

### 9.10 `Ixmp` — instrument extra samples

This section overlays additional samples on instruments: a keyboard map, velocity layers, per-sample envelopes, per-sample tuning, and stereo pairs. It exists to carry IT and XM instrument semantics, and partial SoundFont 2 compatibility, without widening the 256-byte base record.

The payload is a repetition of per-instrument entries:

| Type | Field |
|---|---|
| `U8` | Instrument ID, low 8 bits |
| `U16` | Number of patch records that follow |
| `U8` | bits 0…1 = instrument ID bits 8…9; bits 2…3 = the entry's **mode**; bits 4…7 **RESERVED** (0) |

The two ID fields together give a 10-bit instrument ID, 0…1023 (256…1023 is the auxiliary bin). The high-ID byte was formerly the top byte of a `U24` patch count, which was always 0 for realistic counts — so a pre-2026-06-30 reader still parses legacy entries unchanged.

The **mode** says what a trigger does when several of the instrument's patches contain it ([§9.11](#round-robin-and-random)):

| Mode | Name | A trigger that several patches contain sounds… |
|---|---|---|
| 0 | **First match** | the first of them in the list — the only behaviour before modes existed, and every file written before them is mode 0 |
| 1 | **Round robin** | each of them in turn, in list order |
| 2 | **Random** | one of them at random, never the one it sounded last |
| 3 | — | **RESERVED**; a reader **MUST** play it as mode 0 |

Two rules bound the whole section:

- Patches of one instrument **MAY** overlap. Patches that overlap are **alternatives** — one of them sounds per trigger, chosen by the mode — and never layers: samples that are to sound **together** **MUST** use a Metainstrument ([§7.5](#7-5-metainstrument-type-0-layered-instruments)). In mode 0 a patch that earlier patches cover entirely can never sound.
- Two `Ixmp` entries naming the same instrument are **INVALID**.

### 9.11 Ixmp patch records

Patch records are **variable length**. Each begins with a version byte that is really a set of feature flags, followed by 30 common bytes, followed by whichever optional blocks the flags select.

```
0b xFs Pfpvi
```

| Bit | Flag | Selects |
|---|---|---|
| `i` (0) | — | Always set — version 1 |
| `v` (1) | volume envelopes | a `v` block |
| `p` (2) | pan envelopes | a `p` block |
| `f` (3) | filter envelopes | an `f` block |
| `P` (4) | pitch envelopes | a `P` block |
| `s` (5) | stereo / surround data | an `s` block |
| `F` (6) | **fallback** | no block: the patch is a fallback ([below](#fallback-patches)) |
| `x` (7) | extra base info | an `x` block |

**Common fields** (offsets relative to the record start):

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Version / feature flags |
| 1 | `U16` | Pitch range start — a note word |
| 3 | `U16` | Pitch range end, inclusive |
| 5 | `U8` | Volume range start: 0…63, in steps of four volumes, or 0…255 with byte 23's `W` ([below](#the-volume-range)) |
| 6 | `U8` | Volume range end, inclusive, the same way |
| 7 | `U32` | Sample pointer |
| 11 | `U16` | Sample length |
| 13 | `U16` | Play start |
| 15 | `U16` | Loop start |
| 17 | `U16` | Loop end |
| 19 | `U16` | Sampling rate at C4 — same encoding as base record bytes 6…7 |
| 21 | `S16` | Sample detune, in note-word units (XM finetune; an IT key-map note that is not the key's own) |
| 23 | `U8` | `0b W000 0spp`: loop mode and sustain bit, identical to base record byte 14's bits 0…2; `W` (7) the **volume range flag** ([below](#the-volume-range)); bits 3…6 **RESERVED** (0) |
| 24 | `U8` | Default pan, 0…255; **`$FF` = no override** |
| 25 | `U8` | Default note volume, 0…255; **0 = no override** |
| 26 | `U8` | Auto-vibrato speed |
| 27 | `U8` | Auto-vibrato sweep |
| 28 | `U8` | Auto-vibrato depth |
| 29 | `U8` | Auto-vibrato rate |
| 30 | `U8` | Auto-vibrato waveform, bits 0…2, and bit 3 **half a cycle on** (byte 186's `www` and `H`); bits 4…7 **RESERVED** (0); **`$FF` = no override** |

The first four fields define a rectangle over pitch × volume space. A trigger's **alternatives** are the patches whose rectangles contain it, other than fallback patches, in list order. **The trigger sounds one of its alternatives**: in mode 0 the first, in modes 1 and 2 the one whose turn it is ([below](#round-robin-and-random)). With no alternative it sounds the first fallback patch that contains it, and with none of those either, the base record's sample fields unchanged.

#### The volume range

**A volume range is on the note volume, 0…255**, in a song of either cell. With `W` clear, the two bytes are in **steps of four**: `S`…`E` holds the volumes 4`S`…4`E` + 3, and both are at most 63. With `W` set they are whole volumes, both inside, so that one zone may end at 182 and the next begin at 183. A reader from before the flag compares them with a note's six-bit volume and picks other zones, so a writer **SHOULD** set it only for a range that steps of four cannot say, and **SHOULD NOT** set it for the others: a low bound that is a multiple of four beside a high bound one short of one.

#### Round robin and random

A sampler plays a drum hit, a plucked string or a bowed note from several recordings of the same sound so that repeated notes do not repeat one recording exactly. Modes 1 and 2 are that: the recordings are overlapping patches, and each trigger takes a **turn** among the alternatives that contain it.

- **The turn is kept by the first alternative.** A set of alternatives is known by its first patch in list order, which keeps the set's turn; two keys with their own recordings therefore rotate independently, however their notes interleave. A trigger whose alternatives differ only in what follows the first — patches that overlap partly — shares that first patch's turn.
- **Round robin** sounds alternative *k* = turn mod *n*, of the trigger's *n*, then makes the turn *k* + 1 mod *n*.
- **Random** sounds alternative *k* = turn mod *n*, then draws the next turn at random among the other *n* − 1 alternatives, so that no alternative sounds twice in a row while a set has two or more. The engine's own seeded random source draws it ([Engine Spec §5.4](TAUD_ENGINE_SPEC.md#5-4-patch-resolution)), so a render is reproducible.
- **Only a trigger takes a turn.** An instrument byte that re-binds a sounding note, a duplicate check, or any other lookup reads the patch without moving the turn.
- **Every playback starts the turns again**: in round robin from each set's first alternative, in random from a fresh draw.

A player that knows nothing of modes plays every file as mode 0. A mode-0 file never has overlapping patches that sound differently from before, and a mode-1 or mode-2 file played as mode 0 sounds its first alternatives only.

#### Fallback patches

A patch whose version byte has bit 6 set is a **fallback**: it sounds only where no ordinary patch contains the trigger, and it is never an alternative. Its use is the **stereo base**: the base record cannot carry a second channel, so an instrument whose own sample is stereo carries a full-range patch over that sample with its `s` block, standing in for the base record. As a fallback it keeps that meaning wherever it sits in the list and whatever the mode, where an ordinary patch covering the whole keyboard would win every trigger in mode 0 and take turns with every zone in modes 1 and 2. A fallback that ordinary patches cover entirely can never sound.

**A pitch range runs through the whole of its last unit.** A trigger's pitch may lie between two note words — a cell's note carries four more bits ([§5.1](#note-words)) — so the inclusive end `E` of a range means every pitch below `E + 1`: a trigger at pitch `p` is inside `S`…`E` when `S ≤ p < E + 1`. Two zones written `…$4FFF` and `$5000…` therefore meet, with no pitch between them that belongs to neither. The same holds for a layer's and an operator's range ([§7.4](#7-4-metainstrument-records)), and a range whose bounds are extended ([§9.18](#9-18-ipit-pitch-extensions)) is tested the same way one step finer. The "no override" sentinels let a writer that has no per-sample data for one axis defer to the base record.

The IT and XM formats do not define a velocity axis; their compilers leave the volume range open. SoundFont does, but its velocity is not an amplitude, and the volume range is: it is a range of **note volume**, which the engine plays as linear amplitude. A SoundFont converter therefore carries a zone's velocity range through the SoundFont's own velocity curve, onto the note volumes that sound at those velocities' loudness ([Conversion Notes §7.4](TAUD_CONVERSION_NOTES.md#7-4-soundfont-presets-to-taud-instruments)). Rounding velocity linearly onto the volumes instead makes a volume choose the layer the SoundFont plays at a different loudness.

**The sentinels are the only gate.** A `default pan` other than `$FF` is applied at every trigger the patch wins, whether or not the base record's pan envelope carries its `p` bit; likewise a non-zero `default note volume` and an auto-vibrato waveform other than `$FF`. A patch may bring its own pan envelope, whose LOOP word replaces the base record's, so a producer **MUST NOT** rely on `p` to enable or suppress a patch's pan — set `$FF` to defer instead.

**One sentinel governs the whole auto-vibrato block.** Bytes 26…30 have a single "no override" flag between them, so byte 30 = `$FF` *with bytes 26…29 all zero* means "inherit the base record's auto-vibrato", and a decoder **MUST** read all five fields from the base record in that case. It does **not** mean "no vibrato": a patch that reads as four zeroes would silence the instrument's own vibrato on every note its keyboard map covers, which is every note. A patch whose byte 30 is `$FF` but which carries any non-zero number among bytes 26…29 is stating its own vibrato and inherits only the waveform. A patch that names a waveform overrides all five fields, zeroes included — which is how a zone says "no vibrato here". A producer with no per-zone vibrato data **SHOULD** therefore write the sentinel and four zeroes.

**A zone pan is a `note_pan` offset** (TAUD_NOTE_EFFECTS.md §3a), as the base record's default pan is. This is what makes a per-zone pan usable as an ARRANGEMENT: an instrument that pans by pitch — the ordinary shape of an SF2 import — keeps its spread when the pattern places the lane somewhere, because `S $80xx` rotates the whole keyboard instead of collapsing it onto one spot. A producer wanting one note somewhere else writes the panning column on that row, which replaces the zone's seed for that note only.

**Block order on the wire is always `x`, `v`, `p`, `f`, `P`, `s`**, regardless of bit numbering. A decoder walks them in that order and skips any whose flag is clear. A version byte with only bit 0 set yields the legacy 31-byte record — byte-identical to pre-2026-06-13 patches.

| Block | Size | Contents |
|---|---|---|
| `x` | 15 bytes | Extra base info (below) |
| `v` | 54 bytes | LOOP word, SUSTAIN word, 25 volume envelope nodes |
| `p` | 54 bytes | LOOP word, SUSTAIN word, 25 pan envelope nodes |
| `f` | 54 bytes | LOOP word, SUSTAIN word, 25 filter envelope nodes |
| `P` | 54 bytes | LOOP word, SUSTAIN word, 25 pitch envelope nodes |
| `s` | 4 + 4 × *extra channels* | Multi-channel sample data (below) |

> Historic documentation gave the `x` block as 12 bytes. That was a transcription error: the block has always been 15 bytes, as its own field list shows. Implementations follow the field list.

The `s` block is **last** because it is the only block whose size is not fixed by the version byte — it carries one pointer per extra channel, so its length must be read from its own count byte. Putting it last keeps every other block at the offset a pre-stereo decoder expects, and a decoder that does not implement multi-channel playback need only step over `4 + 4 × cccc` bytes to stay in sync.

**The `x` block:**

| Offset | Type | Field |
|---|---|---|
| +0 | `U32` | Extra feature flags 1…32. Bit 0: 0 = the cutoff and resonance fields use ImpulseTracker units, 1 = SoundFont units |
| +4 | `U32` | Extra feature flags 33…64 — **RESERVED**, all clear |
| +8 | `U16` | Volume fadeout — same encoding as base record bytes 172…173 |
| +10 | `U16` | Default cutoff |
| +12 | `U16` | Default resonance |
| +14 | `U8` | Initial attenuation as a decibel octet; 0 = unity. Overrides the base record's byte 251 for this patch, applied as a velocity-independent gain and **not** folded into the envelope |

**Pitch versus filter envelopes.** The `f` and `P` blocks map onto the base record's two pitch/filter slots: `f` onto slot 1 (bytes 19/121/193, with `m` = filter), `P` onto slot 2 (bytes 197/201/199, with `m` = pitch). A patch **MAY** carry either, both or neither; each independently overrides the base record's corresponding role while the other role falls through. This is how SoundFont's single modulation envelope — which drives both pitch and filter cutoff at once — is represented, while IT and XM instruments use one slot and leave the other absent.

**The `s` block — multi-channel samples:**

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | `0b cccc mmmm`: `cccc` = channel count **minus one** (1 = stereo, 3 = quadraphonic); `mmmm` = channel mode |
| +1 | `U24` | Extra flags affecting the panning rule — **RESERVED** |
| +4 | `U32 × cccc` | Pool pointer for channels 2, 3, … |

Channel mode 0 is **discrete** (XY stereo, 4-track quadraphonic — each channel is its own feed); mode 1 is **matrix** (mid/side stereo, first-order ambisonic B-format — decoded before panning); 2 and above are **RESERVED**.

Every channel is a separate pool span, and the record's length, play start, loop points, sampling rate and detune describe **all** of them — so the channels are frame-aligned by construction and one voice plays the whole set with one pitch, one envelope and one loop.

A base instrument record cannot express a stereo sample, so **any stereo instrument necessarily carries an Ixmp patch**, even one whose rectangle covers the whole keyboard.

Stereo (`cccc` = 1) is the only case implemented today. In discrete mode with ordinary stereo output, each channel is fed through the engine's equal-energy pan law on its own side, which means a stereo sample whose channels are identical renders bit-for-bit like the mono sample it was made from, and the pan column behaves as a mixer balance. In matrix mode the pair is mid/side and decodes to `L = M + S`, `R = M − S` first. Surround and spatial output define their own placement rules; see the Engine Specification.

Readers other than the reference web engine currently *skip* the `s` block rather than play it; a stereo sample then sounds as its first channel.

### 9.12 `sMst` — song mastering

The delivery chain a song is mastered through: the last thing that touches the mix before it narrows to 8 bits. Its behaviour is specified in full in the **Engine Specification** §12.1, and §12.3 there says what the same parameters mean where a delivery has more than two channels; this section is only the byte layout.

Song-scoped, like `sMet`: a `.taud` may hold several songs and each is its own delivery, so each carries its own chain. This is the third of the three Project-Data sections a conforming *player* **MUST** honour ([§9.8](#9-8-reading-project-data-on-a-device-that-ignores-it)) — a song mastered to sit at −14 LUFS under a −1 dBTP ceiling does not sound like the same song without it.

The payload is a repetition of per-song entries:

| Type | Field |
|---|---|
| `U8` | Song index |
| `U32` | Size of the remainder of this entry |
| `Byte[*]` | Parameter block |

A reader **MUST** skip an entry whose size it cannot account for, and **MUST** ignore an entry naming a song the file does not have. An entry whose parameter block declares a record version this reader does not know **MUST** be dropped rather than partially interpreted: a chain read half-right is worse than no chain, and the neutral chain is a defined thing to fall back to.

A song whose chain is the untouched default **SHOULD** contribute no entry, and a file in which no song declares a chain **SHOULD** carry no `sMst` section at all: an absent section and a section full of defaults mean the same thing, and the shorter one is what a project that has never opened the Mastering tab should carry.

#### The version-1 parameter block

160 bytes. Every parameter is an IEEE **binary32**, little-endian, and a reader **MUST** clamp each to the range named below rather than reject the file — a chain that sounds wrong is recoverable, a file that will not open is not.

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Record version — 1 |
| 1 | `U8` | Chain flags: bit 0 = chain enabled |
| 2 | `U16` | **RESERVED** |
| 4 | `F32` | Input trim, dB — −24…+24 |
| 8 | `U8` | High-pass flags: bit 0 = enabled, bit 1 = 24 dB/oct (clear = 12) |
| 9 | `Byte[3]` | **RESERVED** |
| 12 | `F32` | High-pass corner, Hz — 10…500 |
| 16 | `U8` | Equaliser flags: bit 0 = enabled |
| 17 | `U8` | Equaliser **oversampling**, 0…3: it runs at 2^*n* times the sample rate (0, its own). A reader that does not know the field runs it at its own, and differs in the top octave alone |
| 18 | `Byte[2]` | **RESERVED** |
| 20 | `Band × 4` | Four 16-byte band records, below |
| 84 | `U8` | Compressor flags: bit 0 = enabled, bit 1 = RMS detector (clear = peak), bit 2 = **feedback** (the detector reads the output; clear = feed-forward). A reader that does not know bit 2 settles on the same curve, later |
| 85 | `Byte[3]` | **RESERVED** |
| 88 | `F32` | Threshold, dBFS — −60…0 |
| 92 | `F32` | Ratio — 1…20 |
| 96 | `F32` | Attack, ms — 0.1…300 |
| 100 | `F32` | Release, ms — 5…3000 |
| 104 | `F32` | Knee width, dB — 0…24 |
| 108 | `F32` | Make-up gain, dB — −12…+24 |
| 112 | `U8` | Stereo-width flags: bit 0 = enabled |
| 113 | `Byte[3]` | **RESERVED** |
| 116 | `F32` | Width — 0…2, where 1 is the identity; on an ambisonic delivery it is **surround width** (Engine Specification §12.3) |
| 120 | `U8` | Limiter flags: bit 0 = enabled, bit 1 = true-peak ceiling |
| 121 | `Byte[3]` | **RESERVED** |
| 124 | `F32` | Ceiling, dBTP — −24…0 |
| 128 | `F32` | Release, ms — 1…1000 |
| 132 | `F32` | Output gain, dB — −24…+24 |
| 136 | `Byte[24]` | **RESERVED** |

Each band record is:

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | Band flags: bit 0 = enabled |
| +1 | `U8` | Shape — 0 low shelf, 1 bell, 2 high shelf |
| +2 | `U16` | **RESERVED** |
| +4 | `F32` | Frequency, Hz — 20…20000 |
| +8 | `F32` | Gain, dB — −18…+18 |
| +12 | `F32` | Q — 0.1…12 |

Only band 1 may declare a low shelf and only band 4 a high shelf; a shelf shape on band 2 or 3 **MUST** be read as a bell. Storing the parameters as binary32 is what lets an editor hold exactly what the file will hold, so a save-and-reload cannot drift the chain a fraction of a decibel at a time.

### 9.13 `PKey` — project keymap

The keyboard layout the project is written for: one `.taudkey` document, UTF-8, exactly as a Microtone export writes it. A terminating `NUL` is **OPTIONAL** and a reader **MUST** stop at the first one when it is present, the same rule the project strings follow ([§9.2](#9-2-pnam-pcom-pcpr-pmsg-project-strings)). Line breaks are `LF` (`$0A`).

Project-scoped: a `.taud` may hold several songs, but the layout is a property of the piece's *notation* rather than of any one arrangement, and it stays with the project when a bank is split out into a `.tsii`.

A keymap decides which physical key of a typing keyboard sounds which degree of the tuning. It changes nothing about playback — no player reads it, and a device that ignores Project Data plays the song identically — but a piece written in a nine-note unequal temperament on a split four-row board cannot be *edited* on whatever layout its reader happens to have, so this is how the piece carries its own.

A file **SHOULD** hold at most one `PKey`. An editor that cannot parse the payload — a `.taudkey` version newer than it reads, or one that is malformed — **MUST** fall back to the user's own layout, and **MUST** leave the section's bytes untouched when saving, so a layout written by a later version survives a round trip through an older editor.

The `.taudkey` text format itself is not part of this specification: it is an editor file, versioned on its own header line, and it is carried here as an opaque payload.

### 9.14 `PMtf` — Motif source

The program the project was built from: one Taud Motif Language source (`.tml`), UTF-8, exactly as it was built. A terminating `NUL` is **OPTIONAL** and a reader **MUST** stop at the first one when it is present, as for the project strings ([§9.2](#9-2-pnam-pcom-pcpr-pmsg-project-strings)).

A Motif build writes it so that the project carries its own recipe: an editor can show the program, and building it again makes the project again. It changes nothing about playback, and the patterns, instruments and texts of the project are what a reader plays and shows — never the program. The section says what the project was built FROM, not what it is now: an editor **MUST NOT** rewrite it when the project is edited by hand, and **SHOULD** replace it only by building the project anew.

A file **SHOULD** hold at most one `PMtf`. An editor that does not build Motif programs **MUST** keep the section's bytes untouched when saving. The language is not part of this specification; it is defined in the Taud Motif Language reference (TAUD_MOTIF_LANGUAGE.md), which also says how a build turns a program into the rest of this file.

### 9.15 `IMix` — instrument mixing chains

The **mixing chains** — *effect racks* in Microtone's own windows — an instrument's voices pass through before they join the master: a harmonic filter, equalisers, dynamics, an expander or gate, a transient shaper, a saturator, a unison, a tape delay, a reverb, a limiter and a mix tool, in a fixed order. Their behaviour is specified in full in the **Engine Specification** §12.4; this section is the byte layout.

Instrument-scoped (the `I` prefix), so a `.tsii` bank carries the chains of its instruments. An instrument names its chain in **byte 255** of its record ([§7.1](#7-1-byte-map)); 0 there means it has none. Two or more instruments **MAY** name the same block: they then share its **settings**, and the block's **mode** says whether they share its **bus**. In **separate** mode each runs its **own** instance of the chain; in **bus** mode their voices sum into **one** bus and the chain runs once over the sum (Engine Specification §12.4). Like `sMst`, this section is one a conforming *player* **MUST** honour ([§9.8](#9-8-reading-project-data-on-a-device-that-ignores-it)). The blocks' names, which a player never needs, are `IMcn`'s ([§9.16](#9-16-imcn-mixing-chain-names)).

The payload is a concatenation of blocks, at most 255 of them:

| Type | Field |
|---|---|
| `U8` | IMix id, 1…255 — what byte 255 names |
| `U8` | **RESERVED** |
| `U8` | Status flags `0b nnnn 00be` — `e` the chain is enabled, `b` **bus** mode (clear: separate mode), `nnnn` the pipeline order (below) |
| `U8` | Equipment count *n* |
| `FourCC × n` | The equipment the block holds — a table of contents; its order does not matter, the pipeline is fixed |
| *n* × record | Each: `FourCC` equipment identifier, `U32` payload size (the common bytes included), then the payload |

Every payload begins with four **common bytes**:

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | `0b bf00 vvvv` — `b` the equipment is **bypassed**, `f` its panel is **folded** in an editor (below), `vvvv` the payload version: 0, but for the unison and the reverb, which have a version 1 too (below) |
| +1 | `U8` | **Dry amount**, 0…255: 0 is all wet, 255 all dry. **MUST** be 0 for equipment that has no wet/dry (below) |
| +2 | `U16` | **RESERVED** |

`f` is the editor's, not the player's: it says the piece's panel was folded shut to its titlebar when the file was saved, so an editor reopens the chain as it was left — the same for every instrument on the block. Playback **MUST** ignore it. An editor **SHOULD** keep it out of its undo history (folding is not an edit to the sound), and a block that only differs in it is the same chain.

#### The pipeline

| `nnnn` | Order |
|---|---|
| 0 | `itrm` → `expd` → `equ1` → `deq1` → `tsh1` → `comp` → `equ2` → `deq2` → `unis` → `satu` → `dlay` → `verb` → `limi` → `mxtl` |
| 1 | `itrm` → `expd` → `equ1` → `deq1` → `tsh1` → `comp` → `equ2` → `deq2` → `unis` → `satu` → `verb` → `dlay` → `limi` → `mxtl` |

Every other value is **RESERVED**. So is the identifier `tsh2`, for a second transient shaper between `comp` and `equ2`: until it is defined, a reader treats it as unknown equipment (below). One piece stands outside the pipeline: the **harmonic filter** `harm` acts on each **voice**, by that voice's own root, before the voice joins the bus — ahead of `itrm` in either order (Engine Specification §12.4). A block holds only the equipment that has been **touched** — inserted into the chain at some point; equipment it does not hold is not in the chain. **Equipment does not retire once touched**: a writer **MUST** keep a piece in its block for as long as the block exists, bypassed rather than removed, and an equipment identifier, once defined, is never withdrawn or given another meaning. Blocks, on the other hand, **are** retired: a block no instrument names **SHOULD** be dropped, and an editor **MUST** do so only when it saves — never as a side effect of an edit, so an instrument taken off a chain and put back finds it as it was.

#### The equipment

All floats are IEEE **binary32**, little-endian; every quantity that **accumulates** — an LFO's rate, a delay time — is a `U32` in **16.16 fixed point**. A reader **MUST** clamp a value outside its range rather than reject the block. Offsets are within the payload, so +0…+3 are the common bytes. "Wet/dry" says whether the dry amount means anything.

**`harm` — harmonic filter** (22 + 4 × *k* + *L* bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Harmonic count *k*, 0…128 |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32` | Width — 0.1…10: the bandwidth of every harmonic's filter, 1 being a twentieth of the root — and so how far each reaches to find its partial in a recording that is out of tune |
| +12 | `F32` | Stretch *B* — 0…0.05: partial *n* sits at *n* × √(1 + *B* *n*²) × the root, as a stiff string's do; 0 is the exact multiples |
| +16 | `F32` | Root offset, cents — −2400…+2400: where the root sits against the note the voice plays |
| +20 | `F32 × k` | The gain of harmonics 1…*k*, dB — −∞, or −96…+24 (a value under −96 is clamped to −96; −∞ is the harmonic removed). 0 leaves a harmonic alone, and so does every harmonic past *k* |
| +20 + 4*k* | `U16` | *L*, the length of the recipe |
| +22 + 4*k* | `Byte[L]` | The **recipe**, UTF-8: the editor's, not the player's (below) |

The recipe is how an editor wrote the gains, so that it can show them again as they were written — an editor's own text, which this format does not define and a player **MUST** ignore. An editor that does not understand a recipe **MUST** write it back unchanged unless it rewrites the gains, and **SHOULD** empty it when it does. Microtone's is three lines: two expressions of the **Taud Motif Language** in `n`, the harmonic's number — which harmonics are filtered (true or false), and by how many decibels — and the highest harmonic they are evaluated for. Gains drawn by hand have none.

**`itrm` — input trim** (8 bytes; no wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `F32` | Gain, dB — −24…+24 |

**`expd` — downward expander, a gate below its floor** (48 bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Flags: bit 0 **key filter** (the detector hears the sound through the two cuts below) |
| +5 | `U8` | Detector — 0 peak, 1 RMS |
| +6 | `U16` | **RESERVED** |
| +8 | `F32` | Threshold, dBFS — −80…0: at or above it the sound passes |
| +12 | `F32` | Floor, dBFS — −∞, or −80…threshold: below it the sound is shut to the range. −∞ is a pure expander; the threshold itself, a pure gate |
| +16 | `F32` | Ratio — 1…20: between the floor and the threshold, each dB under the threshold becomes *ratio* dB |
| +20 | `F32` | Range, dB — 0…80: the most it turns the sound down |
| +24 | `F32` | Attack, ms — 0.1…300 (opening) |
| +28 | `F32` | Hold, ms — 0…2000 |
| +32 | `F32` | Release, ms — 5…3000 (closing) |
| +36 | `F32` | Hysteresis, dB — 0…12: once shut, the level must climb this far above the floor to reopen |
| +40 | `F32` | Key low cut, Hz — 20…2000 |
| +44 | `F32` | Key high cut, Hz — 500…20000 |

**`equ1`, `equ2` — equalisers** (8 + 16 × *k* bytes; no wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Band count *k*, 0…8 |
| +5 | `U8` | **Oversampling**, 0…3: the equaliser runs at 2^*n* times the sample rate |
| +6 | `Byte[2]` | **RESERVED** |
| +8 | `Band × k` | 16 bytes each: `U8` flags (bit 0 = enabled), `U8` shape, `U8` slope, `U8` **RESERVED**, `F32` frequency (Hz, 20…20000), `F32` gain (dB, −24…+24), `F32` Q (0.1…18) |

Shapes: 0 high-pass (low cut), 1 low shelf, 2 bell, 3 high shelf, 4 low-pass (high cut), 5 notch. The slope is the cut shapes' alone — *s* gives (*s* + 1) × 12 dB per octave, *s* = 0…3 — and **MUST** be 0 on every other shape.

**`comp` — compressor, one to six bands** (8 + 4 × (*k* − 1) + 28 × *k* bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Band count *k*, 1…6 — one band is an ordinary compressor |
| +5 | `U8` | Detector — 0 peak, 1 RMS |
| +6 | `U8` | Flags: bit 0 **feedback** (every band's detector reads that band's output; clear, feed-forward, its input) |
| +7 | `U8` | **RESERVED** |
| +8 | `F32 × (k − 1)` | Crossover frequencies, Hz, 20…20000, **strictly ascending** |
| … | `Band × k` | 28 bytes each: `U8` flags (bit 0 = enabled), `Byte[3]` **RESERVED**, `F32` threshold (dBFS, −60…0), `F32` ratio (1…20), `F32` attack (ms, 0.1…300), `F32` release (ms, 5…3000), `F32` knee (dB, 0…24), `F32` make-up (dB, −12…+24) |

**`tsh1` — transient shaper, one to six bands** (8 + 4 × (*k* − 1) + 24 × *k* bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Band count *k*, 1…6 — one band is the whole signal |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32 × (k − 1)` | Crossover frequencies, Hz, 20…20000, **strictly ascending** |
| … | `Band × k` | 24 bytes each: `U8` flags (bit 0 = enabled), `Byte[3]` **RESERVED**, `F32` attack (dB, −24…+24: the gain at a note's start), `F32` sustain (dB, −24…+24: the gain on its decay), `F32` attack time (ms, 1…300), `F32` sustain time (ms, 10…3000), `F32` output (dB, −24…+24) |

**`deq1`, `deq2` — dynamic equalisers** (296 bytes; no wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | **Oversampling**, 0…3, as the equalisers' |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `Band × 6` | 48 bytes each, below |

Band 0 is a low shelf, band 1 a high shelf, bands 2…5 bells. Each band is a **sidechain**, which hears the level, and an **actor**, the filter that moves ([Engine Spec §12.4](TAUD_ENGINE_SPEC.md)). Each band: `U8` flags — bit 0 enabled, bit 1 **unlinked** (the sidechain listens to a range of its own), bit 2 **boost** (it rises above the threshold; clear, it cuts) — `Byte[3]` **RESERVED**, then `F32` × 11: actor frequency (Hz, 20…20000), actor Q (0.1…18), static gain (dB, −24…+24), sidechain frequency, sidechain Q, threshold (dBFS, −60…0), ratio (1…20), attack (ms, 0.1…300), release (ms, 5…3000), range (dB, 0…24), **actor gain** (dB, −24…+24: the actor applies the dynamic gain × 10^(actor gain ÷ 20); 0 = as computed). A band that is **not** unlinked **MUST** carry its actor frequency and Q in the sidechain fields.

**`satu` — saturator** (24 bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Curve — 0 tape (tanh), 1 soft clip, 2 hard clip, 3 tube (asymmetric), 4 wavefolder |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32` | Drive, dB — 0…36 |
| +12 | `F32` | Input trim, dB — −24…+24 |
| +16 | `F32` | Output trim, dB — −24…+24 |
| +20 | `F32` | Bias — −1…+1 |

**`unis` — unison** (44 bytes, or 68 at version 1; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Voices, 2…8 |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32` | Detune, cents — 0…100 |
| +12 | `F32` | Width — 0…1 |
| +16 | `F32` | Voice spacing — 0 uniform … 1 bell; meaningless below four voices |
| +20 | `LFO` | The detune's LFO, 12 bytes |
| +32 | `LFO` | The width's LFO, 12 bytes |
| +44 | `LFO` | Version 1: the LFO of the detune's **origin**, the pitch the copies sit either side of, 12 bytes |
| +56 | `LFO` | Version 1: the LFO of the width's origin, 12 bytes |

At version 0 both origins stand still in the middle. A writer **SHOULD** write version 0 while both origin LFOs are as an editor first makes them (a sine of 0.5 Hz at depth 0), so that a reader from before them plays the unison too.

An **LFO** record: `U8` waveform (0 sine, 1 triangle, 2 square, 3 saw up, 4 saw down, 5 random sample-and-hold, 6 smooth random — the same random values glided between), `U8` flags (bit 0 **trigger on note**: every note of the instrument restarts the cycle; bit 1 **sync**: the rate is a period in quarter ticks), `U16` **RESERVED**, `U32` rate — 16.16 **hertz** (0.01…40) when not synced, a 16.16 period in **quarter ticks** (1…4096; a tick is four) when synced — and `F32` depth, 0…1.

**`verb` — reverb** (24 bytes, or 24 + 8 × *k* at version 1; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Version 1: flags — bit 0 the **high damping** is in, bit 1 the **low damping** is |
| +5 | `U8` | Version 1: band count *k*, 1…4 |
| +6 | `U16` | **RESERVED** (at version 0, +4…+7) |
| +8 | `F32` | Size — 0…1 |
| +12 | `F32` | Decay (RT60), seconds — 0.1…30 |
| +16 | `F32` | High damping, Hz — 1000…20000 |
| +20 | `U32` | Pre-delay, 16.16 seconds — 0…0.5 |
| +24 | `F32` | Version 1: low damping, Hz — 20…2000 |
| +28 | `F32 × (k − 1)` | Version 1: crossover frequencies, Hz, 20…20000, **strictly ascending** |
| … | `F32 × k` | Version 1: what the decay is multiplied by in each band, low to high — 0.2…5. A single band has nothing to be multiplied against, and is read as 1 |

At version 0 the reverb is one band, its high damping in and its low damping out. A writer **SHOULD** write version 0 for a reverb that is that, so that a reader from before the bands plays it.

**`dlay` — tape delay** (32 bytes; wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Flags: bit 0 **sync** (the time is in quarter ticks), bit 1 **ping-pong**, bit 2 **right first** (with ping-pong: the first echo is on the right, R-L-R-L, instead of the left; ignored without it, and written clear). A reader that does not know bit 2 plays the left-first mirror image |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `U32` | Time — 16.16 seconds (0.001…4) when not synced, 16.16 quarter ticks (0.25…1024) when synced; never longer than 4 seconds at playback |
| +12 | `F32` | Feedback — 0…1.2 |
| +16 | `F32` | High cut in the feedback path, Hz — 500…20000 |
| +20 | `F32` | Low cut in the feedback path, Hz — 20…2000 |
| +24 | `F32` | Wow and flutter — 0…1 |
| +28 | `F32` | Drive of the feedback path's saturation, dB — 0…24 |

**`limi` — limiter** (20 bytes; no wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Flags: bit 0 = true-peak ceiling |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32` | Ceiling, dBTP — −24…0 |
| +12 | `F32` | Release, ms — 1…1000 |
| +16 | `F32` | Input gain, dB — −12…+24 |

**`mxtl` — mix tool** (16 bytes; no wet/dry)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Flags: bit 0 swap left and right, bit 1 invert left, bit 2 invert right, bit 3 **remove DC** |
| +5 | `Byte[3]` | **RESERVED** |
| +8 | `F32` | Gain, dB — −24…+24 |
| +12 | `F32` | Stereo width — 0…2, where 1 is the identity |

#### Reading a block

Any **contradictory** configuration makes a block **INVALID**: an id of 0; two blocks under one id; an undefined pipeline order; an equipment list that names a piece twice or disagrees with the records that follow it; a known payload of the wrong size for its version and counts; a dry amount on equipment that has no wet/dry; an undefined shape, slope, curve, detector (the compressor's or the expander's) or waveform; a slope on a shape that has none; an equaliser of more than 8 bands, a compressor or a transient shaper of 0 or more than 6, a unison of fewer than 2 voices or more than 8, a reverb of 0 bands or more than 4, a harmonic filter of more than 128 harmonics; crossovers that are not strictly ascending; a linked dynamic-EQ band whose sense fields differ from its act fields; an expander's floor above its threshold. A reader **MUST NOT** play an invalid block: the instruments that name it play as if they had none, and a reader **SHOULD** say so. A block that cannot even be delimited ends the walk.

Equipment a reader does not know — an unknown identifier, or a known one at a payload version above the one it understands — **MUST** be skipped by playback, **SHOULD** be reported once when the file is opened, and **MUST** be written back unchanged by an editor that saves the block. A block holding nothing but unknown or bypassed equipment changes nothing.

### 9.16 `IMcn` — mixing chain names

The names of the `IMix` blocks ([§9.15](#9-15-imix-instrument-mixing-chains)), separated by `$1E`, in block-id order: entry *n* names block *n*. Entry 0 stands for id 0, which is "no chain", and **SHOULD** be empty. UTF-8, like `pNam` ([§9.5](#9-5-pnam-pattern-name-table)), and trailing empty entries **MAY** be left out.

Instrument-scoped, so a `.tsii` bank carries the names with the chains. A name changes nothing about playback. An empty entry, or one past the end of the table, is a block with no name, which an editor **SHOULD** show by its number. A name goes with its block: an editor that retires a block ([§9.15](#9-15-imix-instrument-mixing-chains)) **SHOULD** blank its entry in the same save, and one that moves a block to another id (a bank import) **SHOULD** move its name too.

### 9.17 `ILyr` — lyric instruments

A **lyric instrument** is a formant instrument ([§7.6](#7-6-metainstrument-type-1-formant-instruments)) given **lyrics**: a list of syllables it sings one a note, in order. Its record holds what every syllable shares — the source, the pool range, the size tracking, the reference note, the vowel glide, the consonant timing, and everything an ordinary record holds; this section holds what differs from one syllable to the next. Which syllable a note sings is the engine's ([Engine Specification §5.5.3](TAUD_ENGINE_SPEC.md#lyric-instruments)). A reader that ignores the section plays the instrument as the formant instrument its record is, singing the record's own syllable on every note — which is why [§9.8](#9-8-reading-project-data-on-a-device-that-ignores-it) lists it among the sections a player **MUST** honour.

Instrument-scoped, so a `.tsii` bank carries an instrument's lyrics with it. The payload is a repetition of entries, one per lyric instrument:

| Type | Field |
|---|---|
| `U16` | Bits 0…9 the **instrument**, 1…1023; bits 10…15 **RESERVED** (0) |
| `U32` | `L`, the length in bytes of the rest of the entry |
| `U16` | `S`, the number of **syllables**, 1…65535 |
| `U8` | `R`, the number of **recipes**, 0…255 |
| `U8` | **RESERVED** (0) |
| 12 bytes × `R` | The recipes |
| 12 bytes × `S` | The syllables, in the order they are sung |
| `Byte[*]` | To the end of the `L` bytes: the editor's ([below](#the-editor-s-part)) |

An entry naming an instrument that is not a formant instrument is **IGNORED**, as is an entry with no syllable or one shorter than its counts say, and every entry after the first for one instrument. A reader **MUST** skip an entry by its `L`, so that a later version may add fields after the syllables.

#### The recipes

A recipe is the noise one consonant reads, wherever it is said in the lyrics: 12 bytes laid out as a consonant slot of the tract block ([§7.6](#7-6-metainstrument-type-1-formant-instruments)), its first byte the consonant id it is for — `U8` id, `U24` pool pointer, `U16` length, `U16` offset, `U16` rate, `S8` tilt, `U8` gain — meaning what they mean there: a sample, or with no sample the engine's noise generator through the recipe's tilt and gain. The first recipe for an id is the one read; a consonant with no recipe sounds the generator at unity, untilted. Only the consonants that read noise use one.

The recipes point into the pool like a record's slots, with the same 24-bit pointers, so they too lie in the first 16 MiB ([§7.6](#pool-references)): each is a span of the census ([§9.4](#9-4-snam-sample-name-table)), and an editor that moves, frees or copies pool bytes **MUST** follow them as it follows the record's own pointers.

#### The syllables

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | Vowel: **frontness**, as the tract block's +3 |
| +1 | `U8` | Vowel: **openness**, as +4 |
| +2 | `U8` | Vowel: **roundness**, as +5 |
| +3 | `U8` | Bit 0 **V**: the syllable has a vowel; bit 1 **N**: it is nasalised. Bits 2…7 **RESERVED** |
| +4 | `U8` | The glide, the articulations and R, as the tract block's +53 |
| +5 | `U8` | Onset 1: consonant id, 0 = none |
| +6 | `U8` | Onset 2 |
| +7 | `U8` | Coda |
| +8 | `U8` | Onset 1's **timing** |
| +9 | `U8` | Onset 2's timing |
| +10 | `U8` | The coda's timing |
| +11 | `U8` | The glide's timing |

A syllable is the record with these fields in its place: its vowel, its three consonants (each reading the recipe for its id), its glide, articulations and R — and with V clear no vowel, the reference word read as 0 ([the nucleus](#the-nucleus)); with V set, the record's reference note, or `$4000` where the record's is 0. N is the reference word's bit 15. A syllable with no vowel keeps its bytes +0…+2 as where the tongue rests, as a record does.

Each **timing** byte scales one consonant's times — or the glide's — on top of the record's consonant timing (tract block +10): the time is multiplied by 2^((record byte − 128) ÷ 64) × 2^((syllable byte − 128) ÷ 64). 128 is the record's own pace, so one consonant can be made longer wherever it is said, or one syllable's onset shorter, without touching the rest. A timing byte for a slot with no consonant, or a syllable with no glide, **SHOULD** be 128.

#### The editor's part

What follows the syllables is the lyrics as an editor keeps them, to edit them again. Players **MUST** ignore it; an editor that does not know it **MUST** keep it byte for byte when it keeps the entry.

| Type | Field |
|---|---|
| `U8` | Bit 0: the lyrics are written in X-SAMPA rather than IPA. Bit 1: a seed follows the syllable lengths. Bits 2…7 **RESERVED** |
| `U8` | The **convergence**, 0…100: how far, in percent, each syllable's onset is drawn towards the lyrics' median onset |
| `U8` | `O`, the number of consonant lengths that follow |
| 2 bytes × `O` | A consonant id and its timing byte: that consonant's own length, read as a syllable's timing byte is |
| `U16` | `P`, the number of syllable lengths that follow |
| 3 bytes × `P` | A `U16` syllable index (0 = the first) and a timing byte: that syllable's own length, which the convergence leaves alone |
| `U32` | Only with bit 1 set: the **seed** the lyrics' drawn parts are drawn from (below). Absent, the seed is 0 |
| `Byte[*]` | The lyrics as written, UTF-8, to the end of the entry |

Microtone writes the lyrics as syllables separated by spaces, full stops or hyphens, and derives the rest from them: each consonant at its own length, then every onset (its consonants and glide) moved towards the median of the onsets — of the syllables that have one and no length of their own — by the convergence, shortened or lengthened, and last each syllable with a length of its own scaled by it. A missing or short editor's part is lyrics no editor wrote, which play the same.

A syllable of the lyrics may leave parts of itself to be **drawn**: `*` is a whole syllable drawn, `(` before it a drawn onset, `)` after it a drawn coda, and with nothing between the brackets the vowel is drawn too (`(`, `)`, `(a`, `ka)`, `(a)`). Microtone draws them from the seed, keyed by the syllable's place and the part, out of tables of its own (the [User Manual](USER_MANUAL.md#jiva-gibberish-lyrics) lists them), and writes the syllables it drew; a player sings those syllables as it sings any. A writer sets bit 1 only for a seed other than 0, so lyrics with no seed keep the layout they always had.

### 9.18 `IPit` — pitch extensions

An instrument's pitch fields are sixteen bits — note words, and offsets in note-word units: `$1000` to the octave, over sixteen octaves. A pattern cell has more ([§5.1](#note-words)), and some instruments need more than either: a zone tuned finer than 0.29 cent, an operator ratio that is not a whole number of note-word units, a fixed-frequency operator below C0. This section gives a pitch field **one more byte** without moving anything in the record.

**The extension byte** is `oooo ffff`: four more bits of **fraction** below the field, and four more bits of **octave** above it, as a two's-complement nibble (−8…+7). The value of an extended field, in 65536-TET steps, is

```
value = field × 16 + ffff + oooo × 2^20
```

with `field` read exactly as it is read without the section — signed where it is a signed offset, unsigned where it is a note word. So:

- **A zero byte changes nothing**, and a writer **MUST NOT** write an entry whose bytes are all zero: a file that needs none of this has no `IPit` section, and is the file it always was.
- **A note word becomes a signed 8.16 number.** `oooo` = 0 is the sixteen octaves a note word has always named, C0…C15; −1 is the sixteen below them, and so on down to C−128 — **two's complement throughout**, so a larger number is always a higher pitch, and a pitch below C0 is still "an octave, and a fraction upward from it".
- **A signed offset** gains sixteenths of a unit and steps of sixteen octaves in the same way.
- **A range's high bound stores `ffff` complemented**: its value is `field × 16 + (15 − ffff) + oooo × 2^20`, the last 65536-TET pitch inside the range. With a zero byte that is the last sixteenth of the unit the field names — the rule of [§9.11](#9-11-ixmp-patch-records), which this is the finer form of: a trigger at pitch `p` (in 65536-TET units) is inside a range when `low ≤ p < high + 1`.

Instrument-scoped, so a `.tsii` bank carries its instruments' extensions with it. The payload is a repetition of entries, one per instrument that has any:

| Type | Field |
|---|---|
| `U8` | Instrument ID, low 8 bits |
| `U8` | bits 0…1 = instrument ID bits 8…9; bit 2 = a **base group** follows; bit 3 = a **table group**; bit 4 = a **patch group**; bit 5 = a **volume group**; bits 6…7 **RESERVED** (0) |
| `U16` | **Guard** (below) |
| `U8 × 3` | *Base group*, if present: the extension of the sample detune (record bytes 184…185), of the pitch-pan centre (178…179), and of **the kind's own pitch field** — a formant instrument's reference word ([§7.6](#7-6-metainstrument-type-1-formant-instruments); its bits 0…14 are the note, and a note of 0 stays "no vowel" whatever the byte), an OPL instrument's rhythm-partner pitch ([§7.8](#7-8-metainstrument-type-8-opl-instruments)); 0 for a kind with none |
| `U8`, `U8 × 3n` | *Table group*, if present: `n`, then per entry of a type-0 or type-4 record, in record order — the extension of its detune (a layer's detune, an operator's ratio, or the fixed pitch: [§7.4](#7-4-metainstrument-records)), of its pitch range low, and of its pitch range high |
| `U16`, `U8 × 3n` | *Patch group*, if present: `n`, then per Ixmp patch of the instrument, in list order ([§9.11](#9-11-ixmp-patch-records)) — the extension of its pitch range start, of its pitch range end, and of its sample detune |

| `U8`, `U8 × n` | *Volume group*, if present: `n`, then per entry of a type-0 or type-4 record, in record order — the rest of its volume range ([below](#the-volume-group)) |

The groups come in that order. A table group's `n`, and a volume group's, **MUST** be the number of entries a reader reads from the record — its count byte, at most 25, at most 16 in a rack — and a patch group's the number of patches the instrument's `Ixmp` entry holds. A base group belongs to a record that has the base byte map (an ordinary instrument and types 1, 8 and 9), a table group and a volume group to a type-0 or type-4 record; the other way round is **INVALID**.

**The guard** is what makes it safe for an editor that does not know this section to carry it along. It is a CRC-16 — polynomial `$1021`, initial value `$FFFF`, most significant bit first, no final XOR (CRC-16/CCITT-FALSE) — over the fields the entry extends, as their bytes stand in the file, in the order above: for a base group, record bytes 184…185, 178…179 and the kind's own field's two bytes (`$00 $00` for a kind with none); for a table group, bytes +2…+7 of each entry; for a patch group, bytes 1…2, 3…4 and 21…22 of each patch; for a volume group, bytes +8 and +9 of each entry with their bits 6…7 cleared. A reader **MUST** compute it from the instrument as it has it, and **MUST** ignore the whole entry — every group of it — when the guard differs, when a group's `n` is not the instrument's, or when a group is one the instrument's kind cannot have: the instrument then plays its sixteen-bit values. An edit that changes any of those fields without rewriting the entry therefore switches the entry off rather than leaving its bytes on fields they were not written for.

An entry with a reserved flag bit set has a size a reader cannot know: it **MUST** stop reading the section there, keeping the entries before it. Bit 5 was reserved before 2027, so a writer **SHOULD** put the entries with a volume group after all the others. Two entries naming one instrument are **INVALID**. A writer **SHOULD** omit a group whose bytes are all zero.

**What an extended pitch may be.** A range bound, the pitch-pan centre and a formant reference note are compared with a trigger's pitch or measured against it, and mean what they say at any value. A detune — and a fixed pitch — is added into the pitch a voice *sounds*, which may then lie outside the sixteen octaves a note value holds; how a player sounds such a pitch is the [Engine Specification's §5.5](TAUD_ENGINE_SPEC.md#5-5-metainstruments). The sentinel space of a pattern cell (`$0000`…`$001F`) has no meaning in an instrument field once it is extended: a fixed pitch whose value falls there is that pitch.

#### The volume group

An entry of a type-0 or type-4 record keeps its volume range in six bits a bound, steps of four volumes ([§7.4](#7-4-metainstrument-records)), and the record has no room for more. A byte of the volume group is `0b 0000 hhll`: the low bound is the volume 4 × `low` + `ll`, and the high bound 4 × `high` + 3 − `hh`, both inside the range — the high one's **complemented**, as a pitch range's fraction is, so that a zero byte leaves the range the record names. Bits 4…7 are **RESERVED** (0). Nothing of it concerns a patch, whose own record holds whole volumes ([§9.11](#the-volume-range)).

### 9.19 `sLan` — lane settings

Per-song, per-lane settings of the editor — how a lane is shown, never how it plays. A player **MUST** ignore it. Repetition of:

| Type | Field |
|---|---|
| `U8` | Song index |
| `U32` | Size of the remainder of this entry |
| `U16` | Lane count *n*, at most 256 |
| `U16` | Record size *s*, at least 1 |
| `Byte[n × s]` | One record per lane, lane 0 first |

A record:

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Flags: bit 0 = the second effect column is shown on this lane; bit 1 = the lane has a **notation of its own**, at offset 2; bits 2…7 **RESERVED** |
| 1 | `U8` | **RESERVED** |
| 2 | `U16` | The lane's notation index ([§9.6](#9-6-smet-song-metadata-table)), read only while flags bit 1 is set — index 0 is a notation (raw numbers), so the bit is what says there is one |
| 4 | `Byte[s − 4]` | **RESERVED** |

A lane's notation is how its notes are shown and typed in place of the song's, as the song's is — it never changes what they play. An instrument with a notation of its own ([§9.20](#9-20-intn-instrument-notations)) keeps it on every lane. A record shorter than four bytes has no notation field: its lane follows the song.

The count and the record size are the room to grow: a later version gives every lane more fields by writing a larger *s*, and a song more lanes by writing a larger *n*. A reader **MUST** read a field beyond *s*, and a lane beyond *n*, as zero, and **MUST** skip an entry whose *n* × *s* does not fit in its size. An editor that rewrites a record **SHOULD** keep the bytes it does not know. A writer **SHOULD** write *s* = 16 and *n* = the song's lane count, and **SHOULD** omit an entry whose records are all zero, and the section when every entry is.

### 9.20 `INtn` — instrument notations

An instrument's own notation: how its notes are shown and typed wherever it plays, ahead of its lane's ([§9.19](#9-19-slan-lane-settings)) and the song's ([§9.6](#9-6-smet-song-metadata-table)). Like those it never changes what a note plays, and a player **MUST** ignore it. Instrument-scoped, so a `.tsii` bank carries it with its instruments. A repetition of eight-byte entries, one per instrument that says anything:

| Type | Field |
|---|---|
| `U16` | Instrument ID: bits 0…9; bits 10…15 **RESERVED** (0) |
| `U16` | Flags: bit 0 = **follows** — the instrument has no notation of its own, and an editor **MUST NOT** give it one of its own choosing; bits 1…15 **RESERVED** (0) |
| `U16` | Notation index, as [§9.6](#9-6-smet-song-metadata-table)'s; 0 when the instrument follows |
| `U16` | **Guard** (below) |

A note is shown in its instrument's notation when the instrument has one, else in its lane's when the lane has one, else in the song's. The instrument of a note that names none is the last one named above it on its lane.

An editor **MAY** give an instrument without an entry a notation of its own choosing. Microtone gives a **drum kit** — a percussion instrument ([§7.1](#byte-14-instrument-sample-flags), [§7.4](#7-4-metainstrument-records)) whose sound is split over at least eight `Ixmp` zones, its own and its layers' — the General MIDI drum names (index 10128). The follows bit is how an instrument declines that.

A custom notation (65520…65535) names a slot of the file's own `nota` section ([§9.7](#9-7-nota-custom-notation-definitions)), so an editor that moves an instrument into another file **SHOULD** drop an entry naming one.

**The guard** is what makes it safe for an editor that does not know this section to carry it along: such an editor renumbers, deletes, imports over and renames instruments without moving the entries. It is a CRC-16 — the [§9.18](#9-18-ipit-pitch-extensions) guard's CRC-16/CCITT-FALSE — over the instrument's `INam` entry ([§9.3](#9-3-inam-instrument-name-table)) as its bytes stand in the file, no terminator; an instrument with no entry there has the empty name. A reader **MUST** ignore an entry whose guard differs from its instrument's name's, or that names an instrument the file does not have: the instrument then shows in its lane's or the song's notation. An editor that renames an instrument rewrites the guard; one that moves an instrument moves its entry.

An entry with a reserved bit set has a meaning a reader cannot know: it **MUST** stop reading the section there, keeping the entries before it. Two entries naming one instrument are **INVALID**.

### 9.21 `sEdt` — song editor state

Per-song state of the editor: where its marker is, what its transport readout counts in, its sub-beat row highlight, and the row highlights of cues that band their rows their own way. Like `sLan` ([§9.19](#9-19-slan-lane-settings)) it never changes how the song plays, and a player **MUST** ignore it. Repetition of:

| Type | Field |
|---|---|
| `U8` | Song index |
| `U32` | Size of the remainder of this entry |
| `U16` | Fixed-block size *f* |
| `Byte[f]` | The fixed block (below) |
| `U16` | Cue record count *n* |
| `U16` | Cue record size *s*, at least 4 |
| `Byte[n × s]` | Cue records, by cue index ascending |

The fixed block:

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | Flags: bit 0 = a **marker** is set, at offset 4; bit 1 = the transport counts **bars and beats** (else cues and rows); bits 2…7 **RESERVED** |
| 1 | `U8` | Sub-beat row highlight of the song — rows to a sub-beat; 0 = none |
| 2 | `U16` | **RESERVED** |
| 4 | `U32` | The marker: an absolute row of the song, counted from the first row of cue 0 down the cues in order; read only while flags bit 0 is set |

A cue record:

| Offset | Type | Field |
|---|---|---|
| 0 | `U16` | Cue index |
| 2 | `U8` | Primary row highlight of this cue — rows to a beat; 0 = the song's ([§9.6](#9-6-smet-song-metadata-table)) |
| 3 | `U8` | Secondary row highlight of this cue — rows to a bar; 0 = the song's |
| 4 | `U8` | Sub-beat row highlight of this cue; 0 = the song's. Present where *s* is 5 or more |
| 5 | `Byte[s − 5]` | **RESERVED** |

A cue's highlights band its rows in place of the song's, each division on its own, and a count of bars and beats counts that cue's rows by them. They are display only, as the song's are.

The **sub-beat** is counted from the first row of each beat, not from the first row of the cue: with 12 rows to a beat, 4 marks rows 4 and 8 of every beat, its triplets, and 8 marks row 8 of every beat, a swung off-beat. Rows that start a beat or a bar are banded as such. A sub-beat no shorter than the beat marks nothing, so 255 in a cue record gives that cue none in a song that has one.

The fixed block's size and the record size are the room to grow. A reader **MUST** read a field beyond *f* or *s* as zero, **MUST** skip an entry whose parts do not fit in its size, and **MUST** take the first of two records naming one cue. An editor that rewrites an entry **SHOULD** keep the bytes it does not know, and one that inserts, removes or moves cues **SHOULD** move their records with them. A writer **SHOULD** write *f* = 8 and *s* = 4, or 5 when a cue has a sub-beat of its own, **SHOULD** leave out a record whose fields are all zero, and **SHOULD** omit an entry that says nothing, and the section when every entry does.

### 9.22 `IRel` — release triggers

A **release trigger** sounds a second instrument when a note is let go: a piano's damper falling, a guitar string's fret noise, the breath after a brass note. The note's own instrument names its **release instrument**; at the note's release the engine starts that instrument on the note's lane, as a voice of its own beside whatever the lane plays next, at the note's pitch and its volume — exactly when, and how, is [Engine Spec §5.10](TAUD_ENGINE_SPEC.md#5-10-release-triggers). The release instrument is an ordinary instrument, sampled or not, with its own keyboard map ([§9.10](#9-10-ixmp-instrument-extra-samples)), and **SHOULD** live in the auxiliary bin (`$100`…`$3FF`): a note never names it directly. Instrument-scoped, so a `.tsii` bank carries it with its instruments. A repetition of twelve-byte entries, one per instrument that has a release instrument:

| Type | Field |
|---|---|
| `U16` | Instrument ID: bits 0…9; bits 10…15 **RESERVED** (0) |
| `U16` | Release instrument ID: bits 0…9; bits 10…15 **RESERVED** (0) |
| `U16` | Flags (below) |
| `U16` | **Decay**: how much quieter the release sounds for each second the note was held, in sixteenths of a decibel per second; 0 for none |
| `U16` | **Guard** (below) |
| `U16` | **RESERVED** (0) |

The flags:

| Bit | Meaning |
|---|---|
| 0 | **On the key**: the release sounds when the note's key is let go, even while a sustain pedal holds the note on; clear, it sounds when the note is released, the pedal included |
| 1 | **Only while sounding**: no release when the note has already fallen silent by then |
| 2…15 | **RESERVED** (0) |

The decay is how a release after a long note comes quieter than after a short one, as the string it imitates has rung down: held *t* seconds, the release starts *t* × decay ÷ 16 dB below its own level.

**The guard** is what makes it safe for an editor that does not know this section to carry it along, as `INtn`'s does ([§9.20](#9-20-intn-instrument-notations)): a CRC-16 — the [§9.18](#9-18-ipit-pitch-extensions) guard's CRC-16/CCITT-FALSE — over the instrument's `INam` entry ([§9.3](#9-3-inam-instrument-name-table)), the byte `$1E`, and the release instrument's `INam` entry, as their bytes stand in the file, no terminators; an instrument with no entry there has the empty name. A writer **SHOULD** give a release instrument a name, so that the guard can tell it from another. A reader **MUST** ignore an entry whose guard differs, or that names an instrument the file does not have: the note then has no release. An editor that renames either instrument rewrites the guard; one that moves either moves the entry with it.

An entry with a reserved bit set has a meaning a reader cannot know: it **MUST** stop reading the section there, keeping the entries before it. Two entries naming one instrument are **INVALID**, and so is a release instrument that has a release instrument of its own.

### 9.23 `ILup` — sample loops

A record or a patch has one loop region, held in sixteen-bit fields. Some samplers give a sample more: Impulse Tracker a **sustain loop** that holds while the key is down and a **regular loop** the note goes on in once it is let go, others a sequence of loops each repeated a number of times. This section gives a record's or a patch's sample a **list of loops**, each with the **phase** of the note it plays in, and its geometry in 32 bits. Instrument-scoped, so a `.tsii` bank carries it with its instruments.

The payload is a repetition of entries, 16 + 12 × *n* bytes each:

| Type | Field |
|---|---|
| `U16` | Instrument ID: bits 0…9; bits 10…15 **RESERVED** (0) |
| `U16` | `$FFFF` for the record's own sample; otherwise the number of a patch in the instrument's `Ixmp` list, counting from 0 |
| `U16` | **Guard** (below) |
| `U8` | Bits 0…3 the entry's **version**, 0 for the layout here; bits 4…7 **RESERVED** (0) |
| `U8` | *n*, the number of loops, 0…8 |
| `U32` | Sample length, frames |
| `U32` | Play start, frames |
| *n* × 12 | The loops, in the order the note takes them (below) |

Each loop:

| Type | Field |
|---|---|
| `U32` | Loop start, frames |
| `U32` | Loop end, frames (exclusive, as the record's) |
| `U8` | Bits 0…1 the **direction**: 1 forward, 2 ping-pong; 0 and 3 **RESERVED**. Bits 2…3 the **phase**: 0 **always**, 1 **held only** (until the note is released), 2 **after release only**; 3 **RESERVED**. Bit 4 the **crossfade curve**: 0 linear, 1 equal power. Bits 5…7 **RESERVED** (0) |
| `U8` | **Count**: how many times the loop repeats before the note goes on; 0 = for as long as its phase lasts |
| `U16` | **Crossfade**, frames: 0 for none |

A forward loop with a **crossfade** fades the frames before its start in over the frames before its end, so its jump back is seamless while the sample stays as it was recorded: only the frames before a jump are mixed, and the pass that goes on past the end plays them unchanged ([Engine Spec §8.2](TAUD_ENGINE_SPEC.md#loop-crossfades)). Its frames come from before the loop start, so a crossfade longer than the loop or than the loop start is played as long as the shorter of the two. A ping-pong loop has none: a writer **MUST** write 0 and clear bit 4, and a reader ignores them. Kontakt keeps a crossfade per loop region in frames, and Logic's EXS24 one per zone in milliseconds with an equal-power switch.

**With an entry**, the record's or patch's sample length, play start, loop start, loop end and loop mode bits 0…2 are not what plays: the entry's length and play start are, and its loops ([Engine Spec §8.2](TAUD_ENGINE_SPEC.md#loop-lists)). The pointer, the sampling rate and everything else stay the record's or patch's. A **one-shot** (loop mode 3) stays a one-shot: its entry's length and play start apply, its loops do not. An entry for a **metainstrument** record (OPL, PSG, formant, layered, FM rack) is **IGNORED**: the section is for a sample a record or patch plays as such.

**The sixteen-bit fields keep a single loop**, the nearest the list allows, and a writer **MUST** write them as it would without the section: a reader that does not know it — or an editor that has dropped it — plays that loop. The fields are what the guard covers.

**The guard** is what makes it safe for an editor that does not know this section to carry it along, as [§9.18](#9-18-ipit-pitch-extensions)'s does: the same CRC-16/CCITT-FALSE, over the sample fields as they stand in the file — for the record, bytes 0…5 and 8…13 and then byte 14 with bits 3…7 cleared; for a patch, bytes 7…18 and then byte 23 with bits 3…7 cleared — that is, over the pointer, the length, the play start, the loop start and end, and the loop mode with its sustain bit. A reader **MUST** compute it from the instrument as it has it, and **MUST** ignore an entry whose guard differs, or that names a patch the instrument does not have: the sample then plays its sixteen-bit fields. An editor that rewrites any of those fields without rewriting the entry therefore switches it off. A list describes a **sample**, not a slot: an editor that moves an instrument, reorders its patches or moves the sample in the pool **SHOULD** write the entry again for wherever that same sample (its bytes and its fields) is now played, with the guard recomputed — Microtone gives a list to every record or patch that plays the sample it was written for.

An entry whose version a reader does not know, or with a reserved bit set, or with *n* above 8, has a meaning a reader cannot know: it **MUST** stop reading the section there, keeping the entries before it. A writer **SHOULD** therefore write version-0 entries before any later version's. Two entries naming one record, or one patch, are **INVALID**, and so is a loop whose end is not past its start or past the sample length.

### 9.24 `xVer` — saving application

The application that last saved the file, and its version: UTF-8 text, the application's name, one space and the version, as numbers separated by dots — `Microtone 5.4.3`. A pre-release suffix **MAY** follow the numbers (`6.0.0-beta.1`). A terminating `NUL` is **OPTIONAL**. Any of the three container kinds **MAY** carry it. The header's signature ([§2.2](#2-2-signature)) says what first made a file and is usually kept from save to save; this section says what wrote the bytes at hand.

It is for **diagnostics only**: it never changes what a file means, a player **MUST** ignore it, and a reader **MUST NOT** refuse a file for what it says. Its use is when reading fails. A reader that cannot read a file, and finds a later version of its own application named here, **SHOULD** tell the person so along with the error, because updating is the likely remedy. The header's Project Data offset leads to it without decompressing anything, so it can be read off a file whose sections cannot be. Versions are compared number by number (`5.4.10` is after `5.4.3`), and only between versions of one application. A file without the section, which is every file written before it was defined, says nothing about its version.

- A writer **SHOULD** make it the first section, where damage further on does not hide it.
- A writer that saves an existing file **SHOULD** replace the section with its own. An editor that finds a **later version of itself** named **SHOULD** leave that one in place: it carries the sections it does not know through a save unchanged ([§9](#9-project-data)), so the file still holds what only the later version understands.

### 9.25 `IMod` — lane controllers

What an instrument makes of its lane's **controllers** — the modulation wheel, the breath controller, aftertouch, the foot and the sustain pedal, as the commands `!`, `@`, `#`, `$` and `%` set them ([Note Effects](TAUD_NOTE_EFFECTS.md)) — and of a note's release velocity (`^`). A piano's pedal-down samples sound only while the pedal is down; a violin's vibrato deepens as the wheel goes up. When and how is [Engine Spec §5.11](TAUD_ENGINE_SPEC.md#5-11-lane-controllers). An instrument without an entry answers the sustain pedal alone. Instrument-scoped, so a `.tsii` bank carries it with its instruments.

The section is a repetition of entries, one per instrument that answers a controller:

| Type | Field |
|---|---|
| `U16` | Instrument ID: bits 0…9; bits 10…15 **RESERVED** (0) |
| `U16` | **Guard** (below) |
| `U8` | Version, 0 |
| `U8` | **RESERVED** (0) |
| `U16` | *n*, the number of items |
| *n* × 16 bytes | The items |

An item:

| Offset | Type | Field |
|---|---|---|
| 0 | `U8` | **Kind**: 0 = a condition; else a route, to pitch (1), vibrato (2), volume (3), pan (4), cutoff (5), resonance (6) or gain (7) |
| 1 | `U8` | Bits 0…6 the **source**: 0 = modulation, 1 = breath, 2 = aftertouch, 3 = foot pedal, 4 = sustain pedal, 5 = release velocity. Bit 7, in a condition: a **trigger** |
| 2 | `U8` | A condition's lowest value, 0…127; a route's **curve** (below) |
| 3 | `U8` | A condition's highest value, 0…127; in a route **RESERVED** (0) |
| 4 | `U8` | **Rest**: the value the source stands at until a command sets it, 0…127 |
| 5 | `U8` | Bit 0: bytes 14 and 15 are whole volumes, 0…255. Bits 1…7 **RESERVED** (0) |
| 6 | `S16` | A route's **amount**, in its destination's unit; in a condition **RESERVED** (0) |
| 8 | `U16` | A vibrato route's rate, in 1/256 Hz (0: none of its own); a trigger's pitch, as a note word (0: the lane's note); else **RESERVED** (0) |
| 10 | `U16` | The lowest pitch the item is for, a note word |
| 12 | `U16` | The highest, both included |
| 14 | `U8` | The lowest volume the item is for: 0…63, in steps of four volumes as a patch's ([§9.11](#the-volume-range)), or 0…255 with byte 5's bit 0, which a writer sets as it sets a patch's `W` |
| 15 | `U8` | The highest, both included, the same way |

A curve is a SoundFont modulator's: bits 0…1 the type (0 linear, 1 concave, 2 convex, 3 switch), bit 2 the direction reversed, bit 3 bipolar; bits 4…7 **RESERVED** (0). The amounts count cents (pitch, vibrato, cutoff), centibels (volume, resonance), thousandths of the whole width with right positive (pan) and thousandths of the level (gain).

**A condition** is asked of an instrument that is played as a layer of a Layered metainstrument or as a release instrument ([§9.22](#9-22-irel-release-triggers)), and belongs to the instrument that is layered, not to the metainstrument. Of an instrument a note names directly it says nothing: an instrument with two sets of samples for the two ends of a pedal is a Layered metainstrument over two instruments, each with its condition. An instrument with a trigger sounds as the controller moves, and never with a note.

**A route** is relative to the rest value: an instrument's records and patches describe it at rest, and a player that ignored its routes would play it as it sounds with every controller there.

**The guard** is what makes it safe for an editor that does not know this section to carry it along, exactly as `INtn`'s does ([§9.20](#9-20-intn-instrument-notations)): a CRC-16 — the [§9.18](#9-18-ipit-pitch-extensions) guard's CRC-16/CCITT-FALSE — over the instrument's `INam` entry as its bytes stand in the file. A reader **MUST** ignore an entry whose guard differs, or that names an instrument the file does not have: the instrument then sounds with every note, and answers the sustain pedal alone. An editor that renames an instrument rewrites the guard; one that moves an instrument moves its entry.

An entry of a version a reader does not know, or with a reserved bit set in its header, has a meaning it cannot know: it **MUST** stop reading the section there, keeping the entries before it. An item of a kind it does not know, it **MUST** pass over; a condition on a source it does not know never holds, and a route from one does nothing. Two entries naming one instrument are **INVALID**, and the first stands.

### 9.26 `PEfc` — articulations

What the commands `a`…`z` do ([Note Effects](TAUD_NOTE_EFFECTS.md#a-xxxx-z-xxxx-play-the-note-through-articulation-a-z)): the project's **articulations**, each a chord, a table of steps, echoes, and what the command's argument moves. How one is played is [Engine Spec §5.12](TAUD_ENGINE_SPEC.md#5-12-articulations); this is where it is kept. Project-scoped: the patterns name them, so a `.tpif` carries the section and a `.tsii` does not. (The FourCC is from their first name, *effectors*.)

Entries follow one another, each opening with its own whole size:

| Type | Field |
|---|---|
| `U32` | **Size** of the whole entry, this field included |
| `U8` | Version: 1 |
| `U8` | The letter, in ASCII: `$61`…`$7A` |
| `U8` | What it acts on: 0, the note its command stands beside. 1 (the lane), 2 (a mixing block), 3 (the song) and all others are **RESERVED** |
| `U8` | **RESERVED** (0) |
| blocks | To the end of the entry, each: `FourCC` name, `U32` payload size (the common bytes included), then the payload |

Every payload begins with four **common bytes**:

| Offset | Type | Field |
|---|---|---|
| +0 | `U8` | The block's version: 0 for every block defined here |
| +1 | `U8` | Bit 0: the block **must be understood**; the rest **RESERVED** (0) |
| +2 | `U16` | The block's flags; those not listed with it are **RESERVED** (0) |

| Block | Holds |
|---|---|
| `name` | Its name |
| `scal` | The scale its degrees are counted in |
| `args` | What the argument's digits move |
| `chrd` | The chord |
| `step` | The steps, and the even clock |
| `poly` | The polyrhythm |
| `dice` | The dice |
| `echo` | The echo |

A block that is not there is one **switched off**: no chord, no steps, no dice, no echo, controls that move nothing, and a scale without degrees. The seed is then 1, for the shuffled order draws on it whether or not the dice are thrown. A writer **MUST** write every block that is switched on, and `dice` where the seed is another, and **MAY** leave out the rest. The order of the blocks does not matter; two of one name in an entry are **INVALID**.

**What a reader does not know.** The bit *must be understood* says what an articulation is without the block. A writer **MUST** set it where the articulation would sound otherwise, and so on every block here but `name`.

- A block of an unknown name or version whose bit is **clear** is passed over by its size. An editor **MUST** write it back as it came.
- A block of an unknown name or version whose bit is **set** makes the whole entry one that cannot be read.
- So do an unknown entry version, a set **RESERVED** bit or field, a number that a list below does not have (but for what a control moves), a size other than what the block's counts make, and an **INVALID** entry.

A reader **MUST** pass over an entry it cannot read by its size, and play its letter as one without an articulation; an editor **SHOULD** write such an entry back as it came. Quantities outside their range are clamped. Two entries for one letter are **INVALID**, and a reader takes the first it can read.

Offsets below are within the payload, so +0…+3 are the common bytes.

**`name`** (4 + *m* bytes): the name in UTF-8, from +4 to the block's end.

**`scal`** (12 + 4 × *n* bytes)

| Offset | Type | Field |
|---|---|---|
| +4 | `U32` | The scale's period, in 65536-TET steps |
| +8 | `U16` | *n*, the scale's degrees |
| +10 | `U16` | **RESERVED** (0) |
| +12 | `U32 × n` | The degrees |

The scale is the notation the articulation was written in. A degree is its distance from the period's beginning in 65536-TET steps, ascending from 0, laid from C4 (`$50000`) both ways. It is the articulation's own, so that one keeps its meaning in another song. With *n* 0 a degree is one 65536-TET step.

**`args`** (8 + 40 × *n* bytes)

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | How the argument's digits are shared out: 0 `$AAAA`, 1 `$AAAB`, 2 `$AABB`, 3 `$AABC`, 4 `$ABCD` |
| +5 | `U8` | *n*, the controls that follow, 0…4: A, B, C and D. One that is not there moves nothing |
| +6 | `U16` | **RESERVED** (0) |
| +8 | `Byte[40] × n` | The controls |

A **control** is 40 bytes. Its numbers past the first eight bytes are fixed-point, sixteen bits of fraction; the formula is [Engine Spec §5.12](TAUD_ENGINE_SPEC.md#5-12-articulations)'s:

| Type | Field |
|---|---|
| `U16` | What it moves (below); 0 for nothing |
| `U16` | Which one, where there are several of what it moves; 0 for all that are defined here |
| `U8` | Bit 0: it is turned round; the rest **RESERVED** (0) |
| `U8` | The curve *f*: 0 straight, 1 exponential, 2 power, 3 an S |
| `U8` | The curve it wears off along, *f′* |
| `U8` | **RESERVED** (0) |
| `U32` | *g* |
| `S32`, `S32` | *Start* and *end*: the values of its digits, 0…1, it runs between |
| `S32`, `S32` | *From* and *to*: its result at the one and at the other, counted as below |
| `U32` | *g′* |
| `U32`, `U32` | *Hold* and *over*: the ticks it stands before it wears off, and the ticks that takes; *over* 0 is never |

| Number | It moves | Counted in |
|---|---|---|
| 1 | The note's pitch | cents |
| 2 | The note's volume | per cent |
| 3 | The note's pan | −128…128 |
| 4 | The filter's cutoff | cents |
| 5 | The filter's resonance | centibels |
| 8, 9 | The key, before its chord: by degrees; by periods | degrees; periods |
| 10, 11 | The chord's inversion; the strum | 0…6; ticks |
| 16, 17 | The order; its octaves | as `step` +4 and +5 |
| 18 | The speed | per cent |
| 19, 20 | The gate; the swing | per cent |
| 21, 22, 23 | The bend; how far the volume moves; the pan's width | as `step` +15, +17 and +19 |
| 24, 25 | How far the dice are thrown; the chance that a step sounds | per cent |
| 28, 29, 30, 31 | The throw; the repeats; their fall; their pitch | as `echo` +4, +5, +6 and +12 |

Any other number, or any other *which one*, moves nothing, and an editor **MUST** keep both as they came.

**`chrd`** (8 + the chords' bytes). Flags: bit 0, it plays a chord; bit 1, the chord keeps to the scale.

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Strum: ticks from each note of a chord to the next |
| +5 | `U8` | *c*, the chords |
| +6 | `U16` | **RESERVED** (0) |
| +8 | chord × *c* | The chords |

A **chord** is an 8-byte header and up to six notes of 12 bytes:

| Type | Field |
|---|---|
| `U8` | For whom: 0 every key, 1 one degree of the scale in every octave, 2 one key |
| `U8` | Notes, 0…6 |
| `U16` | The degree, where it is for one |
| `U32` | The key's pitch, in 65536-TET steps, where it is for one key |

| Type | Field |
|---|---|
| `U8` | Bit 0: the note is on; bit 1: its distance is counted in degrees of the scale; the rest **RESERVED** (0) |
| `U8` | How it was typed, for an editor: 0 a just interval, 1 degrees, 2 a ratio, 3 cents or steps |
| `S8` | Octaves added |
| `U8` | Its volume, as a part of 255 |
| `S32` | Its distance from the key, in 65536-TET steps or in degrees |
| `U16`, `U16` | The ratio it was typed as, for an editor |

**`step`** (24 + 16 × *t* bytes). Flags: bit 0, it plays steps; bit 1, the steps loop; bit 2, it strikes on whole ticks.

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | Order: 0 up, 1 down, 2 up and down, 3 as written, 4 shuffled, 5 all at once, 6 held |
| +5 | `U8` | Octaves the order runs over, 1…4 |
| +6 | `U8` | Length in steps, 1…64; 0 to fit the order |
| +7 | `U8` | Gate, 1…100 per cent |
| +8 | `U16` | Swing: where a pair's second step falls, in 1/65536 of the pair; `$8000` is straight |
| +10 | `U16`, `U16` | An even step's length, as numerator and denominator, neither 0 |
| +14 | `U8` | …and its unit of time: 0 rows, 1 ticks, 2 milliseconds |
| +15 | `S8` | Bend, −100…100: below 0 the phrase speeds up as it goes |
| +16 | `U8`, `U8` | Volume across the phrase: 0 level, 1 rising, 2 falling, 3 alternating; by 0…100 per cent |
| +18 | `U8`, `U8` | Pan across the phrase: 0 still, 1 left and right, 2 left to right, 3 there and back; width 0…100 per cent |
| +20 | `U16` | *t*, the typed rows |
| +22 | `U16` | **RESERVED** (0) |
| +24 | `Byte[16] × t` | The typed rows |

**`poly`** (12 + 20 × *l* + 16 × *t* bytes). Flags: bit 0, the steps are the polyrhythm's and not even; it says nothing unless `step` plays steps.

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | The cycle's unit of time, as `step` +14 |
| +5 | `U8` | *l*, the layers, 0…6 |
| +6 | `U16`, `U16` | The cycle, as numerator and denominator, neither 0 |
| +10 | `U16` | *t*, the typed rows |
| +12 | `Byte[20] × l` | The layers |
| +12 + 20*l* | `Byte[16] × t` | The typed rows |

A **layer** is 20 bytes:

| Type | Field |
|---|---|
| `U8` | Bit 0: it is on; the rest **RESERVED** (0) |
| `U8` | Beats in the cycle, 1…32 |
| `U8` | How many are struck |
| `U8` | The turn |
| `U8` | What it plays: a note code (below), or `$FC` the next of the order, `$FB` an order of its own |
| `S8` | Octaves |
| `U8`, `U8` | Volume; pan, `$80` the note's own |
| `U16` | Swing, as `step` +8 |
| `S8`, `S8` | Late, in per cent of a beat; drift, in per cent of a beat a cycle |
| `U32`, `U32` | Bit *i*: beat *i* is marked; and whether it is then struck |

A **typed row**, of either block, is 16 bytes. Only the columns whose bit is set are typed; the others are the knobs' to write, and their fields mean nothing:

| Type | Field |
|---|---|
| `U8`, `U8` | Its place: a layer, 0…5, and a beat, 0…31; in `step`, 0 and a step, 0…63 |
| `U16` | The columns typed, bits 0…9: note, octave, degrees, cents, volume, pan, gate, late, chance, throw; the rest **RESERVED** (0) |
| `U8` | Note: `$00`…`$EF` a note of the chord, 0 the lowest; `$FD` a rest, `$FE` a hold, `$FF` all of them |
| `S8`, `S8` | Octave; degrees |
| `U8`, `U8` | Volume; pan |
| `U8`, `S8`, `U8` | Gate, 1…100; late, −90…95; chance, 0…100 |
| `S16` | Cents |
| `U8` | Throw, 0…100 |
| `U8` | **RESERVED** (0) |

**`dice`** (28 bytes). Flags: bit 0, the dice are thrown; bit 1, they wander from step to step; bit 2, a new throw each time round.

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | The chance that a step sounds, 0…100 |
| +5 | `Byte[3]` | **RESERVED** (0) |
| +8 | `U32` | The seed, of the shuffled order too |
| +12 | `U16[8]` | How far each way they move the note, the octave, the degree, the cents, the volume, the pan, the gate and the lateness |

**`echo`** (16 bytes). Flags: bit 0, it echoes; bit 1, echoes go left and right in turn.

| Offset | Type | Field |
|---|---|---|
| +4 | `U8` | How much of every note is thrown, 0…100 |
| +5 | `U8`, `U8` | Repeats, 0…32; each one's volume as a part of the last, 0…100 per cent |
| +7 | `U8` | The delay's unit of time, as `step` +14 |
| +8 | `U16`, `U16` | The delay, as numerator and denominator, neither 0 |
| +12 | `S16` | How much higher each repeat is, in cents |
| +14 | `U16` | **RESERVED** (0) |

## 10. Validity checklist

A writer producing a file that any conforming reader will accept must satisfy all of the following.

- The magic matches and the version byte names a known version and a defined container kind.
- The sample and instrument image decompresses to a pool of 8, 16, 32, 64, 128 or 256 MiB plus 262 144 bytes, and no pointer in the file reaches past that pool.
- Every metainstrument record's bytes 2 and 3 are `$FF`.
- The header's `x` bit and the presence of an `xHDR` section agree.
- `Project Data offset` is 0 if and only if there is no Project Data.
- Every song's pattern count is non-zero and its tick rate is non-zero.
- Each song's pattern bin decompresses to exactly `numPatterns × 512` bytes.
- Each song's cue sheet decompresses to a whole number of cues at the stride implied by `xHDR`.
- No pattern number in a cue exceeds `$7FFE` except the `$7FFF` sentinel.
- Every `Ixmp` entry names a distinct instrument, and no entry's mode is the reserved 3.
- Every `sMst` entry names a distinct song, and its parameter block is at least as long as the record version it declares.
- Every Metainstrument layer or operator index resolves to an ordinary instrument in `$001`…`$3FF` or to a type-8 or type-9 one, or, in a type-0 record, to a type-1 one.
- Every type-4 rack holds 1…16 operators, its algorithm verifies ([§7.7](#7-7-metainstrument-type-4-fm-operator-racks)), and the two together fit 250 bytes (bytes 4…253).
- Every instrument's byte 255 is 0 or the id of an `IMix` block the file carries, and every `IMix` block is valid ([§9.15](#9-15-imix-instrument-mixing-chains)).
- Every type-8 record's kind is 0…6 and its reserved bytes are zero ([§7.8](#7-8-metainstrument-type-8-opl-instruments)).
- Every type-9 record's reserved bytes and bits are zero, and no oscillator's tremolo or vibrato depth is 3 ([§7.9](#7-9-metainstrument-type-9-psg-instruments)).
- Every type-1 record's reserved bytes are zero, its source instrument is 0 or a type-8 or type-9 instrument, an empty pool range other than 0…0 goes with no source sample, its consonant ids are 0 or defined, every slot whose consonant reads noise either has no sample (the generator) or lies inside the pool with its offset inside its sample, and no rack names it as an operator ([§7.6](#7-6-metainstrument-type-1-formant-instruments)).
- Every `ILyr` entry names a distinct formant instrument, holds at least one syllable and is at least as long as its counts say; every syllable's consonant ids are 0 or defined, and every recipe with a sample lies inside the pool with its offset inside its sample ([§9.17](#9-17-ilyr-lyric-instruments)).
- Envelopes carrying nodes have `P = 1` in their LOOP word.
- The two pitch/filter slots of one record do not claim the same role.
- Every `IPit` entry names a distinct instrument, has no reserved flag bit set and no all-zero group, carries only the groups its instrument's kind has, counts its instrument's entries and patches exactly, has bits 4…7 of every volume byte clear, and carries the guard of the fields it extends ([§9.18](#9-18-ipit-pitch-extensions)).
- Every `INtn` entry names a distinct instrument and has no reserved bit set ([§9.20](#9-20-intn-instrument-notations)).
- Every `IRel` entry names a distinct instrument and has no reserved bit set, and no release instrument has a release instrument of its own ([§9.22](#9-22-irel-release-triggers)).
- Every `ILup` entry names a distinct record or patch, has no reserved bit set, version 0 or a later one, at most 8 loops each ending after its start and within the sample, and carries the guard of the fields it replaces ([§9.23](#9-23-ilup-sample-loops)).
- Every `IMod` entry names a distinct instrument, has no reserved bit set and is version 0 or a later one; every item's lowest value, pitch and volume is at or below its highest, and no value is above 127 nor a volume above 63, or above 255 where it is in whole volumes ([§9.25](#9-25-imod-lane-controllers)).
- Every `PEfc` entry has the size of what it holds, version 1 or a later one, no reserved bit set, a letter of its own, `a`…`z`, and no two blocks of one name, each of the size its counts make; its scale's degrees ascend from 0 and stay below its period, which is not 0; no denominator is 0; and every typed row has a place of its own ([§9.26](#9-26-pefc-articulations)).
- No `nota` definition with an interval system sets the spelled bit ([§9.7](#9-7-nota-custom-notation-definitions)).

## 11. Version history

| Date | Change |
|---|---|
| 2026-04-19 | Format created |
| 2026-05-06 | Instrument record widened 192 → 256 bytes; SUSTAIN words split out from the LOOP words; `P` presence bit added; Duplicate Check moved to byte 195 |
| 2026-05-07 | Envelope minifloat rebiased so the smallest non-zero step is 1/256 s |
| 2026-05-09 | Default note volume (byte 196) split out of instrument global volume |
| 2026-06-13 | Ixmp patch records became variable-length with optional `x`/`v`/`p`/`f`/`P` blocks |
| 2026-06-15 | `.tsii` and `.tpif` container kinds |
| 2026-06-30 | Ixmp instrument IDs widened to 10 bits |
| 2026-07-01 | Format version 2: 32-lane cue sheet, 15-bit pattern numbers, 64-byte cues, two instruction words; auxiliary instrument bin ($100…$3FF); `xHDR` 64-lane mode |
| 2026-07-28 | Ixmp `s` block — multi-channel (stereo) samples |
| 2026-07-29 | Song table byte 28: the `ss` surround model flag |
| 2026-08-08 | An Ixmp patch's `default pan` no longer needs the base record's pan-envelope `p` bit — its `$FF` sentinel is the only gate |
| 2026-08-08 | Panning splits into two axes like volume: instrument and Ixmp pans and the panning column write `note_pan`, S $80xx / P / X / 4 / Z write `channel_pan`, and the mixer adds them |
| 2026-09-04 | Metainstrument type-0 layers: the **fixed-pitch** flag (entry byte +9, bit 6), which reads the detune field as an absolute unsigned note word |
| 2026-08-28 | Metainstrument type 4 — FM operator racks: the layer table read as operators, with an RPN algorithm packed after it |
| 2026-09-03 | `SRgn` — sample-pool regions: long recordings living in the pool that no instrument claims |
| 2026-09-09 | `sMst` — song mastering: the delivery chain, and the third Project-Data section a player must honour |
| 2026-09-11 | An interrupt marker's argument: the `:` effect on the marker's own row, 0…65535, 0 where the row carries none |
| 2026-09-15 | `PKey` — project keymap: the `.taudkey` layout the piece is written for, carried in the project |
| 2026-10-06 | The volume envelope's `P` bit is read like every other envelope's: `P = 0` plays at unity whatever the nodes hold (it had been informational) |
| 2026-10-11 | `PMtf` — Motif source: the Taud Motif Language program a project was built from, carried in the project |
| 2026-10-14 | Metainstrument type 8 — OPL instruments: an ordinary record with a YM3812 / YMF262 channel in place of its sample, the patch in the second pitch/filter slot |
| 2026-10-14 | Metainstrument type 1 — formant instruments: an ordinary record whose sample is a glottal source, a vocal tract (the vowel as tongue and lips, the glide and r-colouring, three consonant slots with their pool recipes or the engine's noise generator, the pitch rules) in the second pitch/filter slot |
| 2026-10-15 | Byte 195's Duplicate Check Type and Action widened to four-bit numbers, each split around the old two-bit field (`0b AATT aatt`); Type 4, lane |
| 2026-10-16 | The Metainstrument type nibble split in two ranges: 0…7 the kinds built out of sources, 8…13 the kinds that make a sound of their own (OPL; PSG to come), 14…15 reserved. A kind of the first range takes one of the second as a source: an FM operator **MAY** be an OPL instrument, and a formant instrument's header names a **source instrument** (bytes 0…1) sung in place of its sample |
| 2026-10-16 | Metainstrument type 9 — PSG instruments: an ordinary record with two oscillators in place of its sample (sixteen waveforms, the OPL operator's envelope, tremolo and vibrato, auto-advance), added or multiplied, the patch in the second pitch/filter slot. The second kind of types 8…13: a layer, an FM operator and a formant instrument's source **MAY** be one |
| 2026-10-21 | Formant instruments: a reference note of 0 is a syllable with **no vowel**, its last consonant held as a syllabic consonant; the reference word's bit 15 **nasalises** the vowel; byte +53's bits 3–4 a **secondary articulation** on the onset (palatalised, velarised/pharyngealised, glottalised) and bits 5–6 the **coda's release** (unreleased, velarised/pharyngealised, glottalised); an empty pool range other than 0…0 is an instrument made from **nothing in the pool** |
| 2026-10-22 | `IMix` — instrument mixing chains: byte 255 of every record names a block of up to twelve pieces of equipment in a fixed pipeline, and the fourth Project-Data section a player must honour; each piece's common flags carry, beside its bypass, whether an editor shows it folded. An FM rack's operators and algorithm now share bytes 4…253 (250 bytes; was 4…255), leaving byte 255 to every kind |
| 2026-10-25 | Type-4 racks: byte 0's bit 0 is the **Easy Mode** mark, an editor's note that the rack is laid out as a DSP-only principal, its operators, then the constants that set its feedback depths (§7.7). Players ignore it |
| 2026-10-28 | Formant instruments: twelve more consonant ids — the aspirated [ʈʰ] and [sʰ], the breathy-voiced [bʱ] [dʱ] [ɖʱ] [ɡʱ], the affricates [c͡ç] [ɟ͡ʝ] [t͡θ] [d͡ð] [ɡ͡ɣ] and the glottal affricate [ʔ͡h] (ids 17…21, 75, 106…111); every id defined before keeps its meaning |
| 2026-10-28 | `IMix`: the status byte's bit 1 is the block's **mode** — clear, every instrument naming it runs its own instance (as before); set, **bus** mode, they sum into one bus the chain runs over once. The mix tool's flag bit 3 **removes DC** (a one-pole at 3 Hz). `IMcn` — mixing chain names, a name table in block-id order. The `sMst` width and the mix tool's width are **surround width** on an ambisonic scene: every channel but W scaled (Engine Specification §12.3) |
| 2026-10-29 | `IMix`: `tsh1`, a **transient shaper** of one to six bands, between `deq1` and `comp` in both pipelines; the identifier `tsh2` is reserved for a second one after `comp` |
| 2026-10-29 | `IMix`: `expd`, a **downward expander** that shuts like a **gate** below its **floor** (−∞: a pure expander; the threshold: a pure gate), with hold, hysteresis and a key filter, between `itrm` and `equ1` in both pipelines |
| 2026-11-02 | Type-4 racks: entry byte +9 bit 6, **fixed pitch**, is no longer the Layered kind's alone — on an operator it marks a **fixed-frequency** operator, its detune field read as an unsigned note word instead of a ratio. A rack written before sets the bit nowhere, so it sounds as it did |
| 2026-11-03 | `ILyr` — lyric instruments: a formant instrument with an entry sings its syllables one a note, each the record with its own vowel, consonants, marks and per-consonant timing, its consonants' noise in recipes; the fifth Project-Data section a player must honour |
| 2026-11-10 | Easy Mode: an operator's **harmonic** (an odd *k* ≤ 31, exactly, in its oscillator's sampling rate) and **phase** (its oscillator's play start) — editor conventions over existing instrument fields; nothing a player reads changed |
| 2026-11-11 | Format version 3 for every song: no longer surround songs only, and the version a writer **SHOULD** emit. The wide cell's byte 13 bits 4…7 are the pitch's **fine nibble**, making its note 65536-TET (`$50000` = C4). `nota` version 'b': flags bits 0…4 name a definition's pitch resolution, its pitch fields `U32` in 2^(n−4)-TET; the standalone `.taudnot` version byte `'b'` |
| 2026-11-13 | A pitch range runs through the whole of its last unit ([§9.11](#9-11-ixmp-patch-records)): a trigger between two 4096-TET units, which a wide cell can write, no longer falls between two zones that meet. `IPit` — pitch extensions ([§9.18](#9-18-ipit-pitch-extensions)): one more byte for each sixteen-bit pitch field of an instrument (four bits of fraction, four of octave, two's complement), in a guarded entry per instrument; the sixth Project-Data section a player must honour. A file without the section is unchanged |
| 2026-11-13 | Easy Mode: an operator's **multiplier** is written into its ratio with the `IPit` extension, `4096 × log₂ m` to the sixteenth of a unit, and read back as the nearest multiplier plus a detune; the oscillator's **harmonic** stays readable but is no longer written |
| 2026-11-14 | Reorganised, no byte changing meaning: pitch is described as 65536-TET throughout — a note word is a pitch's top sixteen bits, and a sixteen-bit pitch field or effect argument counts in note-word units, sixteen steps each; the 16-byte cell is [§5.1](#5-1-the-pattern-cell), "The pattern cell" (it was "Format version 3 — the wide cell"), and the 8-byte cell of versions 1 and 2 is [§5.2](#5-2-legacy-format-the-8-byte-cell), the legacy format |
| 2026-11-17 | `sLan` — lane settings ([§9.19](#9-19-slan-lane-settings)): per-song, per-lane editor settings in self-sized records (a lane count up to 256 and a record size), the first field whether a lane shows its second effect column. A player ignores it |
| 2026-11-20 | `ILyr`: the editor's part's bit 1 and its **seed**, from which an editor draws the parts of the lyrics written to be drawn (`*`, `(`, `)`); players are unaffected |
| 2026-11-25 | Notations of a lane and an instrument: `sLan`'s flags bit 1 and the notation index at offset 2 ([§9.19](#9-19-slan-lane-settings)); `INtn` — instrument notations ([§9.20](#9-20-intn-instrument-notations)), guarded by the instrument's name; notation 10128, the General MIDI drum names; `nota`'s **spelled** bit, each degree of an interval-less definition named in up to five ASCII characters. Players are unaffected |
| 2026-12-02 | `sEdt` — song editor state ([§9.21](#9-21-sedt-song-editor-state)): a song's marker, whether its transport counts bars and beats, and per-cue row highlights, in a self-sized fixed block and self-sized cue records. Players are unaffected |
| 2026-12-03 | `IRel` — release triggers ([§9.22](#9-22-irel-release-triggers)), RESERVED: an instrument's release instrument, sounded when a note is let go, with its flags, decay and a guard over both names. No player acts on it yet |
| 2026-12-09 | `IRel` is played ([§9.22](#9-22-irel-release-triggers), [Engine Spec §5.10](TAUD_ENGINE_SPEC.md#5-10-release-triggers)): no longer reserved, and the seventh Project-Data section a player must honour. No byte changes meaning |
| 2026-12-09 | LFO waveforms ([Engine Spec §6.2](TAUD_ENGINE_SPEC.md#6-2-the-lfo)): auto-vibrato waveforms 5 (square up only) and 6 (square down only); byte 186 bit 7 and an `Ixmp` patch's byte 30 bit 3 start the auto-vibrato **half a cycle on**. A record or patch written before has neither (5 and 6 were undefined), so it sounds as it did |
| 2026-12-10 | `ILup` — sample loops ([§9.23](#9-23-ilup-sample-loops)): a record's or a patch's sample with a list of up to eight loops, each forward or ping-pong, repeated a number of times, in a **phase** of the note (always, held only, after release only), a forward loop crossfaded into its start over a number of frames, linearly or at equal power, its geometry in 32 bits, in a guarded entry; the eighth Project-Data section a player must honour. A file without the section is unchanged |
| 2026-12-16 | The sample pool is 8, 16, 32, 64, 128 or 256 MiB ([§3](#3-sample-and-instrument-image)), read off the image's length, the instrument bin right after it; a file with the 8 MiB pool is unchanged. A metainstrument is recognised by **bit 31** of its sample pointer alone ([§7](#7-instrument-records)); writers still put `$FFFF` in its high half. A formant instrument and its lyric recipes, whose pointers are 24 bits, are made from the first 16 MiB ([§7.6](#pool-references)) |
| 2026-12-16 | LFO waveform 7, **smooth random** ([Engine Spec §6.2](TAUD_ENGINE_SPEC.md#6-2-the-lfo)): byte 186's `www` and an `Ixmp` patch's byte 30, and `S $3B`/`$3F` (and the same for `S $4x`, `S $5x`), which were reserved. Waveform 7 read as random before, and no writer made it |
| 2026-12-17 | `IMix` LFO waveform 6, **smooth random** ([§9.15](#9-15-imix-instrument-mixing-chains), [Engine Spec §12.4](TAUD_ENGINE_SPEC.md#12-4-instrument-mixing-chains)). A reader that predates it finds the waveform undefined and drops the block as invalid, so the instruments play dry there |
| 2026-12-22 | `xVer` — the application that last saved the file, and its version ([§9.24](#9-24-xver-saving-application)), so that a reader that fails on a file can say it comes from a later version. Nothing a player reads changed |
| 2026-12-23 | `IMod` — lane controllers ([§9.25](#9-25-imod-lane-controllers), [Engine Spec §5.11](TAUD_ENGINE_SPEC.md#5-11-lane-controllers)): the values of a lane's controllers at which a layer or a release sounds, and what the controllers move; the ninth Project-Data section a player must honour. Six effect commands set the controllers, `!`, `#`, `$`, `%`, `@` and `^`, in opcode bytes that were unassigned (`$A1`, `$A3`, `$A4`, `$A5`, `$C0`, `$DE`). A file without the section or the commands is unchanged |
| 2026-12-28 | `PEfc` — articulations ([§9.26](#9-26-pefc-articulations), [Engine Spec §5.12](TAUD_ENGINE_SPEC.md#5-12-articulations)): what the commands `a`…`z` do, a chord, a table of steps, echoes and what an argument moves; the tenth Project-Data section a player must honour. Its commands take the opcode bytes `$E1`…`$FA`, which were unassigned. A file without the section or the commands is unchanged |
| 2026-12-31 | `sEdt`: a **sub-beat** row highlight ([§9.21](#9-21-sedt-song-editor-state)), the song's in the fixed block's byte 1 and a cue's in a fifth byte of its record, both reserved before. Players are unaffected |
| 2027-01-01 | Volume ranges of single volumes, 0…255, where they were steps of four ([§5.1](#volume-column)): an `Ixmp` patch's with the `W` flag, byte 23 bit 7 ([§9.11](#the-volume-range)); a metainstrument entry's with `IPit`'s **volume group** ([§9.18](#the-volume-group)); an `IMod` item's with byte 5 bit 0 ([§9.25](#9-25-imod-lane-controllers)). All three were reserved and 0, so every file written before reads as it did, and a range that steps of four can say is still written in them |
| 2027-01-02 | **Oversampling** of the equalisers, in `sMst` (byte 17) and in `IMix` `equ1`, `equ2`, `deq1` and `deq2`, and the **feedback** compressor, in `sMst` (byte 84 bit 2) and `comp` (+6), all in bytes reserved before ([§9.12](#9-12-smst-song-mastering), [§9.15](#9-15-imix-instrument-mixing-chains), [Engine Spec §12.1](TAUD_ENGINE_SPEC.md#12-1-the-mastering-chain)). Payload version 1 of `unis`, with an LFO for the centre of the detune and one for the width's, and of `verb`, whose decay has a multiplier in each of up to four bands, and a low damping. A reader that predates these finds them at a version it does not know: it keeps the piece and leaves it out of the sound |
