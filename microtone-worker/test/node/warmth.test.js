// The Analogue Warmth Edition's calendar rule (src/ui/warmth.js) and the two
// lists it feeds in theme.js. Everything here is DOM-free on purpose: the date
// arithmetic and the roster are the parts that must not drift, and a browser
// smoke test cannot run them on a day of its choosing.
//
// The behaviour under test, in one sentence: the edition arrives on its own for
// exactly one local day a year (or whenever PUBLISHED is flipped), joins the ◐
// button's roster while it is here, and can never end up in the saved-theme
// whitelist — so it never outlives its day. (And `airy`, the fancy theme: a
// saved choice Settings offers, on the button's roster never.)

import { test } from "node:test";
import assert from "node:assert/strict";

import { isAprilFools, warmthInSeason, setWarmthClock, themeRoster } from "../../src/ui/warmth.js";
import { THEMES, WARMTH, AIRY, isThemeName } from "../../src/ui/theme.js";
import { FANCY_THEMES, HIDDEN_THEMES, THEME_CHOICES } from "../../src/ui/themenames.js";
import { readFileSync } from "node:fs";

const day = (y, m, d, h = 12) => new Date(y, m - 1, d, h); // 1-based month

test("April 1st, and only April 1st", () => {
  assert.equal(isAprilFools(day(2027, 4, 1)), true);
  assert.equal(isAprilFools(day(2027, 4, 1, 0)), true);   // first minute
  assert.equal(isAprilFools(day(2027, 4, 1, 23)), true);  // last
  assert.equal(isAprilFools(day(2027, 3, 31, 23)), false);
  assert.equal(isAprilFools(day(2027, 4, 2, 0)), false);
  // The one off-by-one that matters: getMonth() is 0-based, so a rule written
  // from the calendar rather than the API lands on the 1st of MAY.
  assert.equal(isAprilFools(day(2027, 5, 1)), false);
  // …and the neighbouring first-of-months, for the same reason.
  for (const m of [1, 2, 3, 6, 7, 8, 9, 10, 11, 12]) {
    assert.equal(isAprilFools(day(2027, m, 1)), false, `month ${m}`);
  }
});

test("a leap year does not shift it", () => {
  assert.equal(isAprilFools(day(2028, 4, 1)), true);
  assert.equal(isAprilFools(day(2028, 2, 29)), false);
});

test("in season on the day, out of it either side", () => {
  try {
    setWarmthClock(() => day(2027, 4, 1));
    assert.equal(warmthInSeason(), true);
    assert.deepEqual(themeRoster(), ["dark", "dim", "light", WARMTH]);

    setWarmthClock(() => day(2027, 4, 2));
    assert.equal(warmthInSeason(), false);
    assert.deepEqual(themeRoster(), ["dark", "dim", "light"]);
  } finally {
    setWarmthClock();
  }
});

test("the roster is a copy — a caller cannot grow THEMES", () => {
  try {
    for (const d of [day(2027, 4, 1), day(2027, 4, 2)]) { // in season and out
      setWarmthClock(() => d);
      themeRoster().push("chartreuse");
      assert.deepEqual(THEMES, ["dark", "dim", "light"]);
    }
  } finally {
    setWarmthClock();
  }
});

test("warmth is a theme NAME but never a saved value", () => {
  // isThemeName is the ?theme= whitelist and answers yes; THEME_CHOICES is what
  // applyTheme is allowed to write to localStorage, and must not contain it,
  // or the edition would survive the day that summoned it.
  assert.equal(isThemeName(WARMTH), true);
  assert.equal(THEME_CHOICES.includes(WARMTH), false);
  assert.equal(isThemeName("chartreuse"), false);
  assert.equal(isThemeName(null), false);
  for (const name of THEME_CHOICES) assert.equal(isThemeName(name), true);
});

test("airy is a choice like the three, and joins the roster on no day at all", () => {
  assert.deepEqual(FANCY_THEMES, [AIRY]);
  assert.deepEqual(THEME_CHOICES, [...THEMES, AIRY]);
  assert.equal(isThemeName(AIRY), true);
  try {
    for (const d of [day(2027, 4, 1), day(2027, 4, 2)]) {
      setWarmthClock(() => d);
      assert.equal(themeRoster().includes(AIRY), false);
    }
  } finally {
    setWarmthClock();
  }
});

