// The calculator's arithmetic (item 513): src/calc/. The Xenharmonic Wiki's
// own printed numbers where it prints some (tsvm reference_materials/
// xenharmonics/), laws that hold for every number where it does not.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import * as N from "../../src/calc/number.js";
import { evaluate } from "../../src/calc/expr.js";
import { basisText, inBasis, monzoText, monzoValue, parseBasis } from "../../src/calc/monzo.js";
import { COMMAS, commaOf } from "../../src/calc/commas.js";
import * as V from "../../src/calc/vals.js";
import { chainNotes, chainScales, circle, inEqualTuning, linkValue, oneChain, stackedUp, turnsInEqualTuning } from "../../src/calc/chain.js";
import { asHarmonics, centsOfUnits, degreeAt, degreeUnits, equalSteps, findChords, parseNotes, snapped } from "../../src/calc/chordfind.js";
import { chordPresetsFor, defaultVoice, applyChordPreset, voiceUnits } from "../../src/doc/chord.js";
import { finePreset, presetForNotation } from "../../../core/tuning/pitchtables.js";
import { mulberry32 } from "../../../core/tuning/timbre.js";
import en from "../../src/ui/lang/en.js";
import ko from "../../src/ui/lang/ko.js";

const says = (text, ctx) => N.valueText(evaluate(text, ctx));
const code = (text, ctx) => { try { evaluate(text, ctx); } catch (e) { return [e.code, e.at]; } return null; };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what ?? ""} ${a} is not ${b}`);
const tuning = (index) => finePreset(presetForNotation(index));

test("fractions in, fractions out; decimals in, decimals out", () => {
  for (const [text, want] of [
    ["3/2*5/4", "15/8"], ["3/2 × 5/4 ÷ 9/8", "5/3"], ["1.5*1.25", "1.875"], ["0.1+0.2", "0.3"], ["3/2 + 0.5", "2"], ["1/3 + 1/6", "1/2"],
    ["1.0/3", "0.333333333333"], ["6/3", "2"], ["15/8 ÷ 5/4", "3/2"], ["2 ÷ 3/2 ÷ 4", "1/3"], ["1/2/3", "1/6"], ["1/2π", "1.57079632679"], ["−3/2", "−3/2"], ["-3^2", "−9"], ["2^-1", "1/2"], ["2^10", "1024"], ["3:2^2", "9/4"], ["3/2^2", "3/4"],
    ["2^64", "18446744073709551616"], ["1e3", "1000"], ["1.5e-3", "0.0015"], ["$1F.8", "63/2"], ["0xff", "255"], ["20!", "2432902008176640000"],
    ["dec(3/8)", "0.375"], ["frac(0.375)", "3/8"], ["frac(π)", "355/113"], ["factor(81/80)", "3⁴ ÷ (2⁴ × 5)"], ["factor(−12)", "−(2² × 3)"], ["toDecimal(1/8)", "0.125"],
    ["gcd(12, 18, 27)", "3"], ["lcm(4, 6, 10)", "60"], ["17 mod 5", "2"], ["-1 mod 5", "4"], ["round(2.5)", "3"], ["floor(-3/2)", "−2"], ["ceil(-3/2)", "−1"],
    ["2(3+4)", "14"], ["2√4", "4"], ["(1+2", "3"], ["max(3/2, 7/5, 1)", "3/2"], ["Ans × 2", "3"], ["2pi", "6.28318530718"], ["√2", "1.41421356237"],
    ["1e30", "1 × 10³⁰"], ["1/3 × 1e-9", "3.33333333333 × 10⁻¹⁰"], ["0.99999999999999", "1"], ["9.99999999999999e5", "1000000"],
  ]) assert.equal(says(text, { ans: N.frac(3n, 2n), degrees: true }), want, text);
});

test("angles, logarithms and roots are exact where they can be", () => {
  const deg = { degrees: true };
  for (const [text, want] of [["sin 30", "0.5"], ["sin(180)", "0"], ["cos 90", "0"], ["cos(-360)", "1"], ["tan 45", "1"], ["asin(1/2)", "30"], ["atan(1)", "45"],
    ["log(1000)", "3"], ["log(8, 2)", "3"], ["log2(1/8)", "−3"], ["log(27, 9)", "3/2"], ["ln(1)", "0"], ["ln(e)", "1"], ["exp(1)", "2.71828182846"],
    ["root(27, 3)", "3"], ["root(-8, 3)", "−2"], ["cbrt(8)", "2"], ["√(9/4)", "3/2"]]) assert.equal(says(text, deg), want, text);
  assert.equal(says("sin(π)"), "0", "a half turn in radians");
  assert.deepEqual(code("tan 90", deg), ["undefined", 0]);
});

test("tempered intervals stay exact", () => {
  assert.equal(says("(2^(7/12))^12"), "128");
  assert.equal(says("7\\12 × 5\\12"), "2", "a fifth and a fourth");
  assert.equal(says("(5^(1/4))^4"), "5", "four quarter-comma fifths");
  assert.equal(says("700¢ × 500¢"), "2");
  assert.equal(says("cents(2^(7/12))"), "700");
  assert.equal(says("cents(3/2)"), "701.955000865");
  assert.equal(says("(1\\13<3>)^13"), "3", "steps of the tritave");
  assert.equal(says("-50c × 50c"), "1", "down and up again");
  assert.equal(says("[-4 4 -1>"), "81/80");
  assert.equal(says("[−1 1⟩"), "3/2");
  assert.equal(says("<12 19 28|-4 4 -1>"), "0");
  assert.equal(says("⟨12 19 28][-1 1⟩"), "7");
  for (const t of ["|-4 4 -1>", "|-4 4 -1⟩", "| −4, 4, −1 ⟩"]) assert.equal(says(t), "81/80", `${t}, a bar for the bracket`);
  assert.equal(says("3/2 × |-1 1>^2 ÷ [-1 1>"), "9/4");
  for (const t of ["<12 19 28]|-1 1>", "⟨12 19 28||-1 1⟩", "<12 19 28] |-1 1>"]) assert.equal(says(t), "7", t);
  assert.equal(says("reduce(3^5)"), "243/128");
  assert.equal(says("reduce(1/3, 3)"), "1");
  assert.equal(says("invert(5/4)"), "8/5");
  assert.equal(says("round(steps(3/2))"), "38336", "$95C0, as the tracker writes a fifth");
  assert.equal(monzoText(evaluate("2^(7/12)")), "[7/12⟩");
  assert.equal(monzoText(evaluate("5^(1/4)")), "[0 0 1/4⟩");
  assert.equal(monzoText(evaluate("101/64")), "2.101 [-6 1⟩", "a prime far out is named");
  // Too long to write as a fraction, exact all the same.
  const long = evaluate("2^1000000 / 2^999999");
  assert.equal(N.valueText(long), "2");
  assert.equal(N.decimalText(evaluate("2^1000000")), "9.900656229 × 10³⁰¹⁰²⁹");
  // A comma a ten-thousandth of a cent wide keeps its size.
  near(N.centsOf(evaluate("123201/123200")), 0.0140523, 1e-6);
});

test("what goes wrong is said, and where", () => {
  for (const [text, want] of [["", ["empty", undefined]], ["1/0", ["divZero", 1]], ["(-8)^(1/3)", ["notReal", 4]], ["2 3", ["badPlace", 2]], ["foo(2)", ["noName", 0]],
    ["1 + ", ["unfinished", 4]], ["2 # 3", ["badChar", 2]], ["ans", ["noAns", 0]], ["gcd(2)", ["arguments", 0]], ["gcd(1/2, 3)", ["notWhole", 0]], ["log(-1)", ["notPositive", 0]],
    ["[1 x>", ["badMonzo", 0]], ["|1 x>", ["badMonzo", 0]], ["|1 2]", ["badMonzo", 0]], ["2 |", ["badChar", 2]], ["<12 19]", ["valAlone", 0]], ["<12|1 1>", ["monzoLong", 0]], ["1e9999", ["tooBig", 0]], ["2)", ["badPlace", 1]], ["(3/2)!", ["notWhole", 5]]]) {
    assert.deepEqual(code(text), want, text);
  }
});

test("every error a person can meet has words, in both languages", () => {
  const dir = new URL("../../src/calc/", import.meta.url), codes = new Set();
  for (const f of readdirSync(dir)) for (const m of readFileSync(new URL(f, dir), "utf8").matchAll(/(?:CalcError|fail)\("(\w+)"/g)) codes.add(m[1]);
  assert.ok(codes.size > 20);
  for (const c of codes) for (const [name, lang] of [["en", en], ["ko", ko]]) assert.ok(lang[`calc.err.${c}`], `${name}: calc.err.${c}`);
  for (const k of Object.keys(en)) if (k.startsWith("calc.")) assert.ok(ko[k], `ko: ${k}`);
});

test("random sums come to what plain arithmetic makes of them", () => {
  const rnd = mulberry32(513), int = (n) => Math.floor(rnd() * n);
  const make = (depth) => {
    if (depth === 0 || rnd() < 0.2) {
      const kind = int(4);
      if (kind === 0) return [`${1 + int(99)}`, null];
      if (kind === 1) return [`${1 + int(40)}:${1 + int(40)}`, null];
      if (kind === 2) return [`${int(20)}.${1 + int(99)}`, null];
      return [`${int(2400)}¢`, null];
    }
    const a = make(depth - 1), b = make(depth - 1), op = ["+", "-", "×", "÷", "^"][int(5)];
    return op === "^" ? [`(${a[0]})^(${int(7) - 3}/${1 + int(4)})`] : [`(${a[0]}) ${op} (${b[0]})`];
  };
  const js = (text) => Function(`return ${text.replace(/(\d+):(\d+)/g, "($1/$2)").replace(/(\d+)¢/g, "(2**($1/1200))").replaceAll("×", "*").replaceAll("÷", "/").replaceAll("^", "**")}`)();
  let compared = 0;
  for (let i = 0; i < 4000; i++) {
    const [text] = make(1 + int(4)), want = js(text);
    let v;
    try { v = evaluate(text); } catch (e) {
      assert.ok(e instanceof N.CalcError, `${text}: ${e.stack}`);
      assert.ok(!Number.isFinite(want) || Math.abs(want) < 1e-9 || ["divZero", "tooBig", "notReal"].includes(e.code), `${text}: ${e.code}, not ${want}`);
      continue;
    }
    if (!Number.isFinite(want)) continue;
    const got = N.toNumber(v), scale = Math.max(1, Math.abs(want));
    if (scale > 1e200) continue;
    assert.ok(Math.abs(got - want) <= scale * 1e-7, `${text}: ${got}, not ${want}`);
    // …and it reads back as what it is.
    assert.ok(Math.abs(N.toNumber(N.unpackValue(JSON.parse(JSON.stringify(N.packValue(v))))) - got) <= scale * 1e-12);
    if (got !== 0 && Math.abs(got) > 1e-6 && Math.abs(got) < 1e20) near(Number(N.decimalText(v).replace("−", "-")), got, Math.abs(got) * 1e-11, text);
    compared++;
  }
  assert.ok(compared > 3000, `${compared} compared`);
});

test("factors multiply back, and are primes", () => {
  const rnd = mulberry32(7);
  for (let i = 0; i < 400; i++) {
    const n = BigInt(Math.floor(rnd() * 2 ** 44)) + 2n, f = N.factorInt(n);
    assert.ok(f, String(n));
    assert.equal(f.reduce((p, [q, c]) => p * q ** BigInt(c), 1n), n);
    for (const [q] of f) assert.ok(N.isPrime(q), `${q} of ${n}`);
  }
  assert.deepEqual(N.factorInt(1000003n * 1000003n), [[1000003n, 2]], "a square of a large prime");
  assert.deepEqual(N.factorInt(1n), []);
  const t0 = performance.now();
  N.factorInt((10n ** 24n + 7n) * (10n ** 25n + 13n));
  assert.ok(performance.now() - t0 < 1000, "what cannot be factored gives up in time");
});

test("the simplest fractions near a number", () => {
  const list = N.nearFractions(2 ** (7 / 12));
  assert.ok(list.some((f) => f.n === 3 && f.d === 2));
  for (let i = 1; i < list.length; i++) assert.ok(Math.abs(list[i].cents) < Math.abs(list[i - 1].cents) && list[i].d >= list[i - 1].d);
  assert.ok(Math.abs(list.at(-1).cents) <= 0.0005);
  assert.equal(`${N.namedNear(2 ** (7 / 12))[0].n}/${N.namedNear(2 ** (7 / 12))[0].d}`, "3/2");
  // Against every fraction with a small denominator.
  const rnd = mulberry32(3);
  for (let i = 0; i < 60; i++) {
    const x = 0.3 + rnd() * 4, got = N.nearFractions(x).filter((f) => f.d <= 60).at(-1);
    let best = Infinity;
    for (let d = 1; d <= 60; d++) for (const n of [Math.floor(x * d), Math.ceil(x * d)]) if (n > 0) best = Math.min(best, Math.abs(1200 * Math.log2(n / d / x)));
    near(Math.abs(got.cents), best, 1e-6, `near ${x}`);
  }
});

test("monzos and the numbers they are over", () => {
  assert.equal(basisText(parseBasis("7")), "2.3.5.7");
  assert.equal(basisText(parseBasis("13-limit")), "2.3.5.7.11.13");
  assert.equal(basisText(parseBasis("2.3.13/5")), "2.3.13/5");
  for (const [text, want] of [["2", "badBasis"], ["2.x", "badBasis"], ["2.3.9", "basisRepeats"], ["1.3", "badBasis"]]) assert.throws(() => parseBasis(text), { code: want }, text);
  const whole = (list) => list && list.map(([a, b]) => { assert.equal(b, 1n); return Number(a); });
  assert.deepEqual(whole(inBasis(evaluate("81/80"), parseBasis("5"))), [-4, 4, -1]);
  assert.deepEqual(whole(inBasis(evaluate("13/10"), parseBasis("2.3.13/5"))), [-1, 0, 1]);
  assert.equal(inBasis(evaluate("5/4"), parseBasis("2.3.13/5")), null);
  assert.deepEqual(whole(inBasis(evaluate("64/63"), parseBasis("2.9.7"))), [6, -1, -1], "over a 9");
  for (const c of COMMAS) {
    const basis = parseBasis(String(c.limit)), m = inBasis(c.value, basis);
    assert.deepEqual(monzoValue(m, basis.map((b) => b.value)).n, c.value.n, c.text);
    const back = evaluate(monzoText(c.value, { ascii: true }));
    assert.equal(back.n, c.value.n, c.text);
    assert.equal(back.d, c.value.d, c.text);
  }
});

test("the commas are commas, each once, and in order", () => {
  let last = null;
  const seen = new Set();
  for (const c of COMMAS) {
    assert.ok(c.cents > 0 && c.cents < 140, `${c.text} is ${c.cents}`);
    const ratio = N.fractionText(c.value);
    assert.ok(!seen.has(ratio), c.text);
    seen.add(ratio);
    if (last && last.limit === c.limit) assert.ok(c.cents <= last.cents, `${c.text} after ${last.text}`);
    else if (last) assert.ok(c.limit > last.limit);
    last = c;
    assert.equal(evaluate(c.text).n, c.value.n, "typed as it is listed");
  }
  assert.equal(commaOf(evaluate("80/81")).name, "syntonic comma", "either way up");
  assert.equal(commaOf(evaluate("3:2^12 / 2^7")).name, "Pythagorean comma");
  assert.equal(commaOf(evaluate("3/2")), null);
});

test("vals, as the wiki's pages have them", () => {
  const five = parseBasis("5"), seven = parseBasis("7"), text = (s, basis) => V.valText(V.parseVal(s, basis).val);
  assert.equal(text("12", parseBasis("11")), "⟨12 19 28 34 42]", "Patent val, the 11-limit one of 12edo");
  assert.equal(text("31", parseBasis("19")), "⟨31 49 72 87 107 115 127 132]");
  assert.equal(text("17", five), "⟨17 27 39]");
  assert.equal(text("16.9", seven), "⟨17 27 39 47]", "a generalised patent val");
  assert.equal(text("17.1", five), "⟨17 27 40]");
  assert.equal(text("17c", five), "⟨17 27 40]", "warts");
  assert.equal(text("17p", five), "⟨17 27 39]");
  assert.equal(text("b13", parseBasis("3.5.7")), "⟨13 19 23]", "13ed3");
  assert.equal(text("17[^5]", five), "⟨17 27 40]", "sparse offsets");
  assert.equal(text("17[v5]", five), "⟨17 27 38]");
  assert.equal(text("17[^^5]", five), "⟨17 27 41]");
  assert.equal(text("17[v3, ^5]", five), "⟨17 26 40]");
  assert.equal(text("[3]13[]", five), "⟨8 13 19]");
  assert.equal(text("<12 19]", five), "⟨12 19 28]", "the rest to the nearest");
  assert.equal(V.valText(V.patentVal(46, parseBasis("2.3.7.13/5"))), "⟨46 73 129 63]");
  for (const [s, want] of [["", "badVal"], ["0", "badSteps"], ["12d", "notInBasis"], ["<1 2 3 4]", "valLong"], ["12z", "badVal"], ["17[5]", "badVal"], ["17[^7]", "notInBasis"]]) assert.throws(() => V.parseVal(s, five), { code: want }, s);

  // Val, its examples over 26edo.
  const v26 = V.patentVal(26, five), at = (s) => Number(V.steps(v26, inBasis(evaluate(s), five)).n);
  assert.deepEqual([at("9/8"), at("5/4"), at("45/32")], [4, 8, 12]);
});

test("the generalised patent vals of a number of steps", () => {
  for (const [limit, n] of [["5", 17], ["7", 31], ["13", 22], ["2.3.7", 5]]) {
    const basis = parseBasis(limit), list = V.patentVals(n, basis);
    assert.ok(list.some(({ val }) => String(val) === String(V.patentVal(n, basis))), "the patent val is one");
    near(list[0].from, n - 0.5, 1e-9);
    near(list.at(-1).to, n + 0.5, 1e-9);
    list.forEach(({ val, from, to }, i) => {
      assert.deepEqual(V.patentVal((from + to) / 2, basis), val, "what its middle rounds to");
      if (i === 0) return;
      near(list[i - 1].to, from, 1e-9);
      const moved = val.map((x, k) => x - list[i - 1].val[k]);
      assert.equal(moved.filter((d) => d !== 0).length, 1, "one number moves");
      assert.equal(moved.reduce((a, b) => a + b, 0), 1, "a step up");
      assert.deepEqual(V.nextVal(val, basis, -1), list[i - 1].val, "and back");
    });
  }
  assert.equal(V.patentRange([17, 27, 37], parseBasis("5")), null, "one that is none");
  assert.deepEqual(V.nextVal(V.patentVal(12, parseBasis("2.9.7")), parseBasis("2.9.7"), 1).length, 3);
});

test("a val's short name reads back as the val", () => {
  const rnd = mulberry32(99);
  let named = 0;
  for (let i = 0; i < 1500; i++) {
    const basis = parseBasis(["5", "7", "13", "2.3.7", "3.5.7", "2.5.11"][Math.floor(rnd() * 6)]), n = 3 + Math.floor(rnd() * 90);
    const val = V.patentVal(n, basis).map((x, k) => (k === 0 ? x : x + Math.floor(rnd() * 5) - 2)), name = V.valName(val, basis);
    if (name === null) continue;
    assert.deepEqual(V.parseVal(name, basis).val, val, name);
    named++;
  }
  assert.ok(named > 300, `${named} named`);
});

test("how good a val is, and what it tempers out", () => {
  // Known consistency limits of equal tunings.
  for (const [n, q] of [[5, 9], [7, 5], [12, 9], [19, 9], [22, 11], [24, 5], [29, 15], [31, 11], [41, 15], [46, 13], [53, 9], [58, 17], [72, 17], [80, 19], [94, 23], [311, 41]]) assert.equal(V.consistency(n), q, `${n}`);
  const five = parseBasis("5"), seven = parseBasis("7"), q = V.valQuality([12, 19, 28], five);
  near(q.error, 3.106, 0.001);
  near(q.equave, 1198.44, 0.01);
  // The stretch it names is the best there is.
  const rms = (octave) => Math.sqrt([12, 19, 28].reduce((s, v, i) => s + (((v * octave) / 12 / five[i].log2) - 1200) ** 2, 0) / 3);
  assert.ok(rms(q.equave) < rms(q.equave + 0.5) && rms(q.equave) < rms(q.equave - 0.5));
  near(rms(q.equave), q.error, 1e-9);
  const out = (n, basis) => V.temperedCommas(V.patentVal(n, basis), basis).map((c) => c.text);
  for (const c of ["81/80", "128/125", "531441/524288", "225/224"]) assert.ok(out(12, seven).includes(c), c);
  for (const c of ["81/80", "225/224", "1029/1024", "2401/2400"]) assert.ok(out(31, seven).includes(c), c);
  assert.ok(!out(53, five).includes("81/80") && out(53, five).includes("32805/32768"));
  const comma = inBasis(evaluate("81/80"), five);
  assert.deepEqual(V.temperingTunings(comma, five, 60), [5, 7, 12, 19, 24, 26, 31, 36, 38, 43, 45, 50, 55, 57]);
  assert.deepEqual(V.temperingTunings(inBasis(evaluate("1"), five), five), [], "the unison is no comma");
  assert.deepEqual(V.valErrors([12, 19, 28], five).map((e) => e.error.toFixed(3)), ["0.000", "-1.955", "13.686"]);
});

test("a chain of fifths", () => {
  const fifth = N.frac(3n, 2n), c = circle(fifth, N.TWO, 12);
  assert.equal(c.turns, 7);
  near(c.gap, 23.46001, 1e-5);
  assert.equal(N.fractionText(c.value), "531441/524288");
  near(c.exact, 7 / Math.log2(1.5), 1e-12, "the real number of steps whose seventh is 3/2");
  near(c.tempered, 700, 1e-9);
  near(c.error, -1.955, 0.001);
  near(c.stretched, 1203.351, 0.001);
  assert.deepEqual(chainNotes(fifth, N.TWO, 3).map((n) => n.cents.toFixed(3)), ["0.000", "701.955", "203.910"]);
  assert.deepEqual(chainNotes(fifth, N.TWO, 3, -1).map((n) => [n.i, n.periods]), [[-1, -1], [0, 0], [1, 0]]);
  const scales = chainScales(fifth, N.TWO, 100);
  assert.deepEqual(scales.map((s) => s.count), [2, 3, 5, 7, 12, 17, 29, 41, 53, 94]);
  assert.deepEqual(scales.filter((s) => s.nearest).map((s) => s.count), [2, 5, 12, 41, 53], "each comes nearer than all before");
  assert.deepEqual(scales.find((s) => s.count === 7).sizes.map((s) => s.count), [5, 2], "the diatonic, 5L 2s");
  near(circle(evaluate("5^(1/4)"), N.TWO, 31).gap, -6.069, 0.001, "quarter-comma meantone nearly closes at 31");
  const twelve = chainScales(evaluate("7\\12"), N.TWO, 100);
  assert.equal(twelve.at(-1).count, 12, "and an equal tuning's chain ends where it closes");
  assert.equal(twelve.at(-1).gap, 0);
  assert.deepEqual(chainScales(N.TWO, N.TWO), [], "the period stacked on itself goes nowhere");
});

test("two intervals by turns: the twelve lü", () => {
  const gens = [N.frac(3n, 2n), N.frac(3n, 4n)], notes = chainNotes(gens, N.TWO, 12), plain = chainNotes(gens[0], N.TWO, 12);
  const values = notes.map((n) => linkValue(gens, N.TWO, n.i, n.periods));
  // Huainanzi, Tianwen: huangzhong is 81, and its great number 177147; each lü
  // from the one before it, in whole numbers there, a fraction dropped or rounded.
  const great = N.frac(3n ** 11n), lengths = values.map((v) => N.div(great, v));
  assert.ok(lengths.every(N.isInteger), "177147 makes all twelve whole");
  const told = [81, 54, 72, 48, 64, 42, 57, 76, 51, 68, 45, 60];
  values.forEach((v, i) => assert.ok(Math.abs(81 / N.toNumber(v) - told[i]) < 1, `${i}: ${81 / N.toNumber(v)}`));
  // Lüshi chunqiu, Yinlü: five are made downward (a third less), the rest up,
  // ruibin and dalü one after the other.
  const less = lengths.slice(1).map((l, i) => N.compare(l, lengths[i]) < 0);
  assert.deepEqual(less, [true, false, true, false, true, false, false, true, false, true, false]);
  // The built-in notation is these twelve, and its names stand in their places.
  const lu = finePreset(presetForNotation(10123));
  const places = [...notes].sort((a, b) => a.cents - b.cents).map((n) => Math.round((n.cents * 65536) / 1200) / 16);
  assert.deepEqual(places, [...lu.table]);
  // One chain with the fifths: the same notes, and the same comma.
  assert.ok(oneChain(gens, N.TWO));
  notes.forEach((n, i) => near(n.cents, plain[i].cents, 1e-9));
  const c = circle(gens, N.TWO, 12);
  assert.deepEqual([c.turns, N.fractionText(c.value)], [1, "531441/524288"]);
  assert.deepEqual(chainScales(gens, N.TWO), chainScales(gens[0], N.TWO));
});

test("two intervals by turns that are no one chain", () => {
  const gens = [N.frac(5n, 4n), N.frac(6n, 5n)], text = (notes) => notes.map((n) => N.fractionText(linkValue(gens, N.TWO, n.i, n.periods))).join(" ");
  assert.ok(!oneChain(gens, N.TWO));
  assert.equal(text(chainNotes(gens, N.TWO, 7)), "1 5/4 3/2 15/8 9/8 45/32 27/16");
  assert.equal(text(chainNotes(gens, N.TWO, 5, -3)), "10/9 4/3 5/3 1 5/4", "before 1/1 the last of the two comes first");
  const [a, b] = [circle(gens, N.TWO, 3), circle(gens, N.TWO, 3, -1)];
  assert.deepEqual([N.fractionText(a.value), N.fractionText(b.value)], ["15/16", "9/10"], "and an odd length has its own gap from each start");
  for (const c of [a, b]) near(c.gap, N.centsOf(c.value), 1e-9);
  const scales = chainScales(gens, N.TWO), seven = scales.find((s) => s.count === 7);
  assert.deepEqual(seven.sizes.map((s) => s.count), [3, 2, 2], "the just major scale's three sizes");
  assert.ok(scales.every((s) => s.sizes.length <= 3) && scales.filter((s) => s.nearest).every((s) => s.count % 2 === 0));
  const turning = chainScales([evaluate("4\\12"), evaluate("3\\12")], N.TWO, 100);
  assert.ok(turning.at(-1).count < 24 && turning.every((s) => s.sizes.every((x) => x.cents > 1)), "it stops where a note comes again");
  assert.deepEqual(chainScales([N.TWO, N.frac(3n, 2n)], N.TWO), []);
});

test("the one interval stacked upwards that makes the same notes", () => {
  const up = (list, period = "2") => {
    const gens = list.map((x) => evaluate(x)), p = evaluate(period), v = stackedUp(gens.length > 1 ? gens : gens[0], p);
    if (v) { // the same notes it is, link for link
      const mine = chainNotes(gens, p, 30, -7), its = chainNotes(v, p, 30, -7);
      mine.forEach((n, i) => near(n.cents, its[i].cents, 1e-6));
    }
    return v && (N.fractionText(v) || N.centsOf(v).toFixed(3));
  };
  assert.equal(up(["3/2", "3/4"]), "3/2", "a third less, a third more");
  assert.equal(up(["3/4", "3/2"]), "3/2", "whichever comes first");
  assert.equal(up(["2/3", "4/3"]), "4/3", "and the spiral the other way");
  assert.equal(up(["2/3"]), "4/3", "a fifth down is a fourth up");
  assert.equal(up(["3"]), "3/2", "and a twelfth a fifth");
  assert.equal(up(["2^(-7/12)"]), "500.000");
  assert.equal(up(["9/7", "3/7"], "3"), "9/7", "in the tritave too");
  assert.equal(up(["5/4", "6/5"]), null, "two thirds are no one chain");
  assert.equal(up(["2"]), null, "and the octave goes nowhere");
});

test("two intervals by turns in an equal tuning", () => {
  const reach = (list, n) => {
    const { moves, reaches } = turnsInEqualTuning(list, n, 1200), seen = new Set();
    for (let i = 0, at = 0; i < n * list.length * 2; i++) { seen.add(((at % n) + n) % n); at += moves[i % list.length].k; }
    assert.equal(reaches, seen.size, `${list} in ${n}`);
    return reaches;
  };
  for (let n = 1; n <= 60; n++) for (const list of [[701.955, -498.045], [386.314, 315.641], [400, -400], [1200, 701.955], [200, 300, -100]]) reach(list, n);
  assert.equal(reach([386.314, 315.641], 15), 10);
  assert.deepEqual(turnsInEqualTuning([701.955, -498.045], 12, 1200).moves.map((m) => m.k), [7, -5]);
});

test("the chain in an equal tuning", () => {
  assert.deepEqual([inEqualTuning(701.955, 31, 1200).k, inEqualTuning(701.955, 31, 1200).rings], [18, 1]);
  // Chain of fifths: 10edo has two circles, 15edo three; and 14, two of seven.
  for (const [n, rings] of [[7, 1], [10, 2], [14, 2], [15, 3]]) assert.equal(inEqualTuning(701.955, n, 1200).rings, rings, `${n}`);
  assert.equal(inEqualTuning(701.955, 14, 1200).length, 7);
});

test("notes, typed", () => {
  const p12 = tuning(120), c = (s, p = p12, at = 0) => parseNotes(s, p, at).map((n) => Math.round(centsOfUnits(n.units) * 1000) / 1000);
  assert.deepEqual(c("0 4 7"), [0, 400, 700]);
  assert.deepEqual(c("1/1 5/4, 3/2"), [0, 386.314, 701.955]);
  assert.deepEqual(c("4:5:6:7"), [0, 386.314, 701.955, 968.826]);
  assert.deepEqual(c("0c 386.3c 7\\12 [0 1> 1\\13<3>"), [0, 386.3, 700, 1901.955, 146.304]);
  assert.deepEqual(c("−5 -1200c"), [-500, -1200]);
  assert.deepEqual(c(""), []);
  assert.throws(() => c("0 4 seven"), { code: "noName" });
  assert.throws(() => c("0 1 2 3 4 5 6 7 8 9 10 11 12"), { code: "manyNotes" });
  // A step of an unequal tuning is its place's.
  const pyth = tuning(10121), e = degreeUnits(pyth, 4);
  assert.deepEqual(c("0 1", pyth, e).map(Math.round), [0, 90]);
  assert.deepEqual(c("0 1", pyth, 0).map(Math.round), [0, 90]);
  assert.deepEqual(c("0 1", pyth, degreeUnits(pyth, 5)).map(Math.round), [0, 90]);
  assert.deepEqual(c("0 1", pyth, degreeUnits(pyth, 6)).map(Math.round), [0, 114]);
  assert.deepEqual(snapped(parseNotes("4:5:6", p12), p12).map((n) => n.text), ["0", "4", "7"]);
  assert.deepEqual(parseNotes("0 |-2 0 1> |-1 1⟩", p12).map((n) => n.units), parseNotes("0 [-2 0 1> [-1 1⟩", p12).map((n) => n.units), "a monzo with a bar for its bracket");
});

test("the nearest degree of every kind of tuning", () => {
  for (const [index, steps] of [[120, 12], [310, 31], [140, 14], [35130, 13], [10121, null], [1, null]]) assert.equal(equalSteps(tuning(index)), steps, `${index}`);
  for (const index of [120, 310, 35130, 10121]) for (let d = -30; d < 40; d++) assert.equal(degreeAt(degreeUnits(tuning(index), d) + 3, tuning(index)), d);
  near(centsOfUnits(degreeUnits(tuning(120), 4)), 400, 1e-9, "exactly, not as the table rounds it");
  assert.equal(degreeAt(100, null), null);
});

test("a chord is found by its own name, from any of its notes", () => {
  for (const index of [120, 170, 190, 220, 240, 310, 410]) {
    const preset = tuning(index);
    let looked = 0;
    for (const p of chordPresetsFor(preset)) {
      if (["octaves", "detune"].includes(p.id)) continue;
      const units = p.voices.map((v) => voiceUnits({ ...defaultVoice(), ...v }, preset));
      const found = findChords(units, preset, { most: 200 });
      const sizes = (x) => x.map((u) => Math.round((((u - x[0]) % 4096) + 4096) % 4096)).sort((a, b) => a - b).join();
      assert.ok(found.some((f) => f.id === p.id || sizes(f.preset.voices.map((v) => voiceUnits({ ...defaultVoice(), ...v }, preset))) === sizes(units)), `${p.id} in ${preset.name}`);
      looked++;
    }
    assert.ok(looked > 25, `${preset.name}: ${looked}`);
  }
  const p12 = tuning(120), ids = (s) => findChords(parseNotes(s, p12).map((n) => n.units), p12);
  assert.equal(ids("0 4 7")[0].id, "major");
  assert.equal(ids("0 3 7 10")[0].id, "min7", "not the sixth chord three steps up");
  for (const [s, root] of [["4 7 12", 2], ["7 12 16", 1]]) assert.deepEqual([ids(s)[0].id, ids(s)[0].root], ["major", root], `${s}, inverted`);
  assert.equal(ids("0 7")[0].id, "power");
  for (const inversion of [1, 2, 3]) {
    const units = applyChordPreset("dom7", inversion, p12).filter((v) => v.on).map((v) => voiceUnits(v, p12));
    assert.equal(findChords(units, p12)[0].id, "dom7");
  }
  const short = ids("0 4 10")[0];
  assert.equal(short.id, "dom7");
  near(centsOfUnits(short.missing), 702, 1, "a seventh without its fifth");
  assert.deepEqual(ids("0"), []);
  assert.deepEqual(findChords([], p12), []);
  assert.deepEqual(findChords(parseNotes("0 1 2 3 4 5 6", p12).map((n) => n.units), p12), [], "no name for a cluster");
});

test("a chord as harmonics", () => {
  const p12 = tuning(120), h = (s) => asHarmonics(parseNotes(s, p12).map((n) => n.units)).map((x) => x.text);
  assert.deepEqual(h("4:5:6"), ["4:5:6"]);
  assert.deepEqual(h("0 3 7"), ["10:12:15", "16:19:24"]);
  assert.deepEqual(h("6/5 1/1 3/2"), ["10:12:15"], "whatever their order");
  assert.deepEqual(h("0"), []);
});
