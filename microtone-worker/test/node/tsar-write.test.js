// The Taud Sound Archive's JavaScript writer (core/format/tsar-write.js), and
// what the app makes with it: a project's instruments as an archive
// (src/doc/tsarexport.js, TAUD_SOUND_ARCHIVE.md §10 "From a project") and a
// minified archive (core/format/tsar-minify.js, "Minifying an archive") —
// plus version 3's reason to be: an archive larger than 4 GiB (§2, §2.1),
// read through a range source with five gigabytes spliced into it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import {
  openTsar, readProgram, readSample, readDocs, programBank, isTsar, parseGeometry, TSAR_FLAG_MULTICHANNEL,
  TSAR_LOSS_8BIT, TSAR_LOSS_TRUNCATED, TSAR_LOSS_DOWNSAMPLED, TSAR_LOSS_CUT_AFTER_LOOP, TSAR_LOSS_MORE,
} from "../../core/format/tsar.js";
import { TsarBuilder, TSAR_DOCU_NAMES, wavFile8 } from "../../core/format/tsar-write.js";
import { minifyTsar } from "../../core/format/tsar-minify.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { Document } from "../../src/doc/document.js";
import { tsarExportable, buildTsarExport, bankTsarSlots, buildBankTsar } from "../../src/doc/tsarexport.js";
import { tsarBank } from "../../src/doc/tsarbank.js";
import { widenInstrumentVolEnv } from "../../src/doc/volenv.js";
import { parseLoopsSection, loopsGuard, ILUP_RECORD } from "../../core/format/loops-section.js";
import { nearestMinifloat } from "../../core/format/samplefit.js";
import { MINIFLOAT_LUT } from "../../core/engine/minifloat.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const docs = TSAR_DOCU_NAMES.map((name) => ({ name, text: readFileSync(root + "assets/" + name) }));
/** A demo project as the app opens it (its volume envelopes 8-bit, app.js). */
const demo = (name) => {
  const doc = new Document(parseTaud(readFileSync(root + "assets/demo_projects/" + name)));
  if (!doc.wideCells) doc.upgradeToWideCells();
  doc.upgradeVolEnvelopes();
  return doc;
};
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const ascii = (b, o, n = 4) => String.fromCharCode(...b.subarray(o, o + n));
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const w32 = (b, o, v) => { w16(b, o, v & 0xffff); w16(b, o + 2, Math.floor(v / 0x10000)); };
const w64 = (b, o, v) => { w32(b, o, v % 0x100000000); w32(b, o + 4, Math.floor(v / 0x100000000)); };

test("minify: a one-shot is never cut — its loop points are no loop; kept whole, its length in IGeo", async () => {
  const src = await openTsar(await bytesOf(sineArchive([
    { frames: 90000, loop: [20000, 30000], mode: 3, name: "oneshot" },
  ]).build({ source: "test", docs })));
  const logs = [], told = [];
  const { blob, cut } = await minifyTsar(src, { log: (m) => logs.push(m), onProgress: (f, step) => told.push([f, step]) });
  assert.equal(cut, 0, logs.join("; "));
  // what it is doing, as it goes (the library's job label): never backwards
  assert.deepEqual(told.map(([, s]) => s.step), ["plan", "program", "zones", "write"]);
  assert.deepEqual(told[2][1], { step: "zones", n: 1, total: 1, name: src.programs[0].name, zone: 1, zones: 1 });
  assert.ok(told.every(([f], i) => i === 0 || f >= told[i - 1][0]) && told.at(-1)[0] === 1, JSON.stringify(told));
  const arc = await openTsar(await bytesOf(blob));
  assert.equal(arc.losses, TSAR_LOSS_8BIT, "nothing cut: no truncation, no cut after a loop");
  assert.deepEqual(arc.samples.map((s) => s.frames), [90000], "the whole one-shot");
  const p = await readProgram(arc, 0);
  const r = p.records[0].bytes;
  assert.equal(r[14] & 3, 3, "still a one-shot");
  assert.equal(r[4] | (r[5] << 8), 0xffff, "its length clamped in the record");
  const geo = parseGeometry(p.sections.find((s) => s.fourcc === "IGeo").payload);
  assert.equal(geo.get("1:r").length, 90000, "and whole in IGeo");
  for (const bpm of [125, 90]) {
    assert.deepEqual((await programBank(arc, 0, { bpm })).sampleInstImage, (await programBank(src, 0, { bpm })).sampleInstImage,
      `imports as the original did, at ${bpm} BPM`);
  }
});

