// Motif (item 515): articulations written in TML — `articulation NAME { … }`, named in
// music as an effect is, and saved as the `PEfc` section the Articulations tab
// edits. Whatever an articulation can do can be written: random ones, written out as
// programs, play the same when they are read back.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import { MOTIF_FOURCC, buildProject, captureCall, interpret } from "../../src/motif/build.js";
import { MotifError } from "../../src/motif/lexer.js";
import { fractionOf } from "../../src/motif/articulation.js";
import { analyze } from "../../src/motif/analysis.js";
import { highlightTML } from "../../src/motif/highlight.js";
import { Document } from "../../src/doc/document.js";
import { planIxmpCleanup } from "../../src/doc/cleanup.js";
import { TEMPLATES, TEMPLATE_ARG, template } from "../../src/doc/articulations.js";
import { tsarBank, tsarSelection } from "../../src/doc/tsarbank.js";
import { openTsar } from "../../core/format/tsar.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import * as S from "../../core/format/articulation-section.js";
import { fxPlay, fxSchedule } from "../../core/engine/articulation.js";
import { finePreset, presetForNotation } from "../../core/tuning/pitchtables.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { engineParts } from "../fixtures/engine-parts.js";
import { rng, anyArticulation } from "../fixtures/any-articulation.js";

const HEAD = (more = "") => `tml 2
song { bars: 2, bar_rows: 16${more} }
instrument SAW { wave: "saw", envelope: [[0, 60], [1, 0]] }
lane a { inst: SAW }
lane b { inst: SAW }
`;
const score = (body, more) => interpret(HEAD(more) + body);
/** The articulation a record makes, as the file gives it back. */
const made = (record, more) => {
  const [e] = score(`articulation X { ${record} }`, more).articulations;
  return S.parseArticulation(S.buildArticulation(e.fx));
};
const build = async (src, host = {}) => {
  const { doc, score: sc } = await buildProject(src, host);
  return { doc: new Document(parseTaud(await doc.toSaveBytes(3))), score: sc };
};
const cellsOf = (doc, lane = 0) => [...doc.songs[0].patterns[doc.songs[0].cues[0][lane] & 0x7fff]].map((c) => [c.effect, c.effectArg, c.effect2, c.effectArg2]);

test("what New… offers in the tab, written as a program, is the same articulation", () => {
  const written = {
    arpeggio: `chord: "major", steps: { octaves: 2 }`,
    chord: `chord: { notes: "maj7", strum: 1 }, argument: { a: { moves: "inversion", to: 5 }, b: { moves: "strum", to: 8 } }`,
    stabs: `chord: "min7", steps: { gate: 60, length: 8, table: [{ note: 1, octave: -1, gate: 100 }, none, none, "all", "rest", none, { note: "all", vol: $A0 }] }`,
    poly: `chord: "major", steps: { gate: 70, polyrhythm: { rows: 8, layers: [{ beats: 3, plays: 2 }, { beats: 2, plays: 1, octave: -1 }] } }`,
    phasing: `chord: "min7", steps: { octaves: 2, gate: 60, polyrhythm: [{ beats: 8, plays: "own_order", pan: $30 }, { beats: 8, plays: "own_order", pan: $D0, drift: 6 }] }`,
    gate: `chord: { notes: "maj7", inversion: 1 }, steps: { order: "held", length: 16, volume_shape: "alternate", volume_depth: 85, pan_shape: "there_and_back" },
      argument: { a: { moves: "volume_depth", to: 100 }, b: { moves: "pan_width", to: 100 } }`,
    delay: `chord: "major", steps: { gate: 60, table: [none, none, none, none, none, none, none, { throw: 70 }] },
      echo: { rows: 3, repeats: 5, fall: 65, ping_pong: true }, argument: { a: { moves: "fall", from: 30, to: 90 } }`,
    thrown: `chord: "min7", steps: { octaves: 2, gate: 70, length: 8, table: [{ note: 1, octave: -1, vol: 255 }] },
      dice: { chance: 80, note: 2, vol: 70, pan: 70, gate: 25, late: 12 }, argument: { a: { moves: "dice", to: 200 }, b: { moves: "chance", to: 100 } }`,
    drop: `argument: { a: { moves: "pitch", to: 4800 }, b: { moves: "volume", to: 100 } }`,
  };
  assert.deepEqual(Object.keys(written).sort(), [...TEMPLATES].sort());
  for (const n of [120, 310]) for (const kind of TEMPLATES) {
    const want = S.parseArticulation(S.buildArticulation({ ...template(kind, finePreset(presetForNotation(n))), symbol: "a", name: "X" }));
    const got = made(written[kind], `, tuning: "${n / 10}-TET"`);
    // Its fall is bent by a number (0.02), where a program says how much is left at its middle.
    if (kind === "drop") Object.assign(want.args.list[0], { over: 0, df: 0, dg: 1 });
    assert.deepEqual(got, want, `${n} ${kind}`);
  }
  const left = 1 - 1 / (Math.sqrt(0.02) + 1), drop = made(`argument: { a: { moves: "pitch", to: 4800, fade: { over: 12, curve: "exponential", halfway: ${left * 100} } } }`);
  assert.deepEqual([drop.args.list[0].df, drop.args.list[0].over, drop.args.list[0].dg.toFixed(4)], [1, 12, "0.0200"]);
});

