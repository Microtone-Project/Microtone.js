// UI zoom (item 198.4) — the in-app equivalent of the browser's own Ctrl+± .
//
// A page cannot drive the browser's zoom, so this is the app zooming itself:
// a `zoom` on the root element, which scales the DOM chrome, the popups and
// the canvas grids together. Two consequences, both of which every caller has
// to respect, and both of which `uiDpr` / `localPoint` below exist to hide:
//
//   1. LAYOUT pixels shrink. At 125% a 1200 px viewport lays out as 960, so a
//      canvas sized from `host.clientWidth` gets a 960-wide backing store that
//      the browser then blows up to 1200 — a quarter of the grid's crispness
//      thrown away. The backing store therefore carries the zoom as well as
//      the device pixel ratio: that is `uiDpr()`, which is what every canvas
//      here sizes itself by.
//
//      …but VIEWPORT UNITS do not shrink with them. `vw` and `vh` go on
//      meaning hundredths of the real window, so a `height: 100vh` shell
//      inside a zoomed root lays out a full window tall and then renders a
//      quarter taller than the window, hanging its foot off the bottom of the
//      screen — while its WIDTH, which comes from a percentage, follows the
//      zoom correctly. That asymmetry is the whole symptom. The factor is
//      therefore also published as the `--ui-zoom` custom property, and every
//      viewport length in css/microtone.css divides by it; see the note
//      beside that property's declaration.
//
//   2. POINTER coordinates do not. `clientX`, `offsetX` and
//      `getBoundingClientRect()` all report VISUAL pixels, so the usual
//      `e.clientX - rect.left` is 1.25× the layout distance the canvas painted
//      in. Dividing by the zoom puts it back; `localPoint()` is that division,
//      and a hit test that works in RATIOS (`delta / rect.width`) needs
//      nothing, since the factor cancels.
//
// The steps are the ones browsers offer (Chromium's and Firefox's ladders put
// together around 125%), so the control feels like the keyboard shortcut it
// stands in for. The choice is the setting "interface.scale" (prefs.js): the
// Settings tab makes it, app.js applies it here, and the key below holds a copy
// wherever the setting is kept, which is what initZoom reads.

const STEPS = Object.freeze([0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.2, 1.25, 4 / 3, 1.5, 1.75, 2, 2.5]);
const STORAGE_KEY = "microtone-zoom";
const DEFAULT_ZOOM = 1;
/** The factors a setting may hold: the ladder's ends, and anything between. */
export const ZOOM_MIN = STEPS[0], ZOOM_MAX = STEPS[STEPS.length - 1];

let _zoom = DEFAULT_ZOOM;
const _listeners = new Set();

/** The factor in force. 1 unless someone has zoomed. */
export function uiZoom() { return _zoom; }

/** Canvas backing-store scale: device pixels per LAYOUT pixel. Every canvas in
 *  the app sizes itself by this rather than by `devicePixelRatio` alone. */
export function uiDpr() { return (globalThis.devicePixelRatio || 1) * _zoom; }

/**
 * Where a pointer event landed inside `el`, in that element's own LAYOUT
 * pixels — the coordinate space its canvas painted in. The one conversion
 * every hit test needs; see note 2 in the header for why.
 */
export function localPoint(el, ev) {
  const r = el.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / _zoom, y: (ev.clientY - r.top) / _zoom };
}

/** The inverse trip: a layout-pixel point inside `el`, as client coordinates —
 *  for the synthetic events the keyboard context menu raises (gridmenu.js). */
export function clientPoint(el, x, y) {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + x * _zoom, clientY: r.top + y * _zoom };
}

/** Visual pixels → layout pixels. For the few places holding a bare distance
 *  rather than a point (`offsetX`, a viewport width used as a layout bound). */
export function toLayout(px) { return px / _zoom; }

/** "125%": a factor as Settings shows it. */
export function zoomLabel(z = _zoom) { return `${Math.round(z * 100)}%`; }

/** The factors Settings offers: the ladder, with the one in force put in its
 *  place where that is not a rung (written by hand, or by a build whose ladder
 *  differed). */
export function zoomChoices() {
  if (STEPS.some((s) => Math.abs(s - _zoom) < 1e-6)) return [...STEPS];
  return [...STEPS, _zoom].sort((a, b) => a - b);
}

/** Apply a factor. Out-of-range values are clamped, not refused — it is user
 *  data, and a stale one must never wedge the app. */
export function setUiZoom(z) {
  const next = Math.min(Math.max(Number(z) || DEFAULT_ZOOM, ZOOM_MIN), ZOOM_MAX);
  if (Math.abs(next - _zoom) < 1e-6) return;
  _zoom = next;
  applyZoom();
  for (const fn of _listeners) fn(_zoom);
}

/** Fired after every change, so the canvas views can re-measure. Most of them
 *  are woken by their own ResizeObserver anyway — the root's layout width
 *  really does change — but a canvas sized in fixed pixels would not be. */
export function onZoomChange(fn) { _listeners.add(fn); }

function applyZoom() {
  const root = document.documentElement;
  // At 100% both properties come OFF rather than going to "1": a page with no
  // zoom at all is the one configuration every browser agrees about, and the
  // stylesheet's `var(--ui-zoom, 1)` fallback already says 1.
  if (_zoom === DEFAULT_ZOOM) {
    root.style.removeProperty("zoom");
    root.style.removeProperty("--ui-zoom");
  } else {
    root.style.zoom = String(_zoom);
    root.style.setProperty("--ui-zoom", String(_zoom));
  }
}

/**
 * Keep the BROWSER's touch zoom off — on the tracker, which zooms itself,
 * and on the player (css/microtone.css says why, beside its `touch-action`
 * rule). The viewport tag's user-scalable=no and the stylesheet's
 * `touch-action: pan-x pan-y` stop it everywhere but iOS, whose Safari has
 * ignored the tag since iOS 10; there it is WebKit's own gesture events
 * that carry the pinch, and cancelling the first two cancels the zoom.
 *
 * iOS's double tap needs one more thing. Safari asks touch-action about it
 * only through the element the tap would CLICK — the nearest with a click
 * listener, looking no higher than <body> — so where nothing answers a click
 * (in Microtone Touch: the section column below its last button) it zooms
 * whatever the CSS says. A listener that does nothing, on everything under
 * <body>, gives every tap something to click; popups join <body> later, so
 * its children are watched (a childList-only observer: it wakes when a
 * popup opens or closes, never per frame).
 *
 * Touch screens only: on a Mac the gesture events are the trackpad's pinch,
 * which nothing stray sets off.
 */
export function holdBrowserZoom() {
  if (!(navigator.maxTouchPoints > 0)) return;
  const cancel = (e) => e.preventDefault();
  document.addEventListener("gesturestart", cancel);
  document.addEventListener("gesturechange", cancel);
  const nothing = () => {};
  // Adding the same listener twice is a no-op, so a re-walk is harmless.
  const answerClicks = () => { for (const el of document.body.children) el.addEventListener("click", nothing); };
  answerClicks();
  new MutationObserver(answerClicks).observe(document.body, { childList: true });
}

/** Boot-time zoom: the remembered factor, else 100%. Call before the first paint. */
export function initZoom() {
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* private mode */ }
  const z = Number(saved);
  _zoom = Number.isFinite(z) && z > 0
    ? Math.min(Math.max(z, ZOOM_MIN), ZOOM_MAX)
    : DEFAULT_ZOOM;
  applyZoom();
}