test("import: a long one-shot is resampled whole, never cut at its loop points, and stays a one-shot", async () => {
  const arc = await openTsar(await bytesOf(sineArchive([
    { frames: 200000, loop: [20000, 30000], mode: 3, name: "oneshot" },
  ]).build({ source: "test", docs })));
  const { doc, roots } = await tsarBank(arc, [0]);
  const inst = doc.instruments[roots[0]];
  assert.equal(inst.loopMode & 3, 3, "a one-shot still");
  assert.ok(inst.sampleLength >= 65530 && inst.sampleLength <= 65535, `the whole of it: ${inst.sampleLength} frames`);
  assert.ok(inst.samplingRate < 32000, `at the rate that holds it: ${inst.samplingRate} Hz`);
  // as long as the recording (the rate is whole hertz): nothing cut at its loop
  // points — a cut at 32 kHz would have kept about two seconds of the 4.5
  assert.ok(Math.abs(inst.sampleLength / inst.samplingRate / (200000 / 44100) - 1) < 1e-4,
    `${inst.sampleLength} frames at ${inst.samplingRate} Hz`);
});

test("losses (§3.1): bit 0 announces the high byte — written exactly when it has a mark, ignored unless set", async () => {
  const at = 12 + 8 + 28 + 8 + 2;                  // RF64 form, ds64 with no table, tsHD's payload: offset 2
  const written = async (losses) => {
    const b = sineArchive([{ frames: 100, name: "s" }]);
    b.losses = losses;
    const bytes = await bytesOf(b.build({ source: "test", docs: [] }));
    assert.equal(ascii(bytes, at - 10), "tsHD");
    return bytes;
  };
  assert.deepEqual([...(await written(0xffff)).subarray(at, at + 2)], [0xff, 0x01], "the defined bits, bit 0 set for bit 8");
  assert.deepEqual([...(await written(TSAR_LOSS_MORE)).subarray(at, at + 2)], [0, 0], "bit 0 alone announces nothing");
  const bytes = await written(0xfe);
  assert.deepEqual([bytes[at], bytes[at + 1]], [0xfe, 0], "no high mark: bit 0 clear");
  bytes[at + 1] = 0x7f;
  assert.equal((await openTsar(bytes)).losses, 0xfe, "the high byte not announced: ignored");
  bytes[at] |= 1;
  assert.equal((await openTsar(bytes)).losses, 0x7fff, "announced: read");
});

test("a project's instruments as an archive: each imports as the instrument it was", async () => {
  const doc = demo("16uba_baion.taud");
  const slots = doc.selectableInstrumentSlots().filter((s) => tsarExportable(doc, s));
  assert.ok(slots.length >= 8);
  const bytes = await bytesOf(buildTsarExport(doc, slots, { source: "16uba_baion.taud", copyright: "me", docs }));
  assert.ok(isTsar(bytes));
  assert.equal(ascii(bytes, 0), "RF64");
  const arc = await openTsar(bytes);
  assert.equal(arc.version, 3);
  assert.equal(arc.source, "16uba_baion.taud");
  assert.equal(arc.losses, 0, "a project's pool does not say what its samples went through");
  assert.equal(arc.copyright, "me");
  assert.equal(arc.end, bytes.length);
  assert.deepEqual((await readDocs(arc)).map((d) => d.name), TSAR_DOCU_NAMES);
  assert.equal(gunzipSync((await readDocs(arc))[0].gz).toString("utf8"), readFileSync(root + "assets/TAUD_SOUND_ARCHIVE.md", "utf8"));
  assert.equal(arc.programs.length, slots.length);
  for (const s of arc.samples) assert.equal((await readSample(arc, s.index)).bits, 8, "a pool's 8 bits");

  const { doc: bank, roots } = await tsarBank(arc, arc.programs.map((p) => p.index));
  for (const [k, slot] of slots.entries()) {
    const a = doc.instruments[slot], b = bank.instruments[roots[k]];
    assert.equal(arc.programs[k].name, doc.instrumentName(slot), "a program is named by its instrument");
    for (const f of ["sampleLength", "samplingRate", "sampleLoopStart", "sampleLoopEnd", "loopMode", "isMeta"]) {
      assert.equal(b[f], a[f], `${slot} ${f}`);
    }
    const pa = doc.sampleInstImage.subarray(a.samplePtr, a.samplePtr + a.sampleLength);
    const pb = bank.sampleInstImage.subarray(b.samplePtr, b.samplePtr + b.sampleLength);
    assert.deepEqual(pb, pa, `${slot}: its sample's bytes`);
    assert.equal(b.extraPatches?.length ?? 0, a.extraPatches?.length ?? 0, `${slot}: its patches`);
  }
});

