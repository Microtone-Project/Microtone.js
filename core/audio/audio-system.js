// AudioSystem — main-thread side of the worklet: AudioContext lifecycle,
// command senders shaped like the TSVM `audio.*` API, and the snapshot store.
//
// The main thread owns the canonical document; the worklet holds a playback
// copy fed by upload commands (exactly how taut.js treats the TSVM device).
// Worklet state arrives as recycled snapshots (~16 ms); reads are synchronous
// against the latest snapshot, so UI code keeps taut.js's synchronous idiom.

import {
  CMD, MSG,
  SNAP_CUE_POS, SNAP_ROW_INDEX, SNAP_BPM, SNAP_TICK_RATE, SNAP_FLAGS,
  SNAP_INTERRUPT_MASK, SNAP_CHANNEL_COUNT, SNAP_HEADER_SIZE,
  SNAP_V_ACTIVE, SNAP_V_EFF_VOL, SNAP_V_EFF_PAN, SNAP_V_NOTE, SNAP_V_INST,
  SNAP_V_AZIMUTH, SNAP_V_ELEVATION,
  SNAP_V_CHAN_VOL, SNAP_V_CHAN_AZ, SNAP_V_CHAN_EL,
  SNAP_V_CHAN_SET, SNAP_V_CHAN_SET_VOL, SNAP_V_CHAN_SET_PAN,
  SNAP_V_SAMPLE_POS, SNAP_V_SAMPLE_PTR, SNAP_V_SAMPLE_LEN,
  SNAP_V_ENV_VOL_IDX, SNAP_V_ENV_VOL_TIME, SNAP_V_ENV_PAN_IDX, SNAP_V_ENV_PAN_TIME,
  SNAP_V_ENV_PITCH_IDX, SNAP_V_ENV_PITCH_TIME, SNAP_V_ENV_FILTER_IDX, SNAP_V_ENV_FILTER_TIME,
  SNAP_VOICE_STRIDE, SNAP_FLOATS, SNAP_SAB_BYTES, SNAP_GLOBAL_VOLUME,
  SNAP_INTERRUPT_ARGS, SNAP_SAB_I32_MASK, SNAP_SAB_I32_ARGS, SNAP_SAB_I32_CELLS,
  SNAP_V_FUNK_WINDOW, SNAP_V_FUNK_POS, SNAP_V_FUNK_LEN, SNAP_V_FUNK_MODE,
  SNAP_V_MOD_FUNK_WINDOW,
  SNAP_AN_METERS, SNAP_AN_FRAMES, SNAP_AN_FIELD,
  SNAP_AN_CORR_LL, SNAP_AN_CORR_RR, SNAP_AN_CORR_LR, SNAP_AN_RING_WRITE,
  SNAP_METER_BASE, SNAP_METER_STRIDE,
  SNAP_M_PEAK, SNAP_M_TRUE_PEAK, SNAP_M_MEAN_SQUARE, SNAP_M_CLIP,
  SNAP_SCOPE_BASE,
  SNAP_MM_FRAMES, SNAP_MM_COMP_GR, SNAP_MM_LIM_GR, SNAP_MM_COMP_LVL, SNAP_MM_HIST_TOTAL,
  SNAP_MM_BASE, SNAP_MM_SUM_Z, SNAP_MM_CH, SNAP_MM_C_PEAK, SNAP_MM_C_TRUE_PEAK,
  SNAP_MM_C_MEAN_SQUARE, SNAP_MM_C_CLIP, SNAP_MM_C_STRIDE, SNAP_MM_STAGE_STRIDE,
  SNAP_MM_AP_PEAK, SNAP_MM_AP_SUM_SQ,
  SNAP_MM_STAGES, SNAP_HIST_BASE, SNAP_HIST_BINS,
  SNAP_MM_SPEC_WRITE, SNAP_SPEC_BASE, SNAP_SPEC_FRAMES, SNAP_PAIR_BASE,
  SNAP_MM_HIST_DEPTH, SNAP_MM_HIST_USED, SNAP_MM_HIST_MIN, SNAP_MM_HIST_MAX,
  SNAP_MM_HIST_ENTROPY,
  SNAP_IM_BASE, SNAP_IM_STRIDE, SNAP_IM_SEATS, SNAP_IM_FRAMES, SNAP_IM_SLOT, SNAP_IM_RING_WRITE, SNAP_IM_LIM_GR,
  SNAP_IM_COMP_GR, SNAP_IM_UNIS_ORIGINS, SNAP_IM_DEQ1, SNAP_IM_DEQ2, SNAP_IM_LEVELS, SNAP_IM_RING, SNAP_IM_RING_PRE,
  SNAP_IM_RING_FRAMES, SNAP_IM_UNIS_CENTS, SNAP_IM_UNIS_WIDTH, SNAP_IM_STAGE_WRITE, SNAP_IM_STAGE_RINGS,
  SNAP_IM_COMP_LVL, SNAP_IM_DEQ1_LVL, SNAP_IM_DEQ2_LVL, SNAP_IM_TSH1, SNAP_IM_EXPD_GR, SNAP_IM_EXPD_LVL, SNAP_IM_HARM_ROOT,
  SNAP_EP_COUNT, SNAP_EP_ENTRIES, SNAP_EP_STRIDE, SNAP_EP_MAX, SNAP_EP_INST,
  SNAP_EP_VOL_IDX, SNAP_EP_PAN_IDX, SNAP_EP_PITCH_IDX, SNAP_EP_FILTER_IDX,
  SNAP_EP_STRUCK_NOTE, SNAP_EP_STRUCK_VOL, SNAP_EP_SAMPLE_PTR, SNAP_EP_SAMPLE_LEN, SNAP_EP_SAMPLE_POS,
  SNAP_EP_LANE, SNAP_EP_PAN, SNAP_EP_AZIMUTH, SNAP_EP_ELEVATION, SNAP_EP_LOUD,
  SNAP_LS_LANES, SNAP_LS_DATA, SNAP_LS_FRAMES,
  SNAP_LP_LANES, SNAP_LP_DATA,
} from "../worklet/protocol.js";
import {
  NUM_VOICES, TOTAL_VOICES, JAM_VOICES, JAM_VOICE_BASE,
  PATTERN_BYTES, PATTERN_BYTES_WIDE, NUM_INTERRUPTS, MAX_BG_VOICES,
} from "../engine/constants.js";
import { AR_SAB_BYTES, AR_CTRL_LEN, AR_DOORBELL } from "./audio-ring.js";
import { NativeEngineLink, nativeApiName } from "./native-engine.js";
import { ANALYSIS_OFF, SCOPE_FRAMES, SCOPE_CHANNELS } from "../engine/analysis.js";
import { DEFAULT_BIT_DEPTH } from "../engine/loudness.js";

// getEnvPlayheads' role → the entry's index field (its time follows it).
const ENV_PLAYHEAD_ROLE = {
  vol: SNAP_EP_VOL_IDX, pan: SNAP_EP_PAN_IDX, pitch: SNAP_EP_PITCH_IDX, filter: SNAP_EP_FILTER_IDX,
};

const WORKLET_MODULE = new URL("../worklet/taud-processor.js", import.meta.url);
import { prepareEngineModule } from "../engine/wasm-module.js";

const WORKLET_BUNDLE = new URL("../worklet/taud-processor.bundle.js", import.meta.url);

const RENDER_WORKER = new URL("./render.worker.js", import.meta.url);

// How long a render Worker may take to load on a page without shared memory
// before the engine stays in the worklet instead (_startPortWorker).
const WORKER_START_MS = 15000;