test("the pages that paint before their modules load know every choice, and the hidden theme on the desktop alone", () => {
  // They cannot import themenames.js, so they repeat it.
  const quoted = (names) => names.map((n) => `"${n}"`).join(", ");
  for (const page of ["index.html", "docs.html", "translation/index.html", "player.html", "about/index.html"]) {
    const html = readFileSync(new URL(`../../${page}`, import.meta.url), "utf8");
    assert.ok(html.includes(`[${quoted(THEME_CHOICES)}]`), `${page} does not list ${quoted(THEME_CHOICES)}`);
    if (page !== "index.html" && page !== "docs.html") continue;
    assert.ok(html.includes(quoted(HIDDEN_THEMES)), `${page} does not name ${quoted(HIDDEN_THEMES)}`);
    assert.match(html, /if \(window\.__MICROTONE_NATIVE__\) names/, page);
  }
});

test("airy's sun and shade are the same set of tokens, and its corners are square", () => {
  const css = readFileSync(new URL("../../css/microtone.css", import.meta.url), "utf8");
  const names = (state) => [...css.matchAll(new RegExp(`^  --air-${state}-(\\w+):`, "gm"))].map((m) => m[1]).sort();
  assert.deepEqual(names("sun"), ["glass", "glow", "line", "rim"]);
  assert.deepEqual(names("sun"), names("shade"));
  // Yellow is the active sheet's: no shade token has more red than blue in it.
  for (const [, value] of css.matchAll(/^  --air-shade-\w+:([^;]*);/gm)) {
    for (const [, r, , b] of value.matchAll(/rgba\((\d+), (\d+), (\d+)/g)) assert.ok(+r <= +b, value);
  }
  // The glow is blue light, screened, and it ends clear: black there greys a see-through sheet.
  for (const [rule, value] of css.matchAll(/^  --air-(?:sun|shade)-glow:([^;]*);/gm)) {
    assert.doesNotMatch(value, /rgb\(|#/, rule.slice(0, 20));
    for (const [, r, g, b] of value.matchAll(/rgba\((\d+), (\d+), (\d+)/g)) assert.ok(+r <= +g && +g <= 200 && +b === 255, `${r},${g},${b}`);
    assert.equal(value.match(/, 0\) [\d.]+(px|%)\) border-box/g)?.length, 2, "a glow does not end clear");
  }
  // One blend mode to a layer: the list repeats when it is short, and would screen the wrong ones.
  const layers = (text) => text.split(/,(?![^(]*\))/).filter((x) => x.trim()).length;
  const token = (name) => new RegExp(`^  --${name}:([^;]*);`, "m").exec(css)[1].replace(/\([^()]*(\([^()]*\)[^()]*)*\)/g, "()");
  for (const state of ["sun", "shade"]) {
    const mix = new RegExp(`--air-line: var\\(--air-${state}-line\\);\\s*--air-line-mix: ([^;]*);`).exec(css)[1];
    assert.equal(layers(token(`air-${state}-line`)), layers(mix), state);
    assert.equal(layers(token(`air-${state}-glow`)), 2);
  }
  const layer = css.slice(css.indexOf("GLASS LAYER — the `airy` theme"));
  assert.ok(layer.length > 1000 && layer.length < css.length);
  for (const [rule, value] of layer.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(value, "0", rule);
  for (const r of ["sm", "md", "lg"]) assert.match(layer, new RegExp(`--radius-${r}: 0px;`));
});

test("followWindowFocus marks the page while its window is not the one in use", async () => {
  const { followWindowFocus } = await import("../../src/ui/windowfocus.js");
  const had = { document: globalThis.document, addEventListener: globalThis.addEventListener };
  const on = {};
  let focused = true, marked = null;
  globalThis.document = {
    hasFocus: () => focused,
    documentElement: { toggleAttribute: (name, to) => { assert.equal(name, "data-inactive"); marked = to; } },
  };
  globalThis.addEventListener = (type, fn) => { on[type] = fn; };
  try {
    followWindowFocus();
    assert.equal(marked, false);
    focused = false; on.blur(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(marked, true);
    focused = true; on.focus();
    assert.equal(marked, false);
    // into a frame of this page: a blur, but the window still has the focus
    on.blur(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(marked, false);
  } finally {
    Object.assign(globalThis, had);
  }
});

test("the hidden theme stays out of what a user reads", () => {
  // Hidden and undocumented: the manual, the patch notes, the Settings tab.
  for (const doc of ["USER_MANUAL.md", "PATCH_NOTES.md"]) {
    const text = readFileSync(new URL(`../../assets/${doc}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /analogue warmth|theme=warmth/i, doc);
  }
  const settings = readFileSync(new URL("../../src/ui/views/settings.js", import.meta.url), "utf8");
  for (const n of HIDDEN_THEMES) assert.ok(!settings.includes(`"${n}"`), `Settings offers ${n}`);
});
