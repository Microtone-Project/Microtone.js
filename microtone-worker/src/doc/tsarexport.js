// A project's instruments as a Taud Sound Archive (TAUD_SOUND_ARCHIVE.md §10,
// "From a project"): each instrument picked becomes a program — itself in slot
// 1, what it is built from in the auxiliary bin — and the pool spans they play
// become its samples, so the soundfont library keeps it beside the soundfonts
// and New… brings it into any project.
//
// Only a sampled instrument, and a layered one (metainstrument type 0) built
// of sampled instruments, goes out this way (tsarExportable): an FM rack, a
// chip, a formant or a lyric instrument reaches samples through fields an
// archive import does not fit yet.
//
// Each program is made as Instruments → Export… makes a bank of one
// instrument (cleanup.js planBankExport: the instrument, what it is built
// from, the pool bytes they claim), imported into an empty bank by the
// planImport every import uses — which puts the instrument at $01 and its
// layers at $3FF downward, renumbering every reference and section — then cut
// into the archive's parts: the records, the bank's I/S sections, and the
// spans its records and patches play as samples in a virtual pool that is the
// bank's own pool, so no pointer moves.

import { Document } from "./document.js";
import { planImport, applyPlan } from "./bankmerge.js";
import { planBankExport, bankExportClosure } from "./cleanup.js";
import { bankParsed, splitIxmp, TSAR_FLAG_DRUM_KIT } from "../../core/format/tsar.js";
import { TsarBuilder } from "../../core/format/tsar-write.js";
import { SAMPLEINST_SIZE, instBinOffset, ixmpChanByteOffset } from "../../core/format/taud-const.js";
import { META_TYPE_LAYERED } from "../../core/engine/inst.js";
import { unescapeName } from "../../core/format/names.js";

const RECORD_SIZE = 256;
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;

const plainOrLayered = (inst) => !!inst && !inst.isOpl && !inst.isPsg && !inst.isFormant && !inst.isLyric
  && (!inst.isMeta || inst.metaType === META_TYPE_LAYERED);

/** True when the instrument in `slot` can go into an archive: sampled, or
 *  layered of sampled instruments (layers of layers included). */
export function tsarExportable(doc, slot) {
  if (!plainOrLayered(doc.instruments[slot])) return false;
  for (const s of bankExportClosure(doc, [slot])) if (!plainOrLayered(doc.instruments[s])) return false;
  return true;
}

/**
 * One program's parts (§7): { name, drum, records: [{slot, bytes}], sections,
 * spans: [{addr, channels: [Uint8Array], rate, name}], poolSize }.
 */
export function tsarProgramOf(doc, slot) {
  if (!tsarExportable(doc, slot)) throw new Error(`instrument ${slot} cannot go into a sound archive`);
  const src = new Document(planBankExport(doc, [slot], { regions: false }));
  const bank = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const plan = planImport(bank, src, [slot]);
  if (plan.error) throw new Error(plan.error);
  applyPlan(bank, plan);
  if (plan.slotMap.get(slot) !== 1) throw new Error(`instrument ${slot} did not land in slot 1`);
  const w = bank._writerInput();
  const image = w.sampleInstImage;
  const records = bank.usedInstrumentSlots().sort((a, b) => a - b).map((s) => ({
    slot: s, bytes: image.slice(instBinOffset(image) + s * RECORD_SIZE, instBinOffset(image) + (s + 1) * RECORD_SIZE),
  }));
  const sections = w.projSections.filter((s) => /^[IS]/.test(s.fourcc) && s.payload.length > 0)
    .map((s) => ({ fourcc: s.fourcc, payload: Uint8Array.from(s.payload) }));

  // Every span a record or a patch plays, its first player's rate, and which
  // ones are the two channels of one stereo patch.
  const players = [];
  for (const { slot: s, bytes: r } of records) {
    if (u16(r, 2) !== 0xffff && u16(r, 4) > 0) players.push({ ptr: u32(r, 0), len: u16(r, 4), rate: u16(r, 6), extra: [] });
  }
  for (const s of sections) {
    if (s.fourcc !== "Ixmp") continue;
    for (const en of splitIxmp(s.payload)) {
      for (const p of en.patches) {
        const so = ixmpChanByteOffset(p[0]);
        const extra = [];
        if (so >= 0) for (let k = 0; k < p[so] >>> 4; k++) extra.push(u32(p, so + 4 + 4 * k));
        if (u16(p, 11) > 0) players.push({ ptr: u32(p, 7), len: u16(p, 11), rate: u16(p, 19), extra });
      }
    }
  }
  const raw = [];
  for (const pl of players) {
    raw.push({ start: pl.ptr, end: pl.ptr + pl.len, rate: pl.rate });
    for (const x of pl.extra) raw.push({ start: x, end: x + pl.len, rate: pl.rate });
  }
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];                    // overlapping spans: one recording
  for (const sp of raw) {
    const last = merged.at(-1);
    if (last && sp.start < last.end) last.end = Math.max(last.end, sp.end);
    else merged.push({ ...sp });
  }
  // a stereo patch whose second channel lies right after its first, as long:
  // one sample of two channels
  const byStart = new Map(merged.map((m) => [m.start, m]));
  const pairOf = new Map();
  for (const pl of players) {
    if (pl.extra.length !== 1 || pl.extra[0] !== pl.ptr + pl.len) continue;
    const a = byStart.get(pl.ptr), b = byStart.get(pl.extra[0]);
    if (a && b && a.end === pl.ptr + pl.len && b.end === b.start + pl.len) pairOf.set(a, b);
  }
  const paired = new Set(pairOf.values());
  const names = bank.sampleList();
  const nameIn = (m) => unescapeName(names.find((e) => e.ptr >= m.start && e.ptr < m.end && e.name)?.name ?? "");
  const progName = unescapeName(doc.instrumentName(slot)) || `Instrument ${slot}`;
  const spans = [];
  for (const m of merged) {
    if (paired.has(m)) continue;
    const r = pairOf.get(m);
    spans.push({
      addr: m.start, rate: m.rate, name: nameIn(m) || progName,
      channels: r ? [image.slice(m.start, m.end), image.slice(r.start, r.end)] : [image.slice(m.start, m.end)],
    });
  }
  // What it costs imported (§5): each distinct window, its channels.
  const windows = new Map();
  for (const pl of players) windows.set(`${pl.ptr}:${pl.len}:${pl.extra.join(",")}`, pl.len * (1 + pl.extra.length));
  const poolSize = [...windows.values()].reduce((n, x) => n + x, 0);
  return { name: progName, drum: doc.isDrumKit(slot), records, sections, spans, poolSize };
}

