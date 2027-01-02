// The two graphs of an articulation's control (item 512, views/articulations.js): what
// its digits make of it, and how it wears off. Both are drawn from the engine's
// twin (core/engine/articulation.js) and drawn ON: a point is a setting.
//
//   curve  across, the digits, 0 to F…F as they are typed; up, the control's
//          value in its own unit. The end points slide sideways (the digits it
//          runs between), the middle one up and down (how it is bent).
//   fade   across, ticks, with a line at every row of the pattern; up, how much
//          of the control is left. The first point is the end of its hold, the
//          last where it has worn off — at the right-hand edge, never — and the
//          middle one bends it.
//
// The view owns the settings: a drag comes out through `onDrag(point, value)`,
// and what is to be drawn goes in through paint().

import { themeColors } from "./theme.js";
import { uiDpr, toLayout, localPoint } from "./zoom.js";
import { fxReach, fxFaded, fxCurve } from "../../core/engine/articulation.js";

const PAD = { l: 48, r: 10, t: 10, b: 17 };
const GRAB = 14;              // how near a press has to be to take a point
const NEVER_TICKS = 48;       // what a fade that never comes is drawn across
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const short = (v) => String(+v.toFixed(Math.abs(v) < 10 ? 2 : 1)).replace("-", "−");

/** One canvas: sized, pressed and dragged alike for both graphs. */
function graph(cls, title, points, onDrag) {
  const canvas = document.createElement("canvas");
  canvas.className = `fx-graph ${cls}`;
  canvas.title = title;
  const g = { canvas, at: [], held: null, stroke: 0, start: null, end: null };
  const near = (e) => {
    const p = localPoint(canvas, e);
    let best = null, d = Infinity;
    for (const q of g.at) { const n = Math.hypot(q.x - p.x, q.y - p.y); if (n < d) { d = n; best = q; } }
    return { p, best, d };
  };
  canvas.addEventListener("pointerdown", (e) => {
    const { best, d } = near(e);
    if (!best || (d > GRAB && e.pointerType === "mouse") || d > 2 * GRAB) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    g.held = best.name;
    g.stroke++;
    g.start?.();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (g.held === null) {
      const { best, d } = near(e), over = d <= GRAB ? points[best.name] : "";
      if (canvas.style.cursor !== over) canvas.style.cursor = over;
      return;
    }
    const p = localPoint(canvas, e);
    onDrag(g.held, g.value(g.held, p.x, p.y), g.stroke);
  });
  const drop = () => { if (g.held !== null) { g.held = null; g.end?.(); } };
  canvas.addEventListener("pointerup", drop);
  canvas.addEventListener("pointercancel", drop);
  return g;
}

/** The canvas ready to be drawn on, its frame and grid drawn; null while it has
 *  no size (its panel is folded). */
