# Vendored code (desktop-qt)

Copied verbatim from a release; never edited here — except RtAudio's ASIO
section, which carries two small patches recorded below (a driver filter; a
non-null bufferSwitchTimeInfo). Update by copying a newer release over the
files, re-applying those patches, and changing this record.

Every library here is credited in `../licences/THIRD-PARTY-NOTICES.txt`: a
`## Name version` heading below is where the notices take their version, and
a test fails on a library that has no section there.

## RtAudio 6.0.1 — `rtaudio/`

- Source: https://github.com/thestk/rtaudio, tag `6.0.1`
  (`https://github.com/thestk/rtaudio/archive/refs/tags/6.0.1.tar.gz`,
  sha256 `7206c8b6cee43b474f43d64988fefaadfdcfc4264ed38d8de5f5d0e6ddb0a123`).
- Files: `RtAudio.h`, `RtAudio.cpp`, `LICENSE` (MIT-style; its request to send
  changes upstream is explicitly not binding).
  - `RtAudio.h`   sha256 `3acbd6d0493a1d03941be3f22e050d0fe9ab4a968784c7d0c81530a58162953d`
  - `RtAudio.cpp` sha256 `d880f065bdb65536ce5cf4619b6a2408a360ad0103b8b38600f1a29a11ff1e1e` (as released; patched since, below)
