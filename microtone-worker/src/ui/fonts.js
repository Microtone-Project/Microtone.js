// Canvas webfont plumbing. The tracker-grid typeface is the --cv-font custom
// property in css/microtone.css, and the one for labels and numbers is
// --mono-font; the canvas views build their ctx.font through canvasFont() /
// canvasMonoFont() so ANY webfont declared there (@font-face, FontFace API)
// works. One catch makes this module necessary:
// canvas fillText never TRIGGERS a webfont download — only DOM usage does —
// so an undownloaded face silently renders as the fallback forever.
// loadCanvasFonts() force-loads the stack through the CSS Font Loading API
// and fires a repaint callback once the real faces are in.

const FALLBACK = 'ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", monospace';

const _families = new Map();

/** A family stack from a custom property (cached — getComputedStyle is too
 *  slow for per-frame reads; see refreshCanvasFont). */
function familyOf(token) {
  let f = _families.get(token);
  if (f === undefined) {
    f = getComputedStyle(document.documentElement).getPropertyValue(token).trim() || FALLBACK;
    _families.set(token, f);
  }
  return f;
}

/** The --cv-font family stack. */
export function canvasFontFamily() {
  return familyOf("--cv-font");
}

/** ctx.font string for the tracker grid at `px`. */
export function canvasFont(px) {
  return `${px}px ${familyOf("--cv-font")}`;
}

/** The weight of a note's symbol, --weight-note: the one dial for the canvases
 *  and the DOM alike. */
export function noteWeight() {
  let w = _families.get("--weight-note");
  if (w === undefined) {
    w = getComputedStyle(document.documentElement).getPropertyValue("--weight-note").trim() || "400";
    _families.set("--weight-note", w);
  }
  return w;
}

/** ctx.font string for a note's name at `px` (Motif Notes): what the note cell
 *  writes in a notation (cellpaint.js), wider than the grid's own characters. */
export function canvasNoteFont(px, weight = noteWeight()) {
  return `${weight} ${px}px ${familyOf("--note-font")}`;
}

/** …and for the marks of a note's symbol that are Motif Grid's: Kite's ticks,
 *  and a Kite note on four cells. */
export function canvasNoteMarkFont(px, weight = noteWeight()) {
  return `${weight} ${px}px ${familyOf("--cv-font")}`;
}

/** ctx.font string for a canvas's labels and numbers at `px` (Motif Mono). */
export function canvasMonoFont(px) {
  return `${px}px ${familyOf("--mono-font")}`;
}

/** ctx.font string for the transport face at `px` (Motif Transport) — also the
 *  wide note cell's octave digit, which has three quarters of a cell to sit in. */
export function canvasTransportFont(px) {
  return `${px}px ${familyOf("--transport-font")}`;
}

/** ctx.font string for a canvas's labels and numbers at `px` (Motif Code). */
export function canvasCodeFont(px) {
  return `${px}px ${familyOf("--code-font")}`;
}

/** Drop the cached families, and the notes' weight — call when they may have
 *  changed (theme switch, live experimentation from the console). */
export function refreshCanvasFont() {
  _families.clear();
}

/**
 * Force-load the webfont faces the canvas views use (one load per size the
 * views draw at), then fire onReady so they repaint with the real font —
 * paints before this resolves may show the fallback stack.
 */
export async function loadCanvasFonts(sizes, onReady) {
  try {
    await Promise.all(sizes.flatMap((px) => [canvasFont(px), canvasNoteFont(px), canvasNoteMarkFont(px), canvasMonoFont(px), canvasCodeFont(px), canvasTransportFont(px)].map((f) => document.fonts.load(f))));
    await document.fonts.ready;
  } catch { /* no Font Loading API / blocked fetch — the fallback stack stands */ }
  onReady?.();
}
