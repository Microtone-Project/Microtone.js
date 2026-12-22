// The moment-of-symmetry builder — Temperament… → Moment of symmetry…: the four
// choices that make a MOS (core/tuning/mos.js), each set by a tap, and what
// they come to underneath: the scale's notes by name, its steps, and the equal
// tuning it sits in. It is the sketch's MOS when that is what it is in.
//
// The octave's diatonic, 5L 2s, keeps standard notation whatever the mode, so
// there the modes are one tuning and the choice is not offered.

import {
  EQUAVES, MOS_RATIOS, EQUAVE_DIVISION, mosPatterns, mosModes, mosIsDiatonic, mosHomeMode, normaliseMos, whiteDegrees,
} from "../core/tuning/mos.js";
import { noteForDegree } from "../core/tuning/pitchtables.js";
import { mosTuning } from "./sketch.js";
import { noteClass } from "./notes.js";
import { tHtml } from "./i18n.js";

/** What the builder opens on when the sketch is in no MOS: the oneirotonic,
 *  13-EDO's five large steps and three small. */
const FIRST_MOS = Object.freeze({ a: 5, b: 3, L: 2, s: 1, mode: 0, equave: "octave" });

/** Open the builder in the page's sheet (`showSheet(html, bind)` is app.js's);
 *  `use(mos)` is called with the scale once it is chosen. */
export function openMosBuilder(showSheet, current, use) {
  const mos = { ...FIRST_MOS, ...normaliseMos(current) };

  const patterns = [...bySize(mosPatterns())].map(([n, ps]) => `
    <optgroup label="${tHtml("mos.notes", { n })}">${ps.map((p) => `
      <option value="${p.a},${p.b}">${p.a}L ${p.b}s</option>`).join("")}
    </optgroup>`).join("");

  showSheet(`
    <h2>${tHtml("mos.title")}</h2>
    <p>${tHtml("mos.intro")}</p>
    <h3>${tHtml("mos.equave")}</h3>
    <div class="chips thirds">${EQUAVES.map((id) => `
      <button type="button" class="tbtn" data-equave="${id}">${tHtml(`mos.equave.${id}`)}</button>`).join("")}
    </div>
    <label class="field"><span>${tHtml("mos.steps")}</span><select class="tsel" name="pattern">${patterns}</select></label>
    <h3>${tHtml("mos.sizes")}</h3>
    <div class="chips tight">${MOS_RATIOS.map(([L, s]) => `
      <button type="button" class="tbtn" data-ratio="${L},${s}">${L}:${s}</button>`).join("")}
    </div>
    <label class="field" data-mode><span>${tHtml("mos.mode")}</span><select class="tsel" name="mode"></select></label>
    <p class="mos-made" aria-live="polite"><span class="note" data-notes></span><span data-sum></span></p>
    <div class="row actions">
      <button class="tbtn cancel" value="close">${tHtml("sheet.cancel")}</button>
      <button type="button" class="tbtn primary" data-use>${tHtml("mos.use")}</button>
    </div>`, (body) => {
    const pattern = body.querySelector('[name="pattern"]');
    const mode = body.querySelector('[name="mode"]');
    const press = (sel, on) => body.querySelectorAll(sel).forEach((b) => b.setAttribute("aria-pressed", String(on(b.dataset))));

    const show = () => {
      const words = mosModes(mos.a, mos.b);
      const made = normaliseMos(mos);
      press("[data-equave]", (d) => d.equave === mos.equave);
      press("[data-ratio]", (d) => d.ratio === `${mos.L},${mos.s}`);
      pattern.value = `${mos.a},${mos.b}`;
      mode.replaceChildren(...words.map((w, i) => new Option(`${i + 1}. ${w}`, String(i))));
      mode.value = String(mos.mode);
      body.querySelector("[data-mode]").hidden = mosIsDiatonic(mos.a, mos.b, mos.equave);
      const { preset } = mosTuning(made);
      body.querySelector("[data-notes]").textContent =
        whiteDegrees(preset).map((d) => noteClass(noteForDegree(4, d, preset), preset)).join(" ");
      body.querySelector("[data-sum]").textContent =
        `${words[made.mode]} · ${preset.table.length}-${EQUAVE_DIVISION[made.equave]}`;
    };
    const set = (patch) => { Object.assign(mos, patch); show(); };

    body.querySelectorAll("[data-equave]").forEach((b) => b.addEventListener("click", () => set({ equave: b.dataset.equave })));
    body.querySelectorAll("[data-ratio]").forEach((b) => b.addEventListener("click", () => {
      const [L, s] = b.dataset.ratio.split(",").map(Number);
      set({ L, s });
    }));
    pattern.addEventListener("change", () => {
      const [a, b] = pattern.value.split(",").map(Number);
      set({ a, b, mode: mosHomeMode(a, b, mos.equave) }); // the modes are another scale's now
    });
    mode.addEventListener("change", () => set({ mode: Number(mode.value) }));
    body.querySelector("[data-use]").addEventListener("click", () => use(normaliseMos(mos)));
    show();
  });
}

function bySize(patterns) {
  const out = new Map();
  for (const p of patterns) out.set(p.size, [...(out.get(p.size) ?? []), p]);
  return out;
}
