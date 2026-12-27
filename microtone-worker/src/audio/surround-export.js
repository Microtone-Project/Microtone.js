// Audio export (#998.4/.5/.6) — the render targets a song can be written to, and
// the pipeline that gets there: a file is written as it is rendered, so its
// length is bounded by what a WAV holds (exportLimit) and not by memory.
//
// The engine is format-agnostic by construction (spatial.js): a voice is a
// source at a direction, and a SpatialRenderer is the only thing that knows
// about channels. So "export to 5.1" is not a downmix stage bolted onto the
// stereo output — it is the SAME song re-rendered with a different renderer
// installed, and every option below is one of those renderers plus the metadata
// that describes it to whoever opens the file.
//
// ── The list ──
//   stereo      — the fold (or the binaural head, #998.3), 16-bit or the device's
//                 8, both through the engine's own dithers: at the engine's rate,
//                 the bytes of offline-render.js encodeWav.
//   quad/5.1/7.1— ITU speaker feeds (speakers.js), 24-bit, WAVE_FORMAT_EXTENSIBLE
//                 with the layout's channel mask + ADM DirectSpeakers metadata.
//   ambix1/2/3  — AmbiX: ACN order, SN3D normalisation, 24-bit, channel mask 0,
//                 ADM HOA metadata. Always the FULL (order+1)² basis, never the
//                 horizontal-only subset: a planar song still excites the
//                 z-dependent harmonics (ACN 6 is −½ at ear level, not zero),
//                 so dropping them and zero-filling would be a different scene.
//
// A stereo song can be exported to any surround one: it is promoted to the planar
// model for the render, which is bit-identical for ordinary pan (#998.0) and
// differs only in that a pan SLIDE wraps round the circle instead of stopping
// at the ends.
//
// ── The mastering chain ──
// The song's chain (item 178) reaches these files too, as a MULTICHANNEL master
// (item 178.1, engine spec §12.3): the engine runs a chain as wide as the bus
// over the object bus after each chunk (setBusMastering), before the
// resampler. That is the only place it can go — the stereo pair the mixer
// folds down to is not this file's signal — and it is why the pair chain is
// switched off for the render: the device output a multichannel export
// produces is thrown away, and mastering it as well would be work nobody
// would ever hear.

import { TaudEngine } from "../../core/engine/engine.js";
import { SAMPLING_RATE, TRACKER_CHUNK, MONITOR_BINAURAL } from "../../core/engine/constants.js";
import { masteringEngaged, defaultMastering } from "../../core/engine/mastering.js";
import {
  SURROUND_STEREO, SURROUND_PLANAR, AmbisonicRenderer, AMBISONIC_ORDER_MAX,
} from "../../core/engine/spatial.js";
import { SPEAKER_LAYOUTS, SpeakerRenderer } from "../../core/engine/speakers.js";
import { instantiateEngine } from "../../core/engine/wasm-module.js";
import { loadIntoEngine, WAV_CLEAN, WAV_GRITTY } from "../../core/audio/offline-render.js";
import { StreamResampler } from "../../core/audio/resampler.js";
import { WavWriter, WAV_MAX_DATA, riffChunk } from "./wavwrite.js";
import {
  buildAdmXml, buildChna, admXmlBytes, speakerChannelSpecs, hoaChannelSpecs,
} from "./adm.js";

/**
 * Every export target, in the order the dialog shows them. Names are in the
 * translation files (`export.fmt.<id>`), so `id` is the only handle needed
 * here; every target is reachable from every song (see targetKindFor in the
 * dialog for what each one costs a given song).
 */
export const AUDIO_EXPORT_FORMATS = Object.freeze([
  { id: "stereo", channels: 2, bits: 16, kind: "stereo" },
  { id: "quad", channels: 4, bits: 24, kind: "speakers", layout: "quad" },
  { id: "5.1", channels: 6, bits: 24, kind: "speakers", layout: "5.1" },
  { id: "7.1", channels: 8, bits: 24, kind: "speakers", layout: "7.1" },
  { id: "ambix1", channels: 4, bits: 24, kind: "hoa", order: 1 },
  { id: "ambix2", channels: 9, bits: 24, kind: "hoa", order: 2 },
  { id: "ambix3", channels: 16, bits: 24, kind: "hoa", order: 3 },
]);