test("only sampled and layered instruments go into an archive", () => {
  const fm = demo("Eighth.taud");   // every instrument an FM rack
  assert.deepEqual(fm.selectableInstrumentSlots().filter((s) => tsarExportable(fm, s)), []);
  assert.throws(() => buildTsarExport(fm, [fm.selectableInstrumentSlots()[0]], { source: "x", docs }));
});

test("an instrument bank as an archive: Microtone Touch's pack, each instrument a program that imports as it was", async () => {
  const pack = parseTaud(new Uint8Array(readFileSync(root + "assets/MicrotoneTouch.tsii")));
  const doc = new Document(parseTaud(new Uint8Array(readFileSync(root + "assets/MicrotoneTouch.tsii"))));
  const { blob, programs, left } = buildBankTsar(pack, { source: "MicrotoneTouch.tsii", name: "Microtone Touch", docs });
  assert.equal(programs, 15);
  assert.deepEqual(left, []);
  const arc = await openTsar(await bytesOf(blob));
  assert.equal(arc.info.INAM, "Microtone Touch");
  assert.equal(arc.info.ICMT ?? "", "", "nothing left out, nothing said");
  assert.deepEqual(arc.programs.map((p) => p.name),
    ["Piano", "Electric piano", "Bass", "Pluck", "Lead", "Pad", "Organ",
     "Kick", "Snare", "Closed hat", "Open hat", "Clap", "Low tom", "High tom", "Rim"]);
  const { doc: bank, roots } = await tsarBank(arc, arc.programs.map((p) => p.index));
  const image = (d) => d.sampleInstImage;
  const record = (d, slot) => d._writerInput().sampleInstImage.subarray(SAMPLEBIN_SIZE + slot * 256, SAMPLEBIN_SIZE + slot * 256 + 256);
  for (const [k, slot] of doc.usedInstrumentSlots().sort((a, b) => a - b).entries()) {
    const a = doc.instruments[slot], b = bank.instruments[roots[k]];
    assert.deepEqual(image(bank).subarray(b.samplePtr, b.samplePtr + b.sampleLength),
      image(doc).subarray(a.samplePtr, a.samplePtr + a.sampleLength), `${slot}: its sample`);
    // its volume envelope 8-bit, as an import into a project makes it (volenv.js)
    const want = widenInstrumentVolEnv(Uint8Array.from(record(doc, slot)), null).record;
    assert.deepEqual(record(bank, roots[k]).subarray(4), want.subarray(4), `${slot}: its record, but where its sample lies`);
  }
});

test("a bank's archive: a layered instrument's layers go in with it, and what cannot go in is named", () => {
  const fm = demo("Eighth.taud");   // every instrument an FM rack
  const { slots, left } = bankTsarSlots(fm);
  assert.deepEqual(slots, []);
  assert.ok(left.length > 0 && left.every((s) => fm.instruments[s].isFm), "only the racks, never their operators");
  assert.throws(() => buildBankTsar(fm, { source: "Eighth.taud", docs }), (err) => err.noPrograms === true);
});

/** A program of one record playing `frames` frames of a 16-bit sample (a
 *  sine, so a loop has something to match), unlooped or with `loop`. */
