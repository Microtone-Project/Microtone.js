// The calculator's numbers (item 513): exact for as long as they can be.
//
//   {k: "q", n, d}   a fraction, BigInt over BigInt, in lowest terms, d > 0
//   {k: "m", e}      a product of prime powers whose exponents are fractions:
//                    2^(7/12), a quarter-comma fifth 5^(1/4), or an integer
//                    power too long to write out. `e` is [[prime, a, b], …],
//                    primes ascending, a/b in lowest terms, b > 0; always
//                    positive. A tempered interval stays exact this way: twelve
//                    of 2^(7/12) are 2^7 to the letter.
//   {k: "x", x}      anything else, a double
//
// `form` says how a result is written: "frac" (a fraction where it is one),
// "dec" (decimals) or "factor" (prime powers). What was typed with a decimal
// point answers in decimals, what was typed in fractions in fractions.
// `approx` marks a fraction that only stands for the number asked about.
//
// Pure: no DOM, no state.

/** An error a person can be told about: `code` is the end of an i18n key. */
export class CalcError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}

/** Fractions past this many bits are kept as prime powers, or as doubles. */
const MAX_BITS = 8192;
/** Exponents finer than this are no tempering anybody wrote down. */
const MAX_EXP_DEN = 10n ** 15n;

const abs = (v) => (v < 0n ? -v : v);