/* ── any articulation, as a program ── */

const TARGET = { volDepth: "volume_depth", panWidth: "pan_width", echoPitch: "echo_pitch" };
const ORDER_NAMES = { updown: "up_and_down", listed: "as_written", random: "shuffled", all: "all_at_once" };
const COLUMN = { oct: "octave", deg: "degrees" };
const time = ({ unit, num, den }) => `${unit}: ${num}/${den}`;
const mark = (n) => (n >= 0 ? n + 1 : { [S.ALL]: `"all"`, [S.REST]: `"rest"`, [S.TIE]: `"hold"`, [S.ORDER]: `"next_in_order"`, [S.OWN]: `"own_order"` }[n]);
const half = (f, g) => (f === 0 ? 50 : 100 * (f === 1 ? 1 / (Math.sqrt(g) + 1) : 0.5 ** g));
const curves = ["straight", "exponential", "power", "s"];

function tableText(cells, n, key) {
  const rows = Array.from({ length: n }, (_, i) => {
    const c = cells[key(i)];
    return c ? `{ ${Object.entries(c).map(([k, v]) => `${COLUMN[k] ?? k}: ${k === "note" ? mark(v) : v}`).join(", ")} }` : "none";
  });
  return `[${rows.join(", ")}]`;
}

function asProgram(fx) {
  const note = (n) => `{ interval: ${n.mode === "key" ? n.value : `"${(n.value * 1200) / 65536}c"`}, octave: ${n.oct}, vol: ${n.vol} }`;
  const notes = (c) => `[${c.notes.filter((n) => n.on).map(note).join(", ")}]`;
  const out = [], { chord, steps: s, dice, echo, args } = fx;
  if (chord.on) {
    const [every, ...own] = chord.list, sung = (scope, of) => own.filter((c) => c.scope === scope).map((c) => `[${of(c)}, ${notes(c)}]`).join(", ");
    out.push(`chord: { notes: ${notes(every)}, keep_to_tuning: ${chord.keep}, strum: ${chord.strum}, degrees: [${sung("degree", (c) => c.degree)}], keys: [${sung("note", () => "'C4'")}] }`);
  }
  if (s.on) {
    const q = s.poly, last = Math.max(-1, ...Object.keys(s.cells).map(Number)) + 1;
    // A phrase that fits its order can still be longer by what is typed: 0, and the rows.
    const clock = q.on ? `polyrhythm: { ${time(q)}, layers: [${q.layers.map((l, i) => {
      const struck = Array.from({ length: l.beats }, (_, b) => l.marks[b] ?? (((b - l.turn) * l.hits) % l.beats + l.beats) % l.beats < l.hits);
      const hits = Object.keys(l.marks).length > 0 ? `hits: [${struck.flatMap((x, b) => (x ? [b + 1] : [])).join(", ")}]` : `hits: ${l.hits}, turn: ${l.turn}`;
      return `{ on: ${l.on}, beats: ${l.beats}, ${hits}, plays: ${mark(l.plays)}, octave: ${l.oct}, vol: ${l.vol}, pan: ${l.pan}, swing: ${l.swing}, late: ${l.late}, drift: ${l.drift}, table: ${tableText(q.cells, l.beats, (b) => `${i}.${b}`)} }`;
    }).join(", ")}] }` : `${time(s.even)}, swing: ${s.even.swing}, length: ${s.len}, table: ${tableText(s.cells, s.len ? Math.min(last, s.len) : last, String)}`;
    out.push(`steps: { order: "${ORDER_NAMES[s.order] ?? s.order}", octaves: ${s.octaves}, gate: ${s.gate}, bend: ${s.bend}, loop: ${s.loop}, whole_ticks: ${s.toTicks},
      volume_shape: "${{ flat: "level", alt: "alternate" }[s.volShape] ?? s.volShape}", volume_depth: ${s.volDepth},
      pan_shape: "${{ flat: "still", alt: "left_right", rise: "across", sweep: "there_and_back" }[s.panShape]}", pan_width: ${s.panWidth}, ${clock} }`);
    // (the shuffled order draws on the seed with the dice off)
    out.push(`dice: { on: ${dice.on}, wander: ${dice.wander}, new_each_time: ${dice.again}, seed: ${dice.seed}, chance: ${dice.chance}, ${Object.entries(dice.by).map(([k, v]) => `${COLUMN[k] ?? k}: ${v}`).join(", ")} }`);
  }
  if (echo.on) out.push(`echo: { ${time(echo)}, throw: ${echo.level}, repeats: ${echo.repeats}, fall: ${echo.fall}, pitch: ${echo.pitch}, ping_pong: ${echo.pingpong} }`);
  const widths = ["A", "B", "C", "D"].map((l) => args.alloc.split(l).length - 1);
  const controls = args.list.flatMap((m, i) => {
    if (m.target === 0 || widths[i] === 0) return [];
    const { key } = S.targetById(m.target), top = 16 ** widths[i] - 1, by = key === "swing" ? 0.01 : 1;
    if (["throw", "repeats", "fall", "echoPitch"].includes(key) && !echo.on) return []; // there it moves nothing
    const ends = m.start === 0 && m.end === 1 ? "" : `, between: [${Math.round(m.start * top)}, ${Math.round(m.end * top)}]`;
    const shape = (f, g, left) => (f === 0 ? "" : `, curve: "${curves[f]}", halfway: ${left ? 100 - half(f, g) : half(f, g)}`);
    const at = (v) => (key === "order" ? `"${ORDER_NAMES[S.ORDERS[v]] ?? S.ORDERS[v]}"` : v * by);
    return [`${"abcd"[i]}: { moves: "${TARGET[key] ?? key}", from: ${at(m.from)}, to: ${at(m.to)}, turned_round: ${m.inverse}${ends}${shape(m.f, m.g)}${m.over > 0 ? `, fade: { hold: ${m.hold}, over: ${m.over}${shape(m.df, m.dg, true)} }` : ""} }`];
  });
  if (controls.length > 0) out.push(`argument: { digits: "$${args.alloc}", ${controls.join(", ")} }`);
  return out.join(",\n  ");
}

