#!/usr/bin/env node
// The engine driven through everything a HOST does besides playing a file
// from the top: auditioning on the jam bank, the chase, starting at a row,
// the desk's faders, edits that land while notes are sounding, resets, the
// meters. Each scenario is a script; what it renders — the f32 mix bus and the
// 8-bit output — and everything the script notes along the way (the snapshot
// the page draws from, the readbacks) are digested, and the digests are the
// golden gate's second half (test/fixtures/engine-scenarios.json, checked by
// engine-golden.test.js). They were recorded when the C engine had been shown
// identical, scenario for scenario, to the JavaScript engine it replaced; the
// meter scenarios held again when the meters moved into it (meters.c).
//
//   node tools/engine-scenarios.js [scenario …]          check
//   node tools/engine-scenarios.js --write [scenario …]  re-record
//
// Every number recorded is the engine's own (it carries its own pow), so the
// digests are the same bits on every machine. A deliberate change to what a
// host hears or reads re-records the scenarios it moved, in the same batch,
// saying which.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { parseTaud } from "../core/format/taud-parse.js";
import { WasmTaudEngine } from "../core/engine/wasm-engine.js";
import {
  TaudInst, parsePatchesBlob, buildMetaRecord, makeMetaLayer, META_TYPE_FM, FM_WORD_OSC, FM_WORD_MOD, FM_WORD_FB, FmOp,
} from "../core/engine/inst.js";
import { pitchExtEntry, buildPitchExtSection } from "../core/format/pitch-ext-section.js";
import { buildReleaseSection, releaseGuard, IREL_KEY, IREL_LIVE } from "../core/format/release-section.js";
import {
  buildInstModSection, instModGuard, makeModItem, MOD_CONDITION, MOD_PITCH, MOD_VIBRATO, MOD_VOLUME, MOD_PAN, MOD_CUTOFF,
  MOD_RESONANCE, MOD_GAIN, CTL_MODULATION, CTL_BREATH, CTL_AFTERTOUCH, CTL_FOOT, CTL_SUSTAIN, CURVE_CONCAVE, CURVE_CONVEX,
  CURVE_SWITCH, CURVE_REVERSED, CURVE_BIPOLAR,
} from "../core/format/inst-mod-section.js";
import { buildArticulationSection, makeArticulation, makeLayer, makeArg, makeFxNote, TIE, ALL, ORDER, OWN } from "../core/format/articulation-section.js";
import {
  buildLoopsSection, loopsGuard, ILUP_RECORD, LOOP_FORWARD, LOOP_PINGPONG,
  PHASE_ALWAYS, PHASE_HELD, PHASE_RELEASED,
} from "../core/format/loops-section.js";
import { setSamplingRate, TRACKER_CHUNK, imagePoolSize } from "../core/engine/constants.js";
import { setRandomSource, makeSeededRandom } from "../core/engine/rng.js";
import { loadIntoEngine } from "../core/audio/offline-render.js";
import { fillSnapshotInto } from "../core/worklet/engine-commands.js";
import { goldenImixBlocks } from "./golden-set.js";
import { normaliseMastering } from "../core/engine/mastering.js";
import {
  SNAP_FLOATS, SNAP_AN_METERS, SNAP_HEADER_SIZE, SNAP_METER_BASE,
  SNAP_EP_BASE, SNAP_EP_COUNT, SNAP_EP_ENTRIES, SNAP_EP_STRIDE, SNAP_INTERRUPT_ARGS, SNAP_IM_BASE,
  SNAP_LP_LANES, SNAP_LP_DATA,
} from "../core/worklet/protocol.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const RATE = 48000;
const DEMO = (name) => `assets/demo_projects/${name}.taud`;
/** Local-only: its scenarios run where the file is (scenarioNames). */
const CORPUS = (name) => `test/corpus/${name}.taud`;

/** What a scenario's script is handed: the engine, the parsed file, and a
 *  recorder for the PCM it renders and the values it wants compared. */
class Run {
  constructor(eng, doc) {
    this.eng = eng;
    this.doc = doc;
    this.f32 = [];
    this.u8 = [];
    this.notes = [];
    this.chunk = new Uint8Array(TRACKER_CHUNK * 2);
    this.snap = new Float32Array(SNAP_FLOATS);
    this.taps = false;
  }

  /** Render `n` chunks whatever the transport says (a host renders while
   *  playing OR jamming); the playhead is noted every chunk. */
  render(n) {
    const eng = this.eng;
    const ts = eng.playheads[0].trackerState;
    for (let i = 0; i < n; i++) {
      eng.renderChunk(0, this.chunk);
      this.u8.push(this.chunk.slice());
      const f = new Float32Array(TRACKER_CHUNK * 2);
      f.set(ts.mixLeft, 0);
      f.set(ts.mixRight, TRACKER_CHUNK);
      this.f32.push(f);
      this.notes.push((eng.isPlaying(0) ? 1 : 0) | (eng.playheads[0].jamActive ? 2 : 0),
        eng.getCuePosition(0), eng.getTrackerRow(0), eng.getBPM(0), eng.getTickRate(0),
        eng.getSongGlobalVolume(0));
      // Every fourth chunk, what the page would draw from: the snapshot's
      // playhead, voice and envelope-playhead blocks, and the readbacks.
      if ((this.f32.length & 3) === 0) this.snapshot();
    }
  }

  /** Render `count` spans through renderFrames, their lengths cycling through
   *  `spans` — a native host's device asking for what it asks for. Recorded
   *  like render's chunks, a span at a time. */
  renderSpans(spans, count) {
    const eng = this.eng;
    const ts = eng.playheads[0].trackerState;
    for (let i = 0; i < count; i++) {
      const got = eng.renderFrames(0, spans[i % spans.length], this.chunk);
      const n = got.length / 2;
      this.u8.push(got.slice());
      const f = new Float32Array(n * 2);
      f.set(ts.mixLeft.subarray(0, n), 0);
      f.set(ts.mixRight.subarray(0, n), n);
      this.f32.push(f);
      this.notes.push(n, (eng.isPlaying(0) ? 1 : 0) | (eng.playheads[0].jamActive ? 2 : 0),
        eng.getCuePosition(0), eng.getTrackerRow(0));
      if ((this.f32.length & 3) === 0) this.snapshot();
    }
  }

  snapshot() {
    const eng = this.eng;
    const f = this.snap;
    // The host's own snapshot path: for the WebAssembly engine it calls the
    // engine's writer and then drains the same taps.
    fillSnapshotInto(eng, 0, f);
    for (let i = 0; i < SNAP_AN_METERS; i++) this.notes.push(f[i]);
    for (let i = SNAP_HEADER_SIZE; i < SNAP_METER_BASE; i++) this.notes.push(f[i]);
    const n = f[SNAP_EP_COUNT];
    for (let i = SNAP_EP_BASE; i < SNAP_EP_ENTRIES + n * SNAP_EP_STRIDE; i++) this.notes.push(f[i]);
    // With a tap on, its whole block: the strip's meters and scope ring, the
    // Mastering view's levels, histogram and rings.
    if (this.taps) {
      for (let i = SNAP_AN_METERS; i < SNAP_INTERRUPT_ARGS; i++) this.notes.push(f[i]);
      for (let i = SNAP_METER_BASE; i < SNAP_EP_BASE; i++) this.notes.push(f[i]);
    }
    const counts = eng.getActiveNoteCounts(0);
    for (let slot = 0; slot < 1024; slot++) {
      if (counts[slot] === 0) continue;
      this.notes.push(slot, counts[slot]);
      this.notes.push(...eng.getInstrumentInvertMask(slot), -1, ...eng.getInstrumentModMask(slot), -1);
      for (const v of Object.values(eng.getInstrumentSampleMod(slot))) this.notes.push(Number(v));
      this.notes.push(JSON.stringify(eng.getInstrumentPsgState(slot)));
      this.notes.push(JSON.stringify(eng.getInstrumentFormantState(slot)));
    }
  }