function sineArchive(specs) {
  const b = new TsarBuilder();
  for (const { frames, rate = 44100, loop = null, mode = 1, name, env = null } of specs) {
    const data = new Uint8Array(44 + 2 * frames);
    const pcm = new DataView(data.buffer, 44);
    // at full scale: a minify keeps it as it is (a quieter one is raised, TAUD_SOUND_ARCHIVE.md §8.1)
    for (let f = 0; f < frames; f++) pcm.setInt16(2 * f, Math.round(32767 * Math.sin(f * 0.05) * (1 - f / (2 * frames))), true);
    // a 16-bit WAV, as a soundfont's archive keeps one (--16bit)
    const head = wavFile8([new Uint8Array(0)], rate);
    data.set(head.subarray(0, 44));
    w32(data, 4, 36 + 2 * frames); w32(data, 28, rate * 2); w16(data, 32, 2); w16(data, 34, 16); w32(data, 40, 2 * frames);
    const n = b.addWav(data, { frames, channels: 1, name });
    const r = new Uint8Array(256);
    w32(r, 0, 0); w16(r, 4, Math.min(0xffff, frames)); w16(r, 6, rate);
    if (loop) { w16(r, 10, loop[0]); w16(r, 12, loop[1]); r[14] = mode; }
    if (env) {       // a volume envelope of its own: [[value 0…255, minifloat]…], 8-bit
      r[14] |= 0x40; w16(r, 15, 0x2000);
      env.forEach(([v, d], k) => { r[21 + 2 * k] = v; r[22 + 2 * k] = d; });
    }
    const sections = [];
    if (frames > 0xffff) {
      const g = new Uint8Array(24);
      w16(g, 0, 1); w16(g, 2, 0xffff); w32(g, 4, frames); w32(g, 8, 0);
      w32(g, 12, loop ? loop[0] : 0); w32(g, 16, loop ? loop[1] : 0); w32(g, 20, rate);
      sections.push({ fourcc: "IGeo", payload: g });
    }
    sections.push({ fourcc: "IFdt", payload: Uint8Array.of(1, 0, 0xff, 0xff, 0, 0, 0x80, 0x3f) });   // 1 s
    b.addProgram({ name, records: [{ slot: 1, bytes: r }], map: [{ addr: 0, sample: n }], sections });
  }
  return b;
}

test("minify: samples 8-bit and at most 65535 frames, cut with a synthesized loop — the rest imports as it did", async () => {
  const sines = sineArchive([
    { frames: 30000, name: "short" },
    { frames: 100000, name: "long" },
    { frames: 90000, loop: [20000, 30000], name: "looped" },
  ]);
  sines.losses = TSAR_LOSS_DOWNSAMPLED;
  const src = await openTsar(await bytesOf(sines.build({ source: "test", name: "Sines", docs })));
  assert.equal(src.losses, TSAR_LOSS_DOWNSAMPLED);
  const logs = [];
  const { blob, cut, carried } = await minifyTsar(src, { log: (m) => logs.push(m) });
  assert.equal(cut, 2);
  assert.equal(carried, 0);
  const arc = await openTsar(await bytesOf(blob));
  assert.equal(arc.info.INAM, "Sines", "the strings stay");
  assert.equal(arc.losses, TSAR_LOSS_DOWNSAMPLED | TSAR_LOSS_8BIT | TSAR_LOSS_TRUNCATED | TSAR_LOSS_CUT_AFTER_LOOP | TSAR_LOSS_MORE,
    "the original's losses, and its own (§3.1): a loop made (long), a cut after the loop (looped) — announced by bit 0");
  assert.deepEqual((await readDocs(arc)).map((d) => d.name), TSAR_DOCU_NAMES, "the documents stay");
  for (const s of arc.samples) {
    assert.ok(s.frames <= 65535);
    assert.equal((await readSample(arc, s.index)).bits, 8);
  }
  // short: imported to the byte as before, at any tempo
  for (const bpm of [125, 90]) {
    const a = await programBank(src, 0, { bpm }), b = await programBank(arc, 0, { bpm });
    assert.deepEqual(b.sampleInstImage, a.sampleInstImage);
  }
  // long, unlooped: its onset, ONE long loop and a tail that fades; the loop
  // counted (ILup) so the sound lasts as the recording did; IGeo gone
  const long = await readProgram(arc, 1);
  const r = long.records[0].bytes;
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const [len, ls, le] = [u16(r, 4), u16(r, 10), u16(r, 12)];
  assert.ok(len <= 65535);
  assert.equal(r[14] & 3, 1, "the loop plays forward");
  assert.equal(len - le, 2048, "the tail follows the loop");
  assert.ok(le - ls >= 0.3 * 44100, "one long loop");
  const head = (await readSample(src, 1)).data, cutData = (await readSample(arc, arc.samples.find((s) => s.name === "long").index)).data;
  for (const f of [0, 1000, 15000]) assert.equal(cutData[f], ((head[f] >> 8) + 128) & 0xff, "the onset untouched");
  const [lup] = long.sections.filter((s) => s.fourcc === "ILup").map((s) => parseLoopsSection(s.payload));
  assert.equal(lup.length, 1);
  assert.equal(lup[0].patch, ILUP_RECORD);
  assert.equal(lup[0].guard, loopsGuard({ ptr: u32(r, 0), length: len, playStart: u16(r, 8), loopStart: ls, loopEnd: le, loopMode: r[14] }));
  assert.deepEqual(lup[0].loops.map((l) => [l.start, l.end, l.dir]), [[ls, le, 1]]);
  const passes = lup[0].loops[0].count + 1;
  assert.ok(Math.abs(ls + passes * (le - ls) + 2048 - 100000) <= (le - ls) / 2, "the passes last as long as the recording");
  assert.ok((r[16] & 0x20) !== 0, "a volume curve gives the level back");
  const last = [...Array(25).keys()].map((k) => [r[21 + 2 * k], r[22 + 2 * k]]).find(([, d]) => d === 0);
  assert.equal(last[0], 0, "and ends a note a player that loops forever would hold");
  assert.ok(!long.sections.some((s) => s.fourcc === "IGeo"), "nothing left that 16 bits cannot say");
  assert.ok(long.sections.some((s) => s.fourcc === "IFdt"), "fade times stay, for any tempo");
  // the import keeps the loop list, guarded over the fields it laid out
  for (const budget of [undefined, 40000]) {
    const doc = new Document(await programBank(arc, 1, { bpm: 125, budget }));
    const [e] = doc.loopEntries();
    assert.ok(e, `the loop list survives the import (budget ${budget})`);
    const ri = doc.instruments[1];
    assert.deepEqual(e.loops.map((l) => [l.start, l.end, l.count]), [[ri.sampleLoopStart, ri.sampleLoopEnd, passes - 1]]);
  }
  // looped inside the cut: kept, cut at the limit, its loop as it was
  const looped = (await readProgram(arc, 2)).records[0].bytes;
  assert.deepEqual([looped[10] | (looped[11] << 8), looped[12] | (looped[13] << 8)], [20000, 30000]);
  // and the window is the source's top bytes
  const full = (await readSample(src, 2)).data;
  const mini = (await readSample(arc, arc.samples.find((s) => s.frames === 65535 && s.name === "looped").index)).data;
  for (const f of [0, 777, 65534]) assert.equal(mini[f], ((full[f] >> 8) + 128) & 0xff);
});

