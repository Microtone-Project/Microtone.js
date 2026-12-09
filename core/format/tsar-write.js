// The Taud Sound Archive (.tsar) — writer, version 3 (TAUD_SOUND_ARCHIVE.md).
//
// The JavaScript twin of vendor/converters/tsar.py's TsarWriter, for what the
// app itself makes into an archive: a project's instruments (src/doc/
// tsarexport.js) and a minified archive (tsar-minify.js). Same layout: an RF64
// form, ds64 first (§2.1), the header, provenance and strings, both indexes
// with U64 offsets, the programs, the samples as WAV files, then the format's
// documents in DOCU chunks (§4.3), gzipped with no time in their headers.
//
//   const b = new TsarBuilder({ refBpm: 125 });
//   const n = b.addSample([left, right], 44100, "Piano C4");   // 8-bit channels
//   b.addProgram({ name, records: [{slot, bytes}], map: [{addr, sample: n}], sections });
//   b.losses |= TSAR_LOSS_8BIT;                                 // what it did (§3.1)
//   const blob = b.build({ source: "My song.taud", docs });
//
// The result is a Blob of parts, so a large archive is never one buffer.

import { gzipSync } from "../vendor/fflate.esm.js";
import { TSAR_VERSION, TSAR_NO_BANK, TSAR_NO_PROGRAM, TSAR_NO_FOLD, TSAR_FLAG_MULTICHANNEL, tsarLossesWord } from "./tsar.js";

/** The documents an archive carries (§4.3), in this order. */
export const TSAR_DOCU_NAMES = Object.freeze(["TAUD_SOUND_ARCHIVE.md", "TAUD_FILE_FORMAT.md"]);

const RECORD_SIZE = 256;
const CHUNK_MAX = 0xfffffffe;
const utf8 = new TextEncoder();

const chunkSize = (n) => 8 + n + (n & 1);

function put16(b, o, v) { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; }
function put32(b, o, v) { put16(b, o, v & 0xffff); put16(b, o + 2, Math.floor(v / 0x10000) & 0xffff); }
function put64(b, o, v) { put32(b, o, v % 0x100000000); put32(b, o + 4, Math.floor(v / 0x100000000)); }
function putId(b, o, id) { for (let k = 0; k < 4; k++) b[o + k] = id.charCodeAt(k); }

/** A chunk: id, length, payload, the pad byte after an odd payload. */
function chunk(id, payload) {
  const out = new Uint8Array(chunkSize(payload.length));
  putId(out, 0, id);
  put32(out, 4, payload.length);
  out.set(payload, 8);
  return out;
}