test("any articulation can be written as a program, and plays the same", () => {
  const r = rng(77);
  let notes = 0;
  for (let i = 0; i < 400; i++) {
    const n = [120, 310, 220][i % 3], fx = anyArticulation(r, "a", { fades: true });
    fx.scale = template("arpeggio", finePreset(presetForNotation(n))).scale;
    if (fx.scale.degrees.length <= 12) for (const c of fx.chord.list) c.degree %= 12;
    for (const c of fx.chord.list) { // an interval as it is typed is as far as it says; a chord has a note at least
      for (const x of c.notes) if (x.mode !== "key") Object.assign(x, { mode: "units" });
      if (!c.notes.some((x) => x.on)) c.notes[0].on = true;
    }
    if (!fx.chord.on && !fx.steps.on && !fx.echo.on) continue;
    if (!fx.chord.on && !fx.steps.on) fx.chord = { ...fx.chord, on: true, list: S.makeArticulation().chord.list }; // an echo of the key alone
    if (Object.keys(fx.steps.cells).some((k) => +k >= (fx.steps.len || 64))) for (const k of Object.keys(fx.steps.cells)) if (+k >= fx.steps.len) delete fx.steps.cells[k];
    // A control starts and ends on digits.
    fx.args.list.forEach((m, k) => { const top = 16 ** (fx.args.alloc.split("ABCD"[k]).length - 1) - 1; if (top > 0) { m.start = Math.round(m.start * top) / top; m.end = Math.round(m.end * top) / top; } });
    const text = asProgram(fx), want = S.parseArticulation(S.buildArticulation(fx)), got = made(text, `, tuning: "${n / 10}-TET"`);
    for (const [arg, nth] of [[0, 0], [0xffff, 1], [Math.floor(r() * 65536), 2]]) {
      const play = (x) => fxSchedule(fxPlay(x, 0x5000, { arg, nth }), 60);
      const p = play(want), q = play(got);
      // (a curve is written by its middle, so it may differ in its last bits)
      assert.equal(q.length, p.length, `${i}\n${text}`);
      p.forEach((e, k) => { for (const f of Object.keys(e)) assert(e[f] === q[k][f] || Math.abs(e[f] - q[k][f]) < 0.02, `${i} ${k} ${f}: ${e[f]} ${q[k][f]}\n${text}`); });
      notes += p.length;
    }
  }
  assert(notes > 20000, String(notes));
});

