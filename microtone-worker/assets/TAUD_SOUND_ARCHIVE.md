# Taud Sound Archive Specification

This document defines the **Taud Sound Archive** (TSAR, `.tsar`): a library of ready-made Taud instruments and the samples they play, from which an editor imports any instrument without reading the rest. It is what a soundfont becomes when Microtone takes it into its library, and what a folder of SFZ instruments becomes; it holds everything a Taud instrument can be — sampled, layered, FM, OPL, PSG, formant and lyric instruments, keyboard maps with round robin and random zones, mixing chains, notations — which a SoundFont cannot.

An archive stores **instruments and samples, never a song**. Its instruments are Taud's own records and sections, byte for byte as the [Taud File Format](TAUD_FILE_FORMAT.md) defines them; its samples are 8-bit WAV files, stored whole. What makes it a format of its own is that its samples are **not in a sample pool**: an archive may hold any number of them, far beyond the 8 MiB a project's pool holds, and an instrument's samples are laid into a project's pool only when that instrument is imported.

- **Created** by CuriousTorvald, 2026-12-03.
- **Endianness** — little, everywhere, as in every RIFF file.
- **Character encoding** — UTF-8 for every name and string.
- **Extension** — `.tsar`.

## Conformance language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY** and **OPTIONAL**, the terms **INVALID**, **UNDEFINED BEHAVIOUR**, **IGNORED** and **RESERVED**, and the type names `U8`…`U32`, `S8`, `S16`, `F32` and `Byte[n]` mean what they mean in the [Taud File Format](TAUD_FILE_FORMAT.md#conformance-language).

## 1. The model

An archive is a list of **programs** and a list of **samples**.

A **program** is one instrument as a person picks it — *Acoustic Grand Piano*, *Strings/violin-SEC-sustain* — together with every instrument it is built from: the layers of a layered instrument, the operators of an FM rack, a formant instrument's source. It is, byte for byte, **a `.tsii` bank with its sample pool left out** ([File Format §8](TAUD_FILE_FORMAT.md#8-tsii-and-tpif)):

