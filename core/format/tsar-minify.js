// Minifying a Taud Sound Archive (TAUD_SOUND_ARCHIVE.md §10, "Minifying an
// archive"): the archive stored as what its programs would be imported as,
// short of the pool — so a library of hundreds of megabytes of 16-bit
// recordings becomes one of a few dozen, and stays a library.
//
// Every window a program plays (§9.4 step 1: a span of one channel of one
// sample, with its second channel where a patch plays it in stereo) becomes a
// sample of its own: 8-bit (a 16-bit one raised to full scale and taken by its
// top byte, its players' attenuation lowered by as much: sample-gain.js), at
// its own rate — never resampled — and at most 65535 frames. A longer
// window is cut there: after its loop where its first player's loop ends
// inside the cut, else as its onset and ONE long loop (minify-loop.js),
// computed from the samples at their own depth, under curves that give the
// recording's level and darkening back by the clock, laid onto the program's
// own envelopes (minify-envelopes.js); a sound that ends plays its loop a
// counted number of times (an ILup loop list). Where no such loop fits, the
// old way: a sustain loop synthesized near the end (samplefit.js
// synthSustainLoop) and the ten-second decay. Records and patches are pointed
// at the new samples; IGeo keeps only a rate 16 bits cannot hold; ILup's
// entries are guarded anew; every other section, the strings and the documents stay, so
// IFdt and IVbt still fit the fades and vibratos to any tempo, and ISrc still
// says what the source said. Folds are not kept. LOSSY, and permanent: the
// caller says so before it replaces anything.
//
// A program that plays samples another way (a formant instrument, a lyric
// recipe, a pool region) or a sample of more than two channels is carried as
// it is, its samples whole.

import {
  readProgram, readSample, readWav, readDocs, splitIxmp, joinIxmp, parseGeometry, parseFadeTimes, locate, spanFrames, floatSpan,
  controlLayerSlots,
  TSAR_NO_FOLD, TSAR_LOSS_8BIT, TSAR_LOSS_TRUNCATED, TSAR_LOSS_CUT_AFTER_LOOP,
} from "./tsar.js";
import { ixmpChanByteOffset } from "./taud-const.js";
import { SAMPLE_LEN_LIMIT, SF2_LOOP_HINT, synthSustainLoop } from "./samplefit.js";
import { TsarBuilder } from "./tsar-write.js";
import { longLoop } from "./minify-loop.js";
import { layCurves, lowerAttenuation } from "./minify-envelopes.js";
import { normalGain, gainOf, raise16 } from "./sample-gain.js";
import { ILUP_FOURCC, ILUP_RECORD, LOOP_FORWARD, PHASE_ALWAYS, loopsGuard, parseLoopsSection, buildLoopsSection } from "./loops-section.js";

const RECORD_REF = 0xffff;          // IGeo's (and IFdt's) patch field: the record's own sample
const PCM_CACHE_BYTES = 96 << 20;   // decoded samples kept between programs

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const w32 = (b, o, v) => { w16(b, o, v & 0xffff); w16(b, o + 2, Math.floor(v / 0x10000) & 0xffff); };

/** The fields ILup's guard covers, of a user's record or patch as they stand. */
const guardOf = (u, records) => {
  const b = u.patch ? u.patch.bytes : records.get(u.slot);
  return u.patch
    ? loopsGuard({ ptr: u32(b, 7), length: u16(b, 11), playStart: u16(b, 13), loopStart: u16(b, 15), loopEnd: u16(b, 17), loopMode: b[23] })
    : loopsGuard({ ptr: u32(b, 0), length: u16(b, 4), playStart: u16(b, 8), loopStart: u16(b, 10), loopEnd: u16(b, 12), loopMode: b[14] });
};