/* ── in the music ── */

test("a program in the words of 6.0, `effector` and through(effector: …), builds the same bytes", async () => {
  const src = (word) => HEAD() + `
${word} ARP { chord: "min7", steps: { octaves: 2 } }
through(${word}: ARP, music: melody(a, 0, "C4:4 G4:4"), arg: $0100)
hit(b, 0, 'C4', 200, fx: ARP)
`;
  const [was, now] = await Promise.all(["effector", "articulation"].map((w) => buildProject(src(w), {})));
  // (but for the program itself, which a project keeps)
  for (const { doc } of [was, now]) doc.setSection(MOTIF_FOURCC, new Uint8Array(1));
  assert.deepEqual(Buffer.from(await was.doc.toSaveBytes(3)), Buffer.from(await now.doc.toSaveBytes(3)));
  // …and the editor knows it: its colours, its use, its place in Structure.
  const seen = (word) => {
    const a = analyze(src(word));
    return [highlightTML(src(word), a).replaceAll(word, "WORD"), a.symbols.map((s) => `${s.kind} ${s.name}`)];
  };
  assert.deepEqual(seen("effector"), seen("articulation"));
  assert.ok(seen("effector")[1].includes("articulation ARP"));
  // The word is a declaration's only where it stands as one.
  assert.equal(score("let effector = 3\nlet articulation = effector + 1\nassert(articulation == 4)").articulations.length, 0);
});

test("letters: the one asked for, else the first that is free, in the order written", async () => {
  const src = HEAD() + `
hit(a, 0, 'C4', 200, fx: LAST, arg: $1234)
hit(a, 4, 'C4', 200, "S", $7300)
fx2(a, 4, FIRST, $00FF)
fx(a, 6, MINE)
articulation FIRST { chord: "major" }
articulation MINE  { letter: "b", name: "My own", chord: "minor" }
articulation LAST  { steps: { octaves: 2 } }
`;
  const { doc } = await build(src);
  assert.deepEqual([...doc.articulations()].map(([l, f]) => `${l} ${f.name}`), ["a FIRST", "b My own", "c LAST"]);
  const c = cellsOf(doc);
  assert.deepEqual([c[0], c[4], c[6]], [[0xe3, 0x1234, 0, 0], [28, 0x7300, 0xe1, 0xff], [0xe2, 0, 0, 0]]);
  // Written in another order, the same but for the letters they are given.
  const all = Array.from({ length: 26 }, (_, i) => `articulation E${i} { chord: "major" }`).join("\n");
  assert.equal(score(all).letterArticulations().size, 26);
  assert.throws(() => score(`${all}\narticulation E26 { chord: "major" }`), /at most 26 articulations/);
});