export class AudioSystem {
  constructor() {
    this.context = null;
    this.node = null;
    this.snapshot = new Float32Array(SNAP_FLOATS);
    this.snapshot[SNAP_CHANNEL_COUNT] = NUM_VOICES;
    this.interruptMask = 0; // accumulated between pollTrackerInterrupts calls
    // …and the argument each of those interrupts carried (item 181). Copied out
    // of every snapshot that reports the bit, so a drain reads the word that
    // came with the fire rather than whatever is in the buffer by then.
    this.interruptArgs = new Uint16Array(NUM_INTERRUPTS);
    this.onSnapshot = null; // optional callback(snapshot Float32Array; postMessage path only)
    this.usedBundleFallback = false;
    this.usingSab = false;  // shared-memory snapshots (crossOriginIsolated deploys)
    this.sabI32 = null;     // Int32Array view over the SAB interrupt latch
    this.worker = null;         // Tier 2 render Worker (isolated hosts); null in render mode
    this.usingWorker = false;   // engine renders off the audio thread (Tier 2)
    this.usingPort = false;     // …and posts its audio to the worklet, having no shared memory
    this.native = null;         // the desktop's native audio host (native-engine.js), where there is one
    this.usingNative = false;   // the engine runs there, on the audio device's own callback
    this.onOutputChange = null; // optional callback() when the native host's output changes
    this.workerDoorbell = null; // Int32Array over the audio ring's control words —
                                // AR_DOORBELL there wakes the worker (_postWorker)
    this._cueHighWater = 0;     // highest cue index+1 ever uploaded to the engine
                                // (the cueSheet persists across loads — blank the
                                // stale tail when a shorter song loads over it)
    this._patternHighWater = 0; // highest pattern slot+1 ever uploaded (item 174):
                                // the engine's pattern store is just as persistent
                                // as the cueSheet — same stale-tail trouble, same fix
    this.engineTarget = null;   // where engine commands go: worklet port or the worker
    this.invertMasks = new Map(); // slot → Uint8Array (latest queried S$Fx invert mask)
    this.sampleMods = new Map(); // slot → notefx 2/3 modification state (item 130)
    this.psgStates = new Map();  // slot → PSG run-time state (§7.9), null when not PSG
    this.formantStates = new Map();  // slot → formant voices' own vowels (§7.6), null when not formant
    this.fadeoutStates = new Map();  // slot → [{step, released}] Z $Exxx gave its sounding notes
    this.fmVibratoStates = new Map(); // slot → [{entry, speed, depth, released}] S $Apsd gave its operators
    this.modMasks = new Map();   // slot → Uint8Array (its inversion mask)
    this.wideCells = false; // format v3's 16-byte cell (set by loadDocument)
    this.monitorMode = 0;   // #998.3 fold/binaural — re-sent on every song load
    this.polyphony = MAX_BG_VOICES; // item 355: background voices that may sound — likewise
    this.laneScopeOn = false; // item 358: the lane headers' wavescopes; the Timeline owns it
    this.lanePeakOn = false;  // item 379: the lanes' peaks; a control surface owns it
    this.analysisTarget = ANALYSIS_OFF; // item 98 master-strip tap; the strip owns it
    this.masterMeterOn = false; // item 178 Mastering-view tap; that view owns it
    this.masterMeterDepth = DEFAULT_BIT_DEPTH; // …and which output its census describes
    this.masterMeterSpan = 0;                  // …over the whole take (HIST_SPAN_*), or a rolling window of it
    // Item 217 Mixing-tab taps, one seat per split pane: the instrument each
    // meters (-1 = off).
    this.imixMeterSlots = new Array(SNAP_IM_SEATS).fill(-1);
    this.profile = null;    // latest profiler report (null when off): the audio thread's, with the render Worker's joined in
    this.onProfile = null;  // optional callback(profile) when a report arrives
    this.profiling = false;
    this.workerProfile = null; // the render Worker's latest report, and when it came
    this.workerProfileAt = 0;
  }

  /** Create the context + node. Must be called once; audio starts suspended
   *  until resume() is called from a user gesture.
   *  Test knobs: forceBundle loads the single-file worklet concat; sampleRate
   *  overrides the context rate (exercises the engine→context resampler —
   *  at the default 48 kHz the engine's rate IS the context rate);
   *  offThread: false keeps the engine in the worklet (RENDER mode) wherever
   *  a render Worker would otherwise host it. */
  async init({
    snapshotIntervalMs = 16, forceBundle = false, sampleRate = 48000, profile = false,
    offThread = true,
  } = {}) {
    // The page builds engines of its own later (an export, a pattern rendered
    // to a sample): have the module compiled off the main thread by then, so
    // `new TaudEngine()` only has to instantiate it. Not awaited — the audio
    // thread compiles its own copy — and a failure here is that later
    // construction's to report.
    prepareEngineModule().catch(() => {});
    let ctx;
    try {
      ctx = new AudioContext({ sampleRate, latencyHint: "interactive" });
    } catch {
      ctx = new AudioContext({ latencyHint: "interactive" }); // resampler path
    }
    this.context = ctx;

    // The desktop app's native audio host: the engine in the shell, on the
    // audio device's callback (desktop-qt). The page keeps its AudioContext
    // for what plays through Web Audio itself (a sample preview), but builds
    // no worklet. No host, or one without a device, and nothing changes.
    const nativeHost = offThread && !forceBundle ? globalThis.__MICROTONE_NATIVE__ : undefined;
    if (nativeHost?.engine) {
      const link = await NativeEngineLink.connect(nativeHost.engine);
      if (link !== null) return this._startNative(link, snapshotIntervalMs, profile);
    }

    if (forceBundle) {
      await ctx.audioWorklet.addModule(WORKLET_BUNDLE);
      this.usedBundleFallback = true;
    } else {
      try {
        await ctx.audioWorklet.addModule(WORKLET_MODULE);
      } catch (e) {
        // Firefox (no module-worklet import support): committed single-file concat.
        await ctx.audioWorklet.addModule(WORKLET_BUNDLE);
        this.usedBundleFallback = true;
      }
    }

    this.node = new AudioWorkletNode(ctx, "taud-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { snapshotIntervalMs, profile },
    });
    this.node.port.onmessage = (e) => this._onEngineMessage(e.data, null);
    this.node.connect(ctx.destination);
    this.engineTarget = this.node.port; // render mode: engine lives in the worklet

