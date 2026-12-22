// Drawing a keymap as a board — shared by the Keymap tab (views/keymap.js), the
// Keymap Maker's picture and the strip that docks under the grids
// (keymapbar.js), so the layout you build is pixel-for-pixel the layout you
// glance at while typing notes.
//
// Two sizes of the same picture. FULL is the editor's: big caps, the cents
// offset under each note, room to aim a mouse at one. COMPACT is the docked
// strip's: the same lattice and the same colours at a third of the height,
// because it lives under a tracker grid whose rows are the thing you are
// actually looking at.
//
// The colour is the point of both. A cap is tinted by its DEGREE within the
// period, so the repeating bands are the isomorphism made visible — and a
// layout that cannot reach some degree shows it as a colour that never appears.
//
// A layout that says it is a PIANO (keymap.js `piano`) is drawn as one instead:
// white keys and black ones, two rows of the computer keyboard to each piano
// keyboard, and one or two of those above each other. There the colour has
// nothing left to say — the keys' own shape says which note is which — and what
// a hand looks for is the letter to press, so the letter is the larger print.

import { themeColors, isDarkTheme } from "./theme.js";
import { canvasFont } from "./fonts.js";
import { paintNoteCell } from "./cellpaint.js";
import { nearestDegreeIndex } from "../../core/tuning/pitchtables.js";
import { noteCentsOff } from "./notenames.js";
import { ROW_CODES, ROW_ORDER, PIANO_ROW, pianoRow, resolveKeymap, keymapNote } from "./keymap.js";

/** Cap geometry per size, in device-independent px before the fit-to-box scale.
 *  `step` is the vertical pitch: less than `h`, so the hexes interlock the way
 *  they do on a real hex board, but not so much that a cap's cents marker lands
 *  under the row drawn after it. */
export const BOARD_SIZES = {
  full: { w: 62, h: 56, step: 52, pad: 18, legend: 10, glyph: 15, cents: 9, maxScale: 2.2 },
  compact: { w: 40, h: 34, step: 31, pad: 4, legend: 7, glyph: 10, cents: 0, maxScale: 1.25 },
};

/** The piano's keys per size: a white key's `w`×`h`, a black one's `bw`×`bh`,
 *  the `gap` between two keyboards, and `wrap`, the margin either side that a
 *  wraparound mark is drawn in. `key` is the computer key's letter and `note`
 *  the note's name under it (`bkey`, `bnote` on a black key). */
export const PIANO_SIZES = {
  full: { w: 62, h: 122, bw: 42, bh: 68, gap: 12, pad: 18, wrap: 30,
    key: 23, note: 13, bkey: 18, bnote: 10, cents: 9, maxScale: 2.2 },
  compact: { w: 40, h: 65, bw: 27, bh: 34, gap: 5, pad: 4, wrap: 20,
    key: 15, note: 10, bkey: 13, bnote: 8, cents: 0, maxScale: 1.25 },
};

// How far each row is pushed right, in cap widths. A typewriter keyboard
// staggers by about a quarter of a key per row; the lattice does not care, but
// a board that looks like the keyboard under your hands is far easier to read
// off — which is also why the stagger can be switched OFF. Ortholinear boards
// (Planck, Preonic, and most split ergonomic keyboards) put their keys in true
// columns, and on one of those the staggered picture is the misleading one.
const ROW_STAGGER = { N: 0, Q: 0.35, A: 0.6, Z: 0.95 };
const ROW_ORTHO = { N: 0, Q: 0, A: 0, Z: 0 };