/**
 * The instruments `slots` as one archive (a Blob): a program each, in the
 * order given; samples two programs play alike are stored once.
 * @param meta { source (the project's file name), copyright, notes, name,
 *        comment, software, docs: [{name, text}] (the format's documents, §4.3) }
 */
export function buildTsarExport(doc, slots, meta) {
  const b = new TsarBuilder({ refBpm: Math.round(doc.songs?.[0]?.bpm ?? 125) || 125 });
  for (const slot of slots) {
    const p = tsarProgramOf(doc, slot);
    const map = p.spans.map((sp) => ({ addr: sp.addr, sample: b.addSample(sp.channels, sp.rate, sp.name) }));
    b.addProgram({
      name: p.name, records: p.records, map, sections: p.sections,
      flags: p.drum ? TSAR_FLAG_DRUM_KIT : 0, poolSize: p.poolSize,
    });
  }
  return b.build(meta);
}

/** The instruments of `doc` an archive of the whole bank offers as programs
 *  (§10): every one in use that no other is built from — a layered
 *  instrument's layers go in with it, not beside it — in slot order, split
 *  into those that can go into an archive and those that cannot. */
export function bankTsarSlots(doc) {
  const used = doc.usedInstrumentSlots().sort((a, b) => a - b);
  const parts = new Set();
  for (const s of used) for (const c of bankExportClosure(doc, [s])) if (c !== s) parts.add(c);
  const roots = used.filter((s) => !parts.has(s));
  return { slots: roots.filter((s) => tsarExportable(doc, s)), left: roots.filter((s) => !tsarExportable(doc, s)) };
}

/**
 * An instrument bank (a parsed .tsii, or a project) as a Taud Sound Archive,
 * every instrument a program (bankTsarSlots): how the soundfont library takes
 * a .tsii, and how Microtone Touch's pack is offered beside the soundfonts.
 * What cannot go into an archive is named in its comment. `meta` as for
 * buildTsarExport. Returns { blob, programs, left: [names] }; throws when no
 * instrument can go in.
 */
export function buildBankTsar(bank, meta) {
  const doc = bank instanceof Document ? bank : new Document(bank);
  const { slots, left } = bankTsarSlots(doc);
  const names = left.map((s) => unescapeName(doc.instrumentName(s)) || `Instrument ${s}`);
  if (slots.length === 0) {
    const err = new Error("no instrument in it can go into a sound archive (only sampled and layered ones can)");
    err.noPrograms = true;
    throw err;
  }
  const comment = names.length
    ? `Left out, as a sound archive holds only sampled and layered instruments: ${names.join(", ")}.` : "";
  const blob = buildTsarExport(doc, slots, { ...meta, comment: [meta.comment, comment].filter(Boolean).join("\n") });
  return { blob, programs: slots.length, left: names };
}