/**
 * The archive `arc` (openTsar) minified, as a Blob.
 * @param opts.docs  [{name, text}] the documents to carry when the archive
 *        has none of its own (a version 2 one); its own are kept as they are
 * @param opts.software  its ISFT (the program that wrote it)
 * @param opts.onProgress (fraction, step) => void; `step` says what is
 *        being done, as a converter's progress lines do (convert-core.js
 *        progressStepOf): {step: "plan", n, total, name} while it reads which
 *        samples each program plays, {step: "zones", n, total, name, zone,
 *        zones} while it lays out program n's, {step: "write"} at the end
 * @param opts.log (message) => void: what was cut, and how
 * @returns {Promise<{blob: Blob, cut: number, carried: number}>} `cut` how
 *          many windows were longer than 65535 frames, `carried` how many
 *          programs went over as they were
 */
export async function minifyTsar(arc, { docs = [], software = "Microtone", onProgress = null, log = null } = {}) {
  // First every program's players, and every span of every sample they play:
  // a sample whose played part fits the length limit keeps that part whole.
  const plans = [];
  const extent = new Map();         // archive sample → [lo, hi) of the frames played
  const reach = (at, len) => {
    const x = extent.get(at.n);
    if (x) { x[0] = Math.min(x[0], at.off); x[1] = Math.max(x[1], at.off + len); }
    else extent.set(at.n, [at.off, at.off + len]);
  };
  for (const i of arc.programs.keys()) {
    onProgress?.(0.2 * i / arc.programs.length, { step: "plan", n: i + 1, total: arc.programs.length, name: arc.programs[i].name });
    const plan = await planProgram(arc, i);
    if (!plan.carry) {
      for (const u of plan.users) { reach(u.at, u.len); if (u.r) reach(u.r, u.len); }
    }
    plans.push(plan);
  }
  const whole = (n) => { const x = extent.get(n); return x[1] - x[0] <= SAMPLE_LEN_LIMIT; };
  // A window is a player's span; one a ONE-SHOT plays (loop mode 3: to its end,
  // however long the note) is never cut — its loop points are no loop.
  const windowKey = (u) => `${u.at.n}/${u.at.c}/${u.at.off}/${u.len}` + (u.r ? `|${u.r.n}/${u.r.c}/${u.r.off}` : "");
  const oneShot = new Set();
  for (const plan of plans) if (!plan.carry) for (const u of plan.users) if (u.mode === 3) oneShot.add(windowKey(u));

  const b = new TsarBuilder({ refBpm: arc.refBpm });
  b.losses = arc.losses;            // the original's, and what this adds (§3.1)

  // A 16-bit sample is raised to full scale before its top byte is taken, and
  // its players' attenuation lowered by as much (sample-gain.js, §8.1): one
  // gain for the samples a window plays together, as near full scale as
  // every program's players of them can take back.
  const parent = new Map();
  const find = (n) => { while (parent.has(n)) n = parent.get(n); return n; };
  for (const plan of plans) {
    if (plan.carry) continue;
    for (const u of plan.users) {
      if (!u.r) continue;
      const x = find(u.at.n), y = find(u.r.n);
      if (x !== y) parent.set(y, x);
    }
  }
  const members = new Map(), octets = new Map();      // group → its samples, its players' octets
  for (const n of extent.keys()) {
    const k = find(n);
    if (!members.has(k)) { members.set(k, []); octets.set(k, new Set()); }
    members.get(k).push(n);
  }
  for (const plan of plans) {
    if (plan.carry) continue;
    for (const u of plan.users) {
      const pb = u.patch?.bytes;
      octets.get(find(u.at.n)).add(pb && (pb[0] & 0x80) ? pb[31 + 14] : plan.records.get(u.slot)?.[251] ?? 0);
    }
  }
  const gains = new Map();          // group → { g: eighths (null: silent), gain: linear }
  const gainFor = async (n) => {
    const k = find(n);
    let x = gains.get(k);
    if (x) return x;
    let peak = 0, wide = true;
    for (const m of members.get(k)) {
      const pc = await pcmOf(m);
      if (pc.bits !== 16) { wide = false; break; }
      const [lo, hi] = extent.get(m), d = pc.data;
      for (let i = lo * pc.channels; i < hi * pc.channels; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > peak) peak = v; }
    }
    const g = !wide ? 0 : peak === 0 ? null : normalGain(peak, [...octets.get(k)]);
    gains.set(k, (x = { g, gain: g ? gainOf(g) : 1 }));
    return x;
  };
  /** A span's 8-bit frames: a 16-bit one raised by `gain` (linear) before its top byte is taken. */
  const frames8 = (pc, at, len, gain) => {
    if (gain === 1 || pc.bits !== 16) return spanFrames(pc, at, len);
    const out = new Uint8Array(len), ch = pc.channels, d = pc.data;
    for (let f = 0; f < len; f++) out[f] = ((raise16(d[(at.off + f) * ch + at.c], gain) >> 8) + 128) & 0xff;
    return out;
  };

  const pcm = new Map();
  let pcmBytes = 0;
  const pcmOf = async (n) => {
    let p = pcm.get(n);
    if (!p) {
      p = await readSample(arc, n);
      if (p.bits > 8) b.losses |= TSAR_LOSS_8BIT;    // laid out by its top byte
      if (pcmBytes + p.data.byteLength > PCM_CACHE_BYTES) { pcm.clear(); pcmBytes = 0; }
      pcm.set(n, p);
      pcmBytes += p.data.byteLength;
    }
    return p;
  };
  const parts = new Map();          // archive sample → { n, lo, frames, channels }: its played part, whole
  const partOf = async (n) => {
    let p = parts.get(n);
    if (!p) {
      const s = arc.samples[n];
      const [lo, hi] = extent.get(n);
      const { gain } = await gainFor(n);
      const pc = await pcmOf(n);
      const chans = [];
      for (let c = 0; c < s.channels; c++) chans.push(frames8(pc, { c, off: lo }, hi - lo, gain));
      parts.set(n, (p = { n: b.addSample(chans, pc.rate, s.name), lo, frames: hi - lo, channels: s.channels }));
    }
    return p;
  };
  const windows = new Map();        // window key → { n, frames, stereo, synth }
  let cut = 0, carried = 0;

  for (const [i, plan] of plans.entries()) {
    const e = arc.programs[i];
    const here = { n: i + 1, total: plans.length, name: e.name };
    onProgress?.(0.2 + 0.8 * i / plans.length, { step: "program", ...here });
    if (plan.carry) {
      await carry(arc, b, i, plan.prog);
      carried++;
      log?.(`'${e.name}': carried as it is`);
      continue;
    }
    const { prog, records, entries, users, stereoOf } = plan;
    // a controller layer's players (§7.10) are kept, and cost an import nothing
    const ctl = controlLayerSlots(records, prog.sections);

    // Each player's place: in its sample's part, or a window of its own.
    const places = new Map();       // key → { first (old address), size, sample, ... }
    for (const [k, u] of users.entries()) {
      // a zone reads its samples, and a long one is cut: where the time goes
      onProgress?.(0.2 + 0.8 * (i + k / users.length) / plans.length, { step: "zones", ...here, zone: k + 1, zones: users.length });
      if (whole(u.at.n) && (!u.r || whole(u.r.n))) {
        u.parts = [];
        for (const [at, ptr] of [[u.at, u.ptr], ...(u.r && u.patch ? [[u.r, u.sptr]] : [])]) {
          const part = await partOf(at.n);
          const base = ptr - at.c * arc.samples[at.n].frames - at.off;   // its map entry
          const key = `e${base}`;
          if (!places.has(key)) places.set(key, { first: base, size: part.frames * part.channels, sample: part.n, part, base });
          u.parts.push({ place: places.get(key), at });
        }
        continue;
      }
      const { at, r } = u;
      const key = windowKey(u);
      let w = windows.get(key);
      if (!w) {
        const { gain } = await gainFor(at.n);
        let data = frames8(await pcmOf(at.n), at, u.len, gain);
        let dataR = r ? frames8(await pcmOf(r.n), r, u.len, gain) : null;
        let synth = null, curve = null, count = null;
        if (data.length > SAMPLE_LEN_LIMIT && oneShot.has(key)) {
          log?.(`'${arc.samples[at.n].name}' ${u.len} frames, a one-shot: kept whole`);
        } else if (data.length > SAMPLE_LEN_LIMIT) {
          cut++;
          const looped = (u.mode === 1 || u.mode === 2) && u.le - u.ls >= 2;
          if (looped && u.le <= SAMPLE_LEN_LIMIT - 2) {
            data = data.subarray(0, SAMPLE_LEN_LIMIT);
            dataR = dataR?.subarray(0, SAMPLE_LEN_LIMIT) ?? null;
            b.losses |= TSAR_LOSS_CUT_AFTER_LOOP;     // nothing a note reaches (§3.1)
            log?.(`'${arc.samples[at.n].name}' ${u.len} frames, looped: the first ${SAMPLE_LEN_LIMIT}`);
          } else {
            const pc = await pcmOf(at.n);
            const chans = [floatSpan(pc, at, u.len)];
            if (r) chans.push(floatSpan(await pcmOf(r.n), r, u.len));
            if (gain !== 1) for (const x of chans) for (let f = 0; f < x.length; f++) x[f] *= gain;
            const ll = longLoop(chans, pc.rate, { authorLoop: looped ? [u.ls, u.le] : null, limit: SAMPLE_LEN_LIMIT });
            if (ll) {
              [data, dataR = null] = ll.chans;
              synth = [ll.loopStart, ll.loopEnd];
              curve = { volume: ll.volume, cutoff: ll.cutoff };
              count = ll.count;
              log?.(`'${arc.samples[at.n].name}' ${u.len} frames${looped ? ", far loop" : ", unlooped"}: ${ll.report}`);
            } else {
              const [body, ls, le] = synthSustainLoop(data, SAMPLE_LEN_LIMIT, SF2_LOOP_HINT);
              data = body;
              dataR = dataR?.subarray(0, body.length) ?? null;
              synth = [ls, le];
              log?.(`'${arc.samples[at.n].name}' ${u.len} frames${looped ? ", far loop" : ", unlooped"}: synthesized loop and decay`);
            }
            b.losses |= TSAR_LOSS_TRUNCATED;
          }
        }
        // the recording's own rate (the WAV's: §8), so two windows cut alike are one sample
        const n = b.addSample(dataR ? [data, dataR] : [data], (await pcmOf(at.n)).rate, arc.samples[at.n].name);
        w = { n, frames: data.length, stereo: dataR !== null, synth, curve, count };
        windows.set(key, w);
      }
      const o = places.get(key);
      if (o) { o.users.push(u); o.first = Math.min(o.first, u.ptr); }
      else places.set(key, { w, users: [u], first: u.ptr, size: w.frames * (w.stereo ? 2 : 1), sample: w.n });
    }

    // The program's new virtual pool, in the order the old one had them.
    const map = [];
    let addr = 0;
    for (const pl of [...places.values()].sort((x, y) => x.first - y.first)) {
      map.push({ addr, sample: pl.sample });
      pl.addr = addr;
      addr += pl.size;
    }
    const recCurve = new Map(), patchCurve = new Map(), geoOut = [], loopsOut = [];
    const cost = new Map();         // what the import lays out (§5): each distinct window
    for (const u of users) {
      if (!u.parts) continue;
      // in its sample's part: the same fields, the pointers moved with the part
      const moved = ({ place, at }) => place.addr + at.c * place.part.frames + at.off - place.part.lo;
      const ptr = moved(u.parts[0]);
      if (u.rate > 0xffff) geoOut.push([u.slot, u.patch ? u.patch.k : RECORD_REF, u.len, u.ps, u.ls, u.le, u.rate]);
      if (u.patch) {
        w32(u.patch.bytes, 7, ptr);
        if (u.parts[1]) w32(u.patch.bytes, ixmpChanByteOffset(u.patch.bytes[0]) + 4, moved(u.parts[1]));
      } else {
        w32(records.get(u.slot), 0, ptr);
      }
      const k = `${ptr}:${u.len}`;
      if (!ctl.has(u.slot)) cost.set(k, Math.max(cost.get(k) ?? 0, u.len * (u.r ? 2 : 1)));
    }
    for (const pl of places.values()) {
      if (!pl.w) continue;
      const { w } = pl;
      const len = w.frames;
      if (pl.users.some((u) => !ctl.has(u.slot))) cost.set(`w${pl.addr}`, pl.size);
      for (const u of pl.users) {
        const ps = u.ps === 0 ? 0 : Math.max(0, Math.min(len - 1, u.ps));
        let ls, le, mode = null;
        if (w.synth) [ls, le, mode] = [w.synth[0], w.synth[1], 1];
        else { le = Math.min(u.le, len); ls = Math.min(u.ls, le); }
        // a one-shot kept whole may pass 16 bits: the fields clamped, IGeo the rest (§7.8)
        if (Math.max(len, u.rate) > 0xffff) geoOut.push([u.slot, u.patch ? u.patch.k : RECORD_REF, len, ps, ls, le, u.rate]);
        const [len16, ps16, ls16, le16, rate] = [len, ps, ls, le, u.rate].map((v) => Math.min(0xffff, v));
        if (u.patch) {
          const bb = u.patch.bytes;
          w32(bb, 7, pl.addr); w16(bb, 11, len16); w16(bb, 13, ps16); w16(bb, 15, ls16); w16(bb, 17, le16); w16(bb, 19, rate);
          if (mode !== null) bb[23] = (bb[23] & ~0x07) | mode;
          const so = ixmpChanByteOffset(bb[0]);
          if (so >= 0 && w.stereo) w32(bb, so + 4, pl.addr + len);
          if (w.synth) patchCurve.set(u.patch, w.curve ?? { decay: true });
        } else {
          const rr = records.get(u.slot);
          w32(rr, 0, pl.addr); w16(rr, 4, len16); w16(rr, 6, rate); w16(rr, 8, ps16); w16(rr, 10, ls16); w16(rr, 12, le16);
          if (mode !== null) rr[14] = (rr[14] & ~0x07) | mode;
          if (w.synth) recCurve.set(u.slot, w.curve ?? { decay: true });
        }
        u.cut = len < u.len;
        if (w.count) loopsOut.push({ u, length: len, playStart: ps, loops: [{ start: ls, end: le, dir: LOOP_FORWARD, phase: PHASE_ALWAYS, count: w.count, xfade: 0 }] });
      }
    }
    const fadeSec = [];
    for (const s of prog.sections) if (s.fourcc === "IFdt") fadeSec.push(...parseFadeTimes(s.payload));
    const laid = layCurves(records, entries, recCurve, patchCurve, fadeSec, arc.refBpm);
    for (const m of laid.notes) log?.(`'${e.name}': ${m}`);
    // the gains the samples were raised by, taken back by their players
    const recGain = new Map(), patchGain = new Map();
    for (const u of users) {
      const { g } = await gainFor(u.at.n);
      if (u.patch) patchGain.set(u.patch, g); else recGain.set(u.slot, g);
    }
    const addFades = [...laid.fades, ...lowerAttenuation(records, entries, recGain, patchGain, [...fadeSec, ...laid.fades])];
    // ILup: the program's own entries follow their samples (a cut window's are
    // gone with what it cut); ours count the passes of a loop that ends
    const oldLoops = [];
    for (const s of prog.sections) if (s.fourcc === ILUP_FOURCC) oldLoops.push(...parseLoopsSection(s.payload));
    for (const u of users) {
      const old = oldLoops.find((l) => l.inst === u.slot && l.patch === (u.patch ? u.patch.k : ILUP_RECORD) && l.guard === u.guard0);
      if (old && !u.cut) loopsOut.push({ u, length: old.length, playStart: old.playStart, loops: old.loops });
    }
    const loopsPayload = buildLoopsSection(loopsOut.map(({ u, ...l }) => ({ inst: u.slot, patch: u.patch ? u.patch.k : ILUP_RECORD, guard: guardOf(u, records), ...l })));

    // a patch that took a fadeout of its own from its record takes the time with it
    // (§7.4), and a release that was in an envelope is a fade now (layCurves)
    const fadeSection = (old) => {
      const p = new Uint8Array(old.length + 8 * addFades.length), dv = new DataView(p.buffer, old.length);
      p.set(old);
      addFades.forEach((f, k) => { dv.setUint16(8 * k, f.slot, true); dv.setUint16(8 * k + 2, f.patch ?? RECORD_REF, true); dv.setFloat32(8 * k + 4, f.seconds, true); });
      return { fourcc: "IFdt", payload: p };
    };

    const sections = [];
    let ixDone = false, geoDone = false, loopsDone = false;
    const loopsSection = () => {
      loopsDone = true;
      if (loopsPayload) sections.push({ fourcc: ILUP_FOURCC, payload: loopsPayload });
    };
    const geoSection = () => {
      geoDone = true;
      if (geoOut.length === 0) return;
      const p = new Uint8Array(24 * geoOut.length);
      geoOut.forEach(([slot, patch, ...v], k) => {
        w16(p, 24 * k, slot & 0x3ff); w16(p, 24 * k + 2, patch);
        v.forEach((x, j) => w32(p, 24 * k + 4 + 4 * j, x));
      });
      sections.push({ fourcc: "IGeo", payload: p });
    };
    for (const s of prog.sections) {
      if (s.fourcc === "Ixmp") {
        if (ixDone) continue;
        ixDone = true;
        const kept = entries.filter((en) => en.patches.length > 0)
          .map((en) => ({ header: en.header, patches: en.patches.map((p) => p.bytes) }));
        if (kept.length) sections.push({ fourcc: "Ixmp", payload: joinIxmp(kept) });
      } else if (s.fourcc === "IGeo") {
        if (!geoDone) geoSection();
      } else if (s.fourcc === ILUP_FOURCC) {
        if (!loopsDone) loopsSection();
      } else if (s.fourcc === "IFdt") {
        sections.push(fadeSection(s.payload));
      } else {
        sections.push({ fourcc: s.fourcc, payload: s.payload });
      }
    }
    if (addFades.length && !prog.sections.some((q) => q.fourcc === "IFdt")) sections.push(fadeSection(new Uint8Array(0)));
    if (!geoDone) geoSection();
    if (!loopsDone) loopsSection();
    b.addProgram({
      name: e.name, records: [...records].map(([slot, bytes]) => ({ slot, bytes })), map, sections,
      bank: e.bank, program: e.program, flags: e.flags,
      poolSize: [...cost.values()].reduce((n, x) => n + x, 0),
    });
  }

  onProgress?.(1, { step: "write" });
  const own = arc.version >= 3 ? await readDocs(arc) : [];
  const blob = b.build({
    source: arc.source, copyright: arc.copyright, notes: arc.notes,
    name: arc.info.INAM ?? "", comment: arc.info.ICMT ?? "", software,
    docs: own.length ? own : docs,
  });
  return { blob, cut, carried };
}

