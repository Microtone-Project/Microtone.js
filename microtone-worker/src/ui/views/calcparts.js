// The pieces the calculator's tools are built from (item 513).

import { t } from "../i18n.js";
import { setIconLabel } from "../icons.js";
import { CalcError } from "../../calc/number.js";

export function el(tag, cls = "", ...content) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...content.filter((c) => c !== null && c !== undefined));
  return e;
}

/** An SVG element, with the text of its tooltip where it has one. */
export function svg(tag, attrs = {}, tip = "") {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (tip) { const title = svg("title"); title.textContent = tip; e.append(title); }
  return e;
}

export function button(label, onClick, { title = "", cls = "", icon = "" } = {}) {
  const b = el("button", cls);
  b.type = "button";
  if (icon) setIconLabel(b, icon, label); else b.append(label);
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/** Write text only where it changed: a press lands on the node that was there. */
export function put(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** A row of pushbuttons, one of them in: [[value, label, title], …]. */
export function segmented(items, onPick, name) {
  const box = el("span", "mst-seg");
  box.setAttribute("role", "group");
  if (name) box.setAttribute("aria-label", name);
  const all = items.map(([value, label, title]) => {
    const b = button(label, () => onPick(value), { title });
    box.append(b);
    return [value, b];
  });
  return {
    box,
    set(value) {
      for (const [v, b] of all) {
        b.classList.toggle("active", v === value);
        b.setAttribute("aria-pressed", String(v === value));
      }
    },
  };
}

/**
 * A box for text that means something. `onText(text)` runs as it is typed and
 * may throw a CalcError, which the box then wears; `bump(±1)` steps it by ↑ ↓.
 */
export function field(onText, { title = "", cls = "", name = "", bump = null } = {}) {
  const i = el("input", `calc-text ${cls}`.trim());
  i.type = "text";
  i.spellcheck = false;
  i.autocomplete = "off";
  if (title) i.title = title;
  if (name) i.setAttribute("aria-label", name);
  i.addEventListener("input", () => onText(i.value));
  i.addEventListener("keydown", (e) => {
    const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (d && bump) { e.preventDefault(); bump(d); }
  });
  return i;
}

/** What went wrong, in words. */
export function errorText(e) {
  if (e instanceof CalcError) return t(`calc.err.${e.code}`, e.params);
  console.error(e);
  return t("calc.err.badPlace");
}

export const cents = (c, digits = 3) => {
  const x = Math.abs(c).toFixed(digits);
  return `${c < 0 && Number(x) !== 0 ? "−" : ""}${x} ¢`;
};
export const signedCents = (c, digits = 3) => {
  const x = Math.abs(c).toFixed(digits);
  return `${Number(x) === 0 ? "" : c < 0 ? "−" : "+"}${x} ¢`;
};

/** A number with a minus sign that is one. */
export const minus = (n) => String(n).replace("-", "−");

/** Put `text` on the clipboard. */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no permission, or no clipboard */ }
  const box = el("textarea", "calc-copybox");
  box.value = text;
  document.body.append(box);
  box.select();
  let done = false;
  try { done = document.execCommand("copy"); } catch { /* nothing left to try */ }
  box.remove();
  return done;
}

/** A line of a readout: its name, and a value that a press copies. */
export function readout(label, title = "") {
  const row = el("div", "calc-read"), name = el("span", "calc-read-name", label);
  let copy = "";
  const value = button("", async () => {
    if (!copy || !(await copyText(copy))) return;
    value.classList.add("copied");
    name.textContent = t("calc.copied");
    setTimeout(() => { value.classList.remove("copied"); name.textContent = label; }, 900);
  }, { cls: "calc-read-value calc-bare", title: t("calc.copy") });
  if (title) name.title = title;
  row.append(name, value);
  return {
    row,
    /** `text` on screen (or a node), `plain` what is copied; "" for none. */
    set(text, plain = text) {
      copy = typeof plain === "string" ? plain.replace(/−/g, "-") : "";
      if (typeof text === "string") put(value, text || "—"); else value.replaceChildren(text);
      value.disabled = !copy;
    },
  };
}

/** A list of small buttons that each put something in a field. */
export function chips(list, onPick) {
  return list.map(({ label, title = "", value, on = false }) => button(label, () => onPick(value), { title, cls: `calc-chip${on ? " on" : ""}` }));
}

/** A <select> with `groups` [[label or "", [[value, text], …]], …]; `first` is
 *  what it shows while nothing in it is chosen. */
export function chooser(onPick, { title = "", name = "" } = {}) {
  const s = el("select", "calc-select");
  if (title) s.title = title;
  if (name) s.setAttribute("aria-label", name);
  s.addEventListener("change", () => onPick(s.value));
  return {
    select: s,
    fill(first, groups, value = "") {
      const option = ([v, text]) => { const o = el("option", "", text); o.value = v; return o; };
      s.replaceChildren();
      if (first !== null) { const o = option(["", first]); o.disabled = true; o.hidden = true; s.append(o); }
      for (const [label, items] of groups) {
        if (!label) { s.append(...items.map(option)); continue; }
        const g = el("optgroup", "", ...items.map(option));
        g.label = label;
        s.append(g);
      }
      s.value = value;
      s.mtSync?.();
    },
    set(value) { if (s.value !== value) { s.value = value; s.mtSync?.(); } },
  };
}

/** A labelled thing in a row of them. */
export function labelled(label, ...content) {
  const single = content.length === 1 && content[0] instanceof Element && content[0].matches("input, select");
  return el(single ? "label" : "span", "calc-field", el("span", "calc-field-name", label), ...content);
}

/**
 * The button that plays something: `notes()` gives cents above 1/1, `how` the
 * way (Listener.play's options). While its own sound lasts it stops it.
 */
export function listenButton(listener, label, notes, how = {}, title = "") {
  const b = button(label, () => {
    if (listener.from === b) { listener.stop(); return; }
    listener.play(notes(), { ...how, from: b });
  }, { icon: "play", title, cls: "calc-listen" });
  b.listenLabel = label;
  return b;
}

/** Another name on a listen button, whichever way it stands. */
export function relabel(b, label) {
  if (b.listenLabel === label) return;
  b.listenLabel = label;
  setIconLabel(b, "play", label);
}
