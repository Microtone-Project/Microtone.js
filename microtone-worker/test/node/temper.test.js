// The calculator's Temper and Compare tools (item 530): src/calc/lattice.js,
// temper.js and measure.js. The Xenharmonic Wiki's printed temperaments (its
// page "Subgroup temperaments", kept in tsvm reference_materials/
// xenharmonics/), and laws that hold for every lattice where it prints none.

import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../../src/calc/lattice.js";
import * as T from "../../src/calc/temper.js";
import * as M from "../../src/calc/measure.js";
import * as P from "../../src/calc/plane.js";
import * as V from "../../src/calc/vals.js";
import { COMMAS } from "../../src/calc/commas.js";
import { evaluate } from "../../src/calc/expr.js";
import { inBasis, parseBasis } from "../../src/calc/monzo.js";
import { centsOf, exponentsOf } from "../../src/calc/number.js";
import { mulberry32 } from "../../../core/tuning/timbre.js";

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what ?? ""} ${a} is not ${b}`);
const big = (rows) => rows.map((r) => r.map(BigInt));
const commas = (text, basis) => T.fromCommas(T.splitList(text).map((x) => T.readRow(x, basis).row), basis);
const vals = (text, basis) => T.fromVals(T.splitList(text).map((x) => T.readVal(x, basis)), basis);
const texts = (t) => t.commas.map((r) => T.rowText(r, t.basis));
const size = (t, interval) => T.tempers(t, T.readInterval(interval, t.basis).monzo).cents;

test("lattices: one way to write each, and the rows that come to nothing", () => {
  const rnd = mulberry32(530), int = (n) => Math.floor(rnd() * n);
  for (let round = 0; round < 400; round++) {
    const n = 2 + int(6), m = 1 + int(n), rows = Array.from({ length: m }, () => Array.from({ length: n }, () => BigInt(int(19) - 9)));
    const h = L.hermite(rows);
    // Any mixture of the rows that can be undone is the same lattice.
    const mixed = rows.map((r) => r.slice());
    for (let k = 0; k < 8 && m > 1; k++) {
      const i = int(m), j = (i + 1 + int(m - 1)) % m, f = BigInt(int(7) - 3);
      mixed[i] = mixed[i].map((x, c) => x + f * mixed[j][c]);
    }
    assert.deepEqual(L.hermite(mixed.reverse()), h);
    const out = L.kernel(rows, n);
    assert.equal(out.length, n - h.length, "rank and null space make up the whole");
    for (const k of out) for (const r of rows) assert.equal(L.dot(k, r), 0n);
    assert.equal(L.index(out), 1n, "and nothing between its rows is missing");
    // The null space of the null space is the lattice, filled up.
    const whole = L.hermite(L.kernel(out, n));
    assert.equal(whole.length, h.length);
    assert.deepEqual(L.hermite([...whole, ...rows]), whole);
    assert.equal(L.index(h) === 1n, String(whole) === String(h));
    // A way to every sum, and none to what is out of reach.
    const x = Array.from({ length: n }, () => BigInt(int(9) - 4)), want = rows.map((r) => L.dot(r, x));
    assert.deepEqual(rows.map((r) => L.dot(r, L.solve(rows, want, n))), want);
  }
  assert.equal(L.solve([[2n, 4n]], [3n], 2), null);
  assert.equal(L.index([[1n, 2n], [2n, 4n]]), 0n, "rows that are not independent");
});

test("short rows: the same lattice, and no shorter one to be found by hand", () => {
  const rnd = mulberry32(531), int = (n) => Math.floor(rnd() * n), sizes = [1, 1.585, 2.322, 2.807, 3.459, 3.7];
  const length = (r) => Math.hypot(...r.map((x, i) => Number(x) * sizes[i]));
  for (let round = 0; round < 150; round++) {
    const n = 3 + int(4), m = 2 + int(2), rows = L.hermite(Array.from({ length: m }, () => Array.from({ length: n }, () => BigInt(int(41) - 20))));
    if (rows.length < 2) continue;
    // Made long on purpose, as what comes out of a null space is.
    const long = rows.map((r) => r.slice());
    for (let k = 0; k < 12; k++) { const i = k % long.length, j = (k + 1) % long.length; long[i] = long[i].map((x, c) => x + BigInt(5 + k) * long[j][c]); }
    const short = L.lll(long, sizes);
    assert.deepEqual(L.hermite(short), L.hermite(rows));
    const measure = (r) => r.reduce((s, x, i) => s + Math.abs(Number(x)) * sizes[i], 0), best = L.simplest(short, measure);
    assert.deepEqual(L.hermite(best), L.hermite(rows), "the simplest rows make it too");
    for (let i = 1; i < best.length; i++) assert.ok(measure(best[i - 1]) <= measure(best[i]) + 1e-9);
    // Of two rows lll() finds the shortest there is, near enough; look round.
    if (rows.length === 2) {
      let least = Infinity;
      for (let a = -6n; a <= 6n; a++) for (let b = -6n; b <= 6n; b++) if (a || b) least = Math.min(least, length(short[0].map((x, c) => a * x + b * short[1][c])));
      assert.ok(length(short[0]) <= least * 1.0051, `${length(short[0])} against ${least}`);
    }
    // nearestTo: whatever is added of the lattice, it comes back to as little.
    const row = Array.from({ length: n }, () => BigInt(int(7) - 3)), far = row.map((x, c) => x + 1000003n * rows[0][c] - 777n * rows[1][c]);
    near(measure(L.nearestTo(far, short, sizes, measure)), measure(L.nearestTo(row, short, sizes, measure)), 1e-6);
  }
});

test("the temperaments the wiki prints: mapping, tuning and equal tunings", () => {
  // [subgroup, comma list, mapping, an interval, its CWE size, some of its equal tunings]
  for (const [subgroup, list, mapping, interval, cents, tunings] of [
    ["2.3.25", "2048/2025", "1 0 11|0 1 -4", "3/2", 704.9585, [12, 17, 46, 63, 80]],
    ["2.3.25.7", "50/49 64/63", "1 0 11 6|0 1 -4 -2", "3/2", 707.3438, [5, 12, 17]],
    ["2.3.7.11/5.13", "169/168 540/539 729/728", "1 0 -3 8 0|0 3 11 -13 7", "13/9", 633.5546, [17, 36]],
    ["2.3.35.11.19", "29282/29241 42875/42768 885115/884736", "4 5 18 13 18|0 8 15 5 -6", "36/35", 50.2947, [24]],
    ["2.3.7/5", "50/49", "2 0 1|0 1 0", "3/2", 702.4574, [2, 6, 8, 10, 12, 34]],
    ["2.3.7/5.11/5.13/5", "196/195 352/351 364/363", "1 0 10 17 22|0 1 -6 -10 -13", "3/2", 703.4225, [12, 17, 29]],
    ["2.3.11.13/5", "243/242 676/675", "2 0 -1 -2|0 2 5 3", "26/15", 950.6776, [10, 14, 24, 82, 106, 130, 154]],
    ["2.3.11/7", "256/243", "5 8 0|0 0 1", "11/7", 784.967, [15, 20]],
    ["2.9.5.7.11.13", "100/99 144/143 225/224 245/242", "1 0 15 25 32 -28|0 1 -4 -7 -9 10", "9/8", 204.4234, []],
    ["2.9.15.7", "225/224 245/243", "1 0 2 -1|0 5 3 6", "14/9", 760.9151, []],
    ["2.9.7.11", "99/98 9317/9216", "1 0 1 3|0 7 4 1", "11/8", 542.8446, []],
    ["4.6.5", "81/80", "1 0 -4|0 1 4", "3/2", 696.6512, []],
    ["2.5/3.7/3", "3125/3087", "1 0 0|0 3 5", "25/21", 293.7395, []],
    ["2.9/5.9/7", "250047/250000", "3 0 -4|0 1 2", "10/9", 182.4612, []],
    ["2.7/5.11/5.13/5", "847/845 1001/1000", "1 -2 3 2|0 4 -3 -1", "20/13", 745.4431, []],
    ["3/2.5/2.7/2.11/2.13/2", "275/273 1232/1215 1323/1300", "1 3 4 4 5|0 -4 -5 1 -2", "15/14", 129.6034, []],
    ["3/2.7.13", "87808/85293", "1 0 -8|0 1 3", "112/81", 543.8799, []],
    ["5/2.7.11", "341796875/329832448", "1 -1 2|0 5 1", "44/25", 991.657, []],
  ]) {
    const basis = parseBasis(subgroup), t = commas(list, basis), printed = big(mapping.split("|").map((r) => r.split(" ")));
    assert.deepEqual(t.normal, L.hermite(printed), `${subgroup} ${list}`);
    near(size(t, interval), cents, 0.00051, `${subgroup} ${list}: ${interval}`);
    const all = T.tuningsOf(t);
    for (const n of tunings) assert.ok(all.includes(n), `${subgroup}: ${n}`);
  }
});

test("one temperament, whichever way it is come by", () => {
  const five = parseBasis("5"), seven = parseBasis("7");
  const same = (a, b) => assert.deepEqual(a.normal, b.normal);
  // "It has an equal-temperament join of 12 & 17"; meantone is 12 & 19.
  same(commas("2048/2025", parseBasis("2.3.25")), vals("12 & 17", parseBasis("2.3.25")));
  same(commas("81/80", five), vals("12 & 19", five));
  same(commas("81/80, 126/125", seven), vals("19 & 31", seven));
  same(commas("81/80 126/125", seven), commas("225/224; 3136/3125", seven));
  assert.notDeepEqual(commas("81/80, 126/125", seven).normal, commas("81/80, 36/35", seven).normal);
  assert.deepEqual(texts(vals("12", five)), ["81/80", "128/125"]);
  assert.deepEqual(texts(vals("24 36", five)), ["81/80", "128/125"], "what two agree on twice over");
  assert.deepEqual(texts(vals("31", seven)), ["81/80", "126/125", "1029/1024"]);
  assert.deepEqual(vals("<12 19 28] <0 1 4]", five).normal, commas("81/80", five).normal, "rows of a mapping are vals too");
  // Random handfuls of the commas there are: named by vals, and back again.
  const rnd = mulberry32(532), int = (n) => Math.floor(rnd() * n);
  let whole = 0;
  for (let round = 0; round < 250; round++) {
    const limit = [5, 7, 11, 13, 19][int(5)], basis = parseBasis(String(limit)), pool = COMMAS.filter((c) => c.limit <= limit);
    const list = Array.from({ length: 1 + int(basis.length - 1) }, () => pool[int(pool.length)].text).join(", ");
    let t;
    try { t = commas(list, basis); } catch (e) { assert.ok(["allOut", "periodOut"].includes(e.code), e.stack); continue; }
    whole++;
    same(t, vals(T.valsOf(t).join(" & "), basis));
    same(t, commas(texts(t).join(", "), basis));
    assert.equal(L.index(t.normal), 1n);
    assert.equal(t.commas.length + t.rank, basis.length);
    const named = T.namedCommas(t).map((c) => c.text);
    for (const text of T.splitList(list)) {
      assert.ok(named.includes(text), text);
      const { row, value } = T.readRow(text, basis), { out, cents } = T.tempers(t, inBasis(value, basis));
      assert.ok(out && Math.abs(cents) < 1e-6);
      const parts = T.madeOf(row, t.commas);
      assert.deepEqual(row.map((_, i) => t.commas.reduce((s, c, k) => s + parts[k] * c[i], 0n)), row, "made of the simplest ones");
    }
    // The mapping shown is the one kept, said with the generators beside it.
    assert.deepEqual(L.hermite(t.mapping), t.normal);
    t.generators.forEach((g, i) => {
      assert.deepEqual(t.mapping.map((r) => L.dot(r, g.row)), t.mapping.map((_, k) => (k === i ? 1n : 0n)), "each is one of itself");
      if (i > 0) assert.ok(g.cents > -1e-6 && g.cents < t.generators[0].cents + 1e-6, "and within the period");
    });
    basis.forEach((b, c) => near(t.primes[c].cents, 1200 * b.log2 + t.primes[c].error, 1e-5));
  }
  assert.ok(whole > 150, `${whole}`);
});

test("the tuning is the best there is with a pure octave", () => {
  const seven = parseBasis("7"), l = seven.map((b) => b.log2);
  // CWE as its definition has it over the primes themselves.
  const length = (t, moved) => {
    const e = l.map((x, c) => t.mapping.reduce((s, r, i) => s + Number(r[c]) * (t.generators[i].cents + (moved[i] ?? 0)), 0) / 1200 / x - 1);
    return e.reduce((s, x) => s + x * x, 0) - e.reduce((s, x) => s + x, 0) ** 2 / (e.length + 1);
  };
  for (const list of ["81/80, 126/125", "225/224", "50/49 64/63", "2401/2400 4375/4374"]) {
    const t = commas(list, seven), own = length(t, []);
    near(t.primes[0].error, 0, 0);
    for (let i = 1; i < t.rank; i++) for (const d of [-0.05, 0.05]) assert.ok(length(t, { [i]: d }) > own, list);
  }
  // Of one val it says what the Vals tool does.
  for (const n of [12, 19, 31, 53]) {
    const t = vals(String(n), seven), q = V.valQuality(V.patentVal(n, seven), seven);
    near(t.error, q.error, 1e-9);
    near(t.equave, q.equave, 1e-9);
    near(t.generators[0].cents, 1200 / n, 1e-9);
  }
  const meantone = commas("81/80", parseBasis("5"));
  assert.equal(T.rowText(meantone.generators[1].row, meantone.basis), "3/2");
  assert.equal(T.chainFor(meantone), 5, "F C G D A: 1, 3 and 5 over one note");
  assert.equal(T.chainFor(commas("2048/2025", parseBasis("5"))), 8);
  assert.equal(T.chainFor(commas("225/224", seven)), null);
});

test("vals nobody would mean are worked out all the same, or refused", () => {
  // A mapping of several has numbers far past what a double holds.
  const basis = parseBasis("47"), rnd = mulberry32(534), int = (n) => Math.floor(rnd() * n);
  const odd = (many) => Array.from({ length: many }, () => basis.map(() => 1 + int(99999)));
  for (const many of [1, 2, 3, 4, 5, 6, 7, 8]) for (let round = 0; round < 4; round++) {
    const list = odd(many), t = T.fromVals(list, basis);
    assert.equal(t.rank, many);
    for (const v of list) for (const c of t.commas) assert.equal(L.dot(c, v.map(BigInt)), 0n);
    assert.equal(t.primes[0].error, 0);
    for (const g of t.generators.slice(1)) assert.ok(g.cents > -1e-3 && g.cents < t.generators[0].cents + 1e-3, `${many}: ${g.cents}`);
    for (const c of t.commas) near(c.reduce((s, k, i) => s + Number(k) * t.primes[i].cents, 0), 0, 1e-3, "a comma comes to nothing");
    assert.deepEqual(L.hermite(t.mapping), t.normal);
  }
  // With hardly a comma left between them its exponents have dozens of figures.
  for (const many of [12, 14]) assert.throws(() => T.fromVals(odd(many), basis), { code: "tooBig" });
});

test("commas that add nothing, or say only half", () => {
  const basis = parseBasis("5"), list = (text) => T.splitList(text).map((x) => T.readRow(x, basis));
  assert.deepEqual(T.dependent(list("81/80, 128/125, 648/625, 1/1")), [{ at: 2, parts: [[0, 1n, 1n], [1, 1n, 1n]] }, { at: 3, parts: [] }]);
  assert.deepEqual(T.dependent(list("81/80 128/125")), []);
  const square = list("(81/80)^2").map((c) => c.row);
  assert.equal(T.torsion(square), 2);
  assert.equal(T.torsion(list("81/80 128/125").map((c) => c.row)), 1);
  assert.deepEqual(texts(T.fromCommas(square, basis)), ["81/80"], "what is a unison twice is one once");
  const { counts, out } = T.tempers(commas("81/80", basis), T.readInterval("5/4", basis).monzo);
  assert.deepEqual([out, counts.map((c) => Number(c.n))], [false, [-2, 4]], "four fifths less two octaves");
});

test("the picture: which ratios are one note", () => {
  const five = parseBasis("5"), own = (p) => p.cells.filter((c) => c.own).map((c) => c.name).sort();
  const twelve = P.plane(vals("12", five));
  assert.deepEqual(own(twelve), ["1", "15/8", "16/15", "16/9", "3/2", "4/3", "45/32", "5/3", "5/4", "6/5", "8/5", "9/8"], "twelve notes by their simplest names");
  assert.deepEqual([twelve.closes, twelve.commas.map((c) => [c.text, c.x, c.y])], [12, [["81/80", 4, -1], ["128/125", 0, -3]]]);
  assert.equal(P.plane(commas("81/80", five)).closes, null, "a strip has no end");
  const three = P.plane(commas("531441/524288", parseBasis("2.3")));
  assert.deepEqual([three.x, three.y, three.closes], [12, 0, 12], "one number alone: a row");
  // Commas with a third number in them lead out of the plane, and two may lead back.
  const seven = commas("81/80, 126/125", parseBasis("7"));
  assert.deepEqual(P.plane(seven, 1, 2).commas.map((c) => c.text), ["81/80"]);
  assert.deepEqual(P.plane(seven, 1, 3).commas.map((c) => [c.text, c.inside]), [["59049/57344", false]]);
  const row = (text, t) => T.readRow(text, t.basis).row;
  assert.equal(P.noteOf(seven, row("7/4", seven)), P.noteOf(seven, row("225/128", seven)), "7/4 is ten fifths");
  assert.equal(P.noteOf(seven, row("5/4", seven)), P.noteOf(seven, row("5/1", seven)), "whatever the octave");
  assert.notEqual(P.noteOf(seven, row("7/4", seven)), P.noteOf(seven, row("9/5", seven)));
  assert.deepEqual([P.placeOf(row("45/32", seven), 1, 2), P.placeOf(row("7/4", seven), 1, 2)], [{ x: 2, y: 1 }, null]);

  const rnd = mulberry32(535), int = (n) => Math.floor(rnd() * n);
  let closed = 0;
  for (let round = 0; round < 120; round++) {
    const basis = parseBasis(["5", "7", "11", "2.3.13/5", "3.5.7", "2.9.5"][int(6)]), n = basis.length, l = basis.map((b) => b.log2);
    const many = 1 + int(n - 1), t = T.fromVals(Array.from({ length: many }, () => V.patentVal(5 + int(50), basis)), basis);
    const up = 2 + int(n - 2), p = P.plane(t, 1, up), weigh = (c) => Math.abs(c.x) * l[1] + Math.abs(c.y) * l[up];
    assert.equal(p.cells.length, (2 * p.x + 1) * (2 * p.y + 1));
    // Two cells are one note exactly where the commas of the plane, and
    // octaves, make up what is between them.
    const lattice = [...p.commas.map((c) => c.row), basis.map((_, i) => (i === 0 ? 1n : 0n))], size = L.hermite(lattice).length;
    for (const c of p.commas) assert.ok(T.tempers(t, c.row.map((k) => [k, 1n])).out);
    for (let k = 0; k < 40; k++) {
      const a = p.cells[int(p.cells.length)], b = p.cells[int(p.cells.length)], between = a.row.map((x, i) => x - b.row[i]);
      const made = L.solve(basis.map((_, i) => lattice.map((r) => r[i])), between, lattice.length) !== null;
      assert.equal(a.note === b.note, made);
    }
    assert.equal(size, lattice.length);
    const notes = new Map();
    for (const c of p.cells) {
      const cents = c.row.reduce((s, k, i) => s + Number(k) * l[i], 0);
      assert.ok(cents > -1e-9 && cents < l[0], "brought into the octave");
      assert.equal(c.own, T.rowText(c.row, basis, "⟩") === c.name, "solid where the name is its own");
      if (!notes.has(c.note)) notes.set(c.note, { name: c.name, least: Infinity, own: Infinity });
      const x = notes.get(c.note);
      assert.equal(x.name, c.name, "one name to a note");
      x.least = Math.min(x.least, weigh(c));
      if (c.own) x.own = weigh(c);
    }
    for (const x of notes.values()) assert.ok(x.own === Infinity || x.own <= x.least + 1e-9, "and none in sight is simpler");
    if (p.closes !== null) {
      closed++;
      const all = new Set();
      for (let x = 0; x < p.closes; x++) for (let y = 0; y < p.closes; y++) { const r = basis.map(() => 0n); r[1] = BigInt(x); r[up] = BigInt(y); all.add(P.noteOf(t, r)); }
      assert.equal(all.size, p.closes);
    }
  }
  assert.ok(closed > 20, `${closed}`);
});

test("what is typed, and what is wrong with it", () => {
  assert.deepEqual(T.splitList("81/80, [-4 4 -1>;12 & 17[^5, v7] <12 19 28]"), ["81/80", "[-4 4 -1>", "12", "17[^5, v7]", "<12 19 28]"]);
  assert.deepEqual(T.splitList("|-4 4 -1> 5/4 |-1 1⟩, <12 19|-1 1> <12 19]|-1 1>"), ["|-4 4 -1>", "5/4", "|-1 1⟩", "<12 19|-1 1>", "<12 19]|-1 1>"]);
  assert.deepEqual(T.splitList("root(|-1 1>, 2) root([-1 1>, 2) (<12 19|-1 1>, 2)"), ["root(|-1 1>, 2)", "root([-1 1>, 2)", "(<12 19|-1 1>, 2)"]);
  assert.deepEqual(T.splitList("3/2 × 5/4, root(5, 4)  7\\13<3>"), ["3/2×5/4", "root(5, 4)", "7\\13<3>"]);
  assert.deepEqual(T.splitList("  "), []);
  const basis = parseBasis("5"), says = (fn, code) => assert.throws(fn, { code });
  says(() => commas("81/80 25/24 16/15", basis), "allOut");
  says(() => commas("2/1", basis), "periodOut");
  says(() => T.readRow("7/4", basis), "notInBasis");
  says(() => T.readRow("3/2", parseBasis("2.9.5")), "notInBasis");
  says(() => T.readRow("0", basis), "notPositive");
  says(() => T.splitList("1 ".repeat(30)), "manyItems");
  assert.equal(commas("", basis).rank, 3, "with no comma, just intonation");
  near(size(commas("", basis), "5/4"), centsOf(evaluate("5/4")), 1e-9);
  assert.deepEqual(T.readRow("[1 0 -2>", parseBasis("2.3.7/5")).row, [1n, 0n, -2n], "bare exponents are over the numbers in use");
  assert.deepEqual(T.readRow("|1 0 -2⟩", parseBasis("2.3.7/5")).row, [1n, 0n, -2n], "and so they are behind a bar");
  assert.equal(T.rowText([1n, 0n, -2n], parseBasis("2.3.7/5")), "50/49");
});

test("how much there is to an interval, and how far two are apart", () => {
  const of = (s) => M.measure(evaluate(s)), gap = (a, b) => M.between(evaluate(a), evaluate(b));
  const comma = of("81/80");
  assert.deepEqual([comma.limit, comma.factors], [5, 9]);
  near(comma.height, Math.log2(81 * 80), 1e-12);
  near(comma.length, Math.hypot(4, 4 * Math.log2(3), Math.log2(5)), 1e-12);
  assert.deepEqual(of("1"), { limit: 1, factors: 0, height: 0, length: 0 });
  assert.equal(of("702c"), null, "a tempered interval is no ratio");
  assert.equal(gap("3/2", "7\\12").height, undefined);
  // Neighbours in pitch, strangers among the primes.
  near(gap("5/4", "81/64").cents, 21.506, 0.001);
  near(gap("5/4", "81/64").height, comma.height, 1e-12);
  near(gap("3/2", "9/4").cosine, 1, 1e-12, "the same way");
  near(gap("3/2", "2/3").cosine, -1, 1e-12, "opposite ways");
  assert.equal(gap("9/7", "11/5").cosine, 0, "no prime in common");
  assert.equal(gap("1", "3/2").cosine, null);
  const rnd = mulberry32(533), int = (n) => 1 + Math.floor(rnd() * n), ratio = () => evaluate(`${int(60)}/${int(60)}`);
  for (let i = 0; i < 300; i++) {
    const [a, b, c] = [ratio(), ratio(), ratio()], d = (x, y, key) => M.between(x, y)[key];
    for (const key of ["height", "length"]) {
      near(d(a, b, key), d(b, a, key), 1e-9);
      assert.ok(d(a, c, key) <= d(a, b, key) + d(b, c, key) + 1e-9, `${key}: no detour is shorter`);
    }
    assert.ok(d(a, b, "length") <= d(a, b, "height") + 1e-9);
  }
  const list = ["5/4", "81/64", "6/5", "3/2"].map((s) => evaluate(s)), pitch = M.nearestPair(list, (x) => Math.abs(x.cents)), primes = M.nearestPair(list, (x) => x.height);
  assert.deepEqual([[pitch.a, pitch.b], [primes.a, primes.b]], [[0, 1], [2, 3]]);
  assert.equal(M.nearestPair([list[0], list[0]], (x) => x.height), null, "the same twice is no pair");
});

test("the ratios that stand near a size", () => {
  const size5 = centsOf(evaluate("5/4")), list = M.neighbours(size5, { within: 35, limit: 7, most: 500 });
  for (let d = 1; d < 150; d++) for (let n = d; n * d <= 20000; n++) {
    const off = 1200 * Math.log2(n / d) - size5, v = evaluate(`${n}/${d}`);
    const wanted = v.d === BigInt(d) && Math.abs(off) <= 35 && Math.abs(off) > 1e-6 && Number(exponentsOf(v).at(-1)[0]) <= 7;
    assert.equal(list.some((f) => f.n === n && f.d === d), wanted, `${n}/${d}`);
  }
  assert.ok(list.every((f, i) => i === 0 || f.height >= list[i - 1].height));
  const down = M.neighbours(-size5, { limit: 7, most: 3 });
  for (const f of down) near(1200 * Math.log2(f.n / f.d), -size5 + f.cents, 1e-9);
});

test("the equal tunings that suit a set of intervals", () => {
  const of = (...list) => M.suitable(list.map((s) => evaluate(s)));
  assert.deepEqual(of("3/2").map((x) => x.n), [5, 7, 12, 29, 41, 53, 200, 253, 306], "the fifth's own, each nearer than all before it");
  // …and none left out: against every number of steps, one by one.
  const triad = ["3/2", "5/4", "7/4"].map((s) => centsOf(evaluate(s)));
  const rms = (n) => Math.sqrt(triad.reduce((s, c) => s + ((Math.round((c * n) / 1200) * 1200) / n - c) ** 2, 0) / 3);
  const best = Array.from({ length: 311 }, (_, i) => i + 1).filter((n) => rms(n) <= 50 && Array.from({ length: n - 1 }, (_, i) => rms(i + 1)).every((e) => rms(n) < e));
  assert.deepEqual(of("3/2", "5/4", "7/4").map((x) => x.n), best);
  assert.deepEqual(of("2").map((x) => x.n), [1], "one step is an octave");
  assert.deepEqual(of("1"), []);
  const chord = of("3/2", "5/4", "6/5");
  for (const x of chord) {
    const sum = x.steps[0] === x.steps[1] + x.steps[2];
    assert.equal(x.adds, sum, `${x.n}`);
  }
  assert.ok(chord.some((x) => x.n === 12 && x.adds));
  assert.ok(of("5/4", "6/5", "3/2", "9/8", "7/5", "10/7").some((x) => !x.adds), "a tuning too coarse for them");
  assert.ok(chord.every((x, i) => i === 0 || (x.error < chord[i - 1].error && x.n > chord[i - 1].n)));
  assert.ok(M.suitable([evaluate("702c"), evaluate("386c")]).every((x) => x.adds), "sizes in cents have nothing to add up to");
});
