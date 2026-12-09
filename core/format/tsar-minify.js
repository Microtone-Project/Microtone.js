// Minifying a Taud Sound Archive (TAUD_SOUND_ARCHIVE.md §10, "Minifying an
// archive"): the archive stored as what its programs would be imported as,
// short of the pool — so a library of hundreds of megabytes of 16-bit
// recordings becomes one of a few dozen, and stays a library.
//
// Every window a program plays (§9.4 step 1: a span of one channel of one
// sample, with its second channel where a patch plays it in stereo) becomes a
// sample of its own: 8-bit (a 16-bit one by its top byte, as an import takes
// it), at its own rate — never resampled — and at most 65535 frames. A longer
// window is cut there: after its loop where its first player's loop ends
// inside the cut, else with a sustain loop synthesized near its end
// (samplefit.js synthSustainLoop, sf2taudify's and the import's) and the
// ten-second decay the import gives a window the length limit cuts. Records
// and patches are pointed at the new samples; IGeo keeps only a rate 16 bits
// cannot hold; every other section, the strings and the documents stay, so
// IFdt and IVbt still fit the fades and vibratos to any tempo, and ISrc still
// says what the source said. Folds are not kept. LOSSY, and permanent: the
// caller says so before it replaces anything.
//
// A program that plays samples another way (a formant instrument, a lyric
// recipe, a pool region) or a sample of more than two channels is carried as
// it is, its samples whole.

import {
  readProgram, readSample, readWav, readDocs, splitIxmp, joinIxmp, parseGeometry, locate, spanFrames,
  recordEnvelopes, decayEnvelopes, TSAR_NO_FOLD, TSAR_LOSS_8BIT, TSAR_LOSS_TRUNCATED, TSAR_LOSS_CUT_AFTER_LOOP,
} from "./tsar.js";
import { ixmpChanByteOffset } from "./taud-const.js";
import { SAMPLE_LEN_LIMIT, SF2_LOOP_HINT, synthSustainLoop } from "./samplefit.js";
import { TsarBuilder } from "./tsar-write.js";

const RECORD_REF = 0xffff;          // IGeo's patch field: the record's own sample
const PCM_CACHE_BYTES = 96 << 20;   // decoded samples kept between programs

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const w32 = (b, o, v) => { w16(b, o, v & 0xffff); w16(b, o + 2, Math.floor(v / 0x10000) & 0xffff); };

/**
 * The archive `arc` (openTsar) minified, as a Blob.
 * @param opts.docs  [{name, text}] the documents to carry when the archive
 *        has none of its own (a version 2 one); its own are kept as they are
 * @param opts.software  its ISFT (the program that wrote it)
 * @param opts.onProgress (fraction) => void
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
    onProgress?.(0.2 * i / arc.programs.length);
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
      const pc = await pcmOf(n);
      const chans = [];
      for (let c = 0; c < s.channels; c++) chans.push(spanFrames(pc, { c, off: lo }, hi - lo));
      parts.set(n, (p = { n: b.addSample(chans, pc.rate, s.name), lo, frames: hi - lo, channels: s.channels }));
    }
    return p;
  };
  const windows = new Map();        // window key → { n, frames, stereo, synth }
  let cut = 0, carried = 0;

  for (const [i, plan] of plans.entries()) {
    onProgress?.(0.2 + 0.8 * i / plans.length);
    const e = arc.programs[i];
    if (plan.carry) {
      await carry(arc, b, i, plan.prog);
      carried++;
      log?.(`'${e.name}': carried as it is`);
      continue;
    }
    const { prog, records, entries, users, stereoOf } = plan;

    // Each player's place: in its sample's part, or a window of its own.
    const places = new Map();       // key → { first (old address), size, sample, ... }
    for (const u of users) {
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
        let data = spanFrames(await pcmOf(at.n), at, u.len);
        let dataR = r ? spanFrames(await pcmOf(r.n), r, u.len) : null;
        let synth = null;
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
            const [body, ls, le] = synthSustainLoop(data, SAMPLE_LEN_LIMIT, SF2_LOOP_HINT);
            data = body;
            dataR = dataR?.subarray(0, body.length) ?? null;
            synth = [ls, le];
            b.losses |= TSAR_LOSS_TRUNCATED;
            log?.(`'${arc.samples[at.n].name}' ${u.len} frames${looped ? ", far loop" : ", unlooped"}: synthesized loop and decay`);
          }
        }
        // the recording's own rate (the WAV's: §8), so two windows cut alike are one sample
        const n = b.addSample(dataR ? [data, dataR] : [data], (await pcmOf(at.n)).rate, arc.samples[at.n].name);
        w = { n, frames: data.length, stereo: dataR !== null, synth };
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
    const origEnv = recordEnvelopes(records);
    const decayed = new Map(), patchDecay = new Map(), geoOut = [];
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
      cost.set(k, Math.max(cost.get(k) ?? 0, u.len * (u.r ? 2 : 1)));
    }
    for (const pl of places.values()) {
      if (!pl.w) continue;
      const { w } = pl;
      const len = w.frames;
      cost.set(`w${pl.addr}`, pl.size);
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
          patchDecay.set(u.patch, w.synth !== null);
        } else {
          const rr = records.get(u.slot);
          w32(rr, 0, pl.addr); w16(rr, 4, len16); w16(rr, 6, rate); w16(rr, 8, ps16); w16(rr, 10, ls16); w16(rr, 12, le16);
          if (mode !== null) rr[14] = (rr[14] & ~0x07) | mode;
          decayed.set(u.slot, w.synth !== null);
        }
      }
    }
    decayEnvelopes({ records, entries }, origEnv, decayed, patchDecay);

    const sections = [];
    let ixDone = false, geoDone = false;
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
      } else {
        sections.push({ fourcc: s.fourcc, payload: s.payload });
      }
    }
    if (!geoDone) geoSection();
    b.addProgram({
      name: e.name, records: [...records].map(([slot, bytes]) => ({ slot, bytes })), map, sections,
      bank: e.bank, program: e.program, flags: e.flags,
      poolSize: [...cost.values()].reduce((n, x) => n + x, 0),
    });
  }

  const own = arc.version >= 3 ? await readDocs(arc) : [];
  onProgress?.(1);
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
  const formant = [...records.values()].some((r) => u16(r, 2) === 0xffff && (r[0] >> 4) === 1);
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
    if (r && u16(r, 2) !== 0xffff) {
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