test("a small letter in quotes is the note effect's, and one an articulation has is asked about", () => {
  const E = `articulation WAH { letter: "s", chord: "major" }\n`;
  assert.equal([...score(E + `fx(a, 0, "t", $7800)`).lanes[0].ev.values()][0].fx, 29);
  assert.throws(() => score(E + `fx(a, 0, "s", $7300)`), (e) => e instanceof MotifError && /write "S" for the one, WAH \(no quotes\)/.test(e.message));
  assert.equal([...score(E + `fx(a, 0, "S", $7300)`).lanes[0].ev.values()][0].fx, 28);
});

test("through() plays every note of a phrase through one, wherever a column is free", () => {
  const cells = (body, more) => {
    const sc = score(`articulation E { chord: "major" }\n${body}`, more);
    return [...sc.lanes[0].ev].sort((p, q) => p[0] - q[0]).map(([r, c]) => [r, c.fx?.id ?? c.fx ?? null, c.arg ?? null, c.fx2?.id ?? c.fx2 ?? null, c.arg2 ?? null]);
  };
  const line = `stack(melody(a, 0, "C4:4 ~E4:2 r:2 G4:4", vol: 60), fx(a, 8, "S", $7300))`;
  assert.deepEqual(cells(`through(E, ${line}, $0102)`), [
    [0, "E", 0x102, null, null], [4, 16, 274, null, null], [6, null, null, null, null], [8, 28, 0x7300, "E", 0x102], [12, null, null, null, null],
  ]);
  // Its argument worked out from each note; none leaves one as it was.
  assert.deepEqual(cells(`through(E, melody(a, 0, "C4:4 E4:4 G4:4"), fn(c) => if c.note == 'E4' then none else c.row * 16)`).map((c) => c.slice(1, 3)),
    [["E", 0], [null, null], ["E", 128], [null, null]]);
  // A vibrato fitted later steps round it.
  assert.deepEqual(cells(`through(E, melody(a, 0, "C4:6v"))`).slice(0, 3), [[0, "E", 0, null, null], [2, 17, 0x7d14, null, null], [3, 17, 0, null, null]]);
  assert.throws(() => cells(`through(E, ${line})`, ", format: 2"), /no effect column free for E on row 8/);
  assert.throws(() => cells(`through("E", ${line})`), /declared with articulation NAME/);
});

test("read back, a cell's articulation is the articulation; reversed and stretched, each keeps its argument", () => {
  const src = `articulation E { chord: "major", argument: { a: { moves: "gate", to: 100 } } }
let M = stack(hit(a, 0, 'C4', 200, E, $1000), fx(a, 1, E, $2000), fx(a, 2, E, 0), fx(a, 3, E, $4000))
let H = cells(M)[0]
assert(H.fx == E and H.arg == $1000 and "\${H.fx}" == "articulation E" and type(H.fx) == "articulation")
`;
  const args = (x) => [...score(src + x).lanes[0].ev].sort((p, q) => p[0] - q[0]).map(([r, c]) => [r, c.arg]);
  assert.deepEqual(args("M"), [[0, 0x1000], [1, 0x2000], [2, 0], [3, 0x4000]]);
  // An argument of 0 is not the last one over again, as a vibrato's is.
  assert.deepEqual(args("reverse(M)"), [[0, 0x1000], [1, 0x4000], [2, 0], [3, 0x2000]]);
  assert.deepEqual(args("stretch(M, 2)"), [[0, 0x1000], [2, 0x2000], [3, 0x2000], [4, 0], [5, 0], [6, 0x4000], [7, 0x4000]]);
});