export function gcd(a, b) {
  a = abs(a); b = abs(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

export const bitLength = (v) => (v === 0n ? 0 : abs(v).toString(2).length);

/** [n, d] in lowest terms, the sign above the line. */
export function lowest(n, d) {
  if (d === 0n) throw new CalcError("divZero");
  const g = gcd(n, d);
  if (g > 1n) { n /= g; d /= g; }
  return d < 0n ? [-n, -d] : [n, d];
}

export function frac(n, d = 1n, form = "frac") {
  const [a, b] = lowest(BigInt(n), BigInt(d));
  return { k: "q", n: a, d: b, form };
}

export function real(x) {
  if (Number.isNaN(x)) throw new CalcError("undefined");
  if (!Number.isFinite(x)) throw new CalcError("tooBig");
  return { k: "x", x, form: "dec" };
}

export const isInteger = (v) => v.k === "q" && v.d === 1n;
const withForm = (v, form) => (v.form === form && !v.approx ? v : { ...v, form, approx: undefined });
const formOf = (...vs) => (vs.some((v) => v.form === "dec") ? "dec" : "frac");

// ── how large it is ──

function log2Int(n) {
  const bits = bitLength(n);
  const shift = bits > 1000 ? bits - 64 : 0;
  return Math.log2(Number(n >> BigInt(shift))) + shift;
}

/** log2 of n/d. Near 1 it goes by the difference, so that a comma of a
 *  thousandth of a cent keeps all its digits. */
export function log2Ratio(n, d) {
  const diff = n - d;
  if (abs(diff) * 8n < d) return Math.log1p(ratioNumber(diff, d)) / Math.LN2;
  return log2Int(n) - log2Int(d);
}

/** log2 of a positive value. */
export function log2Of(v) {
  if (sign(v) <= 0) throw new CalcError("notPositive");
  if (v.k === "q") return log2Ratio(v.n, v.d);
  if (v.k === "m") return v.e.reduce((s, [p, a, b]) => s + ratioNumber(a, b) * Math.log2(Number(p)), 0);
  return Math.log2(v.x);
}
export const centsOf = (v) => 1200 * log2Of(v);

function ratioNumber(n, d) {
  if (abs(n) <= 9007199254740991n && d <= 9007199254740991n) return Number(n) / Number(d);
  const shift = 64 - (bitLength(n) - bitLength(d));
  if (shift < -960) return n < 0n ? -Infinity : Infinity;
  if (shift > 1100) return 0;
  const q = shift >= 0 ? (n << BigInt(shift)) / d : n / (d << BigInt(-shift));
  return Number(q) * 2 ** -shift;
}

/** The value as a double (±Infinity past what one holds). */
export function toNumber(v) {
  if (v.k === "q") return ratioNumber(v.n, v.d);
  if (v.k === "m") return 2 ** log2Of(v);
  return v.x;
}

export function sign(v) {
  if (v.k === "q") return v.n > 0n ? 1 : v.n < 0n ? -1 : 0;
  return v.k === "m" ? 1 : Math.sign(v.x);
}

// ── primes ──

const SMALL_PRIMES = (() => {
  const out = [];
  for (let n = 2; n < 2000; n++) if (out.every((p) => n % p !== 0)) out.push(n);
  return out;
})();
const SMALL_BIG = SMALL_PRIMES.map(BigInt);

/** The first `count` primes. */
export const firstPrimes = (count) => SMALL_PRIMES.slice(0, count);

function powMod(b, e, m) {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

/** Miller–Rabin over the first twelve primes: a proof below 3.3 × 10^24. */
export function isPrime(n) {
  if (n < 2n) return false;
  for (const p of SMALL_BIG.slice(0, 12)) if (n % p === 0n) return n === p;
  let d = n - 1n, r = 0;
  while ((d & 1n) === 0n) { d >>= 1n; r++; }
  outer: for (const a of SMALL_BIG.slice(0, 12)) {
    let x = powMod(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let i = 1; i < r; i++) {
      x = (x * x) % n;
      if (x === n - 1n) continue outer;
    }
    return false;
  }
  return true;
}

/** One factor of the composite `n` by Pollard's rho, or null when `budget`
 *  steps did not find it. */
function rho(n, budget) {
  for (let c = 1n; c < 8n && budget.left > 0; c++) {
    let x = 2n, y = 2n, product = 1n, held = [x, y];
    while (budget.left > 0) {
      held = [x, y];
      for (let i = 0; i < 64; i++) {
        x = (x * x + c) % n;
        y = (y * y + c) % n;
        y = (y * y + c) % n;
        if (x !== y) product = (product * abs(x - y)) % n;
      }
      budget.left -= 64;
      let g = gcd(product, n);
      if (g === 1n && x !== y) continue;
      if (g === n || g === 1n) { // too far in one stride: walk it again singly
        [x, y] = held;
        g = 1n;
        while (g === 1n && budget.left-- > 0) {
          x = (x * x + c) % n;
          y = (y * y + c) % n;
          y = (y * y + c) % n;
          g = gcd(x - y, n);
        }
      }
      if (g > 1n && g < n) return g;
      break;
    }
  }
  return null;
}

const factored = new Map();

/**
 * n's prime factors, [[prime, count], …] ascending, or null when it is too
 * large to take apart in the time a keypress has.
 */
export function factorInt(n) {
  n = abs(n);
  if (n === 0n) return null;
  if (factored.has(n)) return factored.get(n);
  const counts = new Map(), add = (p) => counts.set(p, (counts.get(p) ?? 0) + 1);
  let rest = n;
  for (const p of SMALL_BIG) {
    while (rest % p === 0n) { rest /= p; add(p); }
    if (p * p > rest) break;
  }
  const budget = { left: 40000 }, todo = rest > 1n ? [rest] : [];
  let out = null;
  while (todo.length > 0) {
    const m = todo.pop();
    if (m < 4000000n || isPrime(m)) { add(m); continue; } // (every prime below 2000 is out already)
    const f = bitLength(m) > 512 ? null : rho(m, budget);
    if (f === null) { counts.clear(); break; }
    todo.push(f, m / f);
  }
  if (n === 1n || counts.size > 0) out = [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (factored.size > 500) factored.clear();
  factored.set(n, out);
  return out;
}

/** A positive value's prime exponents, [[prime, a, b], …], or null when it has
 *  none to be found (a double, or a number too large to factor). */
export function exponentsOf(v) {
  if (v.k === "m") return v.e;
  if (v.k !== "q" || v.n <= 0n) return null;
  const up = factorInt(v.n), down = factorInt(v.d);
  if (up === null || down === null) return null;
  return [...up.map(([p, c]) => [p, BigInt(c), 1n]), ...down.map(([p, c]) => [p, BigInt(-c), 1n])]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** The value prime exponents name: a fraction where that is one. */
export function fromExponents(list, form = "frac") {
  const sum = new Map();
  for (const [p, a, b = 1n] of list) {
    const key = BigInt(p), [x, y] = sum.get(key) ?? [0n, 1n];
    sum.set(key, lowest(x * b + a * y, y * b));
  }
  const e = [...sum].filter(([, [a]]) => a !== 0n).map(([p, [a, b]]) => [p, a, b])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const bits = e.reduce((s, [p, a]) => s + Number(abs(a)) * Math.log2(Number(p)), 0);
  if (e.every(([, , b]) => b === 1n) && bits <= MAX_BITS) {
    let n = 1n, d = 1n;
    for (const [p, a] of e) if (a > 0n) n *= p ** a; else d *= p ** -a;
    return { k: "q", n, d, form };
  }
  const v = { k: "m", e, form };
  return e.some(([, , b]) => b > MAX_EXP_DEN) ? real(toNumber(v)) : v;
}

// ── arithmetic ──

const tooLong = (v) => bitLength(v.n) + bitLength(v.d) > MAX_BITS;

export function add(a, b) {
  if (a.k === "q" && b.k === "q") {
    const [n, d] = lowest(a.n * b.d + b.n * a.d, a.d * b.d), v = { k: "q", n, d, form: formOf(a, b) };
    return tooLong(v) ? real(toNumber(v)) : v;
  }
  return real(toNumber(a) + toNumber(b));
}

export function neg(a) {
  if (a.k === "q") return { ...withForm(a, a.form), n: -a.n };
  return real(-toNumber(a));
}
export const sub = (a, b) => add(a, neg(b));

export function mul(a, b) {
  const form = formOf(a, b);
  if (a.k === "q" && b.k === "q") {
    const [n, d] = lowest(a.n * b.n, a.d * b.d), v = { k: "q", n, d, form };
    if (!tooLong(v)) return v;
  }
  if (a.k !== "x" && b.k !== "x" && sign(a) > 0 && sign(b) > 0) {
    const x = exponentsOf(a), y = exponentsOf(b);
    if (x && y) return fromExponents([...x, ...y], form);
  }
  if (sign(a) === 0 || sign(b) === 0) return frac(0n, 1n, form);
  return real(toNumber(a) * toNumber(b));
}

export function invert(a) {
  if (sign(a) === 0) throw new CalcError("divZero");
  if (a.k === "q") { const [n, d] = lowest(a.d, a.n); return { k: "q", n, d, form: a.form }; }
  if (a.k === "m") return { k: "m", e: a.e.map(([p, x, y]) => [p, -x, y]), form: a.form };
  return real(1 / a.x);
}
export const div = (a, b) => mul(a, invert(b));

export function pow(a, b) {
  const form = formOf(a, b), s = sign(a);
  if (s === 0) {
    if (sign(b) < 0) throw new CalcError("divZero");
    return frac(sign(b) === 0 ? 1n : 0n, 1n, form);
  }
  if (b.k === "q") {
    if (b.d === 1n) {
      if (b.n === 0n) return frac(1n, 1n, form);
      const base = b.n < 0n ? invert(a) : a, e = abs(b.n);
      if (base.k === "q" && Number(e) * (bitLength(base.n) + bitLength(base.d)) <= MAX_BITS) {
        return { k: "q", n: base.n ** e, d: base.d ** e, form };
      }
    } else if (s < 0) throw new CalcError("notReal");
    const x = s > 0 ? exponentsOf(a) : null;
    if (x) return fromExponents(x.map(([p, n, d]) => [p, n * b.n, d * b.d]), form);
  } else if (s < 0) throw new CalcError("notReal");
  return real(s > 0 ? 2 ** (log2Of(a) * toNumber(b)) : toNumber(a) ** toNumber(b));
}

/** The `n`th root, odd ones of negative numbers too. */
export function root(a, n) {
  if (sign(n) === 0) throw new CalcError("divZero");
  if (sign(a) < 0 && isInteger(n) && n.n % 2n !== 0n) return neg(pow(neg(a), invert(n)));
  return pow(a, invert(n));
}

/** log of `a` to the base `b`, exact where one is a power of the other. */
export function logBase(a, b) {
  if (sign(a) <= 0 || sign(b) <= 0) throw new CalcError("notPositive");
  const den = log2Of(b);
  if (den === 0) throw new CalcError("divZero");
  const x = exponentsOf(a), y = exponentsOf(b), form = formOf(a, b);
  if (x && x.length === 0) return frac(0n, 1n, form);
  if (x && y && x.length === y.length && x.every(([p], i) => p === y[i][0])) {
    const ratios = x.map(([, n, d], i) => lowest(n * y[i][2], d * y[i][1]));
    if (ratios.every(([n, d]) => n === ratios[0][0] && d === ratios[0][1])) return frac(ratios[0][0], ratios[0][1], form);
  }
  return real(log2Of(a) / den);
}

export const TWO = frac(2n);
/** 2 to the `c`/1200: an interval by its size in cents. */
export const fromCents = (c) => pow(TWO, div(c, frac(1200n, 1n, c.form)));
/** `k` steps of `n` equal ones of `period`. */
export const fromSteps = (k, n, period = TWO) => pow(period, div(k, n));

export function floor(v) {
  if (v.k === "q") return frac((v.n - (((v.n % v.d) + v.d) % v.d)) / v.d, 1n, v.form);
  const x = Math.floor(toNumber(v));
  if (!Number.isFinite(x)) throw new CalcError("tooBig");
  return frac(BigInt(x), 1n, v.form);
}
/** To the nearest whole number, halves away from zero. */
export function round(v) {
  const half = frac(1n, 2n, v.form);
  return sign(v) < 0 ? neg(floor(add(neg(v), half))) : floor(add(v, half));
}
export function mod(a, b) {
  if (sign(b) === 0) throw new CalcError("divZero");
  return sub(a, mul(b, floor(div(a, b))));
}

/** `v` moved by whole periods into 1 … period (an interval's own name). */
export function reduce(v, period = TWO) {
  const size = log2Of(period);
  if (size <= 0) throw new CalcError("badPeriod");
  let r = mul(v, pow(period, frac(BigInt(-Math.floor(log2Of(v) / size)))));
  // Whichever side of the period a rounded logarithm put it on.
  if (compare(r, period) >= 0) r = div(r, period);
  else if (compare(r, frac(1n)) < 0) r = mul(r, period);
  return r;
}

export function compare(a, b) {
  if (a.k === "q" && b.k === "q") { const l = a.n * b.d, r = b.n * a.d; return l < r ? -1 : l > r ? 1 : 0; }
  if (a.k !== "x" && b.k !== "x" && sign(a) > 0 && sign(b) > 0) {
    const x = exponentsOf(a), y = exponentsOf(b);
    if (x && y && x.length === y.length && x.every(([p, n, d], i) => p === y[i][0] && n === y[i][1] && d === y[i][2])) return 0;
  }
  return Math.sign(toNumber(a) - toNumber(b));
}

// ── fractions that stand near ──

/**
 * The simplest fractions near the positive number `x`, each nearer than every
 * simpler one, [{n, d, cents}] (cents: how far the fraction lies above it),
 * until one is within `within` cents.
 */
export function nearFractions(x, { within = 0.0005, maxDen = 1e7 } = {}) {
  const out = [];
  if (!(x > 0) || !Number.isFinite(x)) return out;
  let best = Infinity;
  const offer = (n, d) => {
    if (n < 1 || d < 1 || d > maxDen || n > 1e15) return false;
    const cents = 1200 * Math.log2(n / d / x), off = Math.abs(cents);
    if (off < best - 1e-9) { best = off; out.push({ n, d, cents: Math.abs(cents) < 1e-9 ? 0 : cents }); }
    return off > within;
  };
  // Down the Stern–Brocot tree by the continued fraction, stopping at each
  // fraction between two convergents: those are the only ones that can win.
  let [p0, q0, p1, q1] = [0, 1, 1, 0], y = x;
  for (;;) {
    const a = Math.floor(y);
    for (let k = Math.max(1, a - 200); k <= a; k++) if (!offer(p0 + k * p1, q0 + k * q1) && best <= within) return out;
    if (a === 0 && !offer(p0, q0) && best <= within) return out;
    [p0, q0, p1, q1] = [p1, q1, p0 + a * p1, q0 + a * q1];
    const rest = y - a;
    if (rest < 1e-12 || q1 > maxDen) break;
    y = 1 / rest;
  }
  return out;
}

/** …and of those the few worth reading: each at least half as far off again
 *  as the one before it, and none so far off that nobody would mean it. */
export function namedNear(x, { most = 6, from = 40 } = {}) {
  const out = [];
  for (const f of nearFractions(x)) {
    const off = Math.abs(f.cents), last = out.at(-1);
    if (off > from || f.n === f.d) continue;
    if (!last || off <= Math.abs(last.cents) / 2) out.push(f);
  }
  return out.slice(0, most);
}

/** The value as a fraction: itself, or the simplest within half a thousandth
 *  of a cent, marked `approx`. */
export function toFraction(v) {
  if (v.k === "q") return withForm(v, "frac");
  const x = toNumber(v), s = Math.sign(x);
  if (s === 0) return frac(0n);
  const near = nearFractions(Math.abs(x)).at(-1);
  if (!near || Math.abs(near.cents) > 0.0005) throw new CalcError("noFraction");
  return { ...frac(BigInt(s * near.n), BigInt(near.d)), approx: true };
}
export const toDecimal = (v) => withForm(v, "dec");
export const toFactors = (v) => withForm(v, "factor");

// ── writing them ──

const digitsOf = (v) => abs(v).toString().length;

/** `10^e` as the display has it. */
const SUPER = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
export const superscript = (text) => [...String(text)].map((c) => SUPER[c] ?? c).join("");

/** Decimal digits (a string, no point) and the exponent of the first, as text. */
function layDigits(negative, digits, exp) {
  const minus = negative ? "−" : "", d = digits.replace(/0+$/, "") || "0";
  if (exp >= 24 || exp < -7) return `${minus}${d[0]}${d.length > 1 ? "." + d.slice(1) : ""} × 10${superscript(exp)}`;
  if (exp < 0) return `${minus}0.${"0".repeat(-exp - 1)}${d}`;
  const whole = d.slice(0, exp + 1).padEnd(exp + 1, "0"), rest = d.slice(exp + 1);
  return `${minus}${whole}${rest ? "." + rest : ""}`;
}

/** A value in decimals, to twelve digits. */
export function decimalText(v, digits = 12) {
  if (v.k === "q") {
    if (v.n === 0n) return "0";
    if (v.d === 1n && digitsOf(v.n) <= 24) return `${v.n < 0n ? "−" : ""}${abs(v.n)}`;
    const n = abs(v.n);
    let exp = digitsOf(v.n) - digitsOf(v.d);
    if (exp >= 0 ? n < v.d * 10n ** BigInt(exp) : n * 10n ** BigInt(-exp) < v.d) exp--;
    const up = digits - 1 - exp;
    const num = up >= 0 ? n * 10n ** BigInt(up) : n, den = up >= 0 ? v.d : v.d * 10n ** BigInt(-up);
    let text = ((num * 2n + den) / (den * 2n)).toString();
    if (text.length > digits) { text = text.slice(0, digits); exp++; }
    return layDigits(v.n < 0n, text, exp);
  }
  if (v.k === "m") { // by its logarithm, which has no largest number
    const l = log2Of(v) * Math.log10(2), x = toNumber(v);
    if (!Number.isFinite(x) || x === 0) {
      const exp = Math.floor(l);
      return layDigits(false, (10 ** (l - exp)).toFixed(9).replace(".", ""), exp);
    }
  }
  const x = toNumber(v);
  if (x === 0) return "0";
  const [mant, exp] = Math.abs(x).toExponential(digits - 1).split("e");
  return layDigits(x < 0, mant.replace(".", ""), Number(exp));
}

/** …in hexadecimal, with `$` before it: `$1.8` is 1.5. "" past 40 digits. */
export function hexText(v, places = 8) {
  const q = v.k === "q" ? v : exactDouble(toNumber(v));
  if (!q || bitLength(q.n) - bitLength(q.d) > 160) return "";
  const scale = 16n ** BigInt(places), n = abs(q.n) * scale;
  const all = ((n * 2n + q.d) / (q.d * 2n)).toString(16).toUpperCase().padStart(places + 1, "0");
  const rest = all.slice(-places).replace(/0+$/, "");
  return `${q.n < 0n ? "−" : ""}$${all.slice(0, -places)}${rest ? "." + rest : ""}`;
}

function exactDouble(x) {
  if (!Number.isFinite(x)) return null;
  let d = 1n;
  while (!Number.isInteger(x) && d < 1n << 80n) { x *= 2; d *= 2n; }
  return { k: "q", n: BigInt(Math.trunc(x)), d };
}

/** …as a fraction, or "" where it is none, or longer than anybody reads. */
export function fractionText(v, most = 400) {
  if (v.k !== "q" || digitsOf(v.n) + digitsOf(v.d) > most) return "";
  return `${v.n < 0n ? "−" : ""}${abs(v.n)}${v.d === 1n ? "" : `/${v.d}`}`;
}

/** …as a ratio between two frequencies: a whole number is n/1. */
export function ratioText(v, most) {
  const s = fractionText(v, most);
  return s && !s.includes("/") ? `${s}/1` : s;
}

const expText = (a, b) => (b === 1n ? superscript(a) : `^(${a < 0n ? "−" : ""}${abs(a)}/${b})`);

/** …as prime powers, 3⁴ ÷ (2⁴ × 5), or "" where they are not known. */
export function factorText(v) {
  if (v.k === "q" && v.n < 0n) { const s = factorText(neg(v)); return s && (/[ ]/.test(s) ? `−(${s})` : `−${s}`); }
  const e = sign(v) > 0 ? exponentsOf(v) : null;
  if (!e) return "";
  const side = (list) => list.map(([p, a, b]) => `${p}${a === 1n && b === 1n ? "" : expText(a, b)}`).join(" × ");
  const up = e.filter(([, a]) => a > 0n), down = e.filter(([, a]) => a < 0n).map(([p, a, b]) => [p, -a, b]);
  if (e.length === 0) return "1";
  const top = up.length ? side(up) : "1";
  return down.length === 0 ? top : `${top} ÷ ${down.length > 1 ? `(${side(down)})` : side(down)}`;
}

/** A result as its own form writes it. */
export function valueText(v) {
  if (v.form === "factor") return factorText(v) || valueText(withForm(v, "frac"));
  if (v.form === "frac" && v.k === "q") return fractionText(v, 60) || decimalText(v);
  return decimalText(v);
}

/** A value as JSON holds it, and back. */
export function packValue(v) {
  const form = v.form;
  if (v.k === "q") return { q: `${v.n}/${v.d}`, form };
  if (v.k === "m") return { m: v.e.map((x) => x.map(String)), form };
  return { x: v.x, form };
}
export function unpackValue(p) {
  const form = ["frac", "dec", "factor"].includes(p.form) ? p.form : "dec";
  if (p.q) { const [n, d] = p.q.split("/"); return frac(BigInt(n), BigInt(d), form); }
  if (p.m) return fromExponents(p.m.map((x) => x.map(BigInt)), form);
  return { ...real(Number(p.x)), form };
}
