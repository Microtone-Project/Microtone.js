// Whole-number linear algebra (item 530): what the monzos of a set of commas
// make between them, and what the vals of a set of tunings agree on.
//
// A row is an array of BigInt, and a list of rows is the LATTICE of everything
// they add up to with whole numbers. All of it is exact: the numbers on the way
// to a small answer are often far past what a double holds.
//
//   hermite     the one way to write a lattice, so two are the same where
//               their rows are
//   kernel      every row that comes to 0 with all of these: the commas of some
//               vals, or the vals of some commas
//   index       how many times too thin a lattice is for the space it lies in
//   lll         the same lattice by short rows (Lenstra, Lenstra and Lovász, in
//               whole numbers throughout: Cohen, A Course in Computational
//               Algebraic Number Theory, algorithm 2.6.7)
//
// Pure.

const abs = (v) => (v < 0n ? -v : v);
const floorDiv = (a, b) => { const q = a / b; return a % b !== 0n && (a < 0n) !== (b < 0n) ? q - 1n : q; };
/** a/b to the nearest whole number, b > 0. */
const nearest = (a, b) => floorDiv(2n * a + b, 2n * b);

const addTo = (row, k, other) => { if (k !== 0n) for (let i = 0; i < row.length; i++) row[i] += k * other[i]; };
export const isZero = (row) => row.every((x) => x === 0n);
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0n);
const transposed = (rows, n) => Array.from({ length: n }, (_, i) => rows.map((r) => r[i]));

/** Bring `rows` to echelon form over their first `columns` numbers, in place,
 *  by whole-number steps that can be undone; the columns the pivots stand in. */
function echelon(rows, columns) {
  const pivots = [];
  for (let c = 0; c < columns && pivots.length < rows.length; c++) {
    const r = pivots.length;
    for (;;) { // Euclid down the column, always by the smallest number in it
      let at = -1;
      for (let i = r; i < rows.length; i++) if (rows[i][c] !== 0n && (at < 0 || abs(rows[i][c]) < abs(rows[at][c]))) at = i;
      if (at < 0) break;
      [rows[r], rows[at]] = [rows[at], rows[r]];
      let left = false;
      for (let i = r + 1; i < rows.length; i++) {
        addTo(rows[i], -(rows[i][c] / rows[r][c]), rows[r]);
        left ||= rows[i][c] !== 0n;
      }
      if (!left) break;
    }
    if (rows[r][c] === 0n) continue;
    if (rows[r][c] < 0n) rows[r] = rows[r].map((x) => -x);
    for (let i = 0; i < r; i++) addTo(rows[i], -floorDiv(rows[i][c], rows[r][c]), rows[r]);
    pivots.push(c);
  }
  return pivots;
}

/** The Hermite normal form: as many rows as the rank, the first number of each
 *  positive, those above it from 0 up to it. */
export function hermite(rows) {
  if (rows.length === 0) return [];
  const out = rows.map((r) => r.slice());
  return out.slice(0, echelon(out, rows[0].length).length);
}
export const rank = (rows) => hermite(rows).length;

/** The rows beside `rows`' columns, with an identity after them: echelon form
 *  then says how every column is made, and what is left over makes nothing. */
function worked(rows, n) {
  const beside = transposed(rows, n).map((r, i) => [...r, ...Array.from({ length: n }, (_, k) => (k === i ? 1n : 0n))]);
  const pivots = echelon(beside, rows.length);
  return { beside, pivots };
}

/** All the rows of `n` numbers that come to 0 with each of `rows`: a basis. */
export function kernel(rows, n) {
  const { beside, pivots } = worked(rows, n);
  return beside.slice(pivots.length).map((r) => r.slice(rows.length));
}

/** A row that comes to `want[i]` with `rows[i]`, or null where none does. */
export function solve(rows, want, n) {
  const { beside, pivots } = worked(rows, n), m = rows.length, left = want.slice(), out = Array(n).fill(0n);
  pivots.forEach((c, i) => {
    if (left[c] % beside[i][c] !== 0n) return;
    const k = left[c] / beside[i][c];
    addTo(left, -k, beside[i].slice(0, m));
    addTo(out, k, beside[i].slice(m));
  });
  return isZero(left) ? out : null;
}

/** 1 for a lattice that holds every whole row of the space it spans, 2 for one
 *  that holds half of them …; 0 for rows that are not independent. */
export function index(rows) {
  if (rows.length === 0) return 1n;
  const turned = transposed(rows, rows[0].length), pivots = echelon(turned, rows.length);
  return pivots.length < rows.length ? 0n : pivots.reduce((p, c, i) => p * turned[i][c], 1n);
}

/**
 * The lattice of the independent `rows` by short rows, nearly at right angles.
 * The length of a row is √Σ(sizes[i]·row[i])².
 */