test("a lane's pan takes the second column where an articulation has the first", async () => {
  const src = (more = "", extra = "") => HEAD(more).replace("lane a { inst: SAW }", "lane a { inst: SAW, pan: $60 }") + `articulation E { chord: "major" }\nhit(a, 0, 'C4', 60, E)\n${extra}`;
  assert.deepEqual(cellsOf((await build(src())).doc)[0], [0xe1, 0, 28, 0x8060]);
  await assert.rejects(build(src("", `fx2(a, 0, "T", $7800)`)), /two different effects/);
  await assert.rejects(build(src(", format: 2")), /two different effects/);
});

test("degrees and keys are counted in the articulation's own notation", () => {
  const PELOG = `let PELOG = { name: "Pelog", cents: [0, 120, 270, 540, 670, 785, 950], names: ["C", "D", "E", "F", "G", "A", "B"] }
instrument GONG { wave: "triangle", notation: PELOG }
`;
  const of = (body) => score(PELOG + body, `, tuning: "31-TET"`).articulations[0].fx;
  const own = of(`articulation X { notation: GONG, chord: { notes: [0, 2, 4], degrees: { D: [0, 3] }, keys: { "E4": "major" } } }`);
  assert.deepEqual([own.scale.period, own.scale.degrees[2]], [65536, Math.round((270 * 65536) / 1200)]);
  assert.deepEqual(own.chord.list.map((c) => [c.scope, c.degree, c.pitch]), [["every", 0, 0], ["degree", 1, 0], ["note", 0, 0x50000 + 14746]]);
  const song = of(`articulation X { chord: { keys: [['E4', "minor"], [note("E4", GONG), "major"]], degrees: [["Dp", "dim"], [30, "aug"]] } }`);
  assert.equal(song.scale.degrees.length, 31);
  assert.deepEqual(song.chord.list.slice(1).map((c) => [c.scope, c.degree, c.pitch]), [["degree", 4, 0], ["degree", 30, 0], ["note", 0, 0x50000 + Math.round((10 * 65536) / 31)], ["note", 0, 0x50000 + 14746]]);
  assert.throws(() => of(`articulation X { notation: "General MIDI drums", chord: "major" }`), /has drums, not degrees/);
});

test("the program's articulations are what the engine plays, in either format", async () => {
  for (const format of [3, 2]) {
    const { doc, score: sc } = await build(`tml 2
song { bars: 1, format: ${format} }
articulation ARP { chord: "min7", steps: { order: "up_and_down", rows: 2/3, gate: 50 }, argument: { a: { moves: "octave", to: 2 } } }
instrument SAW { wave: "saw" }
lane a { inst: SAW }
hit(a, 0, 'D4', ${format === 3 ? 200 : 50}, ARP, $FFFF)`);
    const eng = new TaudEngine();
    loadIntoEngine(eng, doc.wideCells === (format === 3) ? parseTaud(await doc.toSaveBytes(3)) : doc, 0);
    eng.setCuePosition(0, 0);
    eng.play(0);
    const P = engineParts(eng), buf = new Uint8Array(TRACKER_CHUNK * 2), log = [];
    for (let n = 0; n < 96000; n += TRACKER_CHUNK) { eng.renderChunk(0, buf); log.push(...P.fxLog()); }
    const struck = log.filter((e) => e.kind === "note").map((e) => e.note), key = sc.tuning.word(sc.tuning.parse("D4"));
    const want = fxSchedule(fxPlay(sc.articulations[0].fx, key, { arg: 0xffff }), 60).filter((e) => e.kind === "note").map((e) => e.note);
    assert(struck.length >= want.length && want.length > 10, `${struck.length} ${want.length}`);
    struck.slice(0, want.length).forEach((x, i) => assert(Math.abs(x - want[i]) < 1e-6, `format ${format}, strike ${i}: ${x} ${want[i]}`));
  }
});