export function exportFormat(id) {
  const f = AUDIO_EXPORT_FORMATS.find((x) => x.id === id);
  if (!f) throw new Error(`unknown export format: ${id}`);
  return f;
}

/** The bits a target's samples have; `quality` is the stereo file's alone. */
export function exportBits(id, quality = WAV_CLEAN) {
  const f = exportFormat(id);
  return f.kind === "stereo" && quality === WAV_GRITTY ? 8 : f.bits;
}

/** The longest file of a target, in whole seconds: 4 GB is all a WAV holds. */
export function exportLimit(id, outRate, quality = WAV_CLEAN) {
  return Math.floor(WAV_MAX_DATA / (exportFormat(id).channels * (exportBits(id, quality) >> 3) * outRate));
}

/** The renderer a target installs. Stereo has none — it is the engine default. */
export function makeExportRenderer(id) {
  const f = exportFormat(id);
  if (f.kind === "speakers") return new SpeakerRenderer(f.layout);
  if (f.kind === "hoa") return new AmbisonicRenderer(Math.min(f.order, AMBISONIC_ORDER_MAX), false);
  return null;
}

/** File suffix: `.wav` everywhere, but AmbiX files conventionally say so. */
export function exportFileSuffix(id) {
  return exportFormat(id).kind === "hoa" ? ".ambix.wav" : ".wav";
}

/** ADM chunks (`chna` before the data, `axml` after it) for a target. */
export function admChunksFor(id, { title, sampleRate, bitDepth }) {
  const f = exportFormat(id);
  if (f.kind === "speakers") {
    const layout = SPEAKER_LAYOUTS[f.layout];
    const xml = buildAdmXml({
      kind: "DirectSpeakers", title, packName: layout.name,
      channels: speakerChannelSpecs(layout), sampleRate, bitDepth,
    });
    return {
      before: [riffChunk("chna", buildChna("DirectSpeakers", f.channels))],
      after: [riffChunk("axml", admXmlBytes(xml))],
    };
  }
  if (f.kind === "hoa") {
    const xml = buildAdmXml({
      kind: "HOA", title, packName: `HOA order ${f.order} (ACN/SN3D)`,
      channels: hoaChannelSpecs(f.channels), sampleRate, bitDepth,
    });
    return {
      before: [riffChunk("chna", buildChna("HOA", f.channels))],
      after: [riffChunk("axml", admXmlBytes(xml))],
    };
  }
  return { before: [], after: [] };
}

/**
 * The stereo file's quantiser, the engine's own (player.c te_wav_quantise), for
 * at most `maxFrames` at a time: its dither runs on from call to call.
 */
function stereoQuantiser(quality, maxFrames) {
  const x = instantiateEngine();
  const dither = x.tw_wav_dither_new() >>> 0;
  const src = x.malloc(maxFrames * 8) >>> 0;
  const out = x.malloc(maxFrames * 4) >>> 0;
  if (!dither || !src || !out) throw new Error("taud engine: out of memory");
  const gritty = quality === WAV_GRITTY;
  return (f32, frames) => {
    new Float32Array(x.memory.buffer, src, frames * 2).set(f32.subarray(0, frames * 2));
    x.tw_wav_quantise(dither, src, frames, gritty ? 1 : 0, out);
    return new Uint8Array(x.memory.buffer, out, frames * (gritty ? 2 : 4)).slice();
  };
}

/**
 * Render a song to a WAV, `maxSeconds` long or as long as the song. Yields to
 * the event loop like every other long export so a progress bar can paint, and
 * returns the file as byte BLOCKS (with `pack`, some of them packed: WavWriter).
 * `monitor` ("fold" or "binaural": how a surround song comes down to two
 * channels) and `quality` (WAV_CLEAN, WAV_GRITTY) are the stereo target's.
 *
 * @returns {blocks, channels, frames, seconds, halted, aborted, mastered}
 */