export function lll(rows, sizes) {
  const b = rows.map((r) => r.slice()), n = b.length;
  if (n < 2) return b;
  const weights = sizes.map((s) => BigInt(Math.max(1, Math.round(s * s * 2 ** 24))));
  const product = (x, y) => { let s = 0n; for (let i = 0; i < x.length; i++) s += weights[i] * x[i] * y[i]; return s; };
  // Counted from 1 as the book does; d[i] is the determinant of the first i.
  const d = [1n], l = Array.from({ length: n + 1 }, () => []);
  const orthogonal = (k) => {
    for (let j = 1; j <= k; j++) {
      let u = product(b[k - 1], b[j - 1]);
      for (let i = 1; i < j; i++) u = (d[i] * u - l[k][i] * l[j][i]) / d[i - 1];
      if (j < k) l[k][j] = u; else d[k] = u;
    }
  };
  const reduce = (k, j) => {
    if (2n * abs(l[k][j]) <= d[j]) return;
    const q = nearest(l[k][j], d[j]);
    addTo(b[k - 1], -q, b[j - 1]);
    l[k][j] -= q * d[j];
    for (let i = 1; i < j; i++) l[k][i] -= q * l[j][i];
  };
  let k = 2, most = 1;
  orthogonal(1);
  while (k <= n) {
    if (k > most) { most = k; orthogonal(k); }
    reduce(k, k - 1);
    if (100n * d[k] * d[k - 2] < 99n * d[k - 1] * d[k - 1] - 100n * l[k][k - 1] * l[k][k - 1]) {
      [b[k - 1], b[k - 2]] = [b[k - 2], b[k - 1]];
      for (let j = 1; j <= k - 2; j++) [l[k][j], l[k - 1][j]] = [l[k - 1][j], l[k][j]];
      const m = l[k][k - 1], B = (d[k - 2] * d[k] + m * m) / d[k - 1];
      for (let i = k + 1; i <= most; i++) {
        const t = l[i][k];
        l[i][k] = (d[k] * l[i][k - 1] - m * t) / d[k - 1];
        l[i][k - 1] = (B * t + m * l[i][k]) / d[k];
      }
      d[k - 1] = B;
      k = Math.max(2, k - 1);
    } else {
      for (let j = k - 2; j >= 1; j--) reduce(k, j);
      k++;
    }
  }
  return b;
}

/** Every sum of `rows` with numbers from −most to most, one of each pair of
 *  opposites, `fn(row, counts)`. */
function sums(rows, most, fn) {
  const counts = Array(rows.length).fill(0n), top = BigInt(most);
  const walk = (i, row, led) => {
    if (i === rows.length) { if (led) fn(row, counts); return; }
    for (let k = led ? -top : 0n; k <= top; k++) {
      counts[i] = k;
      const next = row.slice();
      addTo(next, k, rows[i]);
      walk(i + 1, next, led || k !== 0n);
    }
    counts[i] = 0n;
  };
  if (rows.length) walk(0, Array(rows[0].length).fill(0n), false);
}
/** How far sums() may look: 5 ways each of up to 4 rows, 3 each of up to 7. */
const reach = (n) => (n <= 4 ? 2 : n <= 7 ? 1 : 0);

/**
 * A basis of the lattice whose rows are as small as can be found by `measure`,
 * the smallest first. `reduced` is what lll() made of it, whose own rows are
 * the answer where the lattice has too many of them to look through.
 */
export function simplest(reduced, measure) {
  const bySize = (a, b) => a.size - b.size, own = reduced.map((row) => ({ row, size: measure(row) })).sort(bySize);
  const far = reach(reduced.length), found = [];
  if (far === 0) return own.map((x) => x.row);
  sums(reduced, far, (row, counts) => found.push({ row, counts: counts.slice(), size: measure(row) }));
  const out = [], held = [];
  for (const { row, counts } of found.sort(bySize)) {
    // Taken where the ones before and it can still be filled up to a basis.
    if (index([...held, counts]) !== 1n) continue;
    held.push(counts);
    out.push(row);
    if (out.length === reduced.length) return out;
  }
  return own.map((x) => x.row);
}

/**
 * `row` less whichever sum of the lattice `reduced` (from lll()) leaves the
 * least by `measure`: the simplest of all that differ by the lattice.
 */
export function nearestTo(row, reduced, sizes, measure) {
  const weigh = (r) => r.map((x, i) => Number(x) * sizes[i]), times = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const upright = [];
  for (const r of reduced) {
    const own = weigh(r), u = own.slice();
    for (const v of upright) { const f = times(own, v) / times(v, v); v.forEach((x, i) => { u[i] -= f * x; }); }
    upright.push(u);
  }
  const at = row.slice();
  for (let pass = 0; pass < 60; pass++) { // a long row takes a few: a double holds only its first figures
    let moved = false;
    for (let i = reduced.length - 1; i >= 0; i--) {
      const k = Math.round(times(weigh(at), upright[i]) / times(upright[i], upright[i]));
      if (k !== 0) { addTo(at, -BigInt(k), reduced[i]); moved = true; }
    }
    if (!moved) break;
  }
  let best = at, size = measure(at);
  const offer = (r) => { const s = measure(r); if (s < size - 1e-9) { size = s; best = r; } };
  if (reach(reduced.length)) sums(reduced, reach(reduced.length), (d) => { offer(at.map((x, i) => x + d[i])); offer(at.map((x, i) => x - d[i])); });
  return best;
}