test("a build keeps, and re-tunes, the zones an articulation strikes", async () => {
  const arc = await openTsar(new Uint8Array(gunzipSync(readFileSync(new URL("../../assets/GeneralUser-GS.tsar.gz", import.meta.url)))));
  let bank = null;
  const host = { sf2Bank: async (selection, { bpm }) => {
    const { doc } = await tsarBank(arc, tsarSelection(arc, selection), { bpm, fold: true, keepLevels: true });
    bank = new Document(parseTaud(doc.toBytes()));
    return { sampleInstImage: doc.sampleInstImage, ixmp: doc.ixmp, projSections: doc.projSections };
  } };
  const song = (fx) => `tml 2
song { bars: 2, retune: ${fx !== ""} }
articulation ARP { chord: { notes: "min7", keep_to_tuning: false }, steps: { octaves: 3, rows: 1/2 }, dice: { octave: 1, cents: 20 } }
instrument EP { bank: 0, program: 0 }
lane a { inst: EP }
hit(a, 0, 'C4', 200${fx})
${fx === "" ? "" : "fx(a, 8, ARP, $8000)"}`;
  const zones = (doc) => doc.instruments.flatMap((i) => i.extraPatches ?? []);
  const plain = await build(song(""), host), whole = zones(bank).length, { doc, score: sc } = await build(song(", ARP"), host);
  assert(zones(plain.doc).length < zones(doc).length && zones(doc).length < whole, `${zones(plain.doc).length} ${zones(doc).length} ${whole}`);
  // Every note it strikes sounds the sample it would with nothing taken out.
  const key = (d, slot, note, vol) => {
    const inst = d.instruments[slot], of = (s, n) => { const p = d.instruments[s].resolvePatch(n, vol); return p ? `${s}:${p.pitchStart}/${p.volumeStart}/${p.sampleLength}` : `${s}:-`; };
    return inst.isMeta ? inst.resolveMetaLayers(note, vol).map((l) => of(l.instIdx & 0x3ff, note + l.detune)).join() : of(slot, note);
  };
  const slot = sc.instruments[0].slot;
  let n = 0;
  for (let nth = 0; nth < 4; nth++) for (const e of fxSchedule(fxPlay(sc.articulations[0].fx, 0x5000, { arg: 0, nth }), 192)) {
    if (e.kind !== "note") continue;
    for (const vol of [10, 31, 50, 63]) { assert.equal(key(doc, slot, e.note, vol), key(bank, 1, e.note, vol)); n++; }
  }
  assert(n > 100);
  assert(planIxmpCleanup(doc).noop, "Housekeeping has nothing to take out after it");
});

test("a preview takes the program's articulations with it, and its cells say their letters", () => {
  const src = HEAD() + `articulation E { letter: "k", chord: "major" }\nhit(a, 0, 'C4', 200, E, 7)\n`;
  const cap = captureCall(src, src.indexOf("hit(a"));
  assert.deepEqual([cap.lanes[0].cells[0][1].fx, cap.lanes[0].cells[0][1].arg], [0xeb, 7]);
  assert.deepEqual([...S.parseArticulationSection(cap.articulations).keys()], ["k"]);
  assert.doesNotThrow(() => structuredClone(cap));
  assert.equal(captureCall(HEAD() + `hit(a, 0, 'C4')`, HEAD().length).articulations, null);
});

test("the editor knows the declaration, its name and its uses", () => {
  const src = HEAD() + `articulation WAH { name: "Wah wah", chord: "major" }\nhit(a, 0, 'C4', 200, WAH)\nfn articulation(x) => x\n`;
  const an = analyze(src);
  assert(an.ok);
  assert.deepEqual(an.structure.filter((i) => i.kind === "articulation").map((i) => [i.name, i.detail]), [["WAH", "Wah wah"]]);
  assert.equal(an.occ.filter((o) => o.sym.kind === "articulation").length, 2);
  assert.equal((highlightTML(src, an).match(/<span class="t-name">WAH<\/span>/g) ?? []).length, 2);
  assert.match(highlightTML(src, an), /<span class="t-decl">articulation<\/span>/);
});