function str16(s) {
  const b = utf8.encode(s ?? "").subarray(0, 0xffff);
  const out = new Uint8Array(2 + b.length);
  put16(out, 0, b.length);
  out.set(b, 2);
  return out;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** A PCM WAV of 8-bit channels (unsigned, $80 = zero) of one length. */
export function wavFile8(channels, rate) {
  const nch = channels.length;
  const frames = channels[0].length;
  const data = new Uint8Array(frames * nch);
  if (nch === 1) data.set(channels[0]);
  else for (let c = 0; c < nch; c++) { const d = channels[c]; for (let f = 0; f < frames; f++) data[f * nch + c] = d[f]; }
  const r = Math.max(1, Math.min(0xffffffff, Math.round(rate)));
  const fmt = new Uint8Array(16);
  put16(fmt, 0, 1); put16(fmt, 2, nch); put32(fmt, 4, r); put32(fmt, 8, r * nch); put16(fmt, 12, nch); put16(fmt, 14, 8);
  const body = concat([utf8.encode("WAVE"), chunk("fmt ", fmt), chunk("data", data)]);
  const out = new Uint8Array(8 + body.length);
  putId(out, 0, "RIFF");
  put32(out, 4, body.length);
  out.set(body, 8);
  return out;
}

/** FNV-1a over the bytes: the key a sample is found again by (then compared). */
function fnv(bytes) {
  let h = 0x811c9dc5;
  for (let k = 0; k < bytes.length; k++) h = Math.imul(h ^ bytes[k], 0x01000193);
  return h >>> 0;
}

/** A DOCU chunk's payload (§4.3): the name, then the text gzipped with no
 *  time in its header — or `gz`, a document already gzipped (carried from
 *  another archive as it was). */
export function docuPayload({ name, text = null, gz = null }) {
  const body = gz ?? gzipSync(typeof text === "string" ? utf8.encode(text) : text, { level: 9, mtime: 0 });
  return concat([str16(name), body]);
}

export class TsarBuilder {
  constructor({ refBpm = 125 } = {}) {
    this.refBpm = refBpm;
    this.losses = 0;        // the header's losses (§3.1): OR in what was done to a sample
    this.samples = [];      // [{ chunk (the wav chunk), frames, channels, fold, name }]
    this.programs = [];     // [{ name, bank, program, flags, records, poolSize, payload }]
    this._byHash = new Map();
  }

  /** A sample of 8-bit `channels` (Uint8Arrays of one length) → its number;
   *  the same frames again give the same number. */
  addSample(channels, rate, name = "") {
    const nch = channels.length;
    if (nch < 1 || nch > 8) throw new Error(`tsar: sample '${name}': ${nch} channels (1…8)`);
    return this.addWav(wavFile8(channels, rate), { frames: channels[0].length, channels: nch, name });
  }

  /** A WAV file as it is (another archive's sample carried over) → its number. */
  addWav(wav, { frames, channels, name = "", fold = TSAR_NO_FOLD }) {
    if (wav.length > CHUNK_MAX) throw new Error(`tsar: sample '${name}' is larger than a WAV can hold`);
    const key = `${wav.length}:${fnv(wav)}`;
    for (const n of this._byHash.get(key) ?? []) {
      const c = this.samples[n].chunk;
      if (c.length - 8 >= wav.length && wav.every((x, k) => x === c[8 + k])) return n;
    }
    const n = this.samples.length;
    this.samples.push({ chunk: chunk("wav ", wav), frames, channels, fold, name });
    if (!this._byHash.has(key)) this._byHash.set(key, []);
    this._byHash.get(key).push(n);
    return n;
  }

  /**
   * One program (§7): `records` [{slot, bytes (256)}], slot 1 present;
   * `map` [{addr, sample}] ascending, every pointer of the records and
   * sections an address in it; `sections` [{fourcc, payload}]; `poolSize`
   * what it takes once fitted (§5). → the program's number.
   */
  addProgram({ name, records, map, sections = [], bank = TSAR_NO_BANK, program = TSAR_NO_PROGRAM, flags = 0, poolSize = null }) {
    const recs = [...records].sort((a, b) => a.slot - b.slot);
    if (recs[0]?.slot !== 1) throw new Error(`tsar: program '${name}' has no record in slot 1`);
    const m = [...map].sort((a, b) => a.addr - b.addr);
    let end = 0;
    let multi = false;
    for (const e of m) {
      const s = this.samples[e.sample];
      if (!s) throw new Error(`tsar: program '${name}' maps a sample the archive does not have`);
      if (e.addr < end) throw new Error(`tsar: program '${name}': map entries overlap at ${e.addr}`);
      end = e.addr + s.frames * s.channels;
      multi ||= s.channels > 1;
    }
    if (end > 0xffffffff) throw new Error(`tsar: program '${name}': map runs past 2^32 frames`);
    const secLen = sections.reduce((n, s) => n + (s.payload.length ? 8 + s.payload.length : 0), 0);
    const payload = new Uint8Array(2 + recs.length * (2 + RECORD_SIZE) + 4 + 8 * m.length + secLen);
    put16(payload, 0, recs.length);
    let o = 2;
    for (const r of recs) {
      if (r.bytes.length !== RECORD_SIZE || r.slot < 1 || r.slot > 0x3ff) throw new Error(`tsar: program '${name}': bad record at slot ${r.slot}`);
      put16(payload, o, r.slot);
      payload.set(r.bytes, o + 2);
      o += 2 + RECORD_SIZE;
    }
    put32(payload, o, m.length);
    o += 4;
    for (const e of m) { put32(payload, o, e.addr); put32(payload, o + 4, e.sample); o += 8; }
    for (const s of sections) {
      if (!s.payload.length) continue;
      putId(payload, o, s.fourcc);
      put32(payload, o + 4, s.payload.length);
      payload.set(s.payload, o + 8);
      o += 8 + s.payload.length;
    }
    this.programs.push({
      name, bank, program, flags: (flags & ~TSAR_FLAG_MULTICHANNEL) | (multi ? TSAR_FLAG_MULTICHANNEL : 0),
      records: recs.length, poolSize: Math.min(0xffffffff, poolSize ?? end), payload: chunk("tsPR", payload),
    });
    return this.programs.length - 1;
  }

  /**
   * The archive, as a Blob. `docs` [{name, text}|{name, gz}] become its DOCU
   * chunks, in their order (§4.3: this specification and the File Format).
   */
  build({ source, copyright = "", notes = "", name = "", comment = "", software = "Microtone", docs = [] }) {
    if (!source) throw new Error("tsar: an archive must name its source");
    const hd = new Uint8Array(16);
    put16(hd, 0, TSAR_VERSION);
    put16(hd, 2, tsarLossesWord(this.losses));
    put32(hd, 4, this.programs.length);
    put32(hd, 8, this.samples.length);
    put16(hd, 12, this.refBpm);
    const nts = utf8.encode((notes ?? "").replace(/\r\n?/g, "\n"));
    const ntsLen = new Uint8Array(4);
    put32(ntsLen, 0, nts.length);
    const pv = concat([str16(source), str16(copyright), ntsLen, nts]);
    const items = [["INAM", name], ["ICMT", comment], ["ISFT", software]].filter(([, s]) => s);
    const info = items.length
      ? chunk("LIST", concat([utf8.encode("INFO"), ...items.map(([id, s]) => chunk(id, concat([utf8.encode(s), new Uint8Array(1)])))]))
      : new Uint8Array(0);
    const docus = docs.map((d) => chunk("DOCU", docuPayload(d)));

    const piNames = this.programs.map((p) => str16(p.name));
    const siNames = this.samples.map((s) => str16(s.name));
    const piLen = piNames.reduce((n, s) => n + 18 + s.length, 0);
    const siLen = siNames.reduce((n, s) => n + 18 + s.length, 0);
    const prgsLen = 4 + this.programs.reduce((n, p) => n + p.payload.length, 0);
    const wavsLen = 4 + this.samples.reduce((n, s) => n + s.chunk.length, 0);
    const table = [prgsLen, wavsLen].filter((n) => n > CHUNK_MAX);
    const dsLen = 28 + 12 * table.length;
    const pos = 12 + chunkSize(dsLen) + chunkSize(hd.length) + chunkSize(pv.length) + info.length
      + chunkSize(piLen) + chunkSize(siLen);
    const total = pos + 8 + prgsLen + 8 + wavsLen + docus.reduce((n, d) => n + d.length, 0);

    const ds = new Uint8Array(dsLen);
    put64(ds, 0, total - 8);
    put32(ds, 24, table.length);
    table.forEach((n, k) => { putId(ds, 28 + 12 * k, "LIST"); put64(ds, 32 + 12 * k, n); });

    const pi = new Uint8Array(piLen);
    let at = pos + 12, o = 0;
    this.programs.forEach((p, k) => {
      put64(pi, o, at); put32(pi, o + 8, p.poolSize); put16(pi, o + 12, p.bank); pi[o + 14] = p.program;
      pi[o + 15] = p.flags; put16(pi, o + 16, p.records); pi.set(piNames[k], o + 18);
      o += 18 + piNames[k].length;
      at += p.payload.length;
    });
    const si = new Uint8Array(siLen);
    at = pos + 8 + prgsLen + 12;
    o = 0;
    this.samples.forEach((s, k) => {
      put64(si, o, at); put32(si, o + 8, s.frames); si[o + 12] = s.channels; put32(si, o + 14, s.fold);
      si.set(siNames[k], o + 18);
      o += 18 + siNames[k].length;
      at += s.chunk.length;
    });

    const form = new Uint8Array(12);
    putId(form, 0, "RF64"); put32(form, 4, 0xffffffff); putId(form, 8, "TSAR");
    const listHead = (n, type) => {
      const b = new Uint8Array(12);
      putId(b, 0, "LIST"); put32(b, 4, n > CHUNK_MAX ? 0xffffffff : n); putId(b, 8, type);
      return b;
    };
    return new Blob([
      form, chunk("ds64", ds), chunk("tsHD", hd), chunk("tsPV", pv), info, chunk("tsPI", pi), chunk("tsSI", si),
      listHead(prgsLen, "prgs"), ...this.programs.map((p) => p.payload),
      listHead(wavsLen, "wavs"), ...this.samples.map((s) => s.chunk),
      ...docus,
    ]);
  }
}