test("import: a window too long to resample whole is given minify's loop (recipe K) — an import of the original is an import of its minified archive", async () => {
  const src = await openTsar(await bytesOf(sineArchive([
    { frames: 100000, name: "long" },                              // unlooped: counted passes, ends as the recording did
    { frames: 130000, loop: [90000, 110000], name: "far" },        // its own loop lies beyond the cut: it sustains
  ]).build({ source: "test", name: "K", docs })));
  const mini = await openTsar(await bytesOf((await minifyTsar(src)).blob));
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const rec = (bank) => bank.sampleInstImage.subarray(SAMPLEBIN_SIZE + 256, SAMPLEBIN_SIZE + 512);
  for (const i of [0, 1]) {
    for (const budget of [undefined, 40000]) {
      const logs = [];
      const got = await programBank(src, i, { bpm: 125, budget, log: (m) => logs.push(m) });
      assert.ok(logs.some((m) => /onset .* loop of/.test(m)), `${i}: recipe K made the loop (${logs.join("; ")})`);
      const r = rec(got);
      assert.ok(u16(r, 4) <= 65535 && u16(r, 4) > 0);
      assert.equal(r[14] & 3, 1, "the loop plays forward");
      assert.ok(u16(r, 12) - u16(r, 10) >= 0.2 * u16(r, 6), "one long loop");
      assert.ok((r[16] & 0x20) !== 0, "a volume curve gives the recording's level back");   // not the ten-second decay's six segments
      const doc = new Document(got);
      const entries = doc.loopEntries();
      if (i === 0) {
        assert.equal(entries.length, 1, "the unlooped sound's loop is counted");
        assert.deepEqual(entries[0].loops.map((l) => [l.start, l.end]), [[u16(r, 10), u16(r, 12)]]);
        assert.ok(entries[0].loops[0].count >= 1);
      } else assert.equal(entries.length, 0, "a sustained one is not");
      if (budget === undefined) {
        const again = await programBank(mini, i, { bpm: 125, budget });
        assert.deepEqual(again.sampleInstImage, got.sampleInstImage, `${i}: the minified archive imports as the original does`);
        assert.deepEqual(again.projSections.map((s) => [s.fourcc, [...s.payload]]), got.projSections.map((s) => [s.fourcc, [...s.payload]]));
      }
    }
  }
});