export async function renderExportAsync(docLike, songIndex, maxSeconds, {
  format, outRate = 48000, title = "", monitor = "fold", quality = WAV_CLEAN,
  onProgress = null, signal = null, yieldMs = 60, pack = null,
} = {}) {
  const f = exportFormat(format);
  const stereo = f.kind === "stereo";

  const eng = new TaudEngine();
  loadIntoEngine(eng, docLike, songIndex);
  if (stereo) {
    if (monitor === "binaural") eng.setMonitorMode(0, MONITOR_BINAURAL);
  } else {
    // No object bus in a stereo song — promote it (see the header).
    if (eng.getSurroundModel(0) === SURROUND_STEREO) eng.setSurroundModel(0, SURROUND_PLANAR);
    eng.setSpatialRenderer(0, makeExportRenderer(format));
  }

  const channels = f.channels;
  const ts = eng.playheads[0].trackerState;

  // The chain, moved off the pair and onto the bus (see the header). Read the
  // parameters BEFORE clearing the engine's own chain — `getMastering` is where
  // loadIntoEngine put whatever the song declared.
  const masterParams = eng.getMastering(0);
  const mastered = masteringEngaged(masterParams);
  if (mastered && !stereo) {
    eng.setBusMastering(0, masterParams);
    eng.setMastering(0, defaultMastering());
  }
  const resampler = new StreamResampler(channels, SAMPLING_RATE, outRate);
  const inter = new Float32Array(TRACKER_CHUNK * channels);
  const out = new Float32Array(resampler.maxOut(TRACKER_CHUNK) * channels);
  const writer = new WavWriter({
    channels, sampleRate: outRate, bits: exportBits(format, quality), pack,
    mask: stereo ? null : f.kind === "speakers" ? SPEAKER_LAYOUTS[f.layout].mask : 0,
    quantise: stereo ? stereoQuantiser(quality, resampler.maxOut(TRACKER_CHUNK)) : null,
  });
  const device = new Uint8Array(TRACKER_CHUNK * 2); // the engine still wants its U8 sink

  const maxFrames = Math.floor(maxSeconds * SAMPLING_RATE);
  eng.setCuePosition(0, 0);
  eng.play(0);

  let frames = 0;
  let halted = false;
  let aborted = false;
  let lastYield = (typeof performance !== "undefined" ? performance.now() : Date.now());
  while (frames < maxFrames) {
    if (signal?.aborted) { aborted = true; break; }
    if (!eng.isPlaying(0)) { halted = true; break; }
    if (eng.renderChunk(0, device) === null) { halted = true; break; }
    const take = Math.min(TRACKER_CHUNK, maxFrames - frames);
    if (stereo) {
      const { mixLeft, mixRight } = ts;
      for (let n = 0; n < take; n++) { inter[n * 2] = mixLeft[n]; inter[n * 2 + 1] = mixRight[n]; }
    } else {
      const bus = ts.spatial.data; // channel-major, one chunk deep, mastered
      for (let n = 0; n < take; n++) {
        for (let c = 0; c < channels; c++) inter[n * channels + c] = bus[c * TRACKER_CHUNK + n];
      }
    }
    writer.push(out, resampler.process(inter, take, out));
    frames += take;

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    if (now - lastYield >= yieldMs) {
      lastYield = now;
      onProgress?.(Math.min(frames / maxFrames, 1));
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  onProgress?.(1);
  if (aborted) {
    return {
      blocks: null, channels, frames, seconds: frames / SAMPLING_RATE,
      halted, aborted, mastered,
    };
  }
  // The sinc kernel holds a few frames back waiting for their look-ahead; drain
  // them or the file ends half a millisecond early.
  writer.push(out, resampler.flush(out));

  const adm = admChunksFor(format, { title, sampleRate: outRate, bitDepth: f.bits });
  return {
    blocks: writer.finish(adm),
    channels,
    frames: writer.frames,
    seconds: frames / SAMPLING_RATE,
    halted,
    aborted: false,
    mastered,
  };
}