    // On cross-origin-isolated pages (COOP/COEP) we get SharedArrayBuffer, so:
    //   1. snapshots live in shared memory (no message traffic), and
    //   2. Tier 2 — a render Worker hosts the engine and streams audio into a
    //      SAB ring, leaving the AudioWorklet to only resample+copy (it can
    //      never overrun, whatever the lane/voice load).
    // Elsewhere — the desktop apps' webviews, which never isolate their pages —
    // the same Worker posts its audio to the worklet over a MessagePort, and
    // its snapshots to this thread. Only where no Worker starts does the
    // engine stay in the worklet (RENDER mode) with postMessage snapshots.
    if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined") {
      const snapSab = new SharedArrayBuffer(SNAP_SAB_BYTES);
      const view = new Float32Array(snapSab, 0, SNAP_FLOATS);
      view.set(this.snapshot); // carry the pre-init defaults (lane count)
      this.snapshot = view;
      this.sabI32 = new Int32Array(snapSab, SNAP_FLOATS * 4, SNAP_SAB_I32_CELLS);
      this.usingSab = true;
      if (!(offThread && this._startSabWorker(snapSab, snapshotIntervalMs, profile))) {
        // Module Worker unavailable → keep the engine in the worklet, just with
        // SAB snapshots (the pre-Tier-2 isolated path).
        this.node.port.postMessage({ t: CMD.USE_SAB, sab: snapSab });
        this.node.port.postMessage({ t: CMD.INIT, snapshotIntervalMs });
      }
    } else if (!(offThread && await this._startPortWorker(snapshotIntervalMs, profile))) {
      this.node.port.postMessage({ t: CMD.INIT, snapshotIntervalMs });
    }
    this.profiling = profile;
    return this;
  }

  /** The native host takes the engine commands the worklet or the Worker
   *  would have (it lowers them itself: native-engine.js) and sends back the
   *  snapshot's current ranges and the replies. */
  _startNative(link, snapshotIntervalMs, profile) {
    this.native = link;
    this.usingNative = true;
    this.engineTarget = link;
    link.onSnapshot = (s) => this._onNativeSnapshot(s);
    link.onMessage = (m) => this._onEngineMessage(m, null);
    link.onClose = () => console.warn("audio: the native audio host went away");
    link.onStatus = () => { if (this.onOutputChange) this.onOutputChange(); };
    link.postMessage({ t: CMD.INIT, snapshotIntervalMs });
    this.profiling = profile;
    if (profile) link.postMessage({ t: CMD.SET_PROFILE, on: true });
    return this;
  }

  /** A native snapshot: its interrupts merged as a posted one's are, and the
   *  ranges that are current copied in — a meter that is off sent nothing,
   *  and its block stays as it was, as the engine leaves it. */
  _onNativeSnapshot({ mask, args, ranges }) {
    this.interruptMask |= mask;
    for (let n = 0; mask >>> n; n++) {
      if (mask & (1 << n)) this.interruptArgs[n] = args[n];
    }
    for (const r of ranges) this.snapshot.set(r.floats, r.from);
    if (this.onSnapshot) this.onSnapshot(this.snapshot);
  }

  /** Tier 2 over shared memory: the snapshots in `snapSab`, the audio in a
   *  ring of its own. False (nothing changed) when no module Worker starts. */
  _startSabWorker(snapSab, snapshotIntervalMs, profile) {
    try {
      const audioSab = new SharedArrayBuffer(AR_SAB_BYTES);
      this.workerDoorbell = new Int32Array(audioSab, 0, AR_CTRL_LEN);
      this.worker = new Worker(RENDER_WORKER, { type: "module" });
      this.worker.onmessage = (e) => this._onEngineMessage(e.data, this.worker);
      this.node.port.postMessage({ t: CMD.USE_AUDIO_SAB, sab: audioSab }); // worklet → consume
      this._postWorker({ t: CMD.USE_SAB, sab: snapSab });           // worker fills snapshots
      this._postWorker({ t: CMD.USE_AUDIO_SAB, sab: audioSab });    // worker produces into the ring
      this._postWorker({ t: CMD.INIT, snapshotIntervalMs });
      this.engineTarget = this.worker; // route engine commands to the worker
      this.usingWorker = true;
      if (profile) this._postWorker({ t: CMD.SET_PROFILE, on: true });
      return true;
    } catch {
      this.worker = null;
      this.workerDoorbell = null;
      return false;
    }
  }

  /** Tier 2 without shared memory: a MessageChannel between the worklet and
   *  the Worker carries the audio (protocol.js AUDIO_PORT_MSG), and the
   *  snapshots are posted here. The Worker must have LOADED before it is given
   *  the engine: on the shared-memory path a page that isolates itself is a
   *  browser that runs module Workers, but here the host may be any webview,
   *  and a Worker that fails to start would take the sound with it, where the
   *  in-worklet engine still plays. False (nothing changed) if it does not
   *  load. */
  async _startPortWorker(snapshotIntervalMs, profile) {
    let worker;
    try {
      worker = new Worker(RENDER_WORKER, { type: "module" });
    } catch {
      return false;
    }
    const loaded = await new Promise((resolve) => {
      const done = (ok) => {
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve(ok);
      };
      const onMessage = (e) => { if (e.data?.t === MSG.READY) done(true); };
      const onError = () => done(false);
      const timer = setTimeout(() => done(false), WORKER_START_MS);
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
    });
    if (!loaded) {
      worker.terminate();
      return false;
    }
    const { port1, port2 } = new MessageChannel();
    this.worker = worker;
    worker.onmessage = (e) => this._onEngineMessage(e.data, worker);
    this.node.port.postMessage({ t: CMD.USE_AUDIO_PORT, port: port1 }, [port1]); // worklet → stream
    this._postWorker({ t: CMD.USE_AUDIO_PORT, port: port2 }, [port2]);           // worker posts blocks
    this._postWorker({ t: CMD.INIT, snapshotIntervalMs });
    this.engineTarget = worker;
    this.usingWorker = true;
    this.usingPort = true;
    if (profile) this._postWorker({ t: CMD.SET_PROFILE, on: true });
    return true;
  }

  /** Start or stop the audio profiler — at any time, and costing nothing while
   *  off. The audio thread always measures its own callbacks; the engine is
   *  timed wherever it runs (the worklet, or the render Worker in Tier 2), and
   *  the Worker's report is joined onto the audio thread's (`profile`). */
  setProfiling(on) {
    on = !!on;
    if (!this.node && !this.usingNative) return;
    this.profiling = on;
    this.profile = null;
    this.workerProfile = null;
    if (this.node) this.node.port.postMessage({ t: CMD.SET_PROFILE, on });
    if (this.usingWorker) this._postWorker({ t: CMD.SET_PROFILE, on });
    if (this.usingNative) this.native.postMessage({ t: CMD.SET_PROFILE, on });
  }

  /** Messages from whichever thread hosts the engine (worklet port in render
   *  mode, the Worker in Tier 2): `from` is the Worker, or null for the
   *  worklet. Snapshots arrive by postMessage only without SAB — from the
   *  worklet in render mode, from the Worker over the audio port. */
  _onEngineMessage(m, from) {
    if (m.t === MSG.SNAPSHOT) {
      const f = new Float32Array(m.buffer);
      // A snapshot posted before a USE_SAB switch landed must not clobber the
      // live shared view — but its latched interrupts still count.
      const posted = f[SNAP_INTERRUPT_MASK];
      this.interruptMask |= posted;
      for (let n = 0; posted >>> n; n++) {
        if (posted & (1 << n)) this.interruptArgs[n] = f[SNAP_INTERRUPT_ARGS + n];
      }
      if (!this.usingSab) {
        this.snapshot.set(f);
        if (this.onSnapshot) this.onSnapshot(this.snapshot);
      }
      const back = { t: CMD.SNAPSHOT_RETURN, buffer: m.buffer };
      if (from !== null && from === this.worker) this._postWorker(back, [m.buffer]);
      else this.node.port.postMessage(back, [m.buffer]);
    } else if (m.t === MSG.INVERT_MASK) {
      this.invertMasks.set(m.slot, new Uint8Array(m.mask));
      if (m.mod) this.sampleMods.set(m.slot, m.mod);
      this.psgStates.set(m.slot, m.psg ?? null);
      this.formantStates.set(m.slot, m.formant ?? null);
      this.fadeoutStates.set(m.slot, m.fadeout ?? []);
      this.fmVibratoStates.set(m.slot, m.fmVibrato ?? []);
      if (m.modMask) this.modMasks.set(m.slot, new Uint8Array(m.modMask));
    } else if (m.t === MSG.WORKER_PROFILE) {
      if (!this.profiling) return;
      this.workerProfile = m;
      this.workerProfileAt = performance.now();
    } else if (m.t === MSG.PROFILE) {
      if (!this.profiling) return; // one already in flight when it was switched off
      // Enrich the worklet report with main-side facts it cannot see.
      m.usingSab = this.usingSab;
      m.usingWorker = this.usingWorker;
      m.usingPort = this.usingPort;
      m.usingNative = this.usingNative;
      m.bundleFallback = this.usedBundleFallback;
      m.contextSampleRate = this.outputRate;
      // …and with the render Worker's, while it is current: it reports only
      // while it renders, so one more than two windows old is a song that
      // stopped, not a reading.
      m.worker = this.workerProfile !== null && performance.now() - this.workerProfileAt < 2500
        ? this.workerProfile : null;
      this.profile = m;
      if (this.onProfile) this.onProfile(m);
    }
  }

  get running() { return this.usingNative ? this.native.open : this.context?.state === "running"; }

  /** The rate the sound leaves at: the native host's device's, else the
   *  AudioContext's. */
  get outputRate() { return this.usingNative ? this.native.hello.rate : this.context?.sampleRate; }

  /** The native host's audio API (PulseAudio, ALSA, WASAPI…), or null. */
  get outputApi() {
    return this.usingNative ? nativeApiName(this.native.hello.apiId, this.native.hello.api) : null;
  }

  /** Call from a user gesture (pointerdown/keydown). */
  async resume() {
    if (this.context && this.context.state !== "running") await this.context.resume();
  }

  // Engine commands go to whichever thread hosts the engine (the worklet port
  // in render mode, the render Worker in Tier 2). Both share the postMessage
  // (msg, transfer) signature.
  _post(msg, transfer) {
    if (this.usingWorker) this._postWorker(msg, transfer);
    else this.engineTarget.postMessage(msg, transfer ?? []);
  }

  /** EVERY message to the render Worker goes through here. Its clock sleeps in
   *  Atomics.wait and only returns to its event loop once the doorbell says a
   *  message is waiting (render.worker.js explains why) — so a message posted
   *  any other way would sit undelivered until the next one rang. The bump
   *  comes after postMessage so the message is already queued when the worker
   *  wakes to look for it. */
  _postWorker(msg, transfer) {
    this.worker.postMessage(msg, transfer ?? []);
    if (this.workerDoorbell === null) return; // the audio port: no clock asleep to wake
    Atomics.add(this.workerDoorbell, AR_DOORBELL, 1);
    Atomics.notify(this.workerDoorbell, AR_DOORBELL);
  }

  // ── document upload (mirror of taud.mjs uploadTaudFile order) ──

  /**
   * Push a parsed Taud document (the shape taud-parse returns) to the worklet
   * for playback of song songIndex. Copies the sample+inst image (the caller's
   * document keeps its own).
   */
  loadDocument(doc, songIndex = 0) {
    const song = doc.songs[songIndex];
    if (!song) throw new Error("songIndex out of range");

    this._post({ t: CMD.SET_64CH, on: doc.is64Channel });
    // Cell layout BEFORE any pattern upload — it decides how they are read.
    this.wideCells = (doc.fmtVer ?? 2) >= 3;
    this._post({ t: CMD.SET_CELL_FORMAT, wide: this.wideCells });

    // Then wipe the engine's playback state (item 125), exactly as taut.js's
    // resetAudioDevice() precedes every taud.uploadTaudFile: the new document
    // brings patterns, cues and instruments, but nothing in it says where the
    // previous song's S $80xx left each lane pointing, so without this a file
    // opened on top of another inherited its panning, lane volumes and
    // tone/interpolation modes. It follows the cell format because the reset
    // seeds the per-voice volumes from the layout's full-scale value.
    // Everything the song table DOES set is written below, after the reset.
    this._post({ t: CMD.STOP, ph: 0 });
    this._post({ t: CMD.RESET_PARAMS, ph: 0 });

    if (doc.sampleInstImage) {
      const image = doc.sampleInstImage.slice().buffer;
      this._post({ t: CMD.UPLOAD_SAMPLE_INST_BLOB, image }, [image]);
    }

    // Bulk pattern upload (one transfer).
    const nPats = song.patterns.length;
    const patSize = this.wideCells ? PATTERN_BYTES_WIDE : PATTERN_BYTES;
    const blob = new Uint8Array(nPats * patSize);
    const slots = new Array(nPats);
    for (let p = 0; p < nPats; p++) {
      blob.set(song.patterns[p], p * patSize);
      slots[p] = p;
    }
    this._post({ t: CMD.UPLOAD_PATTERNS, slots, blob: blob.buffer }, [blob.buffer]);
    // Blank any patterns left over from a longer previously-loaded song (the
    // engine's playdata store is just as persistent as the cueSheet below) —
    // without this, a cue whose own song only reaches pattern nPats-1 could
    // still land on a HIGHER slot that a prior, longer song had populated and
    // never had reset out from under it, and play that song's rows instead
    // (item 174: the "random low notes" a stale slot leaves behind).
    for (let p = nPats; p < this._patternHighWater; p++) {
      this._post({ t: CMD.CLEAR_PATTERN, slot: p });
    }
    this._patternHighWater = nPats;

    const chans = doc.is64Channel ? 64 : 32;
    for (let c = 0; c < song.cues.length; c++) {
      const words = song.cues[c];
      const bytes = new Uint8Array(chans * 2);
      for (let ch = 0; ch < chans; ch++) {
        bytes[ch * 2] = words[ch] & 0xff;
        bytes[ch * 2 + 1] = (words[ch] >>> 8) & 0xff;
      }
      this._post({ t: CMD.UPLOAD_CUE, idx: c, bytes: bytes.buffer }, [bytes.buffer]);
    }
    // Blank any cues left over from a longer previously-loaded song (the engine
    // keeps one persistent cueSheet). Without this a doc grown into that stale
    // tail — now reachable via the Cues view's full-range scroll — could replay
    // the old song's patterns. 0x7FFF = CUE_EMPTY (bytes 0xFF, 0x7F).
    for (let c = song.cues.length; c < this._cueHighWater; c++) {
      const empty = new Uint8Array(chans * 2);
      for (let i = 0; i < chans * 2; i += 2) { empty[i] = 0xff; empty[i + 1] = 0x7f; }
      this._post({ t: CMD.UPLOAD_CUE, idx: c, bytes: empty.buffer }, [empty.buffer]);
    }
    this._cueHighWater = song.cues.length;

    this.setBPM(0, song.bpm);
    this.setTickRate(0, song.tickRate > 0 ? song.tickRate : 6);
    this.setTuning(0, song.tuningBaseNote, song.tuningFreq);
    this.setTrackerMixerFlags(0, song.globalFlags);
    this.setSurroundModel(0, song.surroundModel ?? 0);
    this.setMonitorMode(0, this.monitorMode); // survives a context rebuild
    this.setPolyphony(this.polyphony);        // likewise
    this.setLaneScope(this.laneScopeOn);      // likewise
    this.setLanePeak(this.lanePeakOn);        // likewise
    this.setSongGlobalVolume(0, song.globalVolume);
    this.setSongMixingVolume(0, song.mixingVolume);
    this.setMasterVolume(0, 255);
    // The song's mastering chain (item 178) — one of the three Project-Data
    // sections a player has to honour, so it is pushed on every load whether
    // the file declares one or not: the reset above left the chain neutral, and
    // a song that declares none is meant to stay that way.
    this.setMastering(0, song.mastering ?? null);
    // …and the Mastering view's tap survives a context rebuild the way the
    // monitor mode does.
    if (this.masterMeterOn) {
      this.setMasterMeter(0, true, this.masterMeterDepth, this.masterMeterSpan);
    }
    // The instruments' mixing chains (item 217) — project-wide, like the
    // instruments, and pushed whether the file has any or not, so a document
    // without them clears the previous one's. The Mixing tab's tap survives
    // a rebuild too.
    this.setImix(doc.imix ?? []);
    this.imixMeterSlots.forEach((slot, seat) => { if (slot >= 0) this.setImixMeter(0, slot, seat); });
    // The lyric instruments' lyrics (item 280) — pushed whether the file has
    // any or not, so a document without them clears the previous one's.
    this.setLyrics(doc.lyrics ?? []);
    // The instruments' pitch extensions (§9.18) — likewise pushed either way.
    this.setPitchExt(doc.pitchExt ?? null);
    // The samples' loop lists (§9.23) — likewise.
    this.setLoops(doc.loops ?? null);
    // The release triggers (§9.22) — likewise, with the names they are guarded by.
    this.setReleases(doc.releases ?? null);
    // What the instruments make of their lanes' controllers (§9.25) — likewise.
    this.setInstMods(doc.instMods ?? null);
    // The project's articulations (§9.26) — likewise.
    this.setArticulations(doc.articulations ?? null);

    for (const entry of doc.ixmp) {
      const bytes = entry.blob.slice().buffer;
      this._post({ t: CMD.UPLOAD_INSTRUMENT_PATCHES, slot: entry.instId, bytes, mode: entry.mode | 0 }, [bytes]);
    }
  }

  // ── audio.*-shaped command surface ──

  play(ph = 0) { this._post({ t: CMD.PLAY, ph }); }
  stop(ph = 0) { this._post({ t: CMD.STOP, ph }); }
  setCuePosition(ph, pos) { this._post({ t: CMD.SET_CUE_POSITION, ph, pos }); }
  setTrackerRow(ph, row) { this._post({ t: CMD.SET_TRACKER_ROW, ph, row }); }
  /** Cue + row with the song's state there (item 215) — engine chaseTrackerRow. */
  chaseTrackerRow(ph, cue, row) { this._post({ t: CMD.CHASE_TRACKER_ROW, ph, cue, row }); }
  /** One row by itself, its notes ringing on after it — engine playRow. */
  playRow(ph, cue, row, { bpm, tickRate, globalVolume, mixingVolume }, alone = false) {
    this._post({ t: CMD.PLAY_ROW, ph, cue, row, bpm, tickRate, globalVolume, mixingVolume, alone });
  }
  setBPM(ph, bpm) { this._post({ t: CMD.SET_BPM, ph, bpm }); }
  setTickRate(ph, rate) { this._post({ t: CMD.SET_TICK_RATE, ph, rate }); }
  setTuning(ph, baseNote, freq) { this._post({ t: CMD.SET_TUNING, ph, baseNote, freq }); }
  setSongGlobalVolume(ph, volume) { this._post({ t: CMD.SET_SONG_GLOBAL_VOLUME, ph, volume }); }
  setSongMixingVolume(ph, volume) { this._post({ t: CMD.SET_SONG_MIXING_VOLUME, ph, volume }); }
  setMasterVolume(ph, volume) { this._post({ t: CMD.SET_MASTER_VOLUME, ph, volume }); }
  setMasterPan(ph, pan) { this._post({ t: CMD.SET_MASTER_PAN, ph, pan }); }
  setTrackerMixerFlags(ph, flags) { this._post({ t: CMD.SET_TRACKER_MIXER_FLAGS, ph, flags }); }
  setSurroundModel(ph, model) { this._post({ t: CMD.SET_SURROUND_MODEL, ph, model }); }
  /** #998.3: 0 = stereo fold, 1 = binaural head model (surround songs only). */
  setMonitorMode(ph, mode) {
    if (ph === 0) this.monitorMode = mode;
    this._post({ t: CMD.SET_MONITOR_MODE, ph, mode });
  }
  /** Item 355: how many background voices — ghosts, layer children, FM
   *  operands — may sound at once (the desktop's Settings; the website keeps
   *  MAX_BG_VOICES). Kept here and re-sent with every song load. */
  setPolyphony(limit) {
    this.polyphony = limit;
    this._post({ t: CMD.SET_POLYPHONY, limit });
  }
  /** Item 358: the lane wavescopes' tap. Costs the mixer a sum per lane per
   *  frame while on, so the Timeline turns it off when no scope is shown. */
  setLaneScope(on) {
    this.laneScopeOn = !!on;
    this._post({ t: CMD.SET_LANE_SCOPE, on: this.laneScopeOn });
  }
  /** Item 376: forget every lane's trace — a new song is loading, and the
   *  last one's would otherwise stand in the scopes until the tap writes
   *  again (on a stopped transport, perhaps never). The engine's rings are
   *  cleared by the SET_LANE_SCOPE the load sends. */
  clearLaneScope() {
    const f = this.snapshot;
    f.fill(0, SNAP_LS_DATA, SNAP_LS_DATA + (f[SNAP_LS_LANES] | 0) * SNAP_LS_FRAMES);
  }
  /** Item 379: each lane's peak, per snapshot — a control surface's meter.
   *  The engine spends nothing on it while off. */
  setLanePeak(on) {
    this.lanePeakOn = !!on;
    this._post({ t: CMD.SET_LANE_PEAK, on: this.lanePeakOn });
  }
  /** Lane `vi`'s peak |signal| over the latest snapshot's span, linear (1.0 =
   *  full scale), or null while the tap is off or the lane is past the
   *  song's. */
  getLanePeak(vi) {
    const f = this.snapshot;
    if (!this.lanePeakOn || vi >= (f[SNAP_LP_LANES] | 0)) return null;
    return f[SNAP_LP_DATA + vi];
  }
  /** Lane `vi`'s latest SNAP_LS_FRAMES frames, mono, oldest first — a view
   *  of the snapshot (read it before the next one lands) — or null while the
   *  tap is off or the lane is past the song's. */
  getLaneScope(vi) {
    const f = this.snapshot;
    if (!this.laneScopeOn || vi >= (f[SNAP_LS_LANES] | 0)) return null;
    const o = SNAP_LS_DATA + vi * SNAP_LS_FRAMES;
    return f.subarray(o, o + SNAP_LS_FRAMES);
  }
  /**
   * Item 98: install (or drop) the master strip's analysis tap. The engine
   * spends nothing while it is ANALYSIS_OFF, so the strip turns it off the
   * moment it is hidden or the view changes.
   */
  setAnalysis(ph, target) {
    if (ph === 0) this.analysisTarget = target;
    this._post({ t: CMD.SET_ANALYSIS, ph, target });
  }
  /**
   * Item 178: install the song's mastering chain. `params` may be null (a song
   * with no `sMst` section), which installs the neutral chain — and a neutral
   * chain is not merely transparent, it is skipped entirely.
   */
  setMastering(ph, params) { this._post({ t: CMD.SET_MASTERING, ph, params }); }
  /** Item 178: install (or drop) the Mastering view's own metering tap. Costs
   *  nothing while off, so the view turns it off the moment it is hidden.
   *
   *  `scramble` rides ON: the Crest readout draws the allpassed crest beside
   *  the plain one, so the all-pass cascade has to run live. It is eight
   *  biquads per channel per stage and it is not free — the reason it is
   *  affordable is that this tap exists ONLY while the Mastering view is on
   *  screen, and nothing else on that screen is cheap either. */
  setMasterMeter(ph, on, bitDepth = undefined, histSpan = undefined) {
    if (ph === 0) {
      this.masterMeterOn = !!on;
      if (bitDepth !== undefined) this.masterMeterDepth = bitDepth;
      if (histSpan !== undefined) this.masterMeterSpan = histSpan | 0;
    }
    this._post({
      t: CMD.SET_MASTER_METER, ph, on: !!on, scramble: !!on,
      bitDepth: this.masterMeterDepth, histSpan: this.masterMeterSpan,
    });
  }
  /** Item 217: install the project's IMix blocks (an array of decoded blocks;
   *  empty = no instrument has a chain). */
  setImix(blocks) { this._post({ t: CMD.SET_IMIX, blocks: blocks ?? [] }); }
  /** Item 280: install the project's lyrics (decoded `ILyr` entries; empty =
   *  no instrument has lyrics). */
  setLyrics(entries) { this._post({ t: CMD.SET_LYRICS, entries: entries ?? [] }); }
  /** The project's `IPit` payload (file format §9.18), or null for none: the
   *  engine applies each entry to its instrument, now and whenever the
   *  instrument is uploaded again. */
  setPitchExt(bytes) {
    this._post({ t: CMD.SET_PITCH_EXT, bytes: bytes && bytes.length > 0 ? Uint8Array.from(bytes).buffer : null });
  }
  /** The project's `ILup` payload (file format §9.23), or null for none: the
   *  engine attaches each entry to its record or patch, now and whenever the
   *  instrument is uploaded again. */
  setLoops(bytes) {
    this._post({ t: CMD.SET_LOOPS, bytes: bytes && bytes.length > 0 ? Uint8Array.from(bytes).buffer : null });
  }
  /** The project's release triggers (file format §9.22): `{bytes, names}` —
   *  the `IRel` payload and the `INam` payload it is guarded by — or null. */
  setReleases(rel) {
    const copy = (b) => (b && b.length > 0 ? Uint8Array.from(b).buffer : null);
    this._post({ t: CMD.SET_RELEASES, bytes: copy(rel?.bytes), names: copy(rel?.names) });
  }
  /** What the instruments make of their lanes' controllers (file format
   *  §9.25): `{bytes, names}` — the `IMod` payload and the `INam` payload it
   *  is guarded by — or null. */
  setInstMods(mods) {
    const copy = (b) => (b && b.length > 0 ? Uint8Array.from(b).buffer : null);
    this._post({ t: CMD.SET_INST_MODS, bytes: copy(mods?.bytes), names: copy(mods?.names) });
  }
  /** The project's articulations, the commands a … z (file format §9.26): the
   *  `PEfc` payload, or null. A note one is playing goes on under the new one. */
  setArticulations(bytes) {
    this._post({ t: CMD.SET_ARTICULATIONS, bytes: bytes && bytes.length > 0 ? Uint8Array.from(bytes).buffer : null });
  }
  /** Item 217: meter one instrument's bus for the Mixing tab (slot < 0 = off),
   *  in `seat` — one per split pane, so each pane's copy of the tab meters its
   *  own instrument. Costs nothing while off; the tab turns its seat off when
   *  it is not on screen. */
  setImixMeter(ph, slot, seat = 0) {
    if (ph === 0) this.imixMeterSlots[seat] = slot;
    this._post({ t: CMD.SET_IMIX_METER, ph, slot, seat });
  }
  resetParams(ph = 0) { this._post({ t: CMD.RESET_PARAMS, ph }); }
  resetSampleFxState(ph = 0) { this._post({ t: CMD.RESET_SAMPLE_FX_STATE, ph }); }
  jamNote(ph, voice, note, inst, audition = false) { this._post({ t: CMD.JAM_NOTE, ph, voice, note, inst, audition }); }
  /** Audition a note through articulation `letter` (0…25) with an argument, until its
   *  key is lifted (jamRelease): the Articulations view's piano. */
  jamArticulation(ph, voice, note, inst, letter, arg = 0, vol = -1) { this._post({ t: CMD.JAM_ARTICULATION, ph, voice, note, inst, vol, letter, arg }); }
  /** Preview the exact pooled sample `spec` (ptr/len/rate/loop), no zone lookup (bug #65). */
  jamSample(ph, voice, note, spec) { this._post({ t: CMD.JAM_SAMPLE, ph, voice, note, spec }); }
  jamStop(ph = 0) { this._post({ t: CMD.JAM_STOP, ph }); }
  /** Stop one audition voice + what it spawned (item 140). `voice < 0` clears
   *  the whole jam bank; neither form touches a song lane, so a released key
   *  never cuts the playing song the way jamStop does. */
  jamStopVoice(ph = 0, voice = -1) { this._post({ t: CMD.JAM_STOP_VOICE, ph, voice }); }
  /** Release one audition voice the way a pattern key-off releases a lane:
   *  the envelope's release plays out, where jamStopVoice cuts. */
  jamKeyOff(ph, voice) { this._post({ t: CMD.JAM_KEY_OFF, ph, voice }); }
  /** A lifted piano key: a formant syllable with a coda to speak is keyed off
   *  (its coda is heard), anything else cut as jamStopVoice cuts. */
  jamRelease(ph, voice) { this._post({ t: CMD.JAM_RELEASE, ph, voice }); }
  /** Voice index of jam-bank slot `i` — the audition voices, above every song
   *  lane: no fader, no mute, and never written to by playback. */
  jamVoice(i) { return JAM_VOICE_BASE + (((i | 0) % JAM_VOICES) + JAM_VOICES) % JAM_VOICES; }
  setVoiceMute(ph, voice, muted) { this._post({ t: CMD.SET_VOICE_MUTE, ph, voice, muted }); }
  setVoiceFader(ph, voice, fader) { this._post({ t: CMD.SET_VOICE_FADER, ph, voice, fader }); }
  uploadPattern(slot, bytes) {
    if (slot + 1 > this._patternHighWater) this._patternHighWater = slot + 1;
    const buf = bytes.slice().buffer;
    this._post({ t: CMD.UPLOAD_PATTERN, slot, bytes: buf }, [buf]);
  }
  /** Highest pattern slot+1 the engine's persistent pattern store has ever been
   *  given — same trouble as cueHighWater, and the same reason to track it. */
  get patternHighWater() { return this._patternHighWater; }
  /** Blank pattern slot back to unallocated (item 174) — used on the stale tail
   *  a shorter song leaves behind in the engine's persistent pattern store. */
  clearPattern(slot) { this._post({ t: CMD.CLEAR_PATTERN, slot }); }
  /** Highest cue index+1 the engine's persistent cueSheet has ever been given.
   *  A resync after the cue list SHRANK (a row delete, item 136.2) has to run
   *  out to here to blank what it left behind. */
  get cueHighWater() { return this._cueHighWater; }
  uploadCue(idx, bytes) {
    if (idx + 1 > this._cueHighWater) this._cueHighWater = idx + 1;
    const buf = bytes.slice().buffer;
    this._post({ t: CMD.UPLOAD_CUE, idx, bytes: buf }, [buf]);
  }
  uploadInstrument(slot, bytes) {
    const buf = bytes.slice().buffer;
    this._post({ t: CMD.UPLOAD_INSTRUMENT, slot, bytes: buf }, [buf]);
  }
  /** Replace the whole sample+inst image (pool 8…256 MiB + 256 KiB; bank import/undo).
   *  Clears all uploaded Ixmp patch state — re-send the blobs afterwards. */
  uploadSampleInstImage(image) {
    const buf = image.slice().buffer;
    this._post({ t: CMD.UPLOAD_SAMPLE_INST_BLOB, image: buf }, [buf]);
  }
  uploadInstrumentPatches(slot, blob, mode = 0) {
    const buf = blob.slice().buffer;
    this._post({ t: CMD.UPLOAD_INSTRUMENT_PATCHES, slot, bytes: buf, mode: mode | 0 }, [buf]);
  }
  set64ChannelMode(on) { this._post({ t: CMD.SET_64CH, on }); }

  /** Ask the worklet for instrument `slot`'s live S$Fx invert-loop bit mask;
   *  the reply lands in invertMasks (read via getInvertMask, ~1 frame later). */
  requestInvertMask(slot) { this._post({ t: CMD.QUERY_INVERT_MASK, slot }); }
  /** Latest queried invert mask for `slot` (Uint8Array; empty when none). */
  getInvertMask(slot) { return this.invertMasks.get(slot) ?? null; }
  /** Latest queried notefx 2/3 modification for `slot` (item 130), or null.
   *  Arrives with the invert mask — one query answers for all of it. */
  getSampleMod(slot) { return this.sampleMods.get(slot) ?? null; }
  /** A PSG instrument's live overlay and waveforms (engine getInstrumentPsgState),
   *  from the last requestInvertMask reply for `slot`; null when none. */
  getPsgState(slot) { return this.psgStates.get(slot) ?? null; }
  /** A formant instrument's sounding voices that S $Afgr has given a vowel of
   *  their own (engine getInstrumentFormantState), from the same reply; null
   *  when none. */
  getFormantState(slot) { return this.formantStates.get(slot) ?? null; }
  /** The fadeouts Z $Exxx gave sounding notes of `slot` (engine
   *  getInstrumentFadeoutState), from the same reply: [{step, released}]. */
  getFadeoutState(slot) { return this.fadeoutStates.get(slot) ?? []; }

  /** The auto-vibratos S $Apsd gave operators of sounding notes of FM rack
   *  `slot` (engine getInstrumentFmVibratoState), from the last
   *  requestInvertMask reply; [] when none. */
  getFmVibratoState(slot) { return this.fmVibratoStates.get(slot) ?? []; }
  /** …and its inversion mask (Uint8Array; empty when the operation is not one). */
  getModMask(slot) { return this.modMasks.get(slot) ?? null; }

  // ── snapshot-backed synchronous readbacks (audio.*-shaped) ──

  isPlaying() { return (this.snapshot[SNAP_FLAGS] & 1) !== 0; }
  /** Is it one row by itself (playRow) that plays, or rings on after? */
  isRowAlone() { const f = this.snapshot[SNAP_FLAGS]; return (f & 4) !== 0 && (f & 3) !== 0; }
  /** Is a jam (audition) note sounding? */
  isJamming() { return (this.snapshot[SNAP_FLAGS] & 2) !== 0; }
  getCuePosition() { return this.snapshot[SNAP_CUE_POS]; }
  getTrackerRow() { return this.snapshot[SNAP_ROW_INDEX]; }
  getBPM() { return this.snapshot[SNAP_BPM]; }
  getTickRate() { return this.snapshot[SNAP_TICK_RATE]; }
  channelCount() { return this.snapshot[SNAP_CHANNEL_COUNT] || NUM_VOICES; }

  /** Edge-triggered latch, accumulated across snapshots; reading clears.
   *  SAB path: the worklet ORs into the shared Int32 cell; draining is one
   *  atomic exchange. (Both sources merge — snapshots posted before the
   *  USE_SAB switch landed still count.) */
  pollTrackerInterrupts() {
    let m = this.interruptMask;
    this.interruptMask = 0;
    if (this.sabI32 !== null) {
      const shared = Atomics.exchange(this.sabI32, SNAP_SAB_I32_MASK, 0);
      for (let n = 0; shared >>> n; n++) {
        if (shared & (1 << n)) {
          this.interruptArgs[n] = Atomics.load(this.sabI32, SNAP_SAB_I32_ARGS + n);
        }
      }
      m |= shared;
    }
    return m;
  }

  /** The argument Int `n` fired with (item 181) — read beside the mask the poll
   *  above returned, and only for the bits it set. An interrupt that fired more
   *  than once in the window reports the LAST argument, the same collapsing the
   *  mask itself does. */
  getInterruptArg(n) { return this.interruptArgs[n & (NUM_INTERRUPTS - 1)]; }

  _v(vi, field) {
    const v = Math.min(Math.max(vi, 0), TOTAL_VOICES - 1);
    return this.snapshot[SNAP_HEADER_SIZE + v * SNAP_VOICE_STRIDE + field];
  }

  getVoiceActive(vi) { return this._v(vi, SNAP_V_ACTIVE) !== 0; }
  getVoiceEffectiveVolume(vi) { return this._v(vi, SNAP_V_EFF_VOL); }
  getVoiceEffectivePan(vi) { return this._v(vi, SNAP_V_EFF_PAN); }
  getVoiceNote(vi) { return this._v(vi, SNAP_V_NOTE); }
  getVoiceInstrument(vi) { return this._v(vi, SNAP_V_INST); }
  getVoiceSamplePos(vi) { return this._v(vi, SNAP_V_SAMPLE_POS); }
  getVoiceSamplePtr(vi) { return this._v(vi, SNAP_V_SAMPLE_PTR); }
  getVoiceSampleLength(vi) { return this._v(vi, SNAP_V_SAMPLE_LEN); }
  /** Funk repeat (Z $F0xx): the loop window this voice is SOUNDING, as a byte
   *  offset into its sample, or -1 while it is still on the sample's own loop. */
  getVoiceFunkWindow(vi) { return this._v(vi, SNAP_V_FUNK_WINDOW); }
  /** Where the walk will put the window at the next loop restart (-1 = it has
   *  not stepped yet). Runs AHEAD of getVoiceFunkWindow between restarts. */
  getVoiceFunkPos(vi) { return this._v(vi, SNAP_V_FUNK_POS); }
  /** The window's width — the voice's active loop length, which an Ixmp patch
   *  may have replaced, so it is not the document sample's. */
  getVoiceFunkLen(vi) { return this._v(vi, SNAP_V_FUNK_LEN); }
  /** Which walk is hopping the window (item 163's `$f` nibble): the low two
   *  bits are the hop size (loop length >> them), the high two the family. */
  getVoiceFunkMode(vi) { return this._v(vi, SNAP_V_FUNK_MODE); }
  /** Extended `2`/`3 $sexy : $fuuk`'s own funk repeat (`$xuu` 102/12x, item 173
   *  follow-up) — a SEPARATE window from Z's above. The walk's pending target
   *  and window width live on the instrument instead (getSampleMod's
   *  modFunkPos/modFunkLen), since that state is shared by every voice
   *  sounding the instrument rather than per-voice like Z's own. */
  getVoiceModFunkWindow(vi) { return this._v(vi, SNAP_V_MOD_FUNK_WINDOW); }
  getVoiceEnvVolIndex(vi) { return this._v(vi, SNAP_V_ENV_VOL_IDX); }
  getVoiceEnvVolTime(vi) { return this._v(vi, SNAP_V_ENV_VOL_TIME); }
  getVoiceEnvPanIndex(vi) { return this._v(vi, SNAP_V_ENV_PAN_IDX); }
  getVoiceEnvPanTime(vi) { return this._v(vi, SNAP_V_ENV_PAN_TIME); }
  getVoiceEnvPitchIndex(vi) { return this._v(vi, SNAP_V_ENV_PITCH_IDX); }
  getVoiceEnvPitchTime(vi) { return this._v(vi, SNAP_V_ENV_PITCH_TIME); }
  getVoiceEnvFilterIndex(vi) { return this._v(vi, SNAP_V_ENV_FILTER_IDX); }
  getVoiceEnvFilterTime(vi) { return this._v(vi, SNAP_V_ENV_FILTER_TIME); }
  /**
   * Where instrument `slot`'s envelope `role` ("vol", "pan", "pitch" or
   * "filter") is, in every voice sounding it: `{ idx, t }` per voice, the
   * node index and the seconds into it, as the envelope graph draws them.
   * Counts the voices the lanes cannot show — an FM rack's operators, a
   * layered instrument's layers, NNA ghosts — and goes by the instrument the
   * voice PLAYS, so an operator's or a layer's own envelope finds them where
   * getVoiceInstrument would answer with the rack's or the layer table's slot.
   */
  getEnvPlayheads(slot, role) {
    const f = this.snapshot;
    const rel = ENV_PLAYHEAD_ROLE[role];
    const out = [];
    if (rel === undefined) return out;
    const n = Math.min(f[SNAP_EP_COUNT] | 0, SNAP_EP_MAX);
    for (let k = 0; k < n; k++) {
      const o = SNAP_EP_ENTRIES + k * SNAP_EP_STRIDE;
      if (f[o + SNAP_EP_INST] !== slot) continue;
      out.push({ idx: f[o + rel], t: f[o + rel + 1] });
    }
    return out;
  }

  /**
   * Every voice sounding instrument `slot` ITSELF — the lanes' own, a layered
   * instrument's layers, an FM rack's operators, NNA ghosts — as the Advanced
   * tab draws them (item 353): `{ struckNote, struckVol, samplePtr,
   * sampleLength, samplePos, env(role) }`, `env` giving `{ idx, t }` for "vol" |
   * "pan" | "pitch" | "filter". `struckNote` and `struckVol` (0…255) are where
   * the note was struck, and stand still while it slides and fades. By the
   * instrument the voice PLAYS, where getVoiceInstrument answers with the
   * pattern's slot (a meta's).
   */
  getSoundingVoices(slot) {
    const f = this.snapshot;
    const out = [];
    const n = Math.min(f[SNAP_EP_COUNT] | 0, SNAP_EP_MAX);
    for (let k = 0; k < n; k++) {
      const o = SNAP_EP_ENTRIES + k * SNAP_EP_STRIDE;
      if (f[o + SNAP_EP_INST] !== slot) continue;
      out.push({
        struckNote: f[o + SNAP_EP_STRUCK_NOTE],
        struckVol: f[o + SNAP_EP_STRUCK_VOL],
        samplePtr: f[o + SNAP_EP_SAMPLE_PTR],
        sampleLength: f[o + SNAP_EP_SAMPLE_LEN],
        samplePos: f[o + SNAP_EP_SAMPLE_POS],
        env: (role) => {
          const rel = ENV_PLAYHEAD_ROLE[role];
          return rel === undefined ? null : { idx: f[o + rel], t: f[o + rel + 1] };
        },
      });
    }
    return out;
  }

  /**
   * Where lane `vi`'s note SOUNDS, one entry per source: the lane's own voice
   * and each of its layers (a layered instrument's children; not an FM rack's
   * operators, which it mixes as one signal, nor NNA ghosts). `{ pan, az, el,
   * loud }`: the pan byte, the 512-unit azimuth (a stereo song: the pan byte),
   * the elevation, and how loud the mixer makes it, 0…1. Unlike
   * getVoiceEffectivePan / getVoiceAzimuth, which average a layered note's
   * sources by loudness — and so slide while two layers attack at different
   * speeds although neither moves — nothing here is averaged. Fills `out`.
   */
  getLaneSources(vi, out = []) {
    out.length = 0;
    const f = this.snapshot;
    const n = Math.min(f[SNAP_EP_COUNT] | 0, SNAP_EP_MAX);
    for (let k = 0; k < n; k++) {
      const o = SNAP_EP_ENTRIES + k * SNAP_EP_STRIDE;
      if (f[o + SNAP_EP_LANE] !== vi) continue;
      out.push({ pan: f[o + SNAP_EP_PAN], az: f[o + SNAP_EP_AZIMUTH], el: f[o + SNAP_EP_ELEVATION], loud: f[o + SNAP_EP_LOUD] });
    }
    return out;
  }

  /** #998: where the voice actually sits — 512-unit azimuth (0 left, 128 front,
   *  clockwise) and signed elevation (128 units = 90°). A stereo song reports
   *  its pan byte on the front arc and zero elevation. */
  getVoiceAzimuth(vi) { return this._v(vi, SNAP_V_AZIMUTH); }
  getVoiceElevation(vi) { return this._v(vi, SNAP_V_ELEVATION); }

  /**
   * Item 198.3 — the LANE axis, which is a different question from the three
   * readings above. Those say where the sounding note ended up; these say what
   * the pattern's own `M $xx00` and `S $8aaa` / `X $eeaa` left on the lane, and
   * they keep saying it while the lane is silent, because the lane does.
   */
  getVoiceChannelVolume(vi) { return this._v(vi, SNAP_V_CHAN_VOL); }
  /** `S $8aaa`'s `aaa`: the pan byte in a stereo song, the 512-unit azimuth in
   *  a planar or spatial one. */
  getVoiceChannelAzimuth(vi) { return this._v(vi, SNAP_V_CHAN_AZ); }
  /** `X $eeaa`'s `ee` — signed, 128 units = 90°. Always 0 unless the song is spatial. */
  getVoiceChannelElevation(vi) { return this._v(vi, SNAP_V_CHAN_EL); }
  /** Has the song STATED this axis? Not "is it at its default" — `M $3F00`
   *  and `S $8080` write the values a reset leaves behind, and saying so is
   *  not the same as saying nothing. */
  getVoiceChannelVolumeSet(vi) { return (this._v(vi, SNAP_V_CHAN_SET) & SNAP_V_CHAN_SET_VOL) !== 0; }
  getVoiceChannelPanSet(vi) { return (this._v(vi, SNAP_V_CHAN_SET) & SNAP_V_CHAN_SET_PAN) !== 0; }

  /** Song global volume as the ENGINE currently has it (0..255) — effects V and
   *  W move it while the song plays, which is what the master fader follows. */
  getLiveGlobalVolume() { return this.snapshot[SNAP_GLOBAL_VOLUME]; }

  /**
   * Item 98: the master-strip block for the interval this snapshot covers.
   * Fills `out` (see makeAnalysisReadout) and returns it; meterCount 0 means
   * the tap is off. Sums, not levels — the strip owns the ballistics.
   */
  readAnalysis(out) {
    const f = this.snapshot;
    const n = f[SNAP_AN_METERS] | 0;
    out.meterCount = n;
    out.frames = f[SNAP_AN_FRAMES];
    out.fieldEnergy = f[SNAP_AN_FIELD];
    out.corrLL = f[SNAP_AN_CORR_LL];
    out.corrRR = f[SNAP_AN_CORR_RR];
    out.corrLR = f[SNAP_AN_CORR_LR];
    out.ringWrite = f[SNAP_AN_RING_WRITE] | 0;
    for (let c = 0; c < n; c++) {
      const o = SNAP_METER_BASE + c * SNAP_METER_STRIDE;
      out.peak[c] = f[o + SNAP_M_PEAK];
      out.truePeak[c] = f[o + SNAP_M_TRUE_PEAK];
      out.meanSquare[c] = f[o + SNAP_M_MEAN_SQUARE];
      out.clip[c] = f[o + SNAP_M_CLIP];
    }
    return out;
  }

  /** The B-format scope ring (W, Y, Z, X interleaved), newest frame at
   *  readAnalysis().ringWrite − 1. A live view: on the SAB path the worklet may
   *  be part way through rewriting it, which costs a scope trace at worst. */
  scopeRing() {
    return this.snapshot.subarray(SNAP_SCOPE_BASE, SNAP_SCOPE_BASE + SCOPE_FRAMES * SCOPE_CHANNELS);
  }

  /**
   * Item 178: drain the Mastering view's metering block. Both stages every
   * time — the chain's input and its output — so the view's pre/post toggle
   * costs nothing and the two readings describe the same moment.
   * `frames` is 0 while the tap is off.
   */
  readMasterMeter(out) {
    const f = this.snapshot;
    out.frames = f[SNAP_MM_FRAMES];
    out.compGrDb = f[SNAP_MM_COMP_GR];
    out.limGrDb = f[SNAP_MM_LIM_GR];
    out.compLvlDb = f[SNAP_MM_COMP_LVL];
    out.histTotal = f[SNAP_MM_HIST_TOTAL];
    out.specWrite = f[SNAP_MM_SPEC_WRITE] | 0;
    out.histDepth = f[SNAP_MM_HIST_DEPTH] | 0;
    out.histUsed = f[SNAP_MM_HIST_USED];
    out.histMin = f[SNAP_MM_HIST_MIN] | 0;
    out.histMax = f[SNAP_MM_HIST_MAX] | 0;
    out.histEntropy = f[SNAP_MM_HIST_ENTROPY];
    for (let s = 0; s < SNAP_MM_STAGES; s++) {
      const o = SNAP_MM_BASE + s * SNAP_MM_STAGE_STRIDE;
      out.sumZ[s] = f[o + SNAP_MM_SUM_Z];
      for (let c = 0; c < 2; c++) {
        const co = o + SNAP_MM_CH + c * SNAP_MM_C_STRIDE;
        const i = s * 2 + c;
        out.peak[i] = f[co + SNAP_MM_C_PEAK];
        out.truePeak[i] = f[co + SNAP_MM_C_TRUE_PEAK];
        out.meanSquare[i] = f[co + SNAP_MM_C_MEAN_SQUARE];
        out.clip[i] = f[co + SNAP_MM_C_CLIP];
      }
      out.apPeak[s] = f[o + SNAP_MM_AP_PEAK];
      out.apSumSq[s] = f[o + SNAP_MM_AP_SUM_SQ];
    }
    return out;
  }

  /** The delivered 8-bit code histogram, as fractions of readMasterMeter()'s
   *  `histTotal`. A live view into the snapshot, like scopeRing(). */
  bitHistogram() {
    return this.snapshot.subarray(SNAP_HIST_BASE, SNAP_HIST_BASE + SNAP_HIST_BINS);
  }

  /** One stage's mono spectrum ring (0 = into the chain, 1 = the master), a
   *  power-of-two ring read backwards from readMasterMeter().specWrite. A live
   *  view into the snapshot, like scopeRing(). */
  masterSpectrumRing(stage) {
    const o = SNAP_SPEC_BASE + (stage & 1) * SNAP_SPEC_FRAMES;
    return this.snapshot.subarray(o, o + SNAP_SPEC_FRAMES);
  }

  /** One stage's stereo pair (0 = into the mastering chain, 1 = the master;
   *  item 257), L, R interleaved, on the spectrum rings' cursor
   *  (readMasterMeter().specWrite). A live view into the snapshot, like
   *  scopeRing(). */
  masterPairRing(stage) {
    const o = SNAP_PAIR_BASE + (stage & 1) * 2 * SNAP_SPEC_FRAMES;
    return this.snapshot.subarray(o, o + 2 * SNAP_SPEC_FRAMES);
  }

  /**
   * Item 217: the Mixing tab's block — one instrument bus, as of the last
   * snapshot. `out` is a makeImixMeterReadout()-shaped object; its `ring` (the
   * stereo pair after the chain, frame-interleaved) and `ringPre` (the mono
   * sum before it) are live views into the snapshot, read backwards from
   * `write`; so are `stageRings` (the input of each IMX_TAP_STAGES piece,
   * read back from its `stageWrite`). `frames` is 0 while the tap is off or
   * the bus did not run. `seat` is the tap seat to read (setImixMeter's).
   */
  readImixMeter(out, seat = 0) {
    const f = this.snapshot;
    const b = SNAP_IM_BASE + seat * SNAP_IM_STRIDE;
    out.frames = f[b + SNAP_IM_FRAMES];
    out.slot = f[b + SNAP_IM_SLOT];
    out.write = f[b + SNAP_IM_RING_WRITE] | 0;
    out.lim = f[b + SNAP_IM_LIM_GR];
    for (let i = 0; i < out.comp.length; i++) out.comp[i] = f[b + SNAP_IM_COMP_GR + i];
    for (let i = 0; i < out.deq1.length; i++) {
      out.deq1[i] = f[b + SNAP_IM_DEQ1 + i];
      out.deq2[i] = f[b + SNAP_IM_DEQ2 + i];
    }
    for (let i = 0; i < 4; i++) {
      const o = b + SNAP_IM_LEVELS + i * SNAP_MM_C_STRIDE;
      out.peak[i] = f[o + SNAP_MM_C_PEAK];
      out.truePeak[i] = f[o + SNAP_MM_C_TRUE_PEAK];
      out.meanSquare[i] = f[o + SNAP_MM_C_MEAN_SQUARE];
      out.clip[i] = f[o + SNAP_MM_C_CLIP];
    }
    out.ring = f.subarray(b + SNAP_IM_RING, b + SNAP_IM_RING + 2 * SNAP_IM_RING_FRAMES);
    out.ringPre = f.subarray(b + SNAP_IM_RING_PRE, b + SNAP_IM_RING_PRE + SNAP_IM_RING_FRAMES);
    out.unisCents = f[b + SNAP_IM_UNIS_CENTS];
    out.unisWidth = f[b + SNAP_IM_UNIS_WIDTH];
    out.unisOrigin[0] = f[b + SNAP_IM_UNIS_ORIGINS];
    out.unisOrigin[1] = f[b + SNAP_IM_UNIS_ORIGINS + 1];
    for (let i = 0; i < out.compLvl.length; i++) out.compLvl[i] = f[b + SNAP_IM_COMP_LVL + i];
    for (let i = 0; i < out.tsh1.length; i++) out.tsh1[i] = f[b + SNAP_IM_TSH1 + i];
    out.expd = f[b + SNAP_IM_EXPD_GR];
    out.expdLvl = f[b + SNAP_IM_EXPD_LVL];
    out.harmRoot = f[b + SNAP_IM_HARM_ROOT];
    for (let i = 0; i < out.deq1Lvl.length; i++) {
      out.deq1Lvl[i] = f[b + SNAP_IM_DEQ1_LVL + i];
      out.deq2Lvl[i] = f[b + SNAP_IM_DEQ2_LVL + i];
    }
    const nst = out.stageWrite.length;
    const ring0 = f.byteOffset + (b + SNAP_IM_STAGE_RINGS) * 4;
    if (out.stageRings === null || out.stageRings[0].buffer !== f.buffer || out.stageRings[0].byteOffset !== ring0) {
      out.stageRings = [];
      for (let k = 0; k < nst; k++) {
        const o = b + SNAP_IM_STAGE_RINGS + k * SNAP_IM_RING_FRAMES;
        out.stageRings.push(f.subarray(o, o + SNAP_IM_RING_FRAMES));
      }
    }
    for (let k = 0; k < nst; k++) out.stageWrite[k] = f[b + SNAP_IM_STAGE_WRITE + k] | 0;
    return out;
  }
}