  note(...values) { this.notes.push(...values); }

  /** The instrument slots whose record is not blank, ascending. */
  usedInstruments() {
    const image = this.doc.sampleInstImage;
    const out = [];
    for (let s = 1; s < 1024; s++) {
      const o = imagePoolSize(image.length) + s * 256;
      if (o + 256 > image.length) break;
      let any = false;
      for (let k = 0; k < 256 && !any; k++) any = image[o + k] !== 0;
      if (any) out.push(s);
    }
    return out;
  }

  record(slot) {
    const o = imagePoolSize(this.doc.sampleInstImage.length) + slot * 256;
    return this.doc.sampleInstImage.slice(o, o + 256);
  }
}

function playFromTop(r) {
  r.eng.setCuePosition(0, 0);
  r.eng.setTrackerRow(0, 0);
  r.eng.play(0);
}

/** name → { file, script(run) }. */
export const SCENARIOS = {
  "play: Daisy_bell (lyrics + chains)": {
    file: DEMO("Daisy_bell"),
    script(r) { playFromTop(r); r.render(3000); },
  },
  "play: Troll_Chord": {
    file: DEMO("Troll_Chord"),
    script(r) { playFromTop(r); r.render(3000); },
  },
  "play: every song of WHEN_AMBI": {
    file: CORPUS("WHEN_AMBI"),
    script(r) {
      for (let s = 1; s < r.doc.songs.length; s++) {
        r.eng.resetParams(0);
        loadIntoEngine(r.eng, r.doc, s);
        playFromTop(r);
        r.render(700);
        r.eng.stop(0);
      }
    },
  },
  "jam on a stopped transport": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      const insts = r.usedInstruments();
      for (let k = 0; k < Math.min(8, insts.length); k++) {
        eng.jamNote(0, eng.jamVoice(k), 0x5000 + k * 0x155, insts[k], k % 2 === 1);
        r.render(40);
      }
      r.render(150);
      eng.jamKeyOff(0, eng.jamVoice(0));
      eng.jamRelease(0, eng.jamVoice(1));
      eng.jamStopVoice(0, eng.jamVoice(2));
      r.render(150);
      eng.jamStopVoice(0, -1);
      let spins = 0;
      while (eng.playheads[0].jamActive && spins < 800) { r.render(1); spins++; }
      r.note(spins);
      // …a lane voice auditioned (note entry lands on the lane it is typed in)
      eng.jamNote(0, 3, 0x5800, insts[0], false);
      r.render(120);
      eng.jamStop(0);
      r.render(4);
    },
  },
  "jam every instrument of 16uba_baion": {
    file: DEMO("16uba_baion"),
    script(r) {
      const { eng } = r;
      const insts = r.usedInstruments();
      let k = 0;
      for (const inst of insts) {
        eng.jamNote(0, eng.jamVoice(k++), 0x4000 + ((inst * 0x1d3) & 0x3fff), inst, true);
        r.render(12);
        if (k % 5 === 0) eng.jamRelease(0, eng.jamVoice(k - 3));
      }
      r.render(200);
    },
  },
  "jam a lyric instrument": {
    file: DEMO("Daisy_bell"),
    script(r) {
      const { eng, doc } = r;
      const inst = doc.lyrics[0].instId & 0x3ff;
      for (let k = 0; k < 9; k++) {
        eng.jamNote(0, eng.jamVoice(k), 0x5000 + (k % 5) * 0x200, inst, true);
        r.render(90);
        eng.jamRelease(0, eng.jamVoice(k));
        r.render(30);
      }
      r.render(300);
    },
  },
  "jam the formant voices of Temjin_speaki": {
    file: DEMO("Temjin_speaki"),
    script(r) {
      const { eng } = r;
      const insts = r.usedInstruments();
      let k = 0;
      for (const inst of insts.slice(0, 24)) {
        eng.jamNote(0, eng.jamVoice(k), 0x5400, inst, true);
        r.render(60);
        if (k % 2) eng.jamRelease(0, eng.jamVoice(k)); else eng.jamKeyOff(0, eng.jamVoice(k));
        r.render(20);
        k++;
      }
      r.render(200);
    },
  },
  "jam over playback, stop, play again": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng } = r;
      const insts = r.usedInstruments();
      playFromTop(r);
      r.render(260);
      eng.jamNote(0, eng.jamVoice(0), 0x5000, insts[0], true);
      eng.jamNote(0, eng.jamVoice(1), 0x5555, insts[1], true);
      r.render(60);
      eng.stop(0);
      r.render(220);
      eng.jamNote(0, eng.jamVoice(2), 0x4c00, insts[2], true);
      r.render(30);
      eng.play(0);
      r.render(200);
      eng.stop(0);
      r.render(8);
    },
  },
  "jam a pooled sample, mono and as a pair": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      const specs = [];
      for (const slot of r.usedInstruments()) {
        const inst = new TaudInst(slot);
        inst.loadRecord(r.record(slot));
        if (inst.isMeta || inst.sampleLength <= 0) continue;
        specs.push({
          ptr: inst.samplePtr, len: inst.sampleLength, rate: inst.samplingRate,
          playStart: inst.samplePlayStart, loopStart: inst.sampleLoopStart, loopEnd: inst.sampleLoopEnd,
          loopMode: inst.loopMode, detune: inst.sampleDetune,
        });
        if (specs.length === 4) break;
      }
      r.note(specs.length);
      specs.forEach((spec, k) => {
        eng.jamSample(0, eng.jamVoice(k), 0x5000, spec);
        r.render(80);
      });
      if (specs.length >= 2) {
        eng.jamSample(0, eng.jamVoice(5), 0x5000, { ...specs[0], chanPtr2: specs[1].ptr, chanMode: 0 });
        r.render(120);
        eng.jamSample(0, eng.jamVoice(6), 0x4c00, { ...specs[1], chanPtr2: specs[0].ptr, chanMode: 1 });
        r.render(120);
      }
      eng.jamStopVoice(0, -1);
      r.render(40);
    },
  },
  "chase to a row": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      for (const [cue, row] of [[1, 0], [3, 17], [6, 63], [9, 32], [15, 5], [400, 0]]) {
        r.note(eng.chaseTrackerRow(0, cue, row) ? 1 : 0);
        eng.play(0);
        r.render(220);
        eng.stop(0);
      }
    },
  },
  "chase through Zeta_valley and Temjin_speaki": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng } = r;
      for (const [cue, row] of [[2, 8], [11, 40], [30, 0], [43, 60]]) {
        r.note(eng.chaseTrackerRow(0, cue, row) ? 1 : 0);
        eng.play(0);
        r.render(260);
        eng.stop(0);
      }
      const temjin = parseTaud(readFileSync(ROOT + DEMO("Temjin_speaki")));
      eng.resetParams(0);
      loadIntoEngine(eng, temjin, 0);
      for (const [cue, row] of [[4, 0], [20, 33], [60, 12]]) {
        r.note(eng.chaseTrackerRow(0, cue, row) ? 1 : 0);
        eng.play(0);
        r.render(260);
        eng.stop(0);
      }
    },
  },
  "one row at a time: on from the last, elsewhere, rung out, stopped, a cue of no song": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng, doc } = r;
      const song = doc.songs[0];
      const step = (cue, row, alone = false) => r.note(eng.playRow(0, cue, row, song, alone) ? 1 : 0);
      // four rows in time, two cut short by the next, one left to ring
      for (let row = 8; row < 12; row++) { step(11, row); r.render(14); }
      step(11, 12); r.render(3);
      step(11, 13); r.render(3);
      step(11, 14); r.renderSpans([512, 64, 333, 480, 128], 300);
      step(11, 15); r.render(40);
      step(30, 0); r.render(60); // elsewhere
      eng.jamNote(0, eng.jamVoice(0), 0x5400, 5, true); // an audition over it
      r.render(40);
      eng.jamRelease(0, eng.jamVoice(0));
      step(30, 1); r.render(40);
      eng.stop(0);
      r.render(20);
      step(30, 2); r.render(700); // through the end of the ringing
      step(30, 3); r.render(40);
      const alone = new Uint8Array(song.cues[0].length * 2).map((_, i) => (i & 1 ? 0x7f : 0xff));
      alone[0] = song.cues[11][0] & 0xff; alone[1] = (song.cues[11][0] >>> 8) & 0x7f;
      eng.uploadCue(8191, alone);
      step(8191, 9, true); r.render(30);
      step(8191, 10, true); r.render(30);
      eng.chaseTrackerRow(0, 30, 0);
      eng.play(0);
      r.render(60);
    },
  },
  "start at a row without chasing": {
    file: DEMO("16uba_baion"),
    script(r) {
      const { eng } = r;
      for (const [cue, row] of [[0, 0], [5, 20], [12, 63], [30, 1]]) {
        eng.setCuePosition(0, cue);
        eng.setTrackerRow(0, row);
        eng.play(0);
        r.render(240);
        eng.stop(0);
        r.render(2);
      }
    },
  },
  "the desk: faders and mutes under playback": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      playFromTop(r);
      for (let step = 0; step < 24; step++) {
        r.render(35);
        const lane = (step * 5) % 12;
        if (step % 3 === 0) eng.setVoiceMute(0, lane, step % 2 === 0);
        else eng.setVoiceFader(0, lane, (step * 37) & 255);
        r.note(eng.getVoiceFader(0, lane), eng.getVoiceMute(0, lane) ? 1 : 0);
      }
      r.render(60);
    },
  },
  "the song's parameters moved under playback": {
    file: CORPUS("WHEN_AMBI"),
    script(r) {
      const { eng } = r;
      playFromTop(r);
      r.render(150);
      eng.setBPM(0, 171); r.render(80);
      eng.setTickRate(0, 4); r.render(80);
      eng.setSongGlobalVolume(0, 90); r.render(40);
      eng.setSongMixingVolume(0, 200); r.render(40);
      eng.setMasterVolume(0, 180); r.render(40);
      eng.setTuning(0, 0x5000, 432); r.render(80);
      eng.setMonitorMode(0, 1); r.render(120);
      eng.setMonitorMode(0, 0); r.render(80);
      eng.setTrackerMixerFlags(0, 0x0c); r.render(80);
      eng.setMasterPan(0, 60); r.render(40);
    },
  },
  "an instrument re-uploaded while its notes sound": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      const insts = r.usedInstruments();
      playFromTop(r);
      r.render(180);
      // every used record again, some with a byte moved (the instrument's
      // global volume sits at byte 20 of an ordinary record)
      insts.forEach((slot, k) => {
        const rec = r.record(slot);
        if (k % 3 === 0) rec[20] = Math.max(1, rec[20] >> 1);
        eng.uploadInstrument(slot, rec);
        if (k % 4 === 0) r.render(6);
      });
      r.render(160);
      // the extra patches again, then gone, then back
      for (const entry of doc.ixmp) eng.uploadInstrumentPatches(entry.instId, entry.blob);
      r.render(100);
      for (const entry of doc.ixmp.slice(0, 5)) eng.clearInstrumentPatches(entry.instId);
      r.note(...doc.ixmp.slice(0, 8).map((e) => eng.getInstrumentPatchCount(e.instId)));
      r.render(100);
      // the whole image again (which drops every patch), and the patches after it
      eng.uploadSampleInstBlob(doc.sampleInstImage);
      r.render(60);
      for (const entry of doc.ixmp) eng.uploadInstrumentPatches(entry.instId, entry.blob);
      r.render(200);
    },
  },
  "patches and records re-uploaded hundreds of times under playback": {
    // Enough replaced data for the engine to sweep its retired list many times
    // while voices are still reading the patches it holds (the WebAssembly
    // engine's stand-in for the garbage collector).
    file: DEMO("16uba_baion"),
    script(r) {
      const { eng, doc } = r;
      const insts = r.usedInstruments();
      playFromTop(r);
      r.render(120);
      for (let round = 0; round < 40; round++) {
        for (const entry of doc.ixmp) eng.uploadInstrumentPatches(entry.instId, entry.blob);
        if (round % 4 === 1) for (const slot of insts) eng.uploadInstrument(slot, r.record(slot));
        if (round % 10 === 5) {
          eng.uploadSampleInstBlob(doc.sampleInstImage);
          for (const entry of doc.ixmp) eng.uploadInstrumentPatches(entry.instId, entry.blob);
        }
        r.render(14);
      }
      r.render(120);
    },
  },
  "the master strip and the Mastering view metering a song": {
    file: DEMO("Daisy_bell"),
    script(r) {
      const { eng } = r;
      r.taps = true;
      eng.setAnalysis(0, "stereo");
      eng.setMasterMeter(0, true, true, 16, 0);
      playFromTop(r);
      r.render(260);
      eng.setMasterMeter(0, true, false, 8, 1);
      r.render(160);
      eng.setTrackerRow(0, 0);   // the meters' integration starts again with the play
      eng.play(0);
      r.render(120);
      eng.setAnalysis(0, "off");
      eng.setMasterMeter(0, false);
      r.render(40);
      eng.setAnalysis(0, "stereo");
      r.render(80);
    },
  },
  "the Mastering view metering a chain that works hard": {
    file: DEMO("16uba_baion"),
    script(r) {
      const { eng } = r;
      r.taps = true;
      const chain = (over) => normaliseMastering({
        on: true, trimDb: 9, hpOn: true, hpFreq: 60, hpSlope: 1, eqOn: true,
        eq: [
          { on: true, type: 0, freq: 120, gainDb: 4, q: 0.7 },
          { on: true, type: 1, freq: 500, gainDb: -3, q: 1.4 },
          { on: false, type: 1, freq: 2500, gainDb: 6, q: 1 },
          { on: true, type: 2, freq: 9000, gainDb: 5, q: 0.7 },
        ],
        compOn: true, compDetector: 1, compThreshDb: -24, compRatio: 6, compAttackMs: 3,
        compReleaseMs: 120, compKneeDb: 8, compMakeupDb: 4,
        widthOn: true, width: 1.6,
        limOn: true, limTruePeak: true, limCeilingDb: -1.5, limReleaseMs: 60, outGainDb: 1,
        ...over,
      });
      eng.setMastering(0, chain({}));
      eng.setAnalysis(0, "stereo");
      eng.setMasterMeter(0, true, true, 16, 2);
      playFromTop(r);
      r.render(300);
      eng.setMasterMeter(0, true, true, 8, 2);
      eng.setMastering(0, chain({ compDetector: 0, limTruePeak: false, hpSlope: 0, width: 0.4 }));
      r.render(200);
      eng.setMasterMeter(0, true, false, 16, 1);
      eng.setMastering(0, chain({ trimDb: 18, compOn: false }));   // the limiter alone, driven
      r.render(200);
      eng.setMasterMeter(0, true, true, 16, 0);
      eng.resetParams(0);
      r.render(60);
    },
  },
  "the master strip metering a surround song, field and speakers": {
    file: CORPUS("WHEN_AMBI"),
    script(r) {
      const { eng } = r;
      r.taps = true;
      eng.setAnalysis(0, "ambisonic");
      playFromTop(r);
      r.render(200);
      for (const target of ["5.1", "7.1", "quad", "stereo", "ambisonic"]) {
        eng.setAnalysis(0, target);
        r.render(120);
      }
      eng.setMonitorMode(0, 1);   // binaural monitor: the analysis bus is its own
      r.render(120);
      eng.setAnalysis(0, "off");
      r.render(20);
      // …and a song of another model under a tap that is already on
      eng.setAnalysis(0, "7.1");
      eng.resetParams(0);
      loadIntoEngine(eng, r.doc, 2);
      playFromTop(r);
      r.render(200);
    },
  },
  "the Mixing tab's meters on two instruments' chains": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng, doc } = r;
      r.taps = true;
      // The instruments that name a chain, from byte 255 of their records.
      const chained = r.usedInstruments().filter((slot) => r.record(slot)[255] !== 0);
      r.note(chained.length);
      eng.setImixMeter(0, chained[0], 0);
      eng.setImixMeter(0, chained[chained.length - 1], 1);
      playFromTop(r);
      r.render(400);
      eng.setImixMeter(0, chained[0], 1);      // both seats on one bus
      r.render(200);
      eng.setImix(goldenImixBlocks(true, true, true)); // every piece of equipment, in bus mode
      for (const slot of chained) eng.setInstrumentImixId(slot, (slot & 1) + 1);
      r.render(300);
      eng.setTrackerRow(0, 0);
      eng.play(0);
      r.render(120);
      eng.setImixMeter(0, -1, 0);
      r.render(60);
      eng.setImix(doc.imix);
      r.render(60);
    },
  },
  // Item 411: the harmonic filter on every voice of two chains, metered;
  // edited under sounding notes (the voices' states kept), bypassed and put
  // back (cleared), then alone in its block, then unmetered.
  "the harmonic filter on sounding notes: edited, bypassed and back, metered": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      r.taps = true;
      const used = r.usedInstruments();
      const blocks = goldenImixBlocks(false, false, false, true);
      eng.setImix(blocks);
      for (const slot of used) eng.setInstrumentImixId(slot, (slot & 1) + 1);
      eng.setImixMeter(0, used[0], 0);
      eng.setImixMeter(0, used[used.length - 1], 1);
      playFromTop(r);
      r.render(300);
      blocks[0].equipment.harm.gains = blocks[0].equipment.harm.gains.map((g, i) => (i % 3 === 2 ? -9 : g));
      blocks[1].equipment.harm.width = 0.5;
      eng.setImix(blocks);
      r.render(150);
      blocks[0].equipment.harm.bypass = true;
      eng.setImix(blocks);
      r.render(100);
      blocks[0].equipment.harm.bypass = false;
      eng.setImix(blocks);
      r.render(150);
      for (const b of blocks) for (const id of Object.keys(b.equipment)) if (id !== "harm") delete b.equipment[id];
      eng.setImix(blocks);
      r.render(150);
      eng.setImixMeter(0, -1, 0);
      eng.setImixMeter(0, -1, 1);
      r.render(60);
    },
  },
  // Oversampled equalisers, feedback compressors, a unison whose centre moves
  // and a reverb in bands, in the chains and on the master; then, while it
  // sounds, other rates, other band counts and the dampings in and out.
  "an effect rack oversampled, fed back and in bands, edited while it sounds": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      r.taps = true;
      const used = r.usedInstruments();
      const blocks = goldenImixBlocks();
      const [a, b] = blocks.map((x) => x.equipment);
      const lfo = (wave, rate, depth, more = {}) => ({ wave, retrigger: false, sync: false, rate, depth, ...more });
      const bands = (...times) => times.map((time) => ({ time }));
      Object.assign(a.equ1, { over: 1 }); Object.assign(a.equ2, { over: 3 }); Object.assign(a.deq1, { over: 2 });
      Object.assign(a.deq1.bands[3], { threshDb: -55, gainDb: 3 });   // low enough to work all the time
      a.comp.feedback = true;
      a.unis.detuneOriginLfo = lfo(0, 65536 * 3, 0.7);
      a.unis.widthOriginLfo = lfo(6, 24 * 65536, 1, { sync: true, retrigger: true });
      Object.assign(a.verb, { dampOn: false, crossovers: [400, 2500, 9000], bands: bands(0.4, 1, 1.6, 0.3) });
      Object.assign(b.deq2, { over: 1 });
      b.comp.feedback = true;
      b.comp.detector = 1;
      Object.assign(b.verb, { lowDampOn: true, lowDamping: 180, crossovers: [900], bands: bands(2, 0.5) });
      const master = (over) => normaliseMastering({
        on: true, trimDb: 3, eqOn: true, eqOver: 2, compOn: true, compFeedback: true, compThreshDb: -20, compRatio: 4,
        eq: [
          { on: true, type: 0, freq: 120, gainDb: 3, q: 0.7 }, { on: true, type: 1, freq: 700, gainDb: -2, q: 1 },
          { on: true, type: 1, freq: 6000, gainDb: 2, q: 1 }, { on: true, type: 2, freq: 12000, gainDb: 6, q: 0.7 },
        ],
        ...over,
      });
      eng.setImix(blocks);
      for (const slot of used) eng.setInstrumentImixId(slot, (slot & 1) + 1);
      eng.setMastering(0, master({}));
      eng.setImixMeter(0, used[0], 0);
      eng.setImixMeter(0, used[used.length - 1], 1);
      eng.setMasterMeter(0, true, false, 16, 0);
      playFromTop(r);
      r.render(300);
      a.equ2.over = 0; a.deq1.over = 3;
      a.comp.feedback = false;
      Object.assign(a.verb, { crossovers: [1500], bands: bands(1, 0.5), dampOn: true });
      Object.assign(b.verb, { lowDampOn: false, crossovers: [200, 800, 5000], bands: bands(0.2, 1, 3, 0.5) });
      eng.setImix(blocks);
      eng.setMastering(0, master({ eqOver: 3, compFeedback: false }));
      r.render(200);
      Object.assign(a.verb, { crossovers: [], bands: bands(1) });
      a.unis.detuneOriginLfo.depth = 0;
      eng.setImix(blocks);
      eng.setMastering(0, master({ eqOver: 0, compFeedback: true, compDetector: 1 }));
      r.render(200);
      eng.stop(0);
      r.render(150);
    },
  },
  "chains, mastering and lyrics pushed again under playback": {
    file: DEMO("Daisy_bell"),
    script(r) {
      const { eng, doc } = r;
      playFromTop(r);
      r.render(300);
      eng.setLyrics(doc.lyrics);
      r.render(200);
      eng.setImix(doc.imix);
      r.render(200);
      eng.setImix([]);
      r.render(100);
      eng.setImix(doc.imix);
      eng.setMastering(0, null);
      r.render(100);
      eng.setMastering(0, doc.songs[0].mastering ?? doc.meta?.mastering?.[0] ?? null);
      eng.setLyrics([]);
      r.render(200);
      eng.setLyrics(doc.lyrics);
      r.render(200);
    },
  },
  "pitch extensions installed, outdated by an edit, and taken away": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      // An `IPit` section over the song's own bank (§9.18): every instrument's
      // base detune, every layer and every zone moved off the 4096-TET grid,
      // and one layer table reaching for another sixteen octaves.
      const image = doc.sampleInstImage;
      const recOf = (slot) => image.subarray(imagePoolSize(image.length) + slot * 256, imagePoolSize(image.length) + (slot + 1) * 256);
      const blobs = new Map(doc.ixmp.map((e) => [e.instId, e.blob]));
      const entries = [];
      let tables = 0, first = -1;
      for (let slot = 1; slot < 1024; slot++) {
        const m = new TaudInst(slot);
        m.loadRecord(recOf(slot));
        if (blobs.has(slot)) m.extraPatches = parsePatchesBlob(blobs.get(slot));
        const tabled = m.metaLayers !== null;
        if (!tabled && m.sampleLength === 0 && m.extraPatches === null) continue;
        if (first < 0 && !tabled) first = slot;
        const n = m.extraPatches?.length ?? 0;
        entries.push(pitchExtEntry(m, {
          base: tabled ? null : [0x05, 0x02, 0],
          table: tabled ? Array.from({ length: m.metaEntryCount * 3 }, (_, i) => (i % 3 === 0 ? (tables++ === 0 ? 0x13 : 0x0b) : i % 3 === 2 ? 0x04 : 0)) : null,
          patches: n > 0 ? Array.from({ length: n * 3 }, (_, i) => (i % 3 === 2 ? 0x07 : 0)) : null,
        }));
      }
      const section = buildPitchExtSection(entries);
      r.note(entries.length, section.length);
      playFromTop(r);
      r.render(200);
      eng.setPitchExt(section);             // under sounding notes
      r.render(400);
      // An edit the section does not know of: that instrument's entry is
      // outdated, and the rest stand.
      const changed = Uint8Array.from(recOf(first));
      changed[184] ^= 0x10;
      eng.uploadInstrument(first, changed);
      r.render(200);
      eng.uploadInstrument(first, recOf(first));
      eng.setTrackerRow(0, 0);
      eng.play(0);
      r.render(300);
      eng.setPitchExt(null);
      r.render(200);
    },
  },
  // Release triggers (§9.22, item 404): every instrument the song plays is
  // given another of its instruments as its release, the four flag
  // combinations and five decays in turn, so `===`, new notes, NNA hand-offs,
  // cuts and fades all fire them; then an audition lifted and one stopped, the
  // section replaced under sounding notes, a stop with notes armed, and the
  // section taken away.
  "release triggers: let go by the song, an audition, a stop": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      const inam = doc.projSections.find((x) => x.fourcc === "INam")?.payload ?? new Uint8Array(0);
      const names = new TextDecoder().decode(inam).split("\x1e");
      const slots = r.usedInstruments();
      const flags = [0, IREL_KEY, IREL_LIVE, IREL_KEY | IREL_LIVE];
      const map = new Map();
      slots.forEach((s, i) => {
        const rel = slots[(i + 1) % slots.length];
        map.set(s, { release: rel, flags: flags[i % 4], decay: 16 * 3 * (i % 5), guard: releaseGuard(names[s] ?? "", names[rel] ?? "") });
      });
      const section = buildReleaseSection(map);
      r.note(slots.length, section.length);
      eng.setReleases(section, inam);
      playFromTop(r);
      r.render(500);
      // An audition over the song, lifted; another stopped.
      const vi = eng.jamVoice(0);
      eng.jamNote(0, vi, 0x5000, slots[0]);
      r.render(40);
      eng.jamRelease(0, vi);
      r.render(40);
      const vj = eng.jamVoice(1);
      eng.jamNote(0, vj, 0x4800, slots[1]);
      r.render(40);
      eng.jamStopVoice(0, vj);
      r.render(40);
      // Only KEY releases now, no decay — under sounding notes.
      for (const e of map.values()) { e.flags = IREL_KEY; e.decay = 0; }
      eng.setReleases(buildReleaseSection(map), inam);
      r.render(300);
      eng.stop(0);
      r.render(40);
      playFromTop(r);
      r.render(200);
      eng.setReleases(null, null);
      r.render(200);
    },
  },
  // Loop lists (§9.23): every sampled record and zone the song plays is given
  // a list — its own loop while held, a count-limited loop over the sample's
  // head that is passed over or entered by turns, then a ping-pong loop over
  // its first half after release, entered by IT's wrap — so key-offs, fades,
  // NNA ghosts and new notes all move through them; then the section replaced
  // under sounding notes, a record outdated by an edit, and the section taken
  // away.
  "loop lists: held, counted, entered after release, outdated, taken away": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      const image = doc.sampleInstImage;
      const recOf = (slot) => image.subarray(imagePoolSize(image.length) + slot * 256, imagePoolSize(image.length) + (slot + 1) * 256);
      const blobs = new Map(doc.ixmp.map((e) => [e.instId, e.blob]));
      const listFor = (f, k) => {
        if (f.sampleLength < 64) return null;
        const len = f.sampleLength, half = len >> 1;
        const own = (f.loopMode & 3) && f.loopStart < f.loopEnd && f.loopEnd <= len;
        return [
          ...(own ? [{ start: f.loopStart, end: f.loopEnd, dir: (f.loopMode & 3) === 2 ? LOOP_PINGPONG : LOOP_FORWARD, phase: PHASE_HELD, count: 0 }] : []),
          { start: 0, end: Math.max(16, len >> 3), dir: LOOP_FORWARD, phase: PHASE_ALWAYS, count: 1 + (k % 3) },
          { start: len >> 2, end: half, dir: k % 2 ? LOOP_PINGPONG : LOOP_FORWARD, phase: PHASE_RELEASED, count: 0 },
        ];
      };
      const entries = [];
      let first = -1;
      for (const slot of r.usedInstruments()) {
        const m = new TaudInst(slot);
        m.loadRecord(recOf(slot));
        if (m.metaLayers !== null) continue;
        const rec = { ptr: m.samplePtr, length: m.sampleLength, playStart: m.samplePlayStart,
          loopStart: m.sampleLoopStart, loopEnd: m.sampleLoopEnd, loopMode: m.loopMode };
        const loops = listFor({ sampleLength: rec.length, loopStart: rec.loopStart, loopEnd: rec.loopEnd, loopMode: rec.loopMode }, slot);
        if (loops) {
          if (first < 0) first = slot;
          entries.push({ inst: slot, patch: ILUP_RECORD, guard: loopsGuard(rec), length: rec.length, playStart: rec.playStart, loops });
        }
        const patches = blobs.has(slot) ? parsePatchesBlob(blobs.get(slot)) : [];
        patches.forEach((p, j) => {
          const pl = listFor(p, slot + j);
          if (pl) entries.push({ inst: slot, patch: j, guard: loopsGuard({ ptr: p.samplePtr, length: p.sampleLength,
            playStart: p.playStart, loopStart: p.loopStart, loopEnd: p.loopEnd, loopMode: p.loopMode }),
            length: p.sampleLength, playStart: p.playStart, loops: pl });
        });
      }
      const section = buildLoopsSection(entries);
      r.note(entries.length, section.length);
      eng.setLoops(section);
      playFromTop(r);
      r.render(500);
      // An audition held, then let go into its after-release loop.
      const vi = eng.jamVoice(0);
      eng.jamNote(0, vi, 0x5000, first);
      r.render(60);
      eng.jamKeyOff(0, vi);
      r.render(60);
      // Only the held loops now — under sounding notes.
      eng.setLoops(buildLoopsSection(entries.map((e) => ({ ...e, loops: e.loops.filter((l) => l.phase === PHASE_HELD) }))
        .filter((e) => e.loops.length > 0)));
      r.render(300);
      // An edit the section does not know of outdates that record's entry.
      const changed = Uint8Array.from(recOf(first));
      changed[12] ^= 0x01;
      eng.uploadInstrument(first, changed);
      r.render(200);
      eng.uploadInstrument(first, recOf(first));
      eng.setLoops(section);
      eng.setTrackerRow(0, 0);
      eng.play(0);
      r.render(300);
      eng.setLoops(null);
      r.render(200);
    },
  },
  // The lanes' controllers (§9.25, item 422): the six commands and the `:` of
  // two of them written into the song's second effect column, every instrument
  // given a route to each destination over a curve of its own, and one
  // instrument layered over two others by a condition, so the wheel, breath,
  // aftertouch and pedals move sounding notes, the sustain pedal holds
  // key-offs and lets them go, and a layer is struck by the pedal itself; then
  // the section replaced and taken away under sounding notes.
  "articulations: chords, steps, a polyrhythm, echoes, changed under their notes, auditioned": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      const slots = r.usedInstruments();
      const n = (num, den, o = {}) => makeFxNote({ on: true, num, den, value: Math.round(65536 * Math.log2(num / den)), ...o });
      const chord = (...notes) => ({ on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes }] });
      const scale = { period: 65536, degrees: Array.from({ length: 31 }, (_, i) => Math.round((i * 65536) / 31)) };
      const triad = chord(n(1, 1), n(5, 4), n(3, 2, { vol: 180 })), arg = (target, o) => makeArg({ target, ...o });
      const set = (order) => buildArticulationSection([
        makeArticulation({ symbol: "a", scale, chord: triad, steps: { on: true, order, octaves: 2, gate: 70, even: { swing: 0.6 }, cells: { 2: { deg: 3, vol: 90 }, 4: { note: ALL } } } }),
        makeArticulation({ symbol: "b", scale, chord: { ...triad, strum: 1 }, echo: { on: true, level: 60, repeats: 3, num: 2, pingpong: true, pitch: 386 } }),
        makeArticulation({ symbol: "c", scale, chord: triad, steps: { on: true, gate: 60, bend: 30, poly: { on: true, num: 5,
          layers: [makeLayer({ beats: 5, plays: ORDER, drift: 9 }), makeLayer({ beats: 3, plays: OWN, oct: -1, pan: 40 }), makeLayer({ beats: 8, hits: 3, plays: ALL, late: 11 })] } },
          dice: { on: true, chance: 85, by: { deg: 2, vol: 60, pan: 50, late: 9 } } }),
        makeArticulation({ symbol: "d", scale, chord: triad, steps: { on: true, order: "held", volShape: "alt", panShape: "sweep", cells: { 5: { note: TIE, vol: 20 } } } }),
        makeArticulation({ symbol: "p", args: { alloc: "AABB", list: [arg(1, { to: -2400, hold: 3, over: 9, df: 2, dg: 2 }), arg(4, { start: 0.25, end: 0.75, to: -4800, f: 3 })] } }),
      ]);
      // The letters, where the song leaves its second effect empty beside a note.
      doc.songs[0].patterns.forEach((pat, p) => {
        const bytes = Uint8Array.from(pat);
        for (let row = 0, k = p; row < 64; row++) {
          const o = row * 16;
          if (bytes[o + 1] === 0 || bytes[o + 10] !== 0 || bytes[o + 11] !== 0 || bytes[o + 12] !== 0) continue;
          if (k++ % 3 !== 0) continue;
          bytes[o + 10] = [0xe1, 0xe2, 0xe3, 0xe4, 0xf0][k % 5]; bytes[o + 11] = (k * 37) & 0xff; bytes[o + 12] = (k * 91) & 0xff;
        }
        eng.uploadPattern(p, bytes);
      });
      eng.setArticulations(set("up"));
      playFromTop(r);
      r.render(700);
      eng.setArticulations(set("random"));
      r.render(300);
      eng.stop(0);
      r.render(40);
      eng.chaseTrackerRow(0, 2, 16);
      eng.play(0);
      r.render(250);
      eng.stop(0);
      slots.slice(0, 5).forEach((slot, i) => {
        eng.jamArticulation(0, eng.jamVoice(i), 0x5000 + 0x155 * i, slot, [0, 1, 2, 3, 15][i], 0x40ff, i === 2 ? 128 : -1);
        r.render(40);
      });
      for (let i = 0; i < 5; i++) { eng.jamRelease(0, eng.jamVoice(i)); r.render(20); }
      r.render(80);
      eng.setArticulations(null);
      playFromTop(r);
      r.render(150);
    },
  },
  "lane controllers: routes, layers under a pedal, held key-offs, taken away": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng, doc } = r;
      const inam = doc.projSections.find((x) => x.fourcc === "INam")?.payload ?? new Uint8Array(0);
      const names = new TextDecoder().decode(inam).split("\x1e");
      const slots = r.usedInstruments();
      const plain = slots.filter((s) => { const b = r.record(s); return !(b[2] === 0xff && b[3] === 0xff); });
      const shapes = [CURVE_CONCAVE, CURVE_CONVEX | CURVE_REVERSED, CURVE_SWITCH, CURVE_BIPOLAR, 0];
      const routes = [
        { kind: MOD_VIBRATO, source: CTL_MODULATION, amount: 60, param: 1300 },
        { kind: MOD_PITCH, source: CTL_AFTERTOUCH, amount: 150 },
        { kind: MOD_VOLUME, source: CTL_BREATH, amount: -90 },
        { kind: MOD_PAN, source: CTL_FOOT, amount: 400 },
        { kind: MOD_CUTOFF, source: CTL_MODULATION, amount: -2400 },
        { kind: MOD_RESONANCE, source: CTL_AFTERTOUCH, amount: 120 },
        { kind: MOD_GAIN, source: CTL_FOOT, amount: -500 },
      ];
      const build = (rs) => {
        const map = new Map();
        slots.forEach((s, i) => map.set(s, { guard: instModGuard(names[s] ?? ""),
          items: rs.map((it, k) => makeModItem({ ...it, curve: shapes[(i + k) % shapes.length] })) }));
        // the layers: one while the pedal is up, one while it is down, and a
        // third struck as it goes down
        const [a, b, c] = plain.slice(1);
        const when = (s, o) => map.get(s).items.unshift(makeModItem({ kind: MOD_CONDITION, source: CTL_SUSTAIN, ...o }));
        when(a, { lo: 0, hi: 63 }); when(b, { lo: 64, hi: 127 }); when(c, { lo: 64, hi: 127, trigger: true, param: 0x4800 });
        return buildInstModSection(map);
      };
      const layered = buildMetaRecord(plain.slice(1, 4).map((s) => makeMetaLayer(s)));
      eng.uploadInstrument(plain[0], layered);
      // The commands, where the song leaves its second effect empty.
      const cmds = [[0xa1, 0x2010], [0xa3, 0x7f7f], [0xa5, 0x4020], [0xde, 0x0340], [0xa4, 0x607f], [0xa3, 0xff00], [0xc0, 0x0050], [0xa1, 0xff90]];
      doc.songs[0].patterns.forEach((pat, p) => {
        const bytes = Uint8Array.from(pat);
        for (let row = 0, k = p; row < 64; row += 3, k++) {
          const o = row * 16;
          if (bytes[o + 10] !== 0 || bytes[o + 11] !== 0 || bytes[o + 12] !== 0) continue;
          const [op, arg] = cmds[k % cmds.length];
          bytes[o + 10] = op; bytes[o + 11] = arg & 0xff; bytes[o + 12] = arg >> 8;
        }
        eng.uploadPattern(p, bytes);
      });
      const section = build(routes);
      r.note(slots.length, section.length);
      eng.setInstMods(section, inam);
      playFromTop(r);
      r.render(600);
      eng.setInstMods(build(routes.slice(0, 3)), inam);
      r.render(300);
      eng.stop(0);
      r.render(40);
      playFromTop(r);
      r.render(200);
      eng.setInstMods(null, null);
      r.render(200);
    },
  },
  "FM racks at their own rate: feedback, a filtered modulator, chip operators, ghosts": {
    file: DEMO("Troll_Chord"),
    script(r) {
      const { eng, doc } = r;
      // Racks built over the song's own bank (§5.5.1): the demo has none, and
      // a rack's sub-steps, its low-pass, an operator's filter at the rack's
      // rate and a chip operator held over a frame are all the engine's.
      const image = doc.sampleInstImage;
      const recOf = (slot) => image.subarray(imagePoolSize(image.length) + slot * 256, imagePoolSize(image.length) + (slot + 1) * 256);
      const kindOf = (slot) => { const b = recOf(slot); return b[2] === 0xff && b[3] === 0xff ? b[0] >> 4 : -1; };
      const used = r.usedInstruments();
      const opl = used.find((s) => kindOf(s) === 8), psg = used.find((s) => kindOf(s) === 9);
      // A one-cycle oscillator of our own, and the same with a filter on it:
      // the Impulse Tracker kind, then the SoundFont one with a resonance.
      // (Written into a copy of the song's image, which goes up whole — the
      // way a host changes the pool — with the patch lists after it.)
      const bank = Uint8Array.from(image);
      const at = 0x7f0000;
      for (let i = 0; i < 256; i++) bank[at + i] = 128 + Math.round(110 * Math.sin((2 * Math.PI * i) / 256) + 14 * Math.sin((6 * Math.PI * i) / 256));
      eng.uploadSampleInstBlob(bank);
      for (const e of doc.ixmp) eng.uploadInstrumentPatches(e.instId, e.blob);
      const osc = (cut = 0xff, sf = false) => {
        const b = new Uint8Array(256);
        b[0] = at & 0xff; b[1] = (at >> 8) & 0xff; b[2] = (at >> 16) & 0xff;
        b[4] = 0; b[5] = 1; b[6] = 0x00; b[7] = 0x80; b[12] = 0; b[13] = 1; b[14] = 1;
        b[21] = 0x3f; b[171] = 255; b[196] = 255;
        if (sf) { b[173] = 0x10; b[182] = 0x24; b[252] = 0x9c; b[183] = 0x00; b[253] = 0x50; } // 9372 cents (1.84 kHz), 8 dB
        else { b[182] = cut; b[183] = 0x40; }
        return b;
      };
      eng.uploadInstrument(940, osc());
      eng.uploadInstrument(941, osc(0x58));
      eng.uploadInstrument(942, osc(0, true));
      const L = (inst, octet, detune, fixed = false) => makeMetaLayer(inst, octet, detune, 0x0000, 0xffff, 0, 63, fixed);
      const rack = (ops, program) => buildMetaRecord(ops, { type: META_TYPE_FM, program: Uint16Array.from([...program, FmOp.END]) });
      // 950: a carrier with a modulator that feeds itself back.
      eng.uploadInstrument(950, rack([L(940, 159, 0), L(940, 175, 4096)], [FM_WORD_FB | 1, FM_WORD_MOD | 1, FM_WORD_MOD | 0]));
      // 951: three in series, the two modulators filtered (one each way), the top one fixed.
      eng.uploadInstrument(951, rack([L(940, 159, 0), L(941, 190, 6492), L(942, 200, 0x6800, true)],
        [FM_WORD_OSC | 2, FM_WORD_MOD | 1, FM_WORD_MOD | 0]));
      // 952 / 953: a chip as the modulator, and as the carrier.
      eng.uploadInstrument(952, rack([L(940, 159, 0), L(opl, 180, 0)], [FM_WORD_OSC | 1, FM_WORD_MOD | 0]));
      eng.uploadInstrument(953, rack([L(psg, 159, 0), L(940, 185, 4096)], [FM_WORD_OSC | 1, FM_WORD_MOD | 0]));
      r.note(opl, psg);
      let k = 0;
      for (const inst of [950, 951, 952, 953]) {
        for (const note of [0x3800, 0x5000, 0x6955, 0x8400]) {
          eng.jamNote(0, eng.jamVoice(k++ % 6), note, inst, false);
          r.render(90);
        }
        eng.jamRelease(0, eng.jamVoice((k + 3) % 6));
        r.render(60);
      }
      // …and under a song, on lanes, where a new note ghosts the old rack.
      playFromTop(r);
      for (let i = 0; i < 6; i++) {
        eng.jamNote(0, 30, 0x4800 + i * 0x2ab, 950 + (i & 1), false);
        r.render(50);
      }
      eng.jamStop(0);
      r.render(120);
    },
  },
  "a full reset and a second file": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng } = r;
      playFromTop(r);
      r.render(200);
      eng.resetParams(0);
      r.note(eng.getBPM(0), eng.getTickRate(0), eng.isPlaying(0) ? 1 : 0);
      r.render(3);
      const second = parseTaud(readFileSync(ROOT + DEMO("16uba_baion")));
      loadIntoEngine(eng, second, 0);
      eng.resetSampleFxState(0);
      playFromTop(r);
      r.render(300);
    },
  },
  // tw_render_frames: a native host renders what its device asks for. That
  // the spans make whole chunks' audio is renderframes.test.js; this pins
  // the host-side sequence — playback in 64-frame spans, a jam over it in
  // ragged ones, a stop, and the jam spinning down on its own.
  "device-sized spans: play, jam over it, stop, spin down": {
    file: DEMO("Huygens_clock"),
    script(r) {
      const { eng } = r;
      const insts = r.usedInstruments();
      playFromTop(r);
      r.renderSpans([64], 600);
      eng.jamNote(0, eng.jamVoice(0), 0x5000, insts[0], false);
      eng.jamNote(0, eng.jamVoice(1), 0x5555, insts[Math.min(1, insts.length - 1)], true);
      r.renderSpans([1, 63, 128, 7, TRACKER_CHUNK, 300, 11, 97], 160);
      eng.stop(0);
      r.renderSpans([256], 40);
      eng.jamKeyOff(0, eng.jamVoice(0));
      eng.jamRelease(0, eng.jamVoice(1));
      let spins = 0;
      while (eng.playheads[0].jamActive && spins < 4000) { r.renderSpans([96], 1); spins++; }
      r.note(spins);
    },
  },
  // The polyphony limit (item 355): Temjin_speaki's formant ghosts reach
  // hundreds when nothing stops them. Played under a tight limit, then with
  // the desktop's largest, then lowered under sounding voices (the surplus
  // ramps out at once), then an out-of-range ask (clamped).
  // Item 379: a control surface's meter. The tap must not move a sample (the
  // f32/u8 digests equal a plain play's), each snapshot takes the peaks it
  // reports (the next starts from silence), and while off the block says 0
  // lanes and nothing else is written.
  "the lane peak meters: on, drained by every snapshot, off and on again": {
    file: DEMO("Daisy_bell"),
    script(r) {
      const { eng } = r;
      const peaks = () => {
        fillSnapshotInto(eng, 0, r.snap);
        const n = r.snap[SNAP_LP_LANES];
        r.note(n);
        for (let l = 0; l < n; l++) r.note(r.snap[SNAP_LP_DATA + l]);
      };
      eng.setLanePeak(true);
      playFromTop(r);
      for (let i = 0; i < 120; i++) { r.render(1); peaks(); }
      peaks(); // nothing rendered since: every lane back to silence
      eng.setLanePeak(false);
      r.render(20);
      peaks();
      eng.setLanePeak(true);
      r.renderSpans([1, 64, 333, 512], 40);
      peaks();
    },
  },
  "the polyphony limit: tight, at its largest, lowered under sounding voices": {
    file: DEMO("Temjin_speaki"),
    script(r) {
      const { eng } = r;
      eng.setPolyphony(8);
      r.note(eng.getPolyphony());
      playFromTop(r);
      r.render(600);
      eng.setPolyphony(2048);
      r.note(eng.getPolyphony());
      r.render(900);
      eng.setPolyphony(16);
      r.note(eng.getPolyphony());
      r.render(300);
      eng.setPolyphony(0);
      r.note(eng.getPolyphony());
      eng.setPolyphony(1 << 20);
      r.note(eng.getPolyphony());
      r.render(100);
    },
  },
  // The tempo scale (item 373, the Music Hub's radio mix): set at once, then
  // a glide back to 1 under playback, a stop and play (no reset touches it),
  // and out-of-range asks (clamped). The row the song has reached is noted
  // at each step, so a tick that stopped scaling shows as a row count.
  "the tempo scale: set, glided under playback, kept over a restart, clamped": {
    file: DEMO("Zeta_valley"),
    script(r) {
      const { eng } = r;
      const where = () => { r.note(eng.getTempoScale()); r.note(eng.getCuePosition(0)); r.note(eng.getTrackerRow(0)); };
      eng.setTempoScale(1.5);
      where();
      playFromTop(r);
      r.render(300);
      where();
      eng.setTempoScale(1, 4);
      for (let i = 0; i < 6; i++) { r.render(80); where(); }
      eng.setTempoScale(0.5);
      eng.stop(0);
      playFromTop(r);
      r.render(200);
      where();
      eng.setTempoScale(0);
      where();
      eng.setTempoScale(100, 0.5);
      r.render(120);
      where();
      eng.setTempoScale(NaN);
      where();
    },
  },
};