function open(canvas, across, up) {
  const r = canvas.getBoundingClientRect(), W = Math.round(toLayout(r.width)), H = Math.round(toLayout(r.height));
  if (W < 80 || H < 40) return null;
  const dpr = uiDpr(), w = Math.round(W * dpr), h = Math.round(H * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d"), C = themeColors(), X = (v) => PAD.l + v * (W - PAD.l - PAD.r), Y = (v) => H - PAD.b - v * (H - PAD.t - PAD.b);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = C.cvBg;
  ctx.fillRect(0, 0, W, H);
  ctx.font = `10px ${getComputedStyle(document.documentElement).getPropertyValue("--mono-font")}`;
  ctx.lineWidth = 1;
  ctx.strokeStyle = C.border;
  ctx.beginPath();
  for (const v of across) { const x = Math.round(X(v)) + 0.5; ctx.moveTo(x, PAD.t); ctx.lineTo(x, H - PAD.b); }
  for (const v of up) { const y = Math.round(Y(v)) + 0.5; ctx.moveTo(PAD.l, y); ctx.lineTo(W - PAD.r, y); }
  ctx.stroke();
  const text = (s, x, y, align, ink = C.dim) => { ctx.fillStyle = ink; ctx.textAlign = align; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); };
  return {
    ctx, C, W, H, X, Y, text,
    unX: (x) => clamp((x - PAD.l) / (W - PAD.l - PAD.r), 0, 1),
    unY: (y) => clamp((H - PAD.b - y) / (H - PAD.t - PAD.b), 0, 1),
    line(f) { // of 0…1 across: a point a pixel, so that a corner stays one
      ctx.strokeStyle = C.envLine; ctx.lineWidth = 1.75; ctx.lineJoin = "round";
      ctx.beginPath();
      const n = W - PAD.l - PAD.r;
      for (let i = 0; i <= n; i++) { const v = i / n; if (i === 0) ctx.moveTo(X(v), Y(f(v))); else ctx.lineTo(X(v), Y(f(v))); }
      ctx.stroke();
    },
    now(v, height, label) { // where the argument being tried stands
      ctx.strokeStyle = C.accent; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(X(v), H - PAD.b); ctx.lineTo(X(v), Y(height)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.accent;
      ctx.beginPath(); ctx.arc(X(v), Y(height), 3, 0, Math.PI * 2); ctx.fill();
      if (label) text(label, clamp(X(v), PAD.l + 14, W - PAD.r - 14), H - PAD.b + 9, "center", C.accent);
    },
    points(list, held) {
      for (const q of list) {
        ctx.beginPath(); ctx.arc(q.x, q.y, q.name === held ? 6 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = q.hollow ? C.cvBg : C.envNode; ctx.fill();
        ctx.strokeStyle = C.envNode; ctx.lineWidth = 1.5; ctx.stroke();
      }
    },
  };
}

/** What the digits make of a control. `onDrag("start"|"end", 0…1)`, or
 *  `("half", 0…1)`: how far along the middle is. */
export function curveGraph(title, onDrag) {
  const g = graph("fx-curvegraph", title, { start: "ew-resize", end: "ew-resize", half: "ns-resize" }, onDrag);
  let last = null;
  g.value = (name, x, y) => {
    const { o, m, lo, span } = last;
    if (name !== "half") return m.inverse ? 1 - o.unX(x) : o.unX(x);
    return m.to === m.from ? 0.5 : clamp((lo + o.unY(y) * span - m.from) / (m.to - m.from), 0, 1);
  };
  /** `m` the control, `v` its digits' value now (0…1, turned round where it is),
   *  `digits` how many it has. */
  g.paint = (m, v, digits) => {
    const o = open(g.canvas, [0, 0.25, 0.5, 0.75, 1], [0, 0.5, 1]);
    if (!o) return;
    const lo = Math.min(m.from, m.to), span = Math.abs(m.to - m.from) || 1, turned = (x) => (m.inverse ? 1 - x : x), up = (x) => (m.to === m.from ? 0.5 : (x - lo) / span);
    last = { o, m, lo, span };
    o.text(short(m.to === m.from ? m.to : lo + span), PAD.l - 9, o.Y(1), "right");
    if (m.to !== m.from) o.text(short(lo), PAD.l - 9, o.Y(0), "right");
    // The ends of the digits, unless the argument stands where one is written.
    const here = o.X(turned(v)), room = 34 + 6 * digits;
    if (here - PAD.l > room) o.text(`$${"0".repeat(digits)}`, PAD.l, o.H - PAD.b + 9, "left");
    if (o.W - PAD.r - here > room) o.text(`$${"F".repeat(digits)}`, o.W - PAD.r, o.H - PAD.b + 9, "right");
    o.line((x) => up(fxReach(m, turned(x))));
    const max = 16 ** digits - 1;
    o.now(turned(v), up(fxReach(m, v)), `$${Math.round(turned(v) * max).toString(16).toUpperCase().padStart(digits, "0")}`);
    const at = (name, x, value) => ({ name, x: o.X(clamp(turned(x), 0, 1)), y: o.Y(up(value)) });
    g.at = [at("start", m.start, m.from), at("end", m.end, m.to), at("half", (m.start + m.end) / 2, m.from + (m.to - m.from) * fxCurve(m.f, 0.5, m.g))];
    o.points(g.at, g.held);
  };
  return g;
}

/** How a control wears off. `onDrag("hold", ticks)`, `("over", ticks)` — 0:
 *  never — or `("half", 0…1)`: how much has gone at the middle. */
export function fadeGraph(title, onDrag) {
  const g = graph("fx-fadegraph", title, { hold: "ew-resize", over: "ew-resize", half: "ns-resize" }, onDrag);
  let last = null, frozen = 0;
  // The scale stands still under a drag, and is fitted when it ends.
  g.start = () => { frozen = last?.ticks ?? 0; };
  g.end = () => { frozen = 0; if (last) g.paint(last.m, last.speed, last.age, last.words); };
  g.value = (name, x, y) => {
    const { o, m, ticks } = last, t = Math.round(o.unX(x) * ticks);
    if (name === "half") return 1 - o.unY(y);
    if (name === "hold") return m.over > 0 ? Math.min(t, Math.max(ticks - m.over, 0)) : t;
    return o.unX(x) >= 1 ? 0 : Math.max(1, t - m.hold);
  };
  /** `speed` ticks a row; `age` ticks since a key was struck, or null; `words`
   *  {never, ticks(n)}. */
  g.paint = (m, speed, age, words) => {
    const never = m.over <= 0, end = m.hold + m.over;
    const ticks = frozen || (never ? Math.max(NEVER_TICKS, m.hold * 1.25) : Math.max(4, end * 1.25)), rows = ticks / speed;
    const lines = rows <= 40 ? Array.from({ length: Math.floor(rows) + 1 }, (_, i) => (i * speed) / ticks) : [0];
    const o = open(g.canvas, [...lines, 1], [0, 0.5, 1]);
    last = { o: o ?? last?.o, m, ticks, speed, age, words };
    if (!o) return;
    o.text("100%", PAD.l - 9, o.Y(1), "right");
    o.text("0%", PAD.l - 9, o.Y(0), "right");
    o.line((x) => 1 - fxFaded(m, x * ticks));
    if (never) o.text(words.never, (PAD.l + o.W - PAD.r) / 2, o.Y(0.5) - 8, "center");
    else o.text(words.ticks(end), clamp(o.X(end / ticks), PAD.l + 24, o.W - PAD.r - 24), o.H - PAD.b + 9, "center");
    if (age !== null && age >= 0 && age <= ticks) o.now(age / ticks, 1 - fxFaded(m, age), "");
    const at = (name, t, left, hollow = false) => ({ name, x: o.X(clamp(t / ticks, 0, 1)), y: o.Y(left), hollow });
    g.at = never ? [at("hold", m.hold, 1), at("over", ticks, 1, true)]
      : [at("hold", m.hold, 1), at("over", end, 0), at("half", m.hold + m.over / 2, 1 - fxCurve(m.df, 0.5, m.dg))];
    o.points(g.at, g.held);
  };
  return g;
}