test("import: the fitted envelopes do not hang on the last digit of a host's exp and log", async (t) => {
  // Every browser's Math.exp, log and log10 round their last digit their own way.
  const src = await openTsar(await bytesOf(sineArchive([
    { frames: 100000, name: "long", env: [[0, nearestMinifloat(0.05)], [255, 0]] },
    { frames: 130000, loop: [90000, 110000], name: "far" },
  ]).build({ source: "test", name: "Host", docs })));
  const envelopes = async (i) => {
    const r = (await programBank(src, i, { bpm: 125 })).sampleInstImage.subarray(SAMPLEBIN_SIZE + 256, SAMPLEBIN_SIZE + 512);
    return [...r.subarray(15, 17), ...r.subarray(21, 71), ...r.subarray(121, 171), ...r.subarray(201, 251)];
  };
  const here = [await envelopes(0), await envelopes(1)];
  let seed = 1;
  for (const name of ["exp", "log", "log10", "sin", "cos"]) {
    const own = Math[name];
    t.mock.method(Math, name, (x) => {
      seed = (seed * 16807) % 2147483647;
      return own(x) * (1 + ((seed % 3) - 1) * 2 ** -52);
    });
  }
  for (let host = 0; host < 4; host++) {
    assert.deepEqual([await envelopes(0), await envelopes(1)], here, `host ${host}`);
  }
});

test("minify: a cut window's curve is laid onto the program's own envelope, which keeps its attack", async () => {
  // an attack of 0.05 s to full, then held
  const attack = nearestMinifloat(0.05);
  const src = await openTsar(await bytesOf(sineArchive([{ frames: 100000, name: "long", env: [[0, attack], [255, 0]] }]).build({ source: "test", name: "Env", docs })));
  const arc = await openTsar(await bytesOf((await minifyTsar(src)).blob));
  const r = (await readProgram(arc, 0)).records[0].bytes;
  assert.equal(r[14] & 0x40, 0x40, "still in 8-bit units");
  const nodes = [];
  for (let k = 0, t = 0; k < 25; k++) {
    nodes.push([t, r[21 + 2 * k]]);
    if (r[22 + 2 * k] === 0) break;
    t += MINIFLOAT_LUT[r[22 + 2 * k]];
  }
  assert.equal(nodes[0][1], 0, "the attack starts from silence");
  const top = nodes.find(([t]) => t > 0.04 && t < 0.08);
  assert.ok(top && top[1] >= 250, `full by the attack's end (${JSON.stringify(nodes.slice(0, 4))})`);
  // then the recording's fall: a sine whose amplitude falls to half by the end
  const at = (sec) => { let v = 0; for (const [t, x] of nodes) if (t <= sec) v = x; return v; };
  assert.ok(at(1.5) < at(0.5) && at(1.5) > 0.6 * at(0.5), "the level falls as the recording's does");
  assert.equal(nodes[nodes.length - 1][1], 0, "and ends");
});

test("minify the bundled GeneralUser GS: every program without a sample past the limit imports as it did", async () => {
  const src = await openTsar(new Uint8Array(gunzipSync(readFileSync(root + "assets/GeneralUser-GS.tsar.gz"))));
  const arc = await openTsar(await bytesOf((await minifyTsar(src, { docs })).blob));
  assert.equal(arc.programs.length, src.programs.length);
  let checked = 0;
  for (const p of src.programs.slice(0, 48)) {
    const prog = await readProgram(src, p.index);
    if (prog.map.some((m) => src.samples[m.sample].frames > 65535)) continue;
    const a = await programBank(src, p.index, { bpm: 140 }), b = await programBank(arc, p.index, { bpm: 140 });
    assert.deepEqual(b.sampleInstImage, a.sampleInstImage, p.name);
    assert.deepEqual(b.projSections.map((s) => [s.fourcc, [...s.payload]]), a.projSections.map((s) => [s.fourcc, [...s.payload]]), p.name);
    checked++;
  }
  assert.ok(checked > 30);
});

