// A temperament as a picture (item 530): the ratios of two of its numbers set
// out on a plane, so many of the one across and so many of the other up, with
// the period of the basis — the octave — left out. A comma is then a way from
// one place to another that is the same note again, and the plane falls into
// tiles: a strip for one comma, a parallelogram of so many notes for two.
//
// Only what lies IN the plane is told of. A comma with a third number in it
// leads out of it, and what two of those make between them may lead back.
//
// Pure.

import { centsOf } from "./number.js";
import { dot, kernel, lll, simplest } from "./lattice.js";
import { rowText, valueOf } from "./temper.js";

/** How far the picture goes each way at the least, and at the most to have a
 *  comma's end in it; with one number alone there is room for more. */
const LEAST = { x: 4, y: 2 }, MOST = { x: 8, y: 6 }, MOST_ALONE = 12;
const mod = (a, n) => ((a % n) + n) % n;

/** The note an interval is (a whole `row`), whatever its octave: the same text
 *  for the same note. */
export const noteOf = ({ normal }, row) => normal.map((r, i) => (i === 0 ? mod(dot(r, row), r[0]) : dot(r, row))).join(" ");

/**
 * The plane of basis numbers `across` and `up` (places in the basis; `up` null
 * for none): {x, y, cells, commas, closes}. It goes from −x to x and from −y to
 * y; `closes` is how many notes there are in all of it, however far one goes,
 * or null where they never come to an end.
 *
 * A cell is {x, y, row, note, name, own}: `row` the interval, brought into the
 * octave, `note` what it is (noteOf), `name` the simplest ratio of the plane
 * that is the same note, and `own` whether that is this one. `commas` are the
 * simplest that make all of the plane's: [{x, y, row, text, inside}].
 */
export function plane(temperament, across = 1, up = temperament.basis.length > 2 ? 2 : null) {
  const { basis, normal } = temperament, l = basis.map((b) => b.log2), n = basis.length;
  const places = up === null ? [0, across] : [0, across, up], sizes = places.map((i) => l[i]);
  const whole = (part) => { const row = Array(n).fill(0n); places.forEach((p, i) => { row[p] = part[i]; }); return row; };

  const height = (part) => part.reduce((s, k, i) => s + Math.abs(Number(k)) * sizes[i], 0);
  const out = simplest(lll(kernel(normal.map((r) => places.map((p) => r[p])), places.length), sizes), height);
  const most = up === null ? { x: MOST_ALONE, y: 0 } : MOST;
  const commas = out.map((part) => {
    const down = part.reduce((s, k, i) => s + Number(k) * sizes[i], 0) < 0, row = whole(down ? part.map((k) => -k) : part);
    const x = Number(row[across]), y = up === null ? 0 : Number(row[up]);
    return { x, y, row, text: rowText(row, basis, "⟩"), inside: Math.abs(x) <= most.x && Math.abs(y) <= most.y };
  });
  const reach = (key, least) => Math.max(least, ...commas.filter((c) => c.inside).map((c) => Math.abs(c[key])));
  const X = reach("x", LEAST.x), Y = up === null ? 0 : reach("y", LEAST.y);

  const at = (x, y) => {
    const octaves = x * l[across] + (up === null ? 0 : y * l[up]);
    return whole([BigInt(-Math.floor(octaves / l[0] + 1e-9)), BigInt(x), BigInt(y)]);
  };
  // The simplest name of a note may lie outside the picture, but never further
  // than what is as complex as its corner. Of two as simple, the one with less
  // of the second number, and then the one upward.
  const weight = (x, y) => Math.abs(x) * l[across] + (up === null ? 0 : Math.abs(y) * l[up]), corner = weight(X, Y) + 1e-9;
  const names = new Map();
  if (commas.length) {
    const wide = Math.floor(corner / l[across]), high = up === null ? 0 : Math.floor(corner / l[up]), all = [];
    for (let y = -high; y <= high; y++) for (let x = -wide; x <= wide; x++) if (weight(x, y) <= corner) all.push({ x, y, size: weight(x, y) });
    all.sort((a, b) => (Math.abs(a.size - b.size) > 1e-9 ? a.size - b.size : Math.abs(a.y) - Math.abs(b.y) || b.y - a.y || b.x - a.x));
    for (const c of all) { const note = noteOf(temperament, at(c.x, c.y)); if (!names.has(note)) names.set(note, c); }
  }
  const cells = [];
  for (let y = Y; y >= -Y; y--) {
    for (let x = -X; x <= X; x++) {
      const row = at(x, y), note = noteOf(temperament, row), first = names.get(note) ?? { x, y };
      cells.push({ x, y, row, note, name: rowText(at(first.x, first.y), basis, "⟩"), own: first.x === x && first.y === y });
    }
  }
  const closes = commas.length < places.length - 1 ? null : up === null ? Math.abs(commas[0].x) : Math.abs(commas[0].x * commas[1].y - commas[1].x * commas[0].y);
  return { x: X, y: Y, cells, commas, closes };
}

/** The cell an interval stands on, whatever its octave, or null for one that
 *  is not of the plane's numbers. */
export function placeOf(row, across, up) {
  return row.every((k, i) => k === 0n || i === 0 || i === across || i === up) ? { x: Number(row[across]), y: up === null ? 0 : Number(row[up]) } : null;
}

/** An interval's tempered size and its just one, in cents. */
export function sizesOf({ basis, primes }, row) {
  return { cents: row.reduce((s, k, i) => s + Number(k) * primes[i].cents, 0), just: centsOf(valueOf(row, basis)) };
}
