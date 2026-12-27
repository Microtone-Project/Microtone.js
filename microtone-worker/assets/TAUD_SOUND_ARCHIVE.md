# Taud Sound Archive Specification

This document defines the **Taud Sound Archive** (TSAR, `.tsar`): a library of ready-made Taud instruments and the samples they play, from which an editor imports any instrument without reading the rest. It is what a soundfont becomes when Microtone takes it into its library, and what a folder of SFZ instruments becomes; it holds everything a Taud instrument can be — sampled, layered, FM, OPL, PSG, formant and lyric instruments, keyboard maps with round robin and random zones, mixing chains, notations — which a SoundFont cannot.

An archive stores **instruments and samples, never a song**. Its instruments are Taud's own records and sections, byte for byte as the [Taud File Format](TAUD_FILE_FORMAT.md) defines them; its samples are 8- or 16-bit WAV files, stored **whole and as they were recorded** — never cut to a length, resampled or shaped to fit a pool. What makes it a format of its own is that its samples are **not in a sample pool**: an archive may hold any number of them, of any length, far beyond the 256 MiB a project's pool holds at most, and an instrument's samples are fitted and laid into a project's pool only when that instrument is imported ([§9.4](#9-4-fitting-the-samples)).

An archive is written for engines that do not exist yet as much as for the one that does. What today's Taud cannot play — a sample longer than 65535 frames, a rate above 65535 Hz, 16 bits a sample, the source's own synthesis parameters ([§7.9](#7-9-isrc-source-zones)) — an archive keeps rather than drops, and an import makes of it what the engine it imports for can play.

- **Created** by CuriousTorvald, 2026-12-03.
- **Endianness** — little, everywhere, as in every RIFF file.
- **Character encoding** — UTF-8 for every name and string.
- **Extension** — `.tsar`.

## Conformance language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY** and **OPTIONAL**, the terms **INVALID**, **UNDEFINED BEHAVIOUR**, **IGNORED** and **RESERVED**, and the type names `U8`…`U32`, `S8`, `S16`, `F32` and `Byte[n]` mean what they mean in the [Taud File Format](TAUD_FILE_FORMAT.md#conformance-language).

## 1. The model

An archive is a list of **programs** and a list of **samples**.

A **program** is one instrument as a person picks it — *Acoustic Grand Piano*, *Strings/violin-SEC-sustain* — together with every instrument it is built from: the layers of a layered instrument, the operators of an FM rack, a formant instrument's source. Its release instrument, sounded as a note is let go ([File Format §9.22](TAUD_FILE_FORMAT.md#9-22-irel-release-triggers)), is one of them too, and so are its **controller layers** ([§7.10](#7-10-ictl-controller-layers)): what its source sounds only where a controller says, kept for an engine that plays controllers. It is, byte for byte, **a `.tsii` bank with its sample pool left out** ([File Format §8](TAUD_FILE_FORMAT.md#8-tsii-and-tpif)):

- its instruments are 256-byte records ([File Format §7](TAUD_FILE_FORMAT.md#7-instrument-records)) in slots numbered as a bank numbers them, its own instrument in slot 1;
- its keyboard maps, pitch extensions, mixing chains, lyrics, notations, release triggers and names are the sections a `.tsii` carries — `Ixmp`, `IPit`, `IMix`, `ILyr`, `INtn`, `IRel`, `INam` and the rest — unchanged;
- every pointer into the pool, in a record or in a section, is an address in a pool of the program's own, its **virtual pool**, which no file stores; its addresses count **frames** of one channel, whatever a sample's resolution;
- where a sample's length, loop points or rate do not fit a record's or a patch's 16-bit fields, the fields hold them clamped and `IGeo` holds them whole ([§7.8](#7-8-igeo-sample-geometry)).

What the program has in place of the pool is a **sample map**: where in its virtual pool each of the archive's samples it plays would lie. Laying the samples out as the map says — fitted, where a sample is too long or the pool too small ([§9.4](#9-4-fitting-the-samples)) — rebuilds the pool, and the program becomes the `.tsii` it describes — so importing a program is importing a bank, and every rule a bank import follows, an archive import follows.

A **sample** is a recording: a WAV file of unsigned 8-bit or signed 16-bit PCM, any length, one to eight channels, at its own rate, stored in the archive as it would be on disk. An 8-bit sample's bytes are already what a Taud pool holds — WAV's 8-bit PCM is unsigned with `$80` as zero, as the pool is — and a 16-bit one comes to them by its top byte ([§9.4](#9-4-fitting-the-samples)), raised to full scale first where a producer reduces it ([§8.1](#8-1-eight-bits-at-full-scale)). Many programs may play one sample, and an archive stores it once, whole: a program that plays only part of it names a **window** of it.

Why a virtual pool and not a sample number in every pointer field: the fields are of three widths — 32 bits in a record and an `Ixmp` patch, 24 bits in a formant instrument's slots and in a lyric recipe — and several are not even pointers to a sample's start but windows into a long recording. A virtual pool keeps every field exactly as Taud writes it, so a program needs no relocation rules of its own, and a field Taud adds later needs none either.

## 2. File structure

A TSAR file is an **RF64** file of form type `TSAR` — RIFF with its sizes and offsets 64 bits wide (EBU Tech 3306), so that an archive is not held to the 4 GiB a RIFF file is: an orchestral library is larger than that.

```
RF64 $FFFFFFFF 'TSAR'
  'ds64'           sizes beyond 32 bits                    §2.1
  'tsHD'           header                                  §3
  'tsPV'           provenance                              §4.1
  LIST 'INFO'      archive strings — OPTIONAL              §4.2
  'tsPI'           program index                           §5
  'tsSI'           sample index                            §6
  LIST 'prgs'
    'tsPR' …       one per program, in program order       §7
  LIST 'wavs'
    'wav ' …       one per sample, in sample order         §8
  'DOCU' …         format documents — OPTIONAL             §4.3
```

Every chunk is `Byte[4]` id, `U32` payload length, the payload, and one pad byte after a payload of odd length, which the length does not count — the RIFF rules, but for the sizes `ds64` gives ([§2.1](#2-1-ds64-sizes-beyond-32-bits)). The order above is **REQUIRED**: `ds64` first, as RF64 has it, the header second, the provenance third, both indexes before both lists, the programs and the samples each in the order their index gives, and the documents, if any, last. That order is what lets a reader list an archive's programs from its first few kilobytes and then read one program and its samples **by offset**, without reading anything else.

Every offset in the file is absolute, from the start of the file, a `U64`, and names the first byte of a chunk's header. A reader **MAY** walk the chunks rather than use the offsets; the offsets and the walk **MUST** agree, and an archive where they do not is **INVALID**.

The form is RF64 whatever the archive's size: a writer does not choose between RIFF and RF64 by how much it has to write, and a reader of version 3 knows every offset's width before it reads one. A file of version 1 or 2 is a RIFF file (`RIFF <size> 'TSAR'`, no `ds64`, every offset a `U32`; [§12](#12-version-history)); a version 3 header in a RIFF form, or an earlier one in an RF64 form, is **INVALID**.

### 2.1 `ds64` — sizes beyond 32 bits

REQUIRED, the first chunk of the file, laid out as EBU Tech 3306 lays it out:

| Type | Field |
|---|---|
| `U64` | **RIFF size**: the file's length less 8 |
| `U64` | Data size — 0: an archive has no `data` chunk |
| `U64` | Sample count — 0 |
| `U32` | `t`, the number of table entries |
| `t` × 12 bytes | The table: `Byte[4]` a chunk id, `U64` that chunk's payload length |

The form's own size field is always `$FFFFFFFF`; its size is the RIFF size here. A chunk whose payload is longer than `$FFFFFFFE` bytes — in practice the samples' list — writes `$FFFFFFFF` as its length and takes its length from the table: the *n*-th such chunk at the top level of the file, in file order, takes the *n*-th entry, whose id **MUST** be the chunk's. Only a top-level chunk **MAY** do so. Every chunk inside a list is at most `$FFFFFFFE` bytes long — a sample is a WAV file, which is never longer — and so is every chunk §3 to §7 defines. A writer **SHOULD** leave the table empty when no chunk needs it.

A reader **MUST** skip a chunk it does not know by its length, anywhere in the file, and **MUST** skip the rest of a known chunk's payload beyond the fields it knows: a later version adds fields at the end.

An archive is not compressed as a whole. Its layout is made for reading a part of it; a file **MAY** travel compressed (`.tsar.gz`), and a reader decompresses it before use.

## 3. `tsHD` — header

| Offset | Type | Field |
|---|---|---|
| 0 | `U16` | Format version — 3 ([§12](#12-version-history) for versions 1 and 2) |
| 2 | `U16` | **Losses**: what the samples have lost on the way from their recordings ([§3.1](#3-1-losses)) |
| 4 | `U32` | Number of programs |
| 8 | `U32` | Number of samples |
| 12 | `U16` | **Reference tempo**, BPM: the tempo the records' tempo-bound fadeouts are written for ([§7.4](#7-4-ifdt-fade-times)) |
| 14 | `U16` | **RESERVED** (0) |

A version a reader does not know is **INVALID** to it.

### 3.1 Losses

A set of bits, each a way the archive's samples may be worse than the recordings they were made from. A producer sets the bits for what it did to a sample and for what it knows was done before it, so that an editor can say an archive is not as good as its source, and a producer can tell a degraded archive from an original.

| Bit | Mask | Loss |
|---|---|---|
| 7 | `$80` | **Truncated, loop synthesized**: a sample was cut short and given a loop synthesized near the cut, having none it could keep |
| 6 | `$40` | **Lossy source**: a sample was decoded from a lossy compression — Ogg Vorbis, MP3, Opus, a compressed SoundFont |
| 5 | `$20` | **Reduced to 8 bits**: a sample is stored in 8 bits and its source had more |
| 4 | `$10` | **Downsampled**: a sample is stored at a lower rate than its source's |
| 3 | `$08` | **Fewer channels**: a sample is stored with fewer channels than its source had — a stereo recording folded to mono, channels after the first two left out |
| 2 | `$04` | **Filtered**: a sample's bandwidth was reduced, or its sound otherwise filtered, beyond the anti-alias filter of a downsample |
| 1 | `$02` | **Clipped**: a sample's peaks were clipped — values beyond the range it is stored in, set to its limits |
| 0 | `$01` | **More**: the high byte carries further marks |
| 8 | `$0100` | **Cut after its loop**: a sample was cut short after the end of its own loop — forward or ping-pong, never a one-shot's, which plays to its end — a loop a note plays for as long as it sounds — the frames cut were never heard, and nothing audible is lost |
| 9…15 | | **RESERVED** (0) |

A bit says that at least one sample of the archive has that loss, not which, nor by how much. Losses only accumulate: a producer that makes an archive from another — a minified archive from its original — or from a source that records losses of its own **MUST** keep them and add its own, and no step clears a bit, since nothing a later step does gives a sample back what it lost. A clear bit is no promise: it says only that no producer recorded that loss, and an archive written before the field existed carries 0.

Bit 0 is set exactly when a bit of the high byte is, and a reader that finds it clear **MUST** ignore the high byte. The high byte's marks are what an editor need not warn of: bit 8 is a change, not a loss of sound. None of these is a loss: widening a sample to more bits; rounding 24-bit or floating-point audio to 16 bits, the format's finest (what goes beyond the 16-bit range in it is clipped, bit 1); a fold the sample index names beside the sample it folds ([§9.3](#9-3-folding-a-multi-channel-sample)), since that sample stays. A reader **MUST NOT** refuse an archive for its losses; an editor **MAY** show them where it shows the archive's provenance.

## 4. Provenance, archive strings and documents

An archive is nearly always made **from** something — a SoundFont, a folder of SFZ instruments, a project — and says what, and under whose rights, in a chunk every archive carries. Its own name and a comment are optional strings beside it, and the documents that describe the format may travel with it.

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

OPTIONAL. Strings of the archive's own, as sub-chunks of a RIFF `INFO` list, each a NUL-terminated UTF-8 string: `INAM` the archive's name, as a library shows it; `ICMT` a comment; `ISFT` the program that wrote it (`sf2tsar 3`, `sfz2tsar 2`, `exs2tsar 2`). Other `INFO` ids **MAY** appear and are **IGNORED** — `ICOP` among them: the archive's copyright is its provenance's ([§4.1](#4-1-tspv-provenance)). An archive with no `INAM` is shown by its source.

### 4.3 `DOCU` — format documents

OPTIONAL, any number of them, after the samples' list. Each is a document that describes the format, carried so that an archive explains itself to whoever finds it without the program that made it:

| Type | Field |
|---|---|
| `U16` | `n`, the length of the name in bytes |
| `Byte[n]` | The document's file name, UTF-8: `TAUD_SOUND_ARCHIVE.md` |
| `Byte[*]` | To the end of the chunk: the document, a gzip stream (RFC 1952) of its UTF-8 text |

A producer **SHOULD** carry this specification and the [Taud File Format](TAUD_FILE_FORMAT.md) its programs' records and sections are written in, in that order, as they stood when it wrote the archive; Microtone always writes both. A reader **MUST NOT** need a document to read the archive: what the format is, is this specification's to say, and a document carried in a file is only a copy of it. An editor **MAY** offer the documents to be read or saved, and **SHOULD** keep them in an archive it rewrites. Of two documents with one name, the first counts.

## 5. `tsPI` — program index

One entry per program, in program order, each:

| Type | Field |
|---|---|
| `U64` | Offset of the program's `tsPR` chunk |
| `U32` | **Pool size**: the pool bytes the program takes when imported alone, its samples fitted to a sample's length limit but not to a pool ([§9.4](#9-4-fitting-the-samples)), before any fold — what it costs at most, and so whether it fits as it is ([§9.2](#9-2-what-a-program-needs)); a window given a long loop takes less than a whole 65535 frames, and a window only its controller layers play ([§7.10](#7-10-ictl-controller-layers)) takes nothing |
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
| `U64` | Offset of the sample's `wav ` chunk |
| `U32` | Frames |
| `U8` | Channels, 1…8 |
| `U8` | **RESERVED** (0) |
| `U32` | **Fold**: the number of a mono sample that is this one folded by its producer ([§9.3](#9-3-folding-a-multi-channel-sample)), or `$FFFFFFFF` for none |
| `U16` | `n`, the name's length in bytes |
| `Byte[n]` | The sample's name, UTF-8 |

The number of entries is the header's. Frames and channels **MUST** be the WAV's own ([§8](#8-wav-samples)). There is no limit on a sample's length but the file's: fitting it to what an engine plays is an import's work ([§9.4](#9-4-fitting-the-samples)). A fold names a sample of one channel and as many frames; it is a sample like any other and **MAY** be played by a program in its own right.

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

The slots are the program's own instrument numbers, as a bank's are, in ascending order, no two alike. **Slot 1 is the program's instrument**, and **MUST** be present: it is what the program sounds when it is picked. Any other record is there because slot 1 is built from it — a layer, an operator, a formant instrument's source, or one of those's own — or because it is a controller layer ([§7.10](#7-10-ictl-controller-layers)) or one of its own, and a producer **SHOULD** write no record that neither slot 1 nor `ICtl` reaches. A producer **SHOULD** number them as a bank does, the instruments a layered or FM record names in the auxiliary bin (`$100`…`$3FF`), so the `.tsii` the program describes is the bank a SoundFont conversion would have made.

Every instrument a record or a section names — a layer, an operator, a source, an `Ixmp` entry, an `IPit` or an `ILyr` entry, an `INtn` entry's instrument, both instruments of an `IRel` entry — is a slot of **this** program. A reference to a slot the program does not have is **INVALID**.

### 7.2 The sample map

Each entry:

| Type | Field |
|---|---|
| `U32` | **Address** in the program's virtual pool |
| `U32` | Sample number ([§6](#6-tssi-sample-index)) |

The entry says where that sample lies in the virtual pool. A sample of `c` channels and `f` frames takes `c × f` addresses there — one a frame of one channel, at 8 bits or 16 — **channel by channel**: channel *k* begins at `address + k × f`, as a pool region's channels do ([File Format §9.9](TAUD_FILE_FORMAT.md#9-9-srgn-sample-pool-regions)) — so the WAV's interleaved frames are laid out split, and a stereo patch's two pointers name the two halves ([File Format §9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records)).

Entries are in ascending address order, and no two **MAY** overlap; the last **MUST** end at or below `$FFFFFFFF`. A producer **SHOULD** lay them out from 0 with no gaps, **in the order a conversion of the source would have pooled them** — the order its records and patches first play them in — since an import lays the windows out in that order ([§9.4](#9-4-fitting-the-samples)). In a program with a formant instrument, no entry **MAY** cover the address `$800000`, the instrument's empty pool range.

**Every pool pointer in the program is an address in this pool**, and every span a pointer names **MUST** lie inside one channel of one map entry — the base record's sample, a formant instrument's source and consonant slots and its pool range ([File Format §7.6](TAUD_FILE_FORMAT.md#7-6-metainstrument-type-1-formant-instruments)), an `Ixmp` patch's pointer and its `s` block's ([File Format §9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records)), a lyric recipe ([File Format §9.17](TAUD_FILE_FORMAT.md#9-17-ilyr-lyric-instruments)), a pool region ([File Format §9.9](TAUD_FILE_FORMAT.md#9-9-srgn-sample-pool-regions)). A pointer may name any window of a sample — a long recording cut into instruments keeps its windows. A field that names no sample keeps the value Taud gives it: a length of 0, and a formant instrument's empty pool range, `$800000`. A span that lies outside every entry, or across two, is **INVALID**.

The virtual pool is the program's alone. Two programs **MAY** place one sample at different addresses, and a sample **MAY** appear in a program's map more than once — never at overlapping addresses.

### 7.3 Sections

After the map, to the end of the payload, the program's sections, framed as Project Data sections are — `Byte[4]` FourCC, `U32` length, the payload, no padding ([File Format §9](TAUD_FILE_FORMAT.md#9-project-data)) — but with no Project Data magic before them.

A program **MAY** carry the sections a `.tsii` carries — the instrument- and sample-scoped ones, whose FourCCs begin with `I` or `S` ([File Format §8](TAUD_FILE_FORMAT.md#8-tsii-and-tpif)) — and the sections only an archive has: `IFdt` ([§7.4](#7-4-ifdt-fade-times)), `IMid` ([§7.5](#7-5-imid-midi-playing)), `IFld` ([§7.6](#7-6-ifld-patches-a-fold-drops)), `IVbt` ([§7.7](#7-7-ivbt-vibrato-times)), `IGeo` ([§7.8](#7-8-igeo-sample-geometry)), `ISrc` ([§7.9](#7-9-isrc-source-zones)) and `ICtl` ([§7.10](#7-10-ictl-controller-layers)). Those are **archive-only**: they say how to import a program, how to play it from MIDI and what it was made from, not what the instrument is in a project, and an import **MUST NOT** carry them into the project. Every other section means what it means in a `.tsii`, of the program's slots and its virtual pool: `INam` names the slots, `SNam` the census of spans the program's records claim, `Ixmp` maps the slots' keyboards, `IMix` holds the chains the records' byte 255 names, numbered within the program. A section of any other scope is **IGNORED**, and a reader **MUST** skip a FourCC it does not know.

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

A fadeout no entry names is **tick-bound** — a tracker instrument's, written in ticks to begin with — or 0, a sound whose release is in its volume envelope ([Conversion Notes §7.5](TAUD_CONVERSION_NOTES.md#7-5-the-adsr-mapping)), and an import takes it as it stands. A program none of whose sounds fades has no `IFdt` section. An entry naming a slot or a patch the program does not have, or a patch with no `x` block, is **IGNORED**, as is every entry after the first for one fadeout.

Besides the fades, only an auto-vibrato converted from a rate and a delay needs fitting, which `IVbt` carries ([§7.7](#7-7-ivbt-vibrato-times)). An envelope's node times are seconds already ([File Format §7.2](TAUD_FILE_FORMAT.md#7-2-envelopes)), so a converted attack, decay and release play as their source wrote them at any tempo. The one place a conversion may have used the reference tempo inside an envelope is the attack-click guard of [Conversion Notes §7.5](TAUD_CONVERSION_NOTES.md#7-5-the-adsr-mapping): an attack shorter than a tick is folded into the note's start. An archive keeps the envelope as it was folded at the reference tempo — so a program imported into a song much faster than that, whose tick is shorter than the attack, starts the note a little harder than converting the preset into that song directly would have.

### 7.5 `IMid` — MIDI playing

OPTIONAL, archive-only. What a MIDI conversion needs to play the program that its records do not say: the **volume** each MIDI velocity sounds at, and the **exclusive classes** that cut one note short when another starts (a closed hi-hat choking an open one). A SoundFont says both through its zones, which a program no longer has; a compiler that writes a song through an archive ([§9.5](#9-5-playing-midi-through-an-archive)) reads them here.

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

### 7.8 `IGeo` — sample geometry

OPTIONAL, archive-only. A record's and a patch's sample fields are 16 bits wide — length, play start, loop start and end, rate ([File Format §7.1](TAUD_FILE_FORMAT.md#7-1-byte-map), [§9.11](TAUD_FILE_FORMAT.md#9-11-ixmp-patch-records)) — and a sample an archive keeps whole may need more. Where one of them does not fit, the field holds it clamped to `$FFFF`, and this section holds all five as they are.

The payload is a repetition of 24-byte entries:

| Type | Field |
|---|---|
| `U16` | Bits 0…9 the slot; bits 10…15 **RESERVED** (0) |
| `U16` | `$FFFF` for the record's own sample; otherwise the number of a patch in the slot's `Ixmp` list, counting from 0, as `IFdt` counts |
| `U32` | Length, frames |
| `U32` | Play start, frames |
| `U32` | Loop start, frames |
| `U32` | Loop end, frames |
| `U32` | Rate, Hz: the sample's rate at C4, as the record's or patch's field |

A producer **SHOULD** write an entry only where a value exceeds `$FFFF`; where there is none, the 16-bit fields say it. A reader takes the entry's values in place of the fields' — every one of the five, as the entry has them. An entry naming a slot or a patch the program does not have, or one with no sample, is **IGNORED**, as is every entry after the first for one record or patch.

### 7.9 `ISrc` — source zones

OPTIONAL, archive-only. The **source's own parameters** for each record and patch it made: what the source said, as it said it, for an engine or an editor that can make more of them than a conversion did. An import that takes a program in with its controllers reads from it what they move ([§9.7](#9-7-controllers)); no other reads any of it. A producer **SHOULD** write it, and **MUST NOT** write anything into it that the source did not say.

The payload is a table of zones, then entries naming them:

| Type | Field |
|---|---|
| `U16` | `z`, the number of zones |
| `z` × zone | The zones, each as below |
| `Byte[*]` | To the end: 6-byte entries — `U16` bits 0…9 the slot, or 0 for the **program's own** (below), bits 10…15 **RESERVED** (0); `U16` `$FFFF` for the record, else the number of a patch in the slot's `Ixmp` list, as `IFdt` counts; `U16` the number of a zone in the table |

A zone:

| Type | Field |
|---|---|
| `U8` | **Kind**: 1 = a SoundFont 2 zone, 2 = an SFZ region, 3 = an EXS24 zone, 4 = an EXS24 file's own blocks, 5 = an SFZ file's curves. A reader **MUST** skip a zone of a kind it does not know (its lengths below still frame it) |
| `U8` | The sample's original key, 0…127, or 255 for none |
| `S8` | The sample's pitch correction, cents |
| `U8` | **RESERVED** (0) |
| `U16` | `gi`, the number of the instrument level's generators |
| `U16` | `gp`, the number of the preset level's generators |
| `U16` | `mi`, the number of the instrument level's modulators |
| `U16` | `mp`, the number of the preset level's modulators |
| (`gi` + `gp`) × 4 bytes | The generators, the instrument level's first: `U16` the generator, `U16` its amount as the SoundFont stores it (a signed amount two's-complement, a range low \| high × 256) |
| (`mi` + `mp`) × 10 bytes | The modulators, the instrument level's first: `U16` source, `U16` destination, `S16` amount, `U16` amount source, `U16` transform — the SoundFont's own words |

Kinds 2 to 5 carry a source that has no generators, in its own words, as a byte string in the generator words: `gi` counts four-byte words holding a `U32` length, that many bytes and zeros to the word; `gp`, `mi` and `mp` are 0. An SFZ region's bytes are its opcodes after its headers' inheritance and `#define`s, one `opcode=value` line each, UTF-8 — followed, where a `<control>` header gave a controller its initial value, by a line `<control>` and the `set_ccN` and `set_hdccN` opcodes in force at the region, as the file wrote them; an EXS24 zone's are its zone block, then its group's block (none for a zone of no group), each whole, as the file has them. The original key is the region's or zone's root key.

What a source says of the whole instrument rather than of a zone is the **program's own**, on an entry of slot 0 with patch `$FFFF`, its original key 255: an EXS24 file's own blocks (kind 4) — every block that is neither a zone, a group nor a sample, the instrument's and the parameters' among them, whole and in file order: the modulation matrix, the envelopes and the LFOs are there — and an SFZ file's `<curve>` headers (kind 5), each a line `<curve>` and its opcodes, one `opcode=value` line each, in file order: the curves a `…_curveccN` opcode names. A program has at most one of each.

For a SoundFont, a level's generators are its zone's merged over its global zone (the zone's own value where it has one, SoundFont 2.04 §9.4), less `instrument` (41) and `sampleID` (53), which name the font's own records and are the archive's map's to say. A level's modulators are its global zone's, but where the zone has one with the same source, destination and amount source, the zone's (SoundFont 2.04 §9.5.1). Generators are in ascending order. Zones with the same bytes are stored once.

### 7.10 `ICtl` — controller layers

OPTIONAL, archive-only. The program's **controller layers**: what its source sounds only where a MIDI controller says — an SFZ region under `locc`/`hicc` that its controllers' initial values keep silent, one a controller's move sounds (`on_locc`/`on_hicc`), one under `lochanaft`/`lopolyaft`; an EXS24 group a controller enables away from its rest. A program that left them out would lose their samples to every later engine; a program that played them as ordinary zones would sound them where its source does not. So each is an instrument of the program's own, built as any of its instruments is — its own turns ([§10](#10-producing-an-archive)), its zones' `ISrc` entries — that **nothing reaches from slot 1**, named here with the conditions it sounds under:

| Type | Field |
|---|---|
| `Byte[*]` | To the end: entries, each as below |

An entry:

| Type | Field |
|---|---|
| `U16` | Bits 0…9 the **owner**: the slot whose notes and lane the layer answers to — slot 1. Bits 10…15 **RESERVED** (0) |
| `U16` | Bits 0…9 the **layer**: the slot of its instrument, in the auxiliary bin. Bits 10…15 **RESERVED** (0) |
| `U8` | **How** it sounds: 0 = with the owner's note, at its key and velocity, while every condition holds; 1 = as the owner's note is let go, while every condition holds — a release instrument ([File Format §9.22](TAUD_FILE_FORMAT.md#9-22-irel-release-triggers)), by the flags and decay below; 2 = when a controller moves into a **trigger** condition, while every other condition holds |
| `U8` | For a layer of kind 1, `IRel`'s flags (bit 0 sounded by any let-go, bit 1 its level judged as the note stood); else 0 |
| `U16` | For a layer of kind 1, `IRel`'s decay (sixteenths of a decibel per second held); else 0 |
| `U8` | `n`, the number of conditions |
| `n` × 4 bytes | The conditions: `U8` the **source** in bits 0…6 — 0 a MIDI control change, 1 channel aftertouch, 2 polyphonic aftertouch (the note's own key) — and in bit 7 the **trigger** mark; `U8` the controller number for a control change, else 0; `U8` the lowest value and `U8` the highest, 0…127, both included |

A condition holds while its source's value lies in its range. A source given as a fraction of its 0…127 range (SFZ's `lohdccN`) is rounded inward to the whole values it admits; the exact words are in the zones' `ISrc` entries, which an engine that can do more **SHOULD** read. A range every value meets is left out, so a layer of kind 0 or 1 has at least one condition and a layer of kind 2 at least one trigger. A reader that does not know an entry's kind or a condition's source **MUST NOT** sound the layer.

A zone that sounds at its controllers' initial values is in the program's own instruments even where a controller could silence it (an SFZ `hicc64=63`): it plays today, and its `ISrc` entry says what would silence it.

**An import plays the controller layers or leaves them out.** One that takes a program in with its controllers makes them layers of it ([§9.7](#9-7-controllers)). In any other their slots and everything only they reach — their layers, their patches, their names in `INam` — are dropped before anything is fitted, and the program is the bank it would be without them, to the byte. A producer **MUST** lay a layer's slots out of the way of the program's own — after everything slot 1 and its release instrument reach — and lay their samples in the virtual pool after the program's own, and **MUST NOT** count them in `SNam`, the index's pool size, `IMid` or anything else the program's own instruments read.

## 8. WAV samples

Each `wav ` chunk's payload **is a WAV file**, from its `RIFF` to its last byte, as it would be written to disk: cutting the payload out gives a file any audio program opens. Its own RIFF size plus 8 **MUST** be the payload's length.

The archive wraps the file in a chunk of its own rather than placing its `RIFF` among the archive's chunks: a RIFF reader descends into a `RIFF` or a `LIST` it meets, and a WAV form inside a list is a form most readers do not expect. Wrapped, every reader steps over it by its length, and the file's bytes are still the payload's, unchanged.

The WAV **MUST** be:

- **PCM**: format tag 1, or `$FFFE` (extensible) with the PCM sub-format;
- **8 bits** per sample — unsigned, `$80` the zero level, which is WAV's own rule for 8-bit PCM and the pool's — or **16 bits**, signed, as WAV has them;
- of the channels and frames the sample index gives; its `data` chunk `frames × channels` bytes.

Its sample rate is the rate the recording was made at — an archive does not resample. It is what a program other than an editor plays the file at; **what an instrument plays it at is the instrument's** — a record's or a patch's rate at C4 — and a reader **MUST NOT** take the WAV's rate for it. Any other chunk the WAV carries — `smpl` loop points, a `LIST 'INFO'` with its name, `cue ` points — is for other programs, and an archive reader **MUST** ignore it: the records' loop points and the index's names are the archive's.

A sample is stored **once**, however many programs play it. A producer **SHOULD NOT** store two samples with the same bytes.

### 8.1 Eight bits at full scale

A recording made quietly keeps little of itself in eight bits: one whose loudest frame lies 42 dB below full scale has one step either side of zero to say everything with, and its top byte is mostly noise. So a producer that reduces a sample to 8 bits — makes an 8-bit archive from deeper recordings ([§10](#10-producing-an-archive)), or minifies a 16-bit one — **SHOULD** first raise it to full scale, and lower the initial attenuation of every record and patch that plays it by as much ([File Format §7.10](TAUD_FILE_FORMAT.md#7-10-the-decibel-octet-table)): the instrument then sounds as loud as it did, its sample with all eight bits. The reference producers do it this way:

1. **The gain** is a whole number of eighths of a decibel, the unit the decibel octet table counts in everywhere, and is chosen once for a sample, from its largest 16-bit magnitude over the frames any program plays and from the attenuation octets of all their players (octet 0, *unset*, counts as 159, unity). The candidates are the eight largest gains that keep that magnitude within 32767, and the one chosen leaves the fewest eighths of a decibel that the players' octets, each counted once, cannot take back exactly — the larger on a tie. Where the attenuation falls into the table's coarser steps (whole decibels below −24 dB), that keeps the level exact at the cost of up to a decibel of headroom. A sample already within an eighth of full scale, or silent, is not raised.
2. **The frames** are each multiplied by the gain, rounded half away from zero, held to 16 bits, and only then taken by their top byte. Samples that play together — a window's two channels — share one gain.
3. **The players**: a record's or patch's own octet becomes the octet whose level is its old one less the gain (the nearest, the louder on a tie). A patch without an `x` block played its record's octet; where that octet less its own sample's gain is no longer the record's new one, it is given an `x` block of its own, with its record's fadeout, filter and the new attenuation, and an `IFdt` entry with its record's fade time ([§7.4](#7-4-ifdt-fade-times)). A silent sample's players are left as they are.

A sample that is already 8-bit is not raised: nothing below its eight bits is left to bring up. A 16-bit archive keeps its samples as they came.

## 9. Importing

To import a program is to import the `.tsii` it describes:

1. **Fit its fades and vibratos** to the destination's tempo from its `IFdt` and `IVbt` sections ([§7.4](#7-4-ifdt-fade-times), [§7.7](#7-7-ivbt-vibrato-times)), in the records and the patches as a bank holds them, and leave the archive-only sections behind — and with them its controller layers ([§7.10](#7-10-ictl-controller-layers)), unless it takes the program in with its controllers ([§9.7](#9-7-controllers)).
2. **Build its pool.** Read each window its records and patches play out of the samples the map lays out, fit them ([§9.4](#9-4-fitting-the-samples)), and lay them into a pool of the program's own, every pointer and sample field rewritten to match.
3. **Hand its level to the knobs** ([§9.6](#9-6-the-level-at-the-knob)).
4. **Import the bank**: records into free slots — slot 1 into a slot a pattern can name, `$01`…`$FF` — with every reference between them rewritten, the samples into the project's pool with every pointer rewritten, the sections merged as a bank's are.

How an editor places a bank — which slots, where in its pool, what it does when the pool is full — is the editor's, and an import from an archive follows the same rules.

### 9.1 Several programs at once

An editor importing several programs **MAY** import them as one bank, their slots side by side, and **SHOULD** lay each archive sample into the project's pool **once**, every program's pointers into it going to that one copy: the archive's sample numbers say which samples are the same, where two separate imports could not.

### 9.2 What a program needs

A program's pool size is what it takes when imported alone, its samples as long as an engine plays. Programs whose pool sizes together exceed the room the destination has left are shrunk to fit it ([§9.4](#9-4-fitting-the-samples)); an editor **SHOULD** say so before it imports them, and **MAY** use the index's pool sizes to say which programs would fit as they are.

### 9.3 Folding a multi-channel sample

An editor **MAY** import a multi-channel sample as mono — a project that cannot spare the pool bytes, a player without stereo. It then plays the sample's **fold** where the sample index names one ([§6](#6-tssi-sample-index)): a mono rendition its producer made from the source at full resolution. With no fold named, it folds the window itself, before it is fitted: of a 16-bit sample, each frame the mean of its two channels' values rounded toward negative infinity, then its top byte plus 128 — what a conversion of the source does; of an 8-bit one, the mean of the channels' signed values (byte − 128), rounded toward negative infinity, plus 128, which is at most one step from the conversion's. A loop synthesized over a fold ([§9.4](#9-4-fitting-the-samples)) is searched for in the folded frames.

Folded, a patch loses its `s` block and points at the folded span — or goes, when the program's `IFld` names it ([§7.6](#7-6-ifld-patches-a-fold-drops)) — and its own pan stays as the program has it: a producer that turned a stereo pair into one patch has already dropped the pair's pans, since the pair carries the image itself.

### 9.4 Fitting the samples

A project's pool holds 8-bit samples, at most 65535 frames each and 256 MiB in all ([File Format §3](TAUD_FILE_FORMAT.md#3-sample-and-instrument-image): 8 MiB, growing by doubling as it fills); an archive's samples are any length and any resolution. An import **fits** what it lays out, by the same rules a SoundFont conversion fits its samples ([Conversion Notes §7.4](TAUD_CONVERSION_NOTES.md#7-4-soundfont-presets-to-taud-instruments)), so that a program imported from an archive is the instrument converting its source directly would have made:

1. **Windows.** Each record and patch plays a **window**: a span of one channel of one sample (a patch's `s` block adds its second channel's), its geometry from `IGeo` where an entry names it, else from its fields. Two that play the same span play one window, in every program the import takes in — fitted once, laid out in each program's pool. A window's loop and rate are its first player's, in the order of step 4; every loop its players play out of it is kept in mind for the resample. A loop is a forward or ping-pong one: a **one-shot**'s loop points (loop mode 3, which plays to the end however long the note is) are no loop, and a window any player plays as a one-shot is a one-shot window. A 16-bit window is taken by its top byte (`(v >> 8) + 128`) before anything else, as a conversion quantises.
2. **The length limit.** A window longer than 65535 frames is brought within it: a one-shot window resampled whole, at whatever rate that leaves, since nothing short of its end is the sound; any other resampled whole when its rate × 65535 ÷ length stays at or above 32 kHz; else, looped inside the cut, resampled to 32 kHz and cut after its loop; else — unlooped, or its loop beyond the cut — given the **onset and one long loop** that [minifying](#10-producing-an-archive) makes of such a window, at its own rate (not resampled), computed from the samples at their own depth and rounded to 8 bits once, with the curves that give back the recording's level and darkening; where no such loop fits (a window too short to hold an onset and a loop, or none that matches), resampled to 32 kHz and cut, with a sustain loop synthesized near its end and a ten-second decay volume envelope. A resample picks the ratio that keeps the shortest loop played out of the window a whole number of frames.
3. **The pool.** When the fitted windows still exceed the room the import has — a pool's whole size, or the space the destination project has left — every one is resampled by the one ratio that brings their total within it. Each program's bank is then laid into the smallest pool that holds its windows.
4. **Laying out.** Each program's windows are laid out from 0 in the order its records and patches first play them — slot by slot ascending; slot 1 its record, then its patches in their order; any other slot its patches, then its record (a conversion's zone order: the program's own instrument plays its first zone from its record, a layer lists every zone as a patch) — except that a window only a record plays goes where its sample lies in the virtual pool: before the first window whose sample lies after it. Every player's pointer, length, play start, loop and rate are rewritten for the fitted window; a synthesized loop sets the loop mode to forward; a player whose window decays takes the decay envelope, a player whose window was given a long loop has its volume envelope multiplied by the loop's volume curve and, where the curve darkens, its filter lowered by the cutoff curve (as [minifying](#10-producing-an-archive) lays them), and a patch carries a volume envelope of its own exactly where it differs from its record's. Either envelope runs by the clock and has no sustain, so a player whose own envelope had its release after a single-node sustain region loses it, and takes a fadeout in its place: as long as those nodes take to fall to a tenth of the sustain node's value, and 0.01 s more, at least 0.02 s. An `ILup` entry ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)) follows its player's window: its frames scaled with a resample, its guard computed over the rewritten fields, its patch numbered as in the imported list; one whose window was given a synthesized loop is dropped — and a window given a long loop that ends (it had no loop of its own) is given an entry of its own, counting the loop's passes, as minifying does.

The rules are those of the reference implementation's sample fit, written twice — once for conversions, once for imports — and pinned to give the same bytes. An import of an archive made at the reference tempo from a SoundFont gives what converting that preset at the destination's tempo gives — the same records, patches and sample bytes, though where a conversion chose an instrument's representative zone by other means the windows may lie in the pool in another order — but for the folds of 8-bit samples, the attack-click guard ([§7.4](#7-4-ifdt-fade-times)) and an 8-bit archive's samples below full scale, which it keeps raised under lowered attenuation ([§8.1](#8-1-eight-bits-at-full-scale)): the same sound, with the bits a conversion's top byte loses. (That is the program before its level is handed to the knobs, [§9.6](#9-6-the-level-at-the-knob).)

### 9.5 Playing MIDI through an archive

A MIDI file compiled through an archive takes its instruments from the archive's programs, found by MIDI address: a bank and program change finds the program with that address, else the program at bank 0 with the same program number, else the first with that program number in any bank; a note on the percussion channel finds bank 128's program, else bank 128 program 0. Each program a song plays is imported whole, as an import from the archive would import it ([§9](#9-importing)), at the song's tempo, since a person goes on writing with it — unless asked to keep only what the song plays, or the programs whole do not fit the pool: then each program first loses the Ixmp patches no note of the song can strike (every alternative of a struck note stays), as a cleanup of unreachable patches would remove them after the import, before its samples are fitted — so the fit shrinks nothing for samples the song does not play. Its `IMid` section gives the notes their volumes and their chokes.

### 9.6 The level at the knob

A program keeps its level where its source put it: in the initial attenuation of its records and patches, which an editor rarely shows, and of which a library may have thousands — every one of them tens of decibels down, for a library recorded with the headroom studios leave. An import **SHOULD** hand that level to the knob a person turns instead, so that the instrument comes in as loud as its samples allow and a person who wants it louder turns one knob up. The reference editor does it this way, for each instrument record of the program that plays samples:

1. **Its players** are its record, where it plays a sample of its own or a patch without an `x` block inherits its attenuation, and each patch with an `x` block (a patch that plays nothing, a rest, is no player). Their loudest level is the one to bring to unity; an instrument whose loudest player is already at unity or above, or whose knob is at zero, is left as it is.
2. **Its knob** is the Mix Volume of the layers that play it, where it is reached only as a layer of Layered metainstruments, from the auxiliary bin — a layer's voice reads its own record's Global Volume, never the metainstrument's — and otherwise its Global Volume (record byte 171). A layer's mix becomes the quietest octet at least as loud as its old level plus the loudest player's (other layers playing the same instrument move by what that one did); a Global Volume becomes the old one times the loudest player's linear gain, rounded **up** (at least 1). Rounded up, the knob never asks a player to be louder than unity: at full Global Volume no sample is boosted.
3. **Every player** then takes back what the knob took: its octet becomes the nearest to its old level less the knob's change, the louder on a tie. The instrument sounds as it did, to a sixteenth of a decibel near unity and to the table's coarser steps further down (half a decibel at most below −24 dB, where the table has whole decibels). Its loudest player lies at unity within one step of its knob — a Global Volume of 5 is 1.9 dB from 4.

Done again on what it made, the fold changes nothing. An editor building songs from programs (the reference editor's Motif) **MAY** keep the program's levels instead, where its songs must build the same bytes they always did.

### 9.7 Controllers

A project's lanes have controllers of their own — modulation (CC 1), breath (CC 2), aftertouch, the foot pedal (CC 4) and the sustain pedal (CC 64), set by note commands — and its instruments say what they make of them, in an `IMod` section ([File Format §9.25](TAUD_FILE_FORMAT.md#9-25-imod-lane-controllers), [Engine Spec §5.11](TAUD_ENGINE_SPEC.md#5-11-lane-controllers)). An import **MAY** take a program in **with its controllers**, and leave them out where the project it goes to is to have only what sounds at rest: a conversion of a MIDI file, whose pedal is in its notes already, or an editor short of pool. It compiles them **before** step 1 of [§9](#9-importing), so that what they add is fitted and laid out with the rest.

**The layers.** The controller layers ([§7.10](#7-10-ictl-controller-layers)) whose conditions the five controllers can meet are kept; one that waits for another controller is dropped where that controller's rest — its initial value in the source, 0 where it gives none — does not meet it, and loses that condition where it does.

1. Where any layer sounds with a note or by a move, or where the program's own zones have conditions of their own (below), and slot 1 is a plain instrument, that instrument moves to the first slot of the auxiliary bin and slot 1 becomes a Layered metainstrument over it, at unity and over the whole keyboard. A Layered slot 1 stays as it is.
2. Each layer that sounds with the note, or as a controller moves, becomes a layer of slot 1 — a layered one as its own layers — over the pitches and volumes its zones span: outside them its record's sample would sound, as any instrument's does.
3. Each layer that sounds as the note is let go becomes a layer of the release instrument, which is made where the program has none. A note has one release instrument, so the program's own `IRel` flags and decay stand where it has them, and the first such layer's otherwise.
4. The layer's conditions become items of the instrument it plays. A trigger strikes at the root key of the layer's first zone, held to that zone's range.

A metainstrument holds 25 layers ([File Format §7.5](TAUD_FILE_FORMAT.md#7-5-metainstrument-type-0-layered-instruments)); what does not fit is left out.

**The program's own zones.** A zone that sounds at rest and that a controller would silence (`hicc64=63`) says so in its `ISrc` entry, and its condition becomes an item over that zone's pitches and volumes — over the whole instrument where all its zones say the same. This is what keeps a piano's pedal-up samples from sounding beside its pedal-down ones. Alternatives of one turn that disagree say nothing.

**The routes.** What the source lets the five controllers move becomes routes, relative to the controller's rest, over the pitches and volumes of the zone that says it:

| Source | Read as |
|---|---|
| SoundFont 2 | The zone's modulators over the default ones (SoundFont 2.04 §8.4, §9.5.1) whose source is one of the five — channel and polyphonic pressure both being aftertouch — and whose amount has no source of its own: to the vibrato LFO's and the modulation LFO's pitch depth, the tuning, the attenuation, the pan, the cutoff and the resonance. The two defaults that apply give nearly every preset 50 cents of vibrato by the wheel and 50 by channel pressure |
| SFZ | `*_ccN` and `*_onccN` (with `*chanaft`, `*polyaft`) of `volume`, `gain`, `amplitude`, `pan`, `tune`, `pitch`, `cutoff`, `resonance`, `pitchlfo_depth` and `lfoN_pitch`, with the built-in curves 0…4 of `*_curveccN`. An `amplitude_onccN` whose controller rests at 0 is left out: the region is silent at rest, and the program has no level to multiply |
| EXS24 | The modulation matrix's rows of an LFO into the pitch whose *via* is one of the five, from the parameters block of the program's own entry |

Anything else a source says of its controllers stays in its `ISrc` entries, for a later import to read.

## 10. Producing an archive

*This section is informative.*

**From a SoundFont 2.** Each preset becomes a program, named by the preset, at its bank and program: the instrument a SoundFont conversion makes of that preset alone — a bank of it, as the bank build makes for an import — with its samples left as the font has them. Every sample header it plays becomes an archive sample, whole, at its own rate, 8-bit (raised to full scale and taken by its top byte, [§8.1](#8-1-eight-bits-at-full-scale)) or 16-bit, and a stereo pair one sample of two channels; a zone that starts or ends inside a sample plays a window of it. The records' and patches' sample fields hold the geometry clamped, `IGeo` the rest, and `ISrc` each zone's generators and modulators. The index's pool size is what the program's windows take once each is fitted to the length limit. Its release times become `IFdt` entries, or nodes of the volume envelopes of the sounds that hold, an LFO on its pitch an auto-vibrato with an `IVbt` entry, and its zones' velocity curves and exclusive classes an `IMid` section. An import of a program then gives what converting the preset into the project directly would have given, at the project's tempo ([§9.4](#9-4-fitting-the-samples)). Its losses ([§3.1](#3-1-losses)) are *reduced to 8 bits* when it keeps 8 bits: a SoundFont's samples have 16. A preset whose own sound is a stereo pair carries it through a patch the record cannot, which `IFld` names. The source is the `.sf2`'s file name; its `INFO` list's `ICOP` and `ICMT`, and its `IENG` and `ICRD` where it has them, become the source notes.

**From SFZ instruments.** Each instrument, or each articulation of a keyswitched one, becomes a program, named by its path in the library ([Conversion Notes §7.9](TAUD_CONVERSION_NOTES.md#7-9-sfz-instruments)): its regions made into Taud instruments as their opcodes say, with no SoundFont between, and each zone's `ISrc` entry its region (kind 2). A stereo file is one sample of two channels; a region's velocity law is how its patches' note volumes are laid out, as a SoundFont's velocity modulators are, and its `IMid` curves. Unlike a SoundFont, an archive can carry an SFZ instrument's round robins and random layers: they become overlapping patches of one instrument, in round robin or random mode ([File Format §9.10](TAUD_FILE_FORMAT.md#9-10-ixmp-instrument-extra-samples)). Each turn is built as an instrument of its own, and the turns are merged layer by layer: a layer's key × volume plane is cut at every turn's zone boundaries, and each cell lists one patch per turn, in turn order — so turns whose zones are split differently, or that reach keys the first turn does not, lose nothing. A turn that plays nothing in a cell is a **rest**: a patch over one silent frame (`$80`) under a volume envelope held at zero, so the note takes its turn and is not heard; every rest of an archive shares that one sample. A cell's list is shortened to its turns' shortest period (a region every turn plays is one patch, heard every time), and cells with the same list are merged into one rectangle, which shares one turn. Round robins of different lengths turn on their common cycle (lengths 2 and 3: six turns). Random turns keep their chances by repetition, since the engine draws evenly among the listed patches: a stretch of the random range three times as wide as another is listed three times (at most sixteen entries a cell, the nearest whole counts). An instrument's random volume and pan (`amp_random`, `pan_random`), which a SoundFont has no way to say, become its records' volume and pan swing, and its release regions (`trigger=release`, `release_key`) its release instrument: built as an instrument of its own in the program's auxiliary bin, named after the program with "(release)", with an `IRel` entry whose flags and decay come from `release_key`, `rt_dead` and `rt_decay`. The regions a controller holds off at its initial value (`locc`, `hicc`, `lohdcc`, `hihdcc` against `<control>`'s `set_ccN`; `lochanaft`, `hichanaft`, `lopolyaft`, `hipolyaft` against 0) or sounds by its move (`on_locc`, `on_hicc` …) become its controller layers ([§7.10](#7-10-ictl-controller-layers)), one for each way of sounding and set of conditions, in the order of its first region: a note's with its own turns, as the program's are; a let-go's as a release instrument; a move's as one instrument. Each region's `ISrc` text carries the `<control>` values in force at it, and the file's `<curve>` headers are the program's own (kind 5). A library has no MIDI addresses of its own; its programs are given them in order, 128 to a bank (bank 128, a SoundFont's drums, skipped), and an instrument none of whose zones follows the keyboard's pitch and which has zones on eight keys or more is a drum kit. The source is the folder's name, and the text files the library keeps beside its instruments — `License.txt`, `readme.txt` — the source notes. Its losses are what its samples went through: *reduced to 8 bits* where it keeps 8 bits of a sample that had more, *fewer channels* where a sample had more than two, *clipped* where floating-point audio went beyond full scale, and *lossy source* where a sample was decoded from Ogg Vorbis. A FLAC sample is lossless and costs nothing.

**From EXS24 instruments.** Each instrument, or each key switch of one, becomes a program, named by its path in the library ([Conversion Notes §7.10](TAUD_CONVERSION_NOTES.md#7-10-exs24-instruments)): its zones made into Taud instruments as Logic's numbers say, round-robin groups as turns and release-trigger groups as the release instrument, as an SFZ library's are, and each zone's `ISrc` entry its zone and group blocks (kind 3). A group a controller enables (byte 84 of its block 3) whose range leaves out 0, the controller's rest, is a controller layer ([§7.10](#7-10-ictl-controller-layers)) of the controller number and range its block gives, one for each range and for let-go groups apart; the file's own blocks — the instrument's, the parameters' (the modulation matrix, envelopes and LFOs) and the rest that are no zone's, group's or sample's — are the program's own `ISrc` entry (kind 4). Its MIDI addresses, drum kits, source, source notes and losses are an SFZ library's.

**From a project.** Any instrument of a project can become a program: itself in slot 1 and what it is built from in the auxiliary bin, its sections, and the spans of the pool it claims as the program's samples, each a pool's 8 bits at the rate its first player plays it at C4. Spans that overlap — a long recording an instrument cuts into windows — are one sample, and a stereo patch whose second channel lies right after its first, as long, plays one sample of two channels. The program has no MIDI address, it is a drum kit where the project spells it in General MIDI drums, and its source is the project's file name. Microtone exports a sampled instrument and a layered one built of sampled instruments this way. It records no losses: a project's pool does not say what its samples went through before they reached it. An instrument bank (`.tsii`) goes the same way whole, every instrument in it a program but those another is built from, in slot order, its file name the source; what cannot go in is named in the comment (`ICMT`).

**Minifying an archive.** An archive is made small by storing what its programs would be imported as, short of the pool: every sample 8-bit (a 16-bit one raised to full scale and taken by its top byte, its players' attenuation lowered by as much: [§8.1](#8-1-eight-bits-at-full-scale)), at its own rate — never resampled — and at most 65535 frames but for a one-shot's. A sample whose played part — from the first frame any window of any program plays ([§9.4](#9-4-fitting-the-samples), step 1) to the last — fits 65535 frames keeps that part whole, its pointers moved with it, so every import of it is the same bytes as before (of an 8-bit archive; a 16-bit one's are raised, [§8.1](#8-1-eight-bits-at-full-scale)). Otherwise every window that plays it becomes a sample of its own, and a window longer than 65535 frames is cut there: after its loop, where its first player's loop — forward or ping-pong — ends at frame 65533 or before; else as its **onset and one long loop**. The onset is the recording's first part, untouched, as long as the room allows. Where the loop lies further on, a quarter-second crossfade leads from the onset into what precedes the loop. The loop is the window's own where that is at least 0.15 s long and fits; else one of about half a second, chosen for how well its end joins its start, for lying early (a late, quiet stretch raised to be heard early brings its noise with it), for how little it decays within itself and for its length, its last half crossfaded into what precedes its start. Everything after the onset is levelled to the onset's last level, computed from the samples at their own depth and rounded to 8 bits once. The players' envelopes give back what the cut took: each volume envelope is multiplied by the recording's level by the clock, and where the frozen loop would be brighter than the recording, a low-pass filter envelope in SoundFont units darkens it as the recording darkened, never opening again, under any SoundFont filter of the player's own. A patch carries blocks of its own exactly where it differs from its record's, and its record's fadeout time with them (`IFdt`). A player whose release was in its envelope takes a fadeout in its place, as an import gives it ([§9.4](#9-4-fitting-the-samples), step 4), with its time in `IFdt`. A window whose recording has no loop of its own ends: its loop plays a counted number of times, as long as the recording lasted, and then 2048 frames that fade out, which an `ILup` entry says ([File Format §9.23](TAUD_FILE_FORMAT.md#9-23-ilup-sample-loops)); the sixteen-bit fields loop forever for a player that reads no list, and the volume envelope ends such a note at twice the recording's length. Where no loop fits, the window gets a sustain loop synthesized near its end and the ten-second decay [§9.4](#9-4-fitting-the-samples) gives a window the length limit cuts. A window a **one-shot** plays (loop mode 3, which plays to the end however long the note is: its loop points are no loop) is never cut: it is kept whole, its length in `IGeo`, since nothing short of its end is the sound. A stereo window stays two channels, and a fold is not kept (a folding import mixes the two, [§9.3](#9-3-folding-a-multi-channel-sample)). The records and patches are pointed at the new samples, `IGeo` keeps only the entries whose rate, or a whole one-shot's length, a 16-bit field still cannot hold, an `ILup` entry follows its sample, guarded anew (a cut window's own entry goes with what the cut took), and every other section, the strings and the documents are kept, so the result imports as the archive did but for what the cut took and the samples' lower bits — at any tempo, since `IFdt` and `IVbt` stay. Its losses are the original's, with *truncated, loop synthesized* added where it cut a window and made it a loop, *cut after its loop* where it cut one after its own, and *reduced to 8 bits* where it took a 16-bit sample's top byte. It cannot be undone. A program that plays samples some other way — through a formant instrument, a lyric recipe or a pool region — is kept as it is, its samples whole.

## 11. Validity checklist

A conforming archive satisfies all of the following.

- The file is an RF64 form of type `TSAR`, its `ds64` first and its RIFF size the file's, its chunks in the order of [§2](#2-file-structure), every chunk whose length is `$FFFFFFFF` at the top level and named by its table entry, every offset naming the chunk a walk finds there.
- The header's version is 3, and its counts are the numbers of programs and samples, of index entries and of chunks.
- The header's losses have bit 0 set exactly when a bit of the high byte is, and bits 9…15 clear.
- The provenance chunk follows the header, its three lengths account for its payload, and its source is not empty.
- Every sample's WAV is 8- or 16-bit PCM of the channels and frames its index entry gives, and its RIFF size and its chunk's length agree.
- Every fold names a mono sample of as many frames.
- Every program has a record in slot 1, its slots ascending and distinct, every reference in its records and sections to one of its slots.
- Every program's map entries ascend and do not overlap, and none covers `$800000` in a program with a formant instrument.
- Every pool pointer in a program names a span inside one channel of one map entry, or no sample at all.
- Every `IFdt` time is greater than 0.
- Every `IVbt` rate is greater than 0, and every delay 0 or greater.
- Every `IMid` section has at least one curve and is as long as its counts say.
- Every `IGeo` entry's loop lies inside its length, and its rate is greater than 0.
- Every `ISrc` entry names a zone of its table, and every zone is as long as its counts say; an entry of slot 0 names a zone of kind 4 or 5, with patch `$FFFF`.
- Every `ICtl` entry's owner is slot 1 and its layer a slot of the program in the auxiliary bin that slot 1 and its release instrument do not reach; every condition's range has its lowest value at or below its highest; a layer of kind 2 has a trigger condition.
- Every `DOCU` chunk follows the samples' list, and its name's length accounts for no more than its payload.

## 12. Version history

| Version | Date | Changes |
|---|---|---|
| 1 | 2026-12-03 | First version (draft for review). Its samples were already fitted, as a conversion fits them: 8-bit, at most 65535 frames each, the pool size the end of the map, which ended at or below `$800000`; an import laid them out as the map said. A reader of a later version **MAY** read it so. |
| 2 | 2026-12-03 | Samples whole, at their own rate, 8- or 16-bit; the virtual pool counts frames and has no bound but 32 bits; the import fits ([§9.4](#9-4-fitting-the-samples)); `IGeo` and `ISrc`; the pool size is the fitted cost. |
| 3 | 2026-12-08 | An RF64 form with `ds64` first ([§2.1](#2-1-ds64-sizes-beyond-32-bits)), so an archive may be larger than 4 GiB; the indexes' offsets are `U64` (an entry of either index is four bytes longer); `DOCU` chunks carry the format's documents ([§4.3](#4-3-docu-format-documents)). From 2026-12-09 the header's losses ([§3.1](#3-1-losses)); an archive written before carries 0 there, and so records none. Version 2 is a RIFF form, its offsets `U32`, its chunks otherwise version 3's; a reader of version 3 **MAY** read it so. |