/** `bytes` (a version 3 archive) with a 5 GiB JUNK chunk spliced in before
 *  the samples' list, its length in ds64's table — read through a range
 *  source, as the desktop's store reads a file. */
function beyond4GiB(bytes) {
  const G = 5 * 2 ** 30;
  const dsLen = u32(bytes, 16);
  assert.equal(dsLen, 28, "the writer leaves the table empty when nothing needs it");
  let wavs = -1;
  for (let p = 20 + dsLen; p + 12 <= bytes.length;) {
    if (ascii(bytes, p) === "LIST" && ascii(bytes, p + 8) === "wavs") { wavs = p; break; }
    const n = u32(bytes, p + 4);
    p += 8 + n + (n & 1);
  }
  const head = Uint8Array.from(bytes.subarray(0, wavs));
  const tail = bytes.subarray(wavs);
  // ds64 grows by one entry: every chunk after it moves 12 bytes
  const ds = new Uint8Array(8 + 40);
  ds.set(head.subarray(12, 20 + 28));
  w32(ds, 4, 40); w32(ds, 8 + 24, 1);
  ds.set([..."JUNK"].map((c) => c.charCodeAt(0)), 8 + 28); w64(ds, 8 + 32, G);
  const body = head.subarray(20 + 28);
  const pre = new Uint8Array(12 + ds.length + body.length);
  pre.set(head.subarray(0, 12)); pre.set(ds, 12); pre.set(body, 12 + ds.length);
  const junk = new Uint8Array(8);
  junk.set([..."JUNK"].map((c) => c.charCodeAt(0))); w32(junk, 4, 0xffffffff);
  const size = pre.length + 8 + G + tail.length;
  w64(pre, 20, size - 8);
  // the indexes' offsets: programs move 12, samples 12 + the JUNK chunk
  for (let p = 12 + ds.length; p + 8 <= pre.length;) {
    const id = ascii(pre, p), n = u32(pre, p + 4);
    if (id === "tsPI" || id === "tsSI") {
      const shift = id === "tsPI" ? 12 : 12 + 8 + G;
      for (let q = p + 8; q + 20 <= p + 8 + n;) {
        w64(pre, q, u32(pre, q) + shift);
        q += 20 + (pre[q + 18] | (pre[q + 19] << 8));
      }
    }
    if (id === "LIST" && ascii(pre, p + 8) === "prgs") break;
    p += 8 + n + (n & 1);
  }
  const parts = [[0, pre], [pre.length, junk], [pre.length + 8 + G, tail]];
  return {
    size,
    async read(off, len) {
      const out = new Uint8Array(Math.max(0, Math.min(size, off + len) - off));   // the gap reads as zeros
      for (const [at, b] of parts) {
        const lo = Math.max(off, at), hi = Math.min(off + out.length, at + b.length);
        if (lo < hi) out.set(b.subarray(lo - at, hi - at), lo - off);
      }
      return out;
    },
  };
}

test("an archive past 4 GiB: U64 offsets and ds64's table", async () => {
  const doc = demo("Daisy_bell.taud");
  const slots = doc.selectableInstrumentSlots().filter((s) => tsarExportable(doc, s));
  const bytes = await bytesOf(buildTsarExport(doc, slots, { source: "Daisy_bell.taud", docs }));
  const small = await openTsar(bytes);
  const big = await openTsar(beyond4GiB(bytes));
  assert.ok(big.end > 2 ** 32);
  assert.ok(big.samples.every((s) => s.offset > 2 ** 32), "every sample lies past 4 GiB");
  assert.deepEqual(big.programs.map((p) => p.name), small.programs.map((p) => p.name));
  for (const s of small.samples) assert.deepEqual((await readSample(big, s.index)).data, (await readSample(small, s.index)).data);
  assert.deepEqual((await programBank(big, 0)).sampleInstImage, (await programBank(small, 0)).sampleInstImage);
  assert.deepEqual((await readDocs(big)).map((d) => d.name), TSAR_DOCU_NAMES, "a walk steps over the long chunk by its table entry");
  assert.equal(small.programs[0].flags & TSAR_FLAG_MULTICHANNEL, 0);
  assert.equal(parseGeometry(new Uint8Array(0)).size, 0);
});