- its instruments are 256-byte records ([File Format §7](TAUD_FILE_FORMAT.md#7-instrument-records)) in slots numbered as a bank numbers them, its own instrument in slot 1;
- its keyboard maps, pitch extensions, mixing chains, lyrics, notations and names are the sections a `.tsii` carries — `Ixmp`, `IPit`, `IMix`, `ILyr`, `INtn`, `INam` and the rest — unchanged;
- every pointer into the pool, in a record or in a section, is an address in a pool of the program's own, its **virtual pool**, which no file stores.

What the program has in place of the pool is a **sample map**: where in its virtual pool each of the archive's samples it plays would lie. Laying the samples out as the map says rebuilds the pool, and the program becomes the `.tsii` it describes — so importing a program is importing a bank, and every rule a bank import follows, an archive import follows.

A **sample** is a recording: a WAV file of unsigned 8-bit PCM, any length, one to eight channels, stored in the archive as it would be on disk. Its bytes are already what a Taud pool holds — WAV's 8-bit PCM is unsigned with `$80` as zero, as the pool is — so a mono sample goes into a pool unchanged, and a stereo one is only split into its channels. Many programs may play one sample, and an archive stores it once.

Why a virtual pool and not a sample number in every pointer field: the fields are of three widths — 32 bits in a record and an `Ixmp` patch, 24 bits in a formant instrument's slots and in a lyric recipe — and several are not even pointers to a sample's start but windows into a long recording. A virtual pool keeps every field exactly as Taud writes it, so a program needs no relocation rules of its own, and a field Taud adds later needs none either.

## 2. File structure

A TSAR file is a RIFF file of form type `TSAR`:

```
RIFF <size> 'TSAR'
  'tsHD'           header                                  §3
  'tsPV'           provenance                              §4.1
  LIST 'INFO'      archive strings — OPTIONAL              §4.2
  'tsPI'           program index                           §5
  'tsSI'           sample index                            §6
  LIST 'prgs'
    'tsPR' …       one per program, in program order       §7
  LIST 'wavs'
    'wav ' …       one per sample, in sample order         §8
```

Every chunk is `Byte[4]` id, `U32` payload length, the payload, and one pad byte after a payload of odd length, which the length does not count — the RIFF rules. The order above is **REQUIRED**: the header first, the provenance second, both indexes before both lists, the programs and the samples each in the order their index gives. That order is what lets a reader list an archive's programs from its first few kilobytes and then read one program and its samples **by offset**, without reading anything else.

Every offset in the file is absolute, from the start of the file, and names the first byte of a chunk's header. A file is therefore at most 4 GiB, as every RIFF file is. A reader **MAY** walk the chunks rather than use the offsets; the offsets and the walk **MUST** agree, and an archive where they do not is **INVALID**.

A reader **MUST** skip a chunk it does not know by its length, anywhere in the file, and **MUST** skip the rest of a known chunk's payload beyond the fields it knows: a later version adds fields at the end.

An archive is not compressed as a whole. Its layout is made for reading a part of it; a file **MAY** travel compressed (`.tsar.gz`), and a reader decompresses it before use.

## 3. `tsHD` — header

| Offset | Type | Field |
|---|---|---|
| 0 | `U16` | Format version — 1 |
| 2 | `U16` | Flags — **RESERVED** (0) |
| 4 | `U32` | Number of programs |
| 8 | `U32` | Number of samples |
| 12 | `U16` | **Reference tempo**, BPM: the tempo the records' tempo-bound fadeouts are written for ([§7.4](#7-4-ifdt-fade-times)) |
| 14 | `U16` | **RESERVED** (0) |

A version a reader does not know is **INVALID** to it.

## 4. Provenance and archive strings

An archive is nearly always made **from** something — a SoundFont, a folder of SFZ instruments, a project — and says what, and under whose rights, in a chunk every archive carries. Its own name and a comment are optional strings beside it.

These belong to the archive and to what it was made from. An editor importing a program **MUST NOT** take any of them as the project's strings.

### 4.1 `tsPV` — provenance

REQUIRED, the second chunk of the file. Three strings, in this order, each a length and its UTF-8 bytes, with no NUL:

| Type | Field |
|---|---|
| `U16` | `a`, the length of the source in bytes, 1…65535 |
| `Byte[a]` | **Source** — the name of the file or folder the archive was converted from, as it was named, without the path to it: `GeneralUser GS v2.0.1.sf2`, `Virtual-Playing-Orchestra2`, `My song.taud` |
| `U16` | `b`, the length of the copyright in bytes, 0…65535 |
| `Byte[b]` | **Copyright** — the archive's own copyright notice: of this archive as a work, by whoever made it |
| `U32` | `c`, the length of the source notes in bytes, 0 for none |
| `Byte[c]` | **Source notes** — free text that came with the source and goes where its samples go: its copyright and licence, its credits, its read-me. Lines end with `$0A` |

The **source** is **REQUIRED** and **MUST NOT** be empty: an archive whose origin is not recorded is **INVALID**. It is a name, not a promise the file still exists or is the same: an editor **MAY** show it, and offer it when someone looks for where an instrument came from. An archive split in several because its source was too large for one ([Conversion Notes §7.9](TAUD_CONVERSION_NOTES.md#7-9-sfz-instruments)) names the same source in every part.

The **copyright** is the archive's, which is not the source's: the source's notices are its source notes, carried as they came. A producer that cannot say whose the archive is writes none (`b` = 0); an editor shows an empty copyright as *not stated*, never as *none*.

The **source notes** are what the source's authors asked to travel with their work. A producer **SHOULD** carry every notice the source has — a SoundFont's `ICOP` and `ICMT`, a library's licence and read-me files, each headed by its file name — and **MUST NOT** shorten or reword one. An editor **SHOULD** let them be read wherever the archive's programs are offered.

### 4.2 `LIST 'INFO'` — archive strings

OPTIONAL. Strings of the archive's own, as sub-chunks of a RIFF `INFO` list, each a NUL-terminated UTF-8 string: `INAM` the archive's name, as a library shows it; `ICMT` a comment; `ISFT` the program that wrote it (`sf2tsar 1`). Other `INFO` ids **MAY** appear and are **IGNORED** — `ICOP` among them: the archive's copyright is its provenance's ([§4.1](#4-1-tspv-provenance)). An archive with no `INAM` is shown by its source.

## 5. `tsPI` — program index

One entry per program, in program order, each:

| Type | Field |
|---|---|
| `U32` | Offset of the program's `tsPR` chunk |
| `U32` | **Pool size**: bytes of the program's virtual pool its map fills ([§7.2](#7-2-the-sample-map)) — the pool it needs when imported alone, before any fold ([§9](#9-importing)) |
| `U16` | MIDI bank — the SoundFont's bank number (128 for its percussion), or `$FFFF` for none |
| `U8` | MIDI program, 0…127, or `$FF` for none |
| `U8` | Flags: bit 0 = it plays a sample of more than one channel; bit 1 = it is a **drum kit**; bits 2…7 **RESERVED** |
| `U16` | Number of instrument records in the program |
| `U16` | `n`, the name's length in bytes |
| `Byte[n]` | The program's name, UTF-8 |

The number of entries is the header's. The MIDI address is what a MIDI file's bank and program changes find the program by; two programs **SHOULD NOT** share one, and a reader looking one up takes the first. A program with no MIDI address is picked by name alone.

The name is the one a person picks it by. A path is a good name — an SFZ library's programs are named by where their `.sfz` files lie (`Strings/violin-SEC-sustain`) — and an editor **MAY** show the parts as folders.

**Drum kit** says the program is a percussion kit: a General MIDI bank-128 preset, an SFZ drum kit. An editor **MAY** use it as it uses a project's own drum-kit test, to spell the instrument's notes in General MIDI drums when nothing else names a notation ([File Format §9.20](TAUD_FILE_FORMAT.md#9-20-intn-instrument-notations)).

## 6. `tsSI` — sample index

One entry per sample, in sample order — a sample's **number** is its place here, from 0 — each:

| Type | Field |
|---|---|
| `U32` | Offset of the sample's `wav ` chunk |
| `U32` | Frames |
| `U8` | Channels, 1…8 |
| `U8` | **RESERVED** (0) |
| `U32` | **Fold**: the number of a mono sample that is this one folded by its producer ([§9.3](#9-3-folding-a-multi-channel-sample)), or `$FFFFFFFF` for none |
| `U16` | `n`, the name's length in bytes |
| `Byte[n]` | The sample's name, UTF-8 |

The number of entries is the header's. Frames and channels **MUST** be the WAV's own ([§8](#8-wav-samples)), and frames × channels **MUST NOT** exceed 8 388 608 — a pool's whole size, which no instrument can play more of. A fold names a sample of one channel and as many frames; it is a sample like any other and **MAY** be played by a program in its own right.

## 7. `tsPR` — programs

A program's payload:

| Type | Field |
|---|---|
| `U16` | `n`, the number of instrument records, 1…1023 |
| `n` × 258 bytes | The records: a `U16` **slot**, 1…1023, then the 256-byte record ([File Format §7](TAUD_FILE_FORMAT.md#7-instrument-records)) |
| `U32` | `m`, the number of sample-map entries |
| `m` × 8 bytes | The sample map ([§7.2](#7-2-the-sample-map)) |
| `Byte[*]` | To the end of the chunk: the program's sections ([§7.3](#7-3-sections)) |

### 7.1 Slots and records

The slots are the program's own instrument numbers, as a bank's are, in ascending order, no two alike. **Slot 1 is the program's instrument**, and **MUST** be present: it is what the program sounds when it is picked. Any other record is there because slot 1 is built from it — a layer, an operator, a formant instrument's source, or one of those's own — and a producer **SHOULD** write no record nothing reaches from slot 1. A producer **SHOULD** number them as a bank does, the instruments a layered or FM record names in the auxiliary bin (`$100`…`$3FF`), so the `.tsii` the program describes is the bank a SoundFont conversion would have made.

Every instrument a record or a section names — a layer, an operator, a source, an `Ixmp` entry, an `IPit` or an `ILyr` entry, an `INtn` entry's instrument — is a slot of **this** program. A reference to a slot the program does not have is **INVALID**.

### 7.2 The sample map

Each entry:

| Type | Field |
|---|---|
| `U32` | **Address** in the program's virtual pool |
| `U32` | Sample number ([§6](#6-tssi-sample-index)) |

The entry says where that sample lies in the virtual pool. A sample of `c` channels and `f` frames takes `c × f` bytes there, **channel by channel**: channel *k* begins at `address + k × f`, as a pool region's channels do ([File Format §9.9](TAUD_FILE_FORMAT.md#9-9-srgn-sample-pool-regions)) — so the WAV's interleaved frames are laid out split, and a stereo patch's two pointers name the two halves ([File Format §9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records)).

Entries are in ascending address order, and no two **MAY** overlap. Every span **MUST** end at or below `$800000`, the end of a pool; the program's **pool size** in the index is the end of its last entry. A producer **SHOULD** lay them out from 0 with no gaps, so that the pool size is what the program costs.

**Every pool pointer in the program is an address in this pool**, and every span a pointer names **MUST** lie inside one channel of one map entry — the base record's sample, a formant instrument's source and consonant slots and its pool range ([File Format §7.6](TAUD_FILE_FORMAT.md#7-6-metainstrument-type-1-formant-instruments)), an `Ixmp` patch's pointer and its `s` block's ([File Format §9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records)), a lyric recipe ([File Format §9.17](TAUD_FILE_FORMAT.md#9-17-ilyr-lyric-instruments)), a pool region ([File Format §9.9](TAUD_FILE_FORMAT.md#9-9-srgn-sample-pool-regions)). A pointer may name any window of a sample — a long recording cut into instruments keeps its windows. A field that names no sample keeps the value Taud gives it: a length of 0, and a formant instrument's empty pool range, `$800000`, which no map entry can reach. A span that lies outside every entry, or across two, is **INVALID**.

The virtual pool is the program's alone. Two programs **MAY** place one sample at different addresses, and a sample **MAY** appear in a program's map more than once — never at overlapping addresses.

### 7.3 Sections

After the map, to the end of the payload, the program's sections, framed as Project Data sections are — `Byte[4]` FourCC, `U32` length, the payload, no padding ([File Format §9](TAUD_FILE_FORMAT.md#9-project-data)) — but with no Project Data magic before them.

A program **MAY** carry the sections a `.tsii` carries — the instrument- and sample-scoped ones, whose FourCCs begin with `I` or `S` ([File Format §8](TAUD_FILE_FORMAT.md#8-tsii-and-tpif)) — and the sections only an archive has: `IFdt` ([§7.4](#7-4-ifdt-fade-times)), `IMid` ([§7.5](#7-5-imid-midi-playing)), `IFld` ([§7.6](#7-6-ifld-patches-a-fold-drops)) and `IVbt` ([§7.7](#7-7-ivbt-vibrato-times)). Those are **archive-only**: they say how to import a program and how to play it from MIDI, not what the instrument is, and an import **MUST NOT** carry them into the project. Every other section means what it means in a `.tsii`, of the program's slots and its virtual pool: `INam` names the slots, `SNam` the census of spans the program's records claim, `Ixmp` maps the slots' keyboards, `IMix` holds the chains the records' byte 255 names, numbered within the program. A section of any other scope is **IGNORED**, and a reader **MUST** skip a FourCC it does not know.

Slot 1's name in `INam` **SHOULD** be the program's name in the index, or its last part when the name is a path.

### 7.4 `IFdt` — fade times

A record's volume fadeout counts **ticks** ([File Format §7.1](TAUD_FILE_FORMAT.md#volume-fadeout-bytes-172-173)), and how long a tick lasts is the song's tempo. A fade converted from a time — a SoundFont's release, an SFZ instrument's — is therefore right at one tempo only. The records carry it for the header's **reference tempo**, and this section carries the time, so that an import can write it for the tempo of the song it goes into.

The payload is a repetition of 8-byte entries:

| Type | Field |
|---|---|
| `U16` | Bits 0…9 the slot; bits 10…15 **RESERVED** (0) |
| `U16` | `$FFFF` for the record's own fadeout (bytes 172…173); otherwise the number of a patch in the slot's `Ixmp` list, counting from 0, whose `x` block holds the fadeout |
| `F32` | The fade time, in seconds, greater than 0 |

At a tempo of *B* BPM the stored fadeout is

```
stored = min(4095, max(1, round(2560 ÷ (seconds × B))))
```

with `round` to the nearest whole number, **ties to even**: the fadeout takes 1024 ÷ stored ticks, and a tick lasts 2.5 ÷ *B* seconds. A producer writes the records' fadeouts by the same formula at the reference tempo, so a reader that ignores this section imports the fade as it is at that tempo.

A fadeout no entry names is **tick-bound** — a tracker instrument's, written in ticks to begin with — and an import takes it as it stands. An entry naming a slot or a patch the program does not have, or a patch with no `x` block, is **IGNORED**, as is every entry after the first for one fadeout.

Besides the fades, only an auto-vibrato converted from a rate and a delay needs fitting, which `IVbt` carries ([§7.7](#7-7-ivbt-vibrato-times)). An envelope's node times are seconds already ([File Format §7.2](TAUD_FILE_FORMAT.md#7-2-envelopes)), so a converted attack, decay and release play as their source wrote them at any tempo. The one place a conversion may have used the reference tempo inside an envelope is the attack-click guard of [Conversion Notes §7.5](TAUD_CONVERSION_NOTES.md#7-5-the-adsr-mapping): an attack shorter than a tick is folded into the note's start. An archive keeps the envelope as it was folded at the reference tempo — so a program imported into a song much faster than that, whose tick is shorter than the attack, starts the note a little harder than converting the preset into that song directly would have.

### 7.5 `IMid` — MIDI playing

OPTIONAL, archive-only. What a MIDI conversion needs to play the program that its records do not say: the **volume** each MIDI velocity sounds at, and the **exclusive classes** that cut one note short when another starts (a closed hi-hat choking an open one). A SoundFont says both through its zones, which a program no longer has; a converter that writes a song through an archive ([§9.4](#9-4-playing-midi-through-an-archive)) reads them here.

| Type | Field |
|---|---|
| `U8` | `a`, the number of velocity curves, 1…255 |
| `a` × 128 bytes | The curves: for each, the note volume (0…255, as a pattern cell's volume) each velocity 0…127 sounds at |
| 128 bytes | For each MIDI key 0…127, the number of the curve its notes take |
| `U16` | `z`, the number of choke zones — 0 when no zone has a class |
| `z` × 6 bytes | The choke zones, in the order they are matched: `U8` lowest key, `U8` highest key, `U8` lowest velocity, `U8` highest velocity, `U16` exclusive class (0 for none) |

A note takes the class of the **first** zone whose key and velocity ranges hold it, and none when no zone does; a note starting in a class cuts short every earlier note of the same class on the same MIDI channel and program. A curve number beyond the last curve is taken as the last. A program with no `IMid` plays every velocity at the curve the SoundFont specification's default velocity-to-attenuation modulator gives ([Conversion Notes §7.4](TAUD_CONVERSION_NOTES.md#7-4-soundfont-presets-to-taud-instruments)), and chokes nothing.

### 7.6 `IFld` — patches a fold drops

OPTIONAL, archive-only. The patches that are in the program **only to carry a sample's second channel**: the base record cannot hold one, so an instrument whose own sound is stereo plays it through a patch over the same sample with an `s` block. Folded to mono ([§9.3](#9-3-folding-a-multi-channel-sample)) such a patch is the record's own sound again, and an import that folds **SHOULD** drop it — the instrument then reads as converting its source to mono would have made it.

The payload is a repetition of 4-byte entries: `U16` bits 0…9 the slot, bits 10…15 **RESERVED** (0); `U16` the number of a patch in the slot's `Ixmp` list, counting from 0, as `IFdt` counts. An entry naming no patch is **IGNORED**. An import that keeps the channels ignores the section. An instrument left with no patch has no `Ixmp` entry, and a program left with none no `Ixmp` section.

### 7.7 `IVbt` — vibrato times

OPTIONAL, archive-only. A record's auto-vibrato speed and sweep count **ticks** ([File Format §7.1](TAUD_FILE_FORMAT.md#7-1-byte-map), [Engine Specification §6.1](TAUD_ENGINE_SPEC.md#6-1-auto-vibrato)), as a fadeout does, so an auto-vibrato converted from a rate in hertz and a delay in seconds — a SoundFont's LFO on the pitch — is right at one tempo only. The records and patches carry it for the header's reference tempo, and this section carries the rate and the delay, so that an import can write them for the tempo of the song it goes into. The depth is not a time, and stays as the record or patch has it.

The payload is a repetition of 12-byte entries:

| Type | Field |
|---|---|
| `U16` | Bits 0…9 the slot; bits 10…15 **RESERVED** (0) |
| `U16` | `$FFFF` for the record's own auto-vibrato (bytes 175 and 176); otherwise the number of a patch in the slot's `Ixmp` list, counting from 0, as `IFdt` counts, whose auto-vibrato overrides the record's (its waveform byte not `$FF`) |
| `F32` | The rate, in hertz, greater than 0 |
| `F32` | The delay, in seconds, 0 or greater |

At a tempo of *B* BPM the stored speed and sweep are

```
speed = min(255, max(1, round(hz × 2560 ÷ B)))
sweep = min(255, max(0, round(delay × B ÷ 2.5)))
```

with `round` to the nearest whole number, **ties to even**: the speed runs a cycle every 1024 ÷ speed ticks, the sweep brings the depth in over that many ticks, and a tick lasts 2.5 ÷ *B* seconds. A producer writes the records' and patches' bytes by the same formulas at the reference tempo, so a reader that ignores this section imports the vibrato as it is at that tempo.

An auto-vibrato no entry names is **tick-bound**, and an import takes it as it stands. An entry naming a slot or a patch the program does not have, or a patch that does not override the record's auto-vibrato, is **IGNORED**, as is every entry after the first for one auto-vibrato.

## 8. WAV samples

Each `wav ` chunk's payload **is a WAV file**, from its `RIFF` to its last byte, as it would be written to disk: cutting the payload out gives a file any audio program opens. Its own RIFF size plus 8 **MUST** be the payload's length.

The archive wraps the file in a chunk of its own rather than placing its `RIFF` among the archive's chunks: a RIFF reader descends into a `RIFF` or a `LIST` it meets, and a WAV form inside a list is a form most readers do not expect. Wrapped, every reader steps over it by its length, and the file's bytes are still the payload's, unchanged.

The WAV **MUST** be:

- **PCM**: format tag 1, or `$FFFE` (extensible) with the PCM sub-format;
- **8 bits** per sample — unsigned, `$80` the zero level, which is WAV's own rule for 8-bit PCM and the pool's;
- of the channels and frames the sample index gives; its `data` chunk `frames × channels` bytes.

Its sample rate is the rate the recording was made or converted at. It is what a program other than an editor plays the file at; **what an instrument plays it at is the instrument's** — a record's or a patch's rate at C4 — and a reader **MUST NOT** take the WAV's rate for it. Any other chunk the WAV carries — `smpl` loop points, a `LIST 'INFO'` with its name, `cue ` points — is for other programs, and an archive reader **MUST** ignore it: the records' loop points and the index's names are the archive's.

A sample is stored **once**, however many programs play it. A producer **SHOULD NOT** store two samples with the same bytes.

## 9. Importing

To import a program is to import the `.tsii` it describes:

1. **Build its pool.** For each map entry, read the sample's `data` and lay it at the entry's address, channel by channel ([§7.2](#7-2-the-sample-map)). The pool is the program's pool size long.
2. **Fit its fades and vibratos** to the destination's tempo from its `IFdt` and `IVbt` sections ([§7.4](#7-4-ifdt-fade-times), [§7.7](#7-7-ivbt-vibrato-times)), in the records and the patches as a bank holds them, and leave the archive-only sections behind.
3. **Import the bank**: records into free slots — slot 1 into a slot a pattern can name, `$01`…`$FF` — with every reference between them rewritten, the samples into the project's pool with every pointer rewritten, the sections merged as a bank's are.

How an editor places a bank — which slots, where in its pool, what it does when the pool is full — is the editor's, and an import from an archive follows the same rules.

### 9.1 Several programs at once

An editor importing several programs **MAY** import them as one bank, their slots side by side, and **SHOULD** lay each archive sample into the project's pool **once**, every program's pointers into it going to that one copy: the archive's sample numbers say which samples are the same, where two separate imports could not.

### 9.2 What a program needs

A program's pool size is what it takes when imported alone. An editor **SHOULD** say so before it imports one that does not fit the free pool, and **MAY** use the index's pool sizes to say which programs would.

### 9.3 Folding a multi-channel sample

An editor **MAY** import a multi-channel sample as mono — a project that cannot spare the pool bytes, a player without stereo. It then plays the sample's **fold** where the sample index names one ([§6](#6-tssi-sample-index)): a mono rendition its producer made from the source at full resolution, which no editor could make again from the 8-bit channels. With no fold named, it folds the sample itself, each frame the mean of its channels' signed values (byte − 128), rounded toward negative infinity, plus 128.

Folded, a patch loses its `s` block and points at the folded span — or goes, when the program's `IFld` names it ([§7.6](#7-6-ifld-patches-a-fold-drops)) — and its own pan stays as the program has it: a producer that turned a stereo pair into one patch has already dropped the pair's pans, since the pair carries the image itself.

### 9.4 Playing MIDI through an archive

A MIDI file converted through an archive takes its instruments from the archive's programs, found by MIDI address: a bank and program change finds the program with that address, else the program at bank 0 with the same program number, else the first with that program number in any bank; a note on the percussion channel finds bank 128's program, else bank 128 program 0. Each program a song plays is imported whole, as an import from the archive would import it ([§9](#9-importing)), at the song's tempo, since a person goes on writing with it — unless asked to keep only what the song plays, or the programs whole do not fit the pool: then each program first loses the Ixmp patches no note of the song can strike (every alternative of a struck note stays), as a cleanup of unreachable patches would remove them after the import. Its `IMid` section gives the notes their volumes and their chokes.

## 10. Producing an archive

*This section is informative.*

**From a SoundFont 2.** Each preset becomes a program, named by the preset, at its bank and program: the instrument a SoundFont conversion makes of that preset alone — a bank of it, as the bank build makes for an import — with its pool laid out as the program's virtual pool. Every sample it plays, already in the shape a conversion gives it (the 32 kHz floor, the 65535-frame length, the tail trim and the 8-bit quantisation of [Conversion Notes §7.4](TAUD_CONVERSION_NOTES.md#7-4-soundfont-presets-to-taud-instruments)), becomes an archive sample, and a stereo pair one sample of two channels with its mono mix as its fold. Its release times become `IFdt` entries, an LFO on its pitch an auto-vibrato with an `IVbt` entry, and its zones' velocity curves and exclusive classes an `IMid` section. An import of a program then gives what converting the preset into the project directly would have given, at the project's tempo. A preset whose own sound is a stereo pair carries it through a patch the record cannot, which `IFld` names. A stereo pair needs no fold of its own: a conversion quantises each channel to 8 bits on its own before it mixes the two, so the fold an editor makes from the channels ([§9.3](#9-3-folding-a-multi-channel-sample)) is that mix to the bit. The source is the `.sf2`'s file name; its `INFO` list's `ICOP` and `ICMT`, and its `IENG` and `ICRD` where it has them, become the source notes.

**From SFZ instruments.** Each instrument, or each articulation of a keyswitched one, becomes a program, named by its path in the library ([Conversion Notes §7.9](TAUD_CONVERSION_NOTES.md#7-9-sfz-instruments)). Unlike a SoundFont, an archive can carry an SFZ instrument's round robins and random layers: they become overlapping patches of one instrument, in round robin or random mode ([File Format §9.10](TAUD_FILE_FORMAT.md#9-10-ixmp-instrument-extra-samples)). Each turn is built as an instrument of its own, and the turns are merged layer by layer: a layer's key × volume plane is cut at every turn's zone boundaries, and each cell lists one patch per turn, in turn order — so turns whose zones are split differently, or that reach keys the first turn does not, lose nothing. A turn that plays nothing in a cell is a **rest**: a patch over one silent frame (`$80`) under a volume envelope held at zero, so the note takes its turn and is not heard; every rest of an archive shares that one sample. A cell's list is shortened to its turns' shortest period (a region every turn plays is one patch, heard every time), and cells with the same list are merged into one rectangle, which shares one turn. Round robins of different lengths turn on their common cycle (lengths 2 and 3: six turns). Random turns keep their chances by repetition, since the engine draws evenly among the listed patches: a stretch of the random range three times as wide as another is listed three times (at most sixteen entries a cell, the nearest whole counts). An instrument's random volume and pan (`amp_random`, `pan_random`), which a SoundFont has no way to say, become its records' volume and pan swing. A library has no MIDI addresses of its own; its programs are given them in order, 128 to a bank, as one SoundFont would number them, and an instrument none of whose zones follows the keyboard's pitch and which has zones on eight keys or more is a drum kit. The source is the folder's name, and the text files the library keeps beside its instruments — `License.txt`, `readme.txt` — the source notes.

**From a project.** Any instrument of a project can become a program: itself and what it is built from, its sections, and the spans of the pool it claims — a long recording it cuts into windows as one sample.

## 11. Validity checklist

A conforming archive satisfies all of the following.

- The file is a RIFF form of type `TSAR`, its chunks in the order of [§2](#2-file-structure), every offset naming the chunk a walk finds there.
- The header's version is 1, and its counts are the numbers of programs and samples, of index entries and of chunks.
- The provenance chunk follows the header, its three lengths account for its payload, and its source is not empty.
- Every sample's WAV is 8-bit PCM of the channels and frames its index entry gives, its RIFF size and its chunk's length agree, and its frames × channels is at most 8 388 608.
- Every fold names a mono sample of as many frames.
- Every program has a record in slot 1, its slots ascending and distinct, every reference in its records and sections to one of its slots.
- Every program's map entries ascend, do not overlap and end at or below `$800000`, and the index's pool size is the end of the last.
- Every pool pointer in a program names a span inside one channel of one map entry, or no sample at all.
- Every `IFdt` time is greater than 0.
- Every `IVbt` rate is greater than 0, and every delay 0 or greater.
- Every `IMid` section has at least one curve and is as long as its counts say.

## 12. Version history

| Version | Date | Changes |
|---|---|---|
| 1 | 2026-12-03 | First version (draft for review). |