function runScenario(scenario) {
  setSamplingRate(RATE);
  setRandomSource(makeSeededRandom(1));
  try {
    const doc = parseTaud(readFileSync(ROOT + scenario.file));
    const eng = new WasmTaudEngine(RATE);
    loadIntoEngine(eng, doc, 0);
    const run = new Run(eng, doc);
    scenario.script(run);
    return run;
  } finally {
    setRandomSource(null);
  }
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** One scenario's digests: { chunks, f32, u8, notes, peak }. */
export function digestScenario(scenario) {
  const r = runScenario(scenario);
  const f32 = createHash("sha256"), u8 = createHash("sha256");
  let peak = 0;
  for (const f of r.f32) {
    f32.update(new Uint8Array(f.buffer, f.byteOffset, f.byteLength));
    for (let i = 0; i < f.length; i++) { const v = Math.abs(f[i]); if (v > peak) peak = v; }
  }
  for (const b of r.u8) u8.update(b);
  return {
    chunks: r.f32.length,
    f32: f32.digest("hex"),
    u8: u8.digest("hex"),
    notes: sha256(r.notes.map((v) => (typeof v === "number" ? (Object.is(v, -0) ? "-0" : String(v)) : JSON.stringify(v))).join("\n")),
    // A scenario that renders silence proves nothing: how loud it got.
    peak: Math.round(peak * 1000) / 1000,
  };
}

export const SCENARIO_FIXTURE = fileURLToPath(new URL("../test/fixtures/engine-scenarios.json", import.meta.url));

/** The scenarios present on this machine (their files exist), by name. */
export function scenarioNames() {
  return Object.keys(SCENARIOS).filter((n) => existsSync(ROOT + SCENARIOS[n].file));
}

export function scenarioByName(name) { return SCENARIOS[name]; }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const names = args.filter((a) => a !== "--write");
  let fixture = { rate: RATE, scenarios: {} };
  try { fixture = JSON.parse(readFileSync(SCENARIO_FIXTURE, "utf8")); } catch { /* first run */ }
  let bad = 0;
  for (const name of scenarioNames()) {
    if (names.length && !names.includes(name)) continue;
    const d = digestScenario(SCENARIOS[name]);
    const prev = fixture.scenarios[name];
    const moved = !prev || prev.f32 !== d.f32 || prev.u8 !== d.u8 || prev.notes !== d.notes || prev.chunks !== d.chunks;
    if (write) fixture.scenarios[name] = { file: SCENARIOS[name].file, ...d };
    else if (moved) bad++;
    console.log(`${name}: ${prev ? (moved ? "CHANGED" : "unchanged") : "new"} (${d.chunks} chunks, peak ${d.peak})`);
  }
  if (write) {
    writeFileSync(SCENARIO_FIXTURE, JSON.stringify(fixture, null, 2) + "\n");
    console.log(`wrote ${SCENARIO_FIXTURE}`);
  } else if (bad) {
    console.error(`\n${bad} scenario(s) differ from the fixture`);
    process.exit(1);
  }
}