/** A flat-topped hexagon, which is how the Lumatone's own sheets draw a cap. */
export function hexPath(ctx, cx, cy, rx, ry) {
  const k = rx * 0.5;
  ctx.moveTo(cx - k, cy - ry);
  ctx.lineTo(cx + k, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx + k, cy + ry);
  ctx.lineTo(cx - k, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

/** A keycap: the rounded rectangle an ortholinear board actually has. Slightly
 *  inset, so neighbouring caps read as separate keys the way the interlocking
 *  hexagons do without a gap. */
export function capPath(ctx, cx, cy, rx, ry) {
  const r = Math.min(rx, ry) * 0.28;
  ctx.roundRect(cx - rx * 0.92, cy - ry * 0.88, rx * 1.84, ry * 1.76, r);
}

/** The un-scaled size of `spec`'s board at `size`, for a caller that has to
 *  decide how tall to make its canvas before it draws. */
export function boardExtent(spec, size = "full", ortho = false) {
  if (spec.piano) {
    const g = pianoGeometry(spec, size);
    return { w: g.w, h: g.h, rows: spec.rows.length };
  }
  const S = BOARD_SIZES[size];
  const rows = ROW_ORDER.filter((r) => spec.rows.includes(r));
  // Hexagons interlock, so their rows sit closer together than a cap is tall;
  // rectangles do not, and stacking them at the hex pitch would overlap them.
  const step = ortho ? S.h : S.step;
  // …and with no stagger the board is exactly ten caps wide, not eleven.
  const wide = ortho ? S.w * 10 : S.w * 11;
  return {
    w: S.pad * 2 + wide,
    h: S.pad * 2 + step * (rows.length - 1) + S.h,
    rows: rows.length,
  };
}

/**
 * A piano's keys, un-scaled: `{ w, h, keys, wraps }`.
 *
 *   keys   [{ code, black, silent, tonic, l, t, r, b }], white keys before the
 *          black ones that lie on them. A black key stands on the line between
 *          the two white keys it is between, so a keyboard whose first black
 *          key lies below its first white one hangs over to the left.
 *   wraps  [{ from: {x, y}, to: {x, y} }] — where a cycle longer than a
 *          row runs off the end of one keyboard and carries on at the start of
 *          the one above: the right edge of the lower one's last white key and
 *          the left edge of the upper one's first.
 *
 * `spec.rows` decides how many keyboards there are: two rows make one, four
 * make two, one above the other.
 */
export function pianoGeometry(spec, size = "full") {
  const S = PIANO_SIZES[size];
  const { base, cycle, deck: deckStep } = spec.piano;
  const resolved = resolveKeymap(spec);
  const rows = ROW_ORDER.filter((r) => spec.rows.includes(r)).map((row) => ({ row, ...pianoRow(row, base) }));
  const decks = [...new Set(rows.map((r) => r.deck))].sort((x, y) => y - x); // top one first
  const has = (deck) => rows.some((r) => r.deck === deck && !r.black);
  const pairs = cycle > PIANO_ROW && deckStep === PIANO_ROW
    ? decks.filter((d) => has(d) && has(d + 1)) : [];
  const over = rows.some((r) => r.black && resolved.has(ROW_CODES[r.row][0])) ? S.bw / 2 : 0;
  const left = S.pad + (pairs.length ? S.wrap : over);
  const top = (deck) => S.pad + decks.indexOf(deck) * (S.h + S.gap);
  const keys = [];
  for (const { row, deck, black } of [...rows].sort((x, y) => x.black - y.black)) {
    ROW_CODES[row].forEach((code, col) => {
      const x = left + col * S.w, t = top(deck);
      const j = deck * deckStep + col;
      keys.push({
        code, black, silent: !resolved.has(code),
        tonic: !black && ((j % cycle) + cycle) % cycle === 0,
        ...(black ? { l: x - S.bw / 2, r: x + S.bw / 2, t, b: t + S.bh } : { l: x, r: x + S.w, t, b: t + S.h }),
      });
    });
  }
  const low = (deck) => top(deck) + (S.bh + S.h) / 2;
  return {
    w: left + PIANO_ROW * S.w + S.pad + (pairs.length ? S.wrap : 0),
    h: S.pad * 2 + decks.length * S.h + (decks.length - 1) * S.gap,
    keys,
    wraps: pairs.map((d) => ({
      from: { x: left + PIANO_ROW * S.w, y: low(d) }, to: { x: left, y: low(d + 1) },
    })),
  };
}

/** The key under (x, y) of a painted board, or null for none. `layout` is what
 *  paintKeymapBoard returned: a piano's keys are hit by their own shapes, the
 *  black ones first since they lie on the white, and a hex board's caps by the
 *  nearest centre — the cut-off just over half the spacing between two caps in
 *  a row, which is the right radius at any zoom without knowing the scale. */
export function capAt(layout, x, y) {
  let white = null, best = null, bestD = Infinity;
  for (const [code, c] of layout) {
    if (c.box) {
      if (x < c.box.l || x >= c.box.r || y < c.box.t || y >= c.box.b) continue;
      if (c.black) return code;
      white = code;
      continue;
    }
    const d = (c.x - x) ** 2 + (c.y - y) ** 2;
    if (d < bestD) { bestD = d; best = code; }
  }
  return white ?? (best !== null && bestD < (capPitch(layout) * 0.6) ** 2 ? best : null);
}

/** The spacing between two neighbouring caps of a row. */
function capPitch(layout) {
  for (const row of ROW_ORDER) {
    const a = layout.get(ROW_CODES[row][0]), b = layout.get(ROW_CODES[row][1]);
    if (a && b) return Math.hypot(b.x - a.x, b.y - a.y);
  }
  return 40;
}

/** A painted board's keys, moved down by `dy` — for a caller that painted it
 *  below something else of its own. */
export function shiftCaps(layout, dy) {
  return new Map([...layout].map(([code, c]) => [code, {
    ...c, y: c.y + dy, ...(c.box ? { box: { ...c.box, t: c.box.t + dy, b: c.box.b + dy } } : {}),
  }]));
}

/**
 * Paint `spec` into `ctx`, fitted and centred inside a `w`×`h` box.
 *
 * Returns `Map<code, {x, y}>` of cap centres in BOX coordinates — with a
 * `box` and a `black` besides on a piano — which is what capAt() hit-tests
 * clicks and wheels against; a caller that only displays can ignore it. A
 * piano's silent black key is no key at all: it is not drawn, and is not in the
 * map.
 *
 * @param opts.held      Set of codes sounding right now (painted in the accent)
 * @param opts.selected  the code under edit, if any (painted with a caret ring)
 * @param opts.legend    (code) => the key's printed letter
 * @param opts.size      "full" | "compact"
 * @param opts.ground    fill the box first (the tab does; the strip has CSS)
 * @param opts.shift     the keyboard's transposition, in the layout's unit
 */
export function paintKeymapBoard(ctx, opts) {
  const {
    spec, preset, octave, shift = 0, w, h, size = "full", ortho = false,
    held = EMPTY_SET, selected = null, legend = defaultLegend, ground = true,
  } = opts;
  const C = themeColors();
  if (ground) {
    ctx.fillStyle = C.cvBg;
    ctx.fillRect(0, 0, w, h);
  }
  if (spec.piano) {
    return paintPiano(ctx, { spec, preset, octave, shift, w, h, size, held, selected, legend }, C);
  }

  const stagger = ortho ? ROW_ORTHO : ROW_STAGGER;
  const S = BOARD_SIZES[size];
  const dark = isDarkTheme();

  const rows = ROW_ORDER.filter((r) => spec.rows.includes(r)).reverse(); // top row first
  const extent = boardExtent(spec, size, ortho);
  const scale = Math.min(w / extent.w, h / extent.h, S.maxScale);
  const dx = (w - extent.w * scale) / 2;
  const dy = (h - extent.h * scale) / 2;

  ctx.save();
  ctx.translate(dx, dy);
  ctx.scale(scale, scale);

  const layout = new Map();
  const resolved = resolveKeymap(spec);
  // What the generator ALONE would give, so a cap is marked only where it
  // really departs from the lattice. A piano layout is nothing but overrides
  // — it is not a lattice at all — so marking every one of its keys would be
  // true and useless; an inert generator marks nothing.
  const inert = spec.x === 0 && spec.y === 0;
  const plain = inert ? null : resolveKeymap({ ...spec, overrides: {} });
  const total = preset?.table?.length ?? 0;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  rows.forEach((row, ri) => {
    ROW_CODES[row].forEach((code, col) => {
      const cx = S.pad + (col + stagger[row]) * S.w + S.w / 2;
      const cy = S.pad + ri * (ortho ? S.h : S.step) + S.h / 2;
      layout.set(code, { x: cx * scale + dx, y: cy * scale + dy });
      const note = resolved.has(code) ? keymapNote(spec, code, octave, preset, resolved, shift) : null;
      paintCap(ctx, {
        code, cx, cy, note, preset, total, S, C, dark,
        held: held.has(code), selected: selected === code, ortho,
        overridden: plain !== null && resolved.get(code) !== plain.get(code), legend,
      });
    });
  });

  ctx.restore();
  return layout;
}

const EMPTY_SET = new Set();

/** What a key is printed with on a US keyboard — the fallback for hosts with no
 *  navigator.keyboard.getLayoutMap(), and what the strip uses outright. */
export const SYMBOL_LEGEND = {
  Semicolon: ";", Comma: ",", Period: ".", Slash: "/", Quote: "'",
};

export const defaultLegend = (code) =>
  code.startsWith("Key") || code.startsWith("Digit")
    ? code.slice(-1)
    : SYMBOL_LEGEND[code] ?? code;

function paintCap(ctx, o) {
  const { cx, cy, note, preset, total, S, C, dark } = o;
  const degree = note === null ? -1 : nearestDegreeIndex(note, preset).index;
  const hue = total > 0 && degree >= 0 ? Math.round((degree / total) * 360) : 0;

  ctx.beginPath();
  if (o.ortho) capPath(ctx, cx, cy, S.w * 0.5, S.h * 0.5);
  else hexPath(ctx, cx, cy, S.w * 0.5, S.h * 0.54);
  if (note === null) ctx.fillStyle = dark ? "#1b1b1b" : "#e9e9e9";
  else if (o.held) ctx.fillStyle = C.accent;
  else ctx.fillStyle = `hsl(${hue} 55% ${dark ? 21 : 87}%)`;
  ctx.fill();
  ctx.lineWidth = o.selected ? 3 : 1;
  ctx.strokeStyle = o.selected ? C.caret
    : note === null ? C.border : `hsl(${hue} 50% ${dark ? 42 : 58}%)`;
  ctx.stroke();

  // An overridden cap is ringed — the layout is no longer purely the generator
  // there, and that has to be visible or the readout's numbers lie.
  if (o.overridden) {
    ctx.beginPath();
    ctx.arc(cx + S.w * 0.32, cy - S.h * 0.3, S.w * 0.056, 0, Math.PI * 2);
    ctx.fillStyle = C.accent2;
    ctx.fill();
  }

  ctx.fillStyle = C.dim;
  ctx.font = canvasFont(S.legend);
  ctx.fillText(o.legend(o.code), cx - S.w * 0.3, cy - S.h * 0.28);

  if (note === null) return;
  const charW = S.glyph * 0.53, rowH = S.glyph + 1;
  ctx.font = canvasFont(S.glyph);
  ctx.textAlign = "left";
  paintNoteCell(ctx, note, preset, cx - charW * 2, cy - rowH / 2 + 2, charW, rowH,
    { note: C.fg, sentinel: C.fg2, dim: C.dim, offGrid: C.accent });
  ctx.textAlign = "center";

  // The compact board has no room for a cents line, and the colour plus the
  // glyph's own accidental already say where the note sits.
  if (S.cents === 0) return;
  const cents = noteCentsOff(note);
  if (cents !== 0) {
    ctx.font = canvasFont(S.cents);
    ctx.fillStyle = C.dim;
    ctx.fillText(`${cents > 0 ? "+" : ""}${cents}¢`, cx, cy + S.h * 0.25);
  }
}

// ── the piano ──

function paintPiano(ctx, o, C) {
  const { spec, preset, octave, shift, size } = o;
  const S = PIANO_SIZES[size];
  const g = pianoGeometry(spec, size);
  const scale = Math.min(o.w / g.w, o.h / g.h, S.maxScale);
  const dx = (o.w - g.w * scale) / 2;
  const dy = (o.h - g.h * scale) / 2;
  const resolved = resolveKeymap(spec);
  const layout = new Map();

  ctx.save();
  ctx.translate(dx, dy);
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  for (const k of g.keys) {
    const selected = o.selected === k.code;
    if (k.black && k.silent && !selected) continue; // nothing over a small step
    const note = k.silent ? null : keymapNote(spec, k.code, octave, preset, resolved, shift);
    paintPianoKey(ctx, k, { note, preset, S, C, selected, held: o.held.has(k.code), legend: o.legend(k.code) });
    layout.set(k.code, {
      x: ((k.l + k.r) / 2) * scale + dx,
      // Where its letter is: the part of a white key no black one covers.
      y: (k.black ? (k.t + k.b) / 2 : k.t + (S.bh + S.h) / 2) * scale + dy,
      box: { l: k.l * scale + dx, r: k.r * scale + dx, t: k.t * scale + dy, b: k.b * scale + dy },
      black: k.black,
    });
  }
  for (const m of g.wraps) paintWrap(ctx, m, S, C);
  ctx.restore();
  return layout;
}

function paintPianoKey(ctx, k, o) {
  const { S, C, note } = o;
  const w = k.r - k.l, h = k.b - k.t, cx = (k.l + k.r) / 2;
  const kind = k.black ? "Accidental" : "Natural";
  const ink = o.held ? C.proceedFg : C[`key${kind}Ink`];

  ctx.beginPath();
  ctx.roundRect(k.l + 0.5, k.t, w - 1, h, [0, 0, w * 0.12, w * 0.12]);
  if (note !== null) {
    ctx.fillStyle = o.held ? C.accent : C[`key${kind}`];
    ctx.fill();
  } else if (!k.black) {
    ctx.fillStyle = C.panel2;
    ctx.fill();
  }
  ctx.lineWidth = o.selected ? 3 : 1;
  ctx.strokeStyle = o.selected ? C.caret : C.keyEdge;
  ctx.stroke();

  const keyPx = k.black ? S.bkey : S.key, notePx = k.black ? S.bnote : S.note;
  // The letters share what is theirs: all of a black key, and of a white one
  // the part below the black keys.
  const t = k.black ? k.t : k.t + S.bh, room = k.b - t;
  const keyY = t + room * (k.black ? 0.34 : S.cents ? 0.27 : 0.29);
  const noteY = t + room * (k.black ? 0.74 : S.cents ? 0.58 : 0.68);
  ctx.textAlign = "center";
  ctx.font = canvasFont(keyPx);
  ctx.fillStyle = note === null ? C.dim : ink;
  ctx.fillText(o.legend, cx, keyY);
  if (note === null) return;

  const charW = notePx * 0.53, rowH = notePx + 1;
  ctx.font = canvasFont(notePx);
  ctx.textAlign = "left";
  paintNoteCell(ctx, note, o.preset, cx - charW * 2, noteY - rowH / 2, charW, rowH,
    { note: ink, sentinel: ink, dim: ink, offGrid: o.held ? ink : C[`key${kind}Off`] });
  ctx.textAlign = "center";
  if (S.cents && !k.black) {
    const cents = noteCentsOff(note);
    if (cents !== 0) {
      ctx.font = canvasFont(S.cents);
      ctx.fillStyle = ink;
      ctx.fillText(`${cents > 0 ? "+" : ""}${cents}¢`, cx, t + room * 0.79);
    }
  }
  // Every cycle's first key: which C is which is the first thing a hand asks
  // of a keyboard, and a scale of nineteen has no pattern of blacks to say it.
  if (k.tonic) {
    ctx.fillStyle = o.held ? ink : C[`key${kind}Off`];
    ctx.fillRect(k.l + w * 0.2, k.b - Math.max(3.5, S.h * 0.045), w * 0.6, Math.max(2, S.h * 0.02));
  }
}

/** The two halves of a wraparound: off the end of the lower keyboard and up,
 *  and up into the start of the one above. */
function paintWrap(ctx, { from, to }, S, C) {
  const m = S.wrap, r = m * 0.24, up = m * 0.75, a = m * 0.2;
  ctx.strokeStyle = C.accent2;
  ctx.lineWidth = Math.max(1.5, m * 0.09);
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  // Lower right: out of the last key, round the corner, up.
  const x = from.x + m * 0.6;
  ctx.moveTo(from.x + m * 0.16, from.y);
  ctx.arcTo(x, from.y, x, from.y - up, r);
  ctx.lineTo(x, from.y - up);
  ctx.moveTo(x - a, from.y - up + a);
  ctx.lineTo(x, from.y - up);
  ctx.lineTo(x + a, from.y - up + a);
  // Upper left: up from below, round the corner, into the first key.
  const u = to.x - m * 0.62, end = to.x - m * 0.12;
  ctx.moveTo(u, to.y + up);
  ctx.arcTo(u, to.y, end, to.y, r);
  ctx.lineTo(end, to.y);
  ctx.moveTo(end - a, to.y - a);
  ctx.lineTo(end, to.y);
  ctx.lineTo(end - a, to.y + a);
  ctx.stroke();
}
