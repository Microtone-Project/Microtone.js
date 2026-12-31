# core — what every Microtone app shares

Plain ES modules with no build step and no dependencies beyond what is vendored
in `vendor/`: two decompressors and the Zstandard encoder saves use. The fonts in `fonts/` are built
elsewhere (`design-system/fonts/`) and committed. Nothing here imports from outside `core/`, and
nothing here knows which app is using it.

| Path | Contents |
|---|---|
| `engine/` | The Taud engine — the reference implementation (TSVM's `AudioAdapter.kt` follows it). It is written in C (`engine/c/`) and committed built, as one WebAssembly module in an ES module (`taud-engine.wasm.js`); `wasm-engine.js` drives it and `engine.js` is its JavaScript face. The JavaScript beside them is what the apps compute WITH, never a second renderer: the instrument and cell models (`inst.js`, `state.js`), the chip, formant and mixing-chain records with their tables and display curves, the pan law the editor's ghosts restate (`spatial.js`), the meters' shapes and the loudness integrators (`analysis.js`, `loudness.js`), and the mastering record with the curve its view draws (`mastering.js`). Every meter and every mastering chain runs in the engine (`c/src/meters.c`, `mastering.c`). Pure computation: importable by a Worker, an AudioWorklet and Node alike |
| `worklet/` | The AudioWorkletProcessor, the engine command protocol, and the committed single-file bundle for worklets that cannot import modules |
| `audio/` | The live audio system (context, worklet or render Worker, snapshots), its SharedArrayBuffer ring (or, without shared memory, the audio port's block sizes), the resampler, and offline rendering (`loadIntoEngine`, the one upload sequence every host uses) |
| `format/` | `.taud` / `.tsii` / `.tpif` parse and write, section codecs (saves compress with Zstandard in a worker, `zstd.js`; the desktop app's shell does it where there is one, `native-codec.js`, and `taud-read.js` reads through it), custom notations (`notation-section.js`), the name-escape convention |
| `tuning/` | The pitch-table presets every notation is drawn from, and a tuning's own intervals (`intervals.js`), which both apps build their isomorphic keyboards from; moment-of-symmetry scales and their notations (`mos.js`), which both apps build their pianos from |
| `lang/` | `forms.js`: which form of a word a translation shows where that depends on the word beside it (Korean's 을/를, Finnish's ssa/ssä). Both apps' `t()` and the translation workbench use it; a language that needs it adds its rule there |
| `docs/` | What both apps show to be read: the Markdown renderer (`markdown.js`), the check whether the licence agreement was accepted (`agreement.js`), and Microtone Touch's own agreement (`EULA_TOUCH.md`; the tracker's two, and the privacy policy, are in its `assets/`) |
| `storage/` | The online-projects client (the server is `microtone-worker/server/`) |
| `sketch/` | Microtone Touch's `.mtsk` sketch file (`mtsk.js`) and the instrument pack every sketch plays through (`pack.js`) — shared because the tracker opens sketches too |
| `fonts/` | The typefaces both apps draw in: Motif, and Geist for the name at the top (built by `design-system/fonts/`, never edited by hand), their licences, and `motifglyphs.js`, the names of their symbols' code points |
| `vendor/` | fflate and fzstd, single-file ESM, and zstd's encoder as WebAssembly in an ES module (see `vendor/VENDOR-VERSIONS.md`) |

## How the apps reach it

`microtone-worker/core` and `microtone-touch-worker/core` are committed symlinks
to `../core`. A static server run inside either app follows the link, and so
does Node, so both run and test straight from their own directories. An app
imports `core` by a relative path through the link
(`../../core/engine/engine.js` from `microtone-worker/src/ui/`), which is also
the path the browser sees.

Nothing that SHIPS an app follows the link: Cloudflare's asset upload does not
reliably, and a Windows checkout turns the link into a text file. So shipping
goes through `tools/stage-site.js`, which copies the app with `core/` laid in
as real files — the `[build]` step in `/wrangler.toml` for microtone.cc and
`desktop/tools/stage-frontend.js` for the desktop app.

## Rules

- The engine rules in the project instructions apply to `engine/` unchanged:
  the golden gate (`microtone-worker/test/node/engine-golden.test.js`), no
  `Math.random` outside `engine/rng.js`, a Float32 mix bus, and no imports from
  `vendor/` or anything DOM- or Web-Audio-touching.
- After any change under `engine/c/`, rebuild the module first
  (`node tools/make-engine-wasm.js`, from `microtone-worker/`; it needs clang
  with the wasm32 target, a matching `wasm-ld` and a wasi-libc sysroot).
- After any change under `engine/`, `worklet/`, `audio/` or `format/`, rebuild
  `worklet/taud-processor.bundle.js` (`node tools/make-worklet-bundle.js`, from
  `microtone-worker/`) and taudplay (`node tools/make-taudplay.js`).
- The tests and tools for this code still live in `microtone-worker/test/` and
  `microtone-worker/tools/`.