- Backends are chosen by CMakeLists.txt: ALSA, PulseAudio and JACK (when
  found) on Linux, CoreAudio on macOS, ASIO on Windows. WASAPI is the app's
  own (`src/wasapi.c`, for exclusive mode, which RtAudio's lacks).

### Patch 1: an ASIO driver filter (2026-11-19, TODO 349)

RtAudio loads EVERY installed ASIO driver into the process just to list them
(`RtApiAsio::probeDevices` → `probeDeviceInfo` → `loadDriver`, `ASIOInit`),
from a `static AsioDrivers drivers` list nothing outside RtAudio.cpp can
reach — so a driver that crashes (Cubase's "Generic Low Latency ASIO Driver"
did, 2026-11-19) would take the app down by being listed, and the app could
not keep it out. The patch adds a filter the host sets; a refused driver is
neither listed nor loaded. The app (`src/asiocheck.cpp`) refuses drivers its
blocklist names and those that crashed or hung when `asio-probe check` tried
them in a process of their own. Five lines, ASCII, marked `MICROTONE PATCH`:

```diff
 static AsioDrivers drivers;
+// MICROTONE PATCH (desktop-qt/vendor/VENDOR-VERSIONS.md): the host may refuse
+// a driver before it is loaded: one that crashed or hung when tried in a
+// process of its own. Refused drivers are not listed, and never loaded here.
+bool (*rtaudio_asio_driver_allowed)( const char *name ) = 0;
 static ASIOCallbacks asioCallbacks;
@@ RtApiAsio :: probeDevices
       continue;
     }
+    if ( rtaudio_asio_driver_allowed && !rtaudio_asio_driver_allowed( tmp ) ) continue; // MICROTONE PATCH
     driverNames.push_back( tmp );
```

### Patch 2: a bufferSwitchTimeInfo that forwards (2026-11-20)

RtAudio registers ASIO's 2.0 callback `bufferSwitchTimeInfo` as NULL and tells
drivers it does not use it (`kAsioSupportsTimeInfo` answers 0). A driver may
call it regardless — and jumps to address 0. Cubase's "Generic Low Latency
ASIO Driver" (asioglld.dll) did: the friend's minidump of 2026-11-19, the
exception at RIP 0 called from inside the driver. Now it forwards to
`bufferSwitch` and returns NULL, as Steinberg's own sample host does; what
RtAudio tells drivers is unchanged. Marked `MICROTONE PATCH`:

```diff
@@ after static void bufferSwitch( long index, ASIOBool /*processNow*/ ) { … }
+// MICROTONE PATCH (desktop-qt/vendor/VENDOR-VERSIONS.md): the ASIO 2.0
+// callback, forwarding to bufferSwitch. …
+static ASIOTime *bufferSwitchTimeInfo( ASIOTime * /*timeInfo*/, long index, ASIOBool processNow )
+{
+  bufferSwitch( index, processNow );
+  return NULL;
+}
@@ RtApiAsio :: probeDeviceOpen
-  asioCallbacks.bufferSwitchTimeInfo = NULL;
+  asioCallbacks.bufferSwitchTimeInfo = &bufferSwitchTimeInfo; // MICROTONE PATCH (was NULL)
```

Checked here only against the SDK headers (clang, MinGW target: the
prototype is asio.h's); the build is CI's MSVC, the proof a driver that
calls it.

`RtAudio.cpp` as patched (both): sha256
`84876e8a5bcb0514f89a245d52bc7091fcf6ba4b69891a158a74febc13757088` (the
release's is below).

### `rtaudio/include/` — the ASIO SDK files, as the same release ships them

Steinberg's ASIO SDK 2.3 files (`asio.{h,cpp}`, `asiodrivers.*`, `asiodrvr.h`,
`asiolist.*`, `asiosys.h`, `ginclude.h`, `iasiodrv.h`; `asiolist.cpp` and
`asiodrivers.*` with RtAudio's small changes) plus `iasiothiscallresolver.*`
(Fraser Adams' shim for compilers without MSVC's thiscall; inert on x64) and
the release's `asioinfo.txt`. Only the Windows build compiles them. Not copied:
the release's `dsound.h`, `soundcard.h` and `functiondiscoverykeys_devpkey.h`
(other backends').

Licence: since 15 October 2025 Steinberg offers the ASIO SDK under the GNU GPL
version 3 beside its proprietary licence, and Microtone (GPL-3.0-or-later)
takes it under the GPL — so a Windows binary with ASIO is distributed under
GPLv3. A proprietary licensee of Microtone needs Steinberg's own licence for
ASIO (third-party components are outside Microtone's proprietary licence).
For the cleanest record, these files can be replaced by the same files from
Steinberg's own GPLv3 download (sdk.steinberg.net); the names match.

| file | sha256 |
|---|---|
| `asio.cpp` | `f1cc1b4a70c3639ff336a688452b3ca52843f054a6ebdd13be421d338c2db440` |
| `asio.h` | `5f965d98bc6592861720ca59bd0090579c402632ecaeb4bb245d1aab2e819ce4` |
| `asiodrivers.cpp` | `9aa61bdbbf3a03802c42bce66e318ec7a34161f40eb2ec139a5fbcc7e6f8203e` |
| `asiodrivers.h` | `4b4606d5d8865f17514df70b97f9fd7bba4fb104ecd3e7a082abbb40ad019e64` |
| `asiodrvr.h` | `899cba50d429461c87bdf4dde88bc0768fbffcbad2e41c44a94fcf5167da88cb` |
| `asioinfo.txt` | `a0b0f2c869fe994d4346be3cce53e93fe53d7b97449c91b823539b8cd65d4792` |
| `asiolist.cpp` | `317098b52a8002835c8c96bbdc2cb78e051afad1fc9dc95d955b297364077b0a` |
| `asiolist.h` | `005a9a23fbee9b1d98ed0ffdde60773befd3a5cad8e692fac761f71d9025bdae` |
| `asiosys.h` | `00f406f6733b1f1c144c140e9915f3ceaea76598adb7c2b1f2378c343ab00228` |
| `ginclude.h` | `3b5bf699d62291131b84ecb2ea73b444e7e0de8d9f754c30a1e323af129b6762` |
| `iasiodrv.h` | `861f110bc7cf0756ee10e0ea4d57e2964f8d8359cd6c9483d8b47785bcc9e79c` |
| `iasiothiscallresolver.cpp` | `1110eaa016c4b781dcb2ec5800fdbf94354e40c240cb62b01f3332906eafada1` |
| `iasiothiscallresolver.h` | `9c4c229356003af61dbf191bcfe2140d7eab9b8d090d3ffbe879155fe040c807` |

## RtMidi 6.1.0 — `rtmidi/`

- Source: https://github.com/thestk/rtmidi, release `6.1.0`
  (`https://github.com/thestk/rtmidi/releases/download/6.1.0/rtmidi-6.1.0.tar.gz`,
  sha256 `83c4bb79ae813020873b87e09de8dad979ff0994597cfd33f4a6c416e8c7fcd5`).
- Files: `RtMidi.h`, `RtMidi.cpp`, `LICENSE` (MIT-style, like RtAudio's; its
  request to send changes upstream is explicitly not binding). Unpatched.
  - `RtMidi.h`   sha256 `d350813b155af65328593ecdede98ba6da527599bb2a7175dd875a7009dea847`
  - `RtMidi.cpp` sha256 `2586f5c38ce53814badf2784a38c11e02176f7e87f6792a017fb1aa36715e0d1`
- Backends chosen by CMakeLists.txt: ALSA's sequencer on Linux, CoreMIDI on
  macOS, the Windows multimedia API (with `RTMIDI_DO_NOT_ENSURE_UNIQUE_PORTNAMES`:
  the shell remembers a port by its name, and RtMidi's index suffix moves).
  Never JACK: RtMidi's JACK backend links libjack, which must stay the
  system's.
- Used by `src/nativemidi.cpp` only: the control surface's ports (item 379),
  because QtWebEngine refuses Web MIDI. RtMidi 6 puts its classes in
  `rt::midi` (forward declarations go there).

## Monocypher 4.0.2 — `monocypher/`

- Source: https://monocypher.org/download/monocypher-4.0.2.tar.gz, sha512
  `bf275d4c53ff94af6cdc723a4e002e9f080f4d1436c86c76bb37870b34807f1d7b32331d8ff8a1aeb369e946f3769021e03e63efac25b82efc5abf54dc084714`
  (as published beside it at https://monocypher.org/download/).
- Files: `src/monocypher.{c,h}`, `src/optional/monocypher-ed25519.{c,h}`
  (Ed25519 with SHA-512, which minisign uses; Monocypher's own EdDSA hashes
  with BLAKE2b), `LICENCE.md` (CC0-1.0, or BSD-2-Clause at the user's choice).
  - `monocypher.c`         sha256 `afe2b098c8569577a84488e0b98d276d1fba6506adea68bb9241a52111734c59`
  - `monocypher.h`         sha256 `f78bb31255cfb7beba66afd2137f5194c8a025cf40488b6cc1e295234d43f374`
  - `monocypher-ed25519.c` sha256 `7c9b16056cbd27521919e8a6f56a228808b9e718afc42e3d33f28c08e5abdee2`
  - `monocypher-ed25519.h` sha256 `bd546edcd468d64e28caa3dbf4b1d6bfad7435c0ce994723fd81aae26405121b`
- Used by `src/minisign.cpp` only: checking an update's signature (BLAKE2b-512
  of the file, then Ed25519), the updater key being the Tauri build's.

## Zstandard 1.5.7 — `zstd/`

- Source: https://github.com/facebook/zstd/releases/download/v1.5.7/zstd-1.5.7.tar.gz,
  sha256 `eb33e51f49a15e023950cd7825ca74a4a2b43db8354825ac24fc1b7ee09e6fa3` —
  the archive the page's WebAssembly encoder is built from
  (`core/vendor/VENDOR-VERSIONS.md`). Keep the two at one version
  (`native-codec.test.js` checks).
- Files: `zstd.c`, the whole library as one file, which the release's own
  script makes (`cd build/single_file_libs && ./create_single_file_library.sh`:
  no edits, the same bytes every time; multithreading on, assembly and legacy
  formats off); `lib/zstd.h`, `lib/zstd_errors.h` and `LICENSE` (BSD-3-Clause;
  upstream offers GPL-2.0 as the alternative) as released.
  - `zstd.c`        sha256 `208e110a1f052d007242d4eef6ed20a03ab1dc6e13eb2c4ff8d158112120ba8e`
  - `zstd.h`        sha256 `9b4bc8245565c98ccfc61c07749928b57e7c0f6fddb0530c4f6aa1971893d88b`
  - `zstd_errors.h` sha256 `66a8c3f71d12ea6e797e4f622f31f3f8f81c41b36f48cad4f5de7d8bfb6aac0a`
- Used by `src/codec.cpp` only: a project's sections packed and unpacked for
  the page.

## FLAC 1.5.0 — `flac/`

- Source: https://github.com/xiph/flac/releases/download/1.5.0/flac-1.5.0.tar.xz,
  sha256 `f2c1c76592a82ffff8413ba3c4a1299b6c7ab06c734dee03fd88630485c2b920`
  (as Xiph publishes it at https://downloads.xiph.org/releases/flac/SHA256SUMS.txt).
- Files: what `libFLAC`'s stream decoder needs and nothing of the encoder, Ogg
  or the metadata editors: ten of `src/libFLAC/*.c` with the two
  `deduplication/` files they include, `win_utf8_io.c` (Windows), the headers
  they reach, and `COPYING.Xiph` (BSD-3-Clause; only the command-line tools,
  which are not here, are under the GPL). Unpatched.
- Built by CMakeLists.txt with `src/flacread.c` into `microtone-flac`, a small
  library with one function that the bundled Python loads
  (`microtone-worker/samplefiles.py`). `FLAC__NO_ASM`: the vector code is the
  encoder's.

| file | sha256 |
|---|---|
| `COPYING.Xiph` | `7866ee98760fc1f0156b4fe6bf530257e02be487ab3fd94e2b63799dd32d6b2c` |
| `include/FLAC/assert.h` | `f819c5f88e7b6ea1efbcf5476faf4042db65915b519231449b7895e5d16ac539` |
| `include/FLAC/export.h` | `0020243b53cafd9a9f7f5185c02984e450b74d9318a02e717f8071cebb240a26` |
| `include/FLAC/format.h` | `7311a9c8e5be7aa44b3f48c0d98c96a6fde937a009ac9d4311d82f01b1b6d512` |
| `include/FLAC/ordinals.h` | `206c45b8573fd50fec359028e4d69c626a5dfbeb75a53027195704d5f9a60c63` |
| `include/FLAC/stream_decoder.h` | `375f08a6983ce0f75a00169b114d753965d0176fd95c620ecf265244e61be5f3` |
| `include/private/bitmath.h` | `687511ca27090c1ff7ff080883a1f629a5e45d732ac2ab596db05e433608bd8f` |
| `include/private/bitreader.h` | `425fb01e1383d38e19b0c8cd3687292e58c76c2ba447ed18a1bc996f42e5100f` |
| `include/private/cpu.h` | `623b765b9cfa178ad49e862e0c07ad45825fc78a2ab8b38d25dce425f74b57f1` |
| `include/private/crc.h` | `bb1a9af109fc678bfdfcb60d28425d2c7fd9b6472589c7026c69755931c38bc7` |
| `include/private/fixed.h` | `0d1f62c4bdd6ba7652833e1cdd9302f7876d8adfc888335d3cc09cd87394cd3a` |
| `include/private/float.h` | `8c208a330ccaa8af64c223bfa9cbebb1fdf405344daa6e9c4c33b43b35e27e83` |
| `include/private/format.h` | `8584f6f273e035b4ecbd71498fad020363f5237b8deb539b002b799851953e6d` |
| `include/private/lpc.h` | `15dd96d33cca0a271e05cd4f0c414a27a8493a5d0bfcc7be4464f678614baba1` |
| `include/private/macros.h` | `c65bf4aa24b94a9a9b3ba677ab5b7f5cf1701da95c4fb8dae5cde565b9480e6a` |
| `include/private/md5.h` | `12a739cb6b87c4ebcd77b4af2ccd9c9d7297b1d912f88bf968b3bcbaeca60cc0` |
| `include/private/memory.h` | `c551e0a46bd7f3853cce550ba4a84cac457a0179d42e170c8ff63e7ae046c5f9` |
| `include/protected/stream_decoder.h` | `03427a7e84cab8d5c78da1d2c88824c415a145f30eb785a38372fcb1e2792d26` |
| `include/share/alloc.h` | `93498f69a58e9f6e34b5addc421ea6c88aadf117937cf746badd3f9f8fb3e23c` |
| `include/share/compat.h` | `08bb2ab6f787f715c5a3c0da4ce51fa9bfa1c16bc6a33cf7856e53229de0b60a` |
| `include/share/endswap.h` | `4238d57dbff1b4ec37ef6a2f188b77c12852ac9c9984d11343c9f3dc2eb1dac4` |
| `include/share/win_utf8_io.h` | `15fc0a9d5e8e9424c6d2c1f75b19172596b651aba62ffa366462a0566c51e0f6` |
| `src/bitmath.c` | `2828549b728a53b95057648bf47493ea42a5ff09bcc6aa15f99058b67c661abe` |
| `src/bitreader.c` | `02c05b82e9602e361e6ca361781767d208b65f01730829e2f71948fa3169dd6d` |
| `src/cpu.c` | `eb55848f2804923a21fba28e41ffd4ce0b27e5257706d7fcd8e0e88cbcb1dcba` |
| `src/crc.c` | `f68c52d4ef1ba4a554cac155eb056acca9b86f96059fbbf763da773ac223597e` |
| `src/fixed.c` | `af00d6e403ba9462012505a6cefeb4539922ff38b8eadf91ec55a0b39b2f172d` |
| `src/format.c` | `3ce4418dab19436e83d1aa622a324241916e88c5829b5b9afb48352c6ad0fa51` |
| `src/lpc.c` | `7f900f142b3567495147a1a68777b563fbe240186aabdd93c7ec237093895d91` |
| `src/md5.c` | `c4204332491e5c4e58052a6f565c8f25937ddf38a094a8f5b8ddbf413a351e06` |
| `src/memory.c` | `eb185f7b5e14f6552ee65fb98b6a642eaf0663a84cec4887ff6c2ad94b1491ce` |
| `src/stream_decoder.c` | `9a075fbc07ebc19bac6e02bb7e3e1b1e4ca847485e15430d327c6c7130fd1723` |
| `src/win_utf8_io.c` | `956b698835073a8a9c73fb3e133a531211fadfe09859c71ebd8c36c365a6b7c3` |
| `src/deduplication/bitreader_read_rice_signed_block.c` | `abaf9793452f60bfa91e6a7e94b2d3f0efbbb81ff683eb76f6649814bf8c8cf8` |
| `src/deduplication/lpc_compute_autocorrelation_intrin.c` | `2dfd5b204c82b81f75ca31cda4465d42e4a4299105a6fed5f4cf26d07e1a14ea` |