test("a time is kept as the fraction it was written as", () => {
  for (const [v, num, den] of [[1 / 2, 1, 2], [1 / 3, 1, 3], [0.1 + 0.2, 3, 10], [7 / 12, 7, 12], [120.5, 241, 2], [65535, 65535, 1], [3, 3, 1], [1 / 65535, 1, 65535]]) {
    assert.deepEqual(fractionOf(v, "it"), { num, den }, String(v));
  }
  const pi = fractionOf(Math.PI, "it");
  assert(Math.abs(pi.num / pi.den - Math.PI) < 1e-6);
  for (const v of [0, -1, 65536, 1e-9, Infinity]) assert.throws(() => fractionOf(v, "it"), /above 0 and at most 65535/, String(v));
});

test("an articulation says what is wrong with it", () => {
  const err = (record, more) => { try { made(record, more); } catch (e) { if (e instanceof MotifError) return e.message; throw e; } assert.fail(`${record} is no error`); };
  for (const [record, says] of [
    [`name: "x"`, /does nothing/],
    [`chrod: "major"`, /no option "chrod" \(did you mean "chord"\?\)/],
    [`letter: "A", chord: "major"`, /one small letter/],
    [`chord: "majr"`, /no chord "majr" \(did you mean "major"\?\)/],
    [`chord: { notes: "major", inversion: 3 }`, /inversions 0…2, not 3/],
    [`chord: { notes: [0, 4], inversion: 1 }`, /inversion is a library chord's/],
    [`chord: [3/2]`, /a ratio in quotes .*not 1\.5/],
    [`chord: [0, 1, 2, 3, 4, 5, 6]`, /1…6 notes, not 7/],
    [`chord: { degrees: { H: "major" } }`, /"H" is not a degree/],
    [`chord: { degrees: [[12, "major"]] }`, /degrees 0…11, not 12/],
    [`chord: { keys: [["C4", "major"], ['C4', "minor"]] }`, /the key C4 two chords/],
    [`steps: { rows: 1, ticks: 2 }`, /in rows or in ticks/],
    [`steps: { rows: 0 }`, /above 0/],
    [`steps: { gate: 0 }`, /gate must be 1…100/],
    [`steps: { length: 2, table: "1 2 3" }`, /3 rows, more than its length of 2/],
    [`steps: { table: "1 x" }`, /row 2 is a note of the chord/],
    [`steps: { table: [{ note: 0 }] }`, /1 \(the lowest\) to 240/],
    [`steps: { swing: 0.6, polyrhythm: "3:2" }`, /swing is for even steps/],
    [`steps: { polyrhythm: "3:" }`, /not a ratio/],
    [`steps: { polyrhythm: [{ beats: 4, hits: [5] }] }`, /1…4, not 5/],
    [`steps: { polyrhythm: [{ beats: 4, hits: [1], turn: 1 }] }`, /are not turned/],
    [`steps: { polyrhythm: [{ beats: 2, table: "1 2 3" }] }`, /at most 2 rows here/],
    [`chord: "major", dice: { note: 1 }`, /dice move its steps/],
    [`chord: "major", argument: {}`, /moves nothing/],
    [`chord: "major", argument: { digits: "ABAB", a: { moves: "gate", to: 1 } }`, /"\$AABC"/],
    [`chord: "major", argument: { digits: "AABB", c: { moves: "strum", to: 1 } }`, /no digit in "\$AABB"/],
    [`chord: "major", argument: { a: { moves: "fall", to: 1 } }`, /no echo/],
    [`argument: { a: { moves: "strum", to: 1 } }`, /needs a chord or steps/],
    [`argument: { a: { moves: "pitch" } }`, /needs to/],
    [`argument: { a: { moves: "volume", to: 500 } }`, /to must be 0…400 \(%\), not 500/],
    [`argument: { a: { moves: "volume", to: 50 }, b: { moves: "pitch", to: 1, between: [0, $100] } }`, /0…255, not 256/],
    [`argument: { a: { moves: "volume", to: 50, fade: { hold: 3 } } }`, /needs over/],
  ]) assert.match(err(record), says, record);
  assert.throws(() => score(`articulation X { letter: "q", chord: "major" }\narticulation Y { letter: "q", chord: "major" }`), /Y: the letter "q" is articulation X's/);
  assert.throws(() => interpret(`tml 1\nsong { bars: 1 }\narticulation X { chord: "major" }`), /for tml 2/);
});