/** Program `i` read and its players found, in the order an import meets
 *  them (tsar.js programUsers: slot by slot, slot 1 its record first, any
 *  other its patches first), each located in the archive's samples (`at`,
 *  and `r` its second channel). `carry` where it is to go over as it is. */
async function planProgram(arc, i) {
  const prog = await readProgram(arc, i);
  const records = new Map(prog.records.map((r) => [r.slot, Uint8Array.from(r.bytes)]));
  const geo = new Map();
  for (const s of prog.sections) if (s.fourcc === "IGeo") for (const [k, g] of parseGeometry(s.payload)) if (!geo.has(k)) geo.set(k, g);
  const entries = [];
  for (const s of prog.sections) {
    if (s.fourcc !== "Ixmp") continue;
    for (const en of splitIxmp(s.payload)) {
      entries.push({ header: en.header, slot: en.header[0] | ((en.header[3] & 0x03) << 8),
                     patches: en.patches.map((bytes, k) => ({ k, bytes })) });
    }
  }
  const formant = [...records.values()].some((r) => (r[3] & 0x80) !== 0 && (r[0] >> 4) === 1);
  const other = prog.sections.some((s) => s.fourcc === "ILyr" || s.fourcc === "SRgn");
  const wide = entries.some((en) => en.patches.some((p) => {
    const so = ixmpChanByteOffset(p.bytes[0]);
    return so >= 0 && (p.bytes[so] >>> 4) + 1 > 2;
  }));
  if (formant || other || wide) return { carry: true, prog };

  const stereoOf = new Map();
  const bySlot = new Map();
  for (const en of entries) {
    for (const p of en.patches) {
      const bb = p.bytes;
      const so = ixmpChanByteOffset(bb[0]);
      if (so >= 0 && (bb[so] >>> 4) + 1 === 2) {
        const g = geo.get(`${en.slot}:${p.k}`);
        stereoOf.set(`${u32(bb, 7)}:${g ? g.length : u16(bb, 11)}`, u32(bb, so + 4));
      }
    }
    if (!bySlot.has(en.slot)) bySlot.set(en.slot, []);
    bySlot.get(en.slot).push(en);
  }
  const users = [];
  for (const slot of [...new Set([...records.keys(), ...bySlot.keys()])].sort((x, y) => x - y)) {
    const own = [];
    const r = records.get(slot);
    if (r && (r[3] & 0x80) === 0) {
      const g = geo.get(`${slot}:r`);
      own.push({ slot, patch: null, ptr: u32(r, 0), len: g ? g.length : u16(r, 4),
                 ps: g ? g.playStart : u16(r, 8), ls: g ? g.loopStart : u16(r, 10), le: g ? g.loopEnd : u16(r, 12),
                 rate: g ? g.rate : u16(r, 6), mode: r[14] & 0x03, sptr: null });
    }
    const players = [];
    for (const en of bySlot.get(slot) ?? []) {
      for (const p of en.patches) {
        const bb = p.bytes;
        const g = geo.get(`${slot}:${p.k}`);
        const so = ixmpChanByteOffset(bb[0]);
        players.push({ slot, patch: p, ptr: u32(bb, 7), len: g ? g.length : u16(bb, 11),
                       ps: g ? g.playStart : u16(bb, 13), ls: g ? g.loopStart : u16(bb, 15), le: g ? g.loopEnd : u16(bb, 17),
                       rate: g ? g.rate : u16(bb, 19), mode: bb[23] & 0x03,
                       sptr: so >= 0 && (bb[so] >>> 4) + 1 === 2 ? u32(bb, so + 4) : null });
      }
    }
    users.push(...(slot === 1 ? [...own, ...players] : [...players, ...own]).filter((u) => u.len > 0));
  }
  const lp = { map: prog.map, name: arc.programs[i].name };
  for (const u of users) {
    u.at = locate(arc, lp, u.ptr, u.len);
    // a record plays the left channel of the stereo sample a patch of the same span plays
    const second = u.patch ? u.sptr : (stereoOf.get(`${u.ptr}:${u.len}`) ?? null);
    u.r = second !== null ? locate(arc, lp, second, u.len) : null;
    if (!u.patch) u.sptr = null;
    u.guard0 = guardOf(u, records);
  }
  return { carry: false, prog, records, entries, users, stereoOf };
}

/** A program as it is: its records and sections verbatim, its samples whole. */
async function carry(arc, b, i, prog) {
  const e = arc.programs[i];
  const map = [];
  for (const { addr, sample } of prog.map) {
    const s = arc.samples[sample];
    const n = b.addWav(await readWav(arc, sample), { frames: s.frames, channels: s.channels, name: s.name, fold: TSAR_NO_FOLD });
    map.push({ addr, sample: n });
  }
  b.addProgram({
    name: e.name, records: prog.records.map((r) => ({ slot: r.slot, bytes: Uint8Array.from(r.bytes) })), map,
    sections: prog.sections, bank: e.bank, program: e.program, flags: e.flags, poolSize: e.poolSize,
  });
}
