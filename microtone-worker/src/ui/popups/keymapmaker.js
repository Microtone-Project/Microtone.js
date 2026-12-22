// The Keymap Maker — a layout built from a scale, opened from the Keymap tab.
//
// The scales and the layout are keymapscale.js; this is the form over them and
// a picture of the board it makes, drawn by the same painter as the tab, so
// what is previewed is what the keyboard will play. A click on a cap of the
// picture sounds it, and so does the key itself: while the dialog is open the
// computer keyboard plays the layout in the picture, not the one in use —
// except in the fields that take typing (the name, the row step).
//
// Two frames (keymapscale.js makerFrame): the song's own tuning system, in its
// degrees — where every choice the tuning cannot play is GREYED, never hidden,
// so a 13-TET user can see that a heptatonic scale exists and that this tuning
// has none — and any tuning system, in semitones played at their exact pitch,
// where everything is on offer and nothing depends on the song's notation.
//
// Two arrangements (keymapscale.js makeScaleKeymap): a piano — the scale on a
// white row, a black key over every large step, drawn as the piano it is — or
// the scale only, every key in key. A scale with one step size has no black
// keys, so Piano greys out.
//
// The result is a NEW layout of the user's own (the tab names it uniquely and
// saves it); nothing here touches the document.
//
// A MOS made for any tuning system is an equal tuning of its own, and the
// dialog can write that tuning out as a NOTATION too (item 437; keymapscale.js
// mosNotation): "Make layout and notation" hands back the notation and a
// layout in ITS degrees — the scale on that notation's grid, spelled by it, the
// tonic moved to its nearest degree — for the caller to install and make the
// song's. Opened from the Notation Maker (`purpose: "notation"`) it is the
// MOS workshop: a MOS in any tuning system is the only thing it makes, so the
// form does not ask what for or what kind; the board is shown in the notation
// being made, and "Make notation" is the one action.

import { t } from "../i18n.js";
import { actionRow } from "../components/actions.js";
import { lampButton } from "../components/lampbutton.js";
import { noteGlyph } from "../components/noteglyph.js";
import { noteLabel } from "./keymapmanual.js";
import { paintKeymapBoard, boardExtent, capAt, defaultLegend } from "../keymapboard.js";
import { keymapNote, keymapStats, unitNote, pianoRow, PIANO_ROW } from "../keymap.js";
import {
  makerFrame, kindAvailable, scaleOf, scaleOffsets, makeScaleKeymap, rowStepOf, deckStepOf,
  mosPatterns, mosModes, mosSizes, defaultMosSize, scaleChroma, pianoAvailable, arrangementOf,
  equaveChoices, equaveOf, equaveSteps, equaveCents, naturalEquave, mosNotation, mosIsDiatonic, mosHomeMode,
  SCALE_KINDS, PENTA_MODES, HEPTA_MODES, ARRANGEMENTS, BLACK_KEYS, DIATONIC_MODES,
} from "../keymapscale.js";
import {
  noteForDegree, semiToNote, pitchTablePresets, finePreset,
} from "../../../core/tuning/pitchtables.js";
import { defToPreset, validateDef } from "../../doc/notation.js";
import { uiDpr, toLayout } from "../zoom.js";

const TET12 = pitchTablePresets[120];
const ROWS = ["N", "Q", "A", "Z"];

/** The settings last used, so the dialog opens where it was left this session. */
let lastSettings = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A labelled form row, as showModal lays one out. */
function row(label, control, title = "") {
  const r = el("div", "modal-field");
  r.append(el("span", "modal-label", label), control);
  if (title) r.title = title;
  return r;
}

/** A segmented row of pushbuttons: [[value, label, title]] → { seg, set, enable }. */
function segmented(options, onPick, ariaLabel) {
  const seg = el("div", "mst-seg");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", ariaLabel);
  const buttons = new Map();
  for (const [v, label, title] of options) {
    const b = el("button", "", label);
    b.type = "button";
    if (title) b.title = title;
    b.addEventListener("click", (e) => { e.preventDefault(); onPick(v); });
    buttons.set(v, b);
    seg.append(b);
  }
  return {
    seg,
    set(v) {
      for (const [k, b] of buttons) {
        const on = k === v;
        if (b.classList.contains("active") !== on) b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      }
    },
    enable(v, on) { const b = buttons.get(v); if (b) b.disabled = !on; },
  };
}

/** Fill a <select> with [[value, label, enabled]] and an optional group per
 *  entry; a disabled option stays listed — greyed, not hidden. */
function fillSelect(sel, options) {
  sel.replaceChildren();
  let group = null, groupName = null;
  for (const [value, label, enabled = true, groupLabel = null] of options) {
    if (groupLabel !== groupName) {
      groupName = groupLabel;
      group = groupLabel === null ? null : el("optgroup");
      if (group) { group.label = groupLabel; sel.append(group); }
    }
    const o = el("option", "", label);
    o.value = String(value);
    o.disabled = !enabled;
    (group ?? sel).append(o);
  }
}

function defaultSettings(rows) {
  return {
    mode: "tuning",
    kind: "hepta",
    penta: "major",
    hepta: "ionian",
    mos: { a: 5, b: 2, L: 2, s: 1, mode: 1, equave: null },
    arrangement: "piano",
    blackKeys: "sharp",
    tonic: 0,
    rowStep: null,
    rows: rows.slice(),
  };
}

/**
 * Open the maker.
 *
 * @param opts.preset   the song's tuning (or 12-TET with no song open)
 * @param opts.hasSong  is a song open — without one there is no tuning of its own
 * @param opts.octave   the jam octave the preview plays at
 * @param opts.rows     the rows of the layout in hand, the first default
 * @param opts.ortho    draw the board in columns (the tab's own setting)
 * @param opts.legend   (code) => the key's printed letter
 * @param opts.play     (code, note) => sound a key; opts.stop(code) releases it
 *                      (a click on a cap, or the key itself on the keyboard)
 * @param opts.purpose  "layout" (the Keymap tab) or "notation" (the Notation
 *                      Maker's MOS workshop: only Any tuning system + MOS)
 * @param opts.notationSlot  the custom-notation slot a made notation would
 *                      take, or -1 when every slot is in use (no notation can
 *                      be made then); a song must be open for one
 * @returns { layout, notation } — a keymap spec (named, not yet unique) and/or
 *          a custom notation definition without its slot — or null on Cancel
 */
export function showKeymapMaker({
  preset, hasSong, octave, rows, ortho = false, legend = defaultLegend, play = null, stop = null,
  purpose = "layout", notationSlot = -1,
}) {
  const forNotation = purpose === "notation";
  const tuningUsable = !forNotation && hasSong && makerFrame("tuning", preset).usable;
  const s = lastSettings ? { ...defaultSettings(rows), ...structuredClone(lastSettings) } : defaultSettings(rows);
  if (!tuningUsable) s.mode = "any";
  if (forNotation) s.kind = "mos";
  let nameEdited = false;

  return new Promise((resolve) => {
    const dlg = el("dialog", "modal kmaker-modal");
    dlg.append(el("h3", "", t(forNotation ? "kmaker.notationTitle" : "kmaker.title")),
      el("p", "dim", t(forNotation ? "kmaker.notationIntro" : "kmaker.intro")));
    const form = el("div", "modal-form kmaker-form");

    // ── the frame, and below it the kind of scale: neither is a question in
    // the notation workshop, whose notations are MOSes made for any tuning
    // system (update() sees to it), so there the form starts at the MOS ──
    const modeSeg = segmented([
      ["tuning", t("kmaker.frame.tuning", { tuning: preset.name })],
      ["any", t("kmaker.frame.any")],
    ], (v) => { s.mode = v; update(); }, t("kmaker.frame"));
    modeSeg.enable("tuning", tuningUsable);
    const frameHint = el("p", "modal-hint kmaker-hint", "");
    if (!forNotation) form.append(row(t("kmaker.frame"), modeSeg.seg), frameHint);

    // ── the scale ──
    const kindSeg = segmented(SCALE_KINDS.map((k) => [k, t(`kmaker.kind.${k}`), t(`kmaker.kindTitle.${k}`)]),
      (v) => { s.kind = v; update(); }, t("kmaker.scale"));
    if (!forNotation) form.append(row(t("kmaker.scale"), kindSeg.seg));

    const pentaSeg = segmented(PENTA_MODES.map((m) => [m, t(`kmaker.penta.${m}`)]),
      (v) => { s.penta = v; update(); }, t("kmaker.mode"));
    const pentaRow = row(t("kmaker.mode"), pentaSeg.seg);
    const heptaSel = el("select");
    fillSelect(heptaSel, HEPTA_MODES.map((m) => [m, t(`kmaker.hepta.${m}`)]));
    heptaSel.addEventListener("change", () => { s.hepta = heptaSel.value; update(); });
    const heptaRow = row(t("kmaker.mode"), heptaSel);

    const equaveSel = el("select");
    equaveSel.addEventListener("change", () => { s.mos = { ...s.mos, equave: equaveSel.value }; update(); });
    const equaveRow = row(t("kmaker.equave"), equaveSel, t("kmaker.equaveTitle"));
    const patternSel = el("select");
    patternSel.addEventListener("change", () => {
      const [a, b] = patternSel.value.split(",").map(Number);
      const equave = equaveOf(s.mos.equave, makerFrame(s.mode, preset));
      s.mos = { ...s.mos, a, b, mode: mosHomeMode(a, b, equave) };
      update();
    });
    const patternRow = row(t("kmaker.pattern"), patternSel, t("kmaker.patternTitle"));
    const sizeSel = el("select");
    sizeSel.addEventListener("change", () => {
      const [L, sm] = sizeSel.value.split(",").map(Number);
      s.mos = { ...s.mos, L, s: sm };
      update();
    });
    const sizeRow = row(t("kmaker.sizes"), sizeSel, t("kmaker.sizesTitle"));
    const mosModeSel = el("select");
    mosModeSel.addEventListener("change", () => { s.mos = { ...s.mos, mode: Number(mosModeSel.value) }; update(); });
    const mosModeRow = row(t("kmaker.mode"), mosModeSel, t("kmaker.mosModeTitle"));
    form.append(pentaRow, heptaRow, equaveRow, patternRow, sizeRow, mosModeRow);

    // ── how it sits on the board ──
    const arrSeg = segmented(ARRANGEMENTS.map((a) => [a, t(`kmaker.arr.${a}`), t(`kmaker.arrTitle.${a}`)]),
      (v) => { s.arrangement = v; update(); }, t("kmaker.arrangement"));
    form.append(row(t("kmaker.arrangement"), arrSeg.seg));
    const blackSeg = segmented(BLACK_KEYS.map((b) => [b, t(`kmaker.black.${b}`)]),
      (v) => { s.blackKeys = v; update(); }, t("kmaker.blackKeys"));
    const blackRow = row(t("kmaker.blackKeys"), blackSeg.seg, t("kmaker.blackKeysTitle"));
    form.append(blackRow);

    const tonicSel = el("select");
    tonicSel.addEventListener("change", () => { s.tonic = Number(tonicSel.value); update(); });
    form.append(row(t("kmaker.tonic"), tonicSel));

    const stepInput = el("input");
    stepInput.type = "number";
    stepInput.min = "1"; stepInput.max = "40"; stepInput.step = "1";
    stepInput.addEventListener("change", () => {
      const v = Math.round(Number(stepInput.value));
      s.rowStep = Number.isFinite(v) && v >= 1 ? Math.min(v, 40) : null;
      update();
    });
    const stepWrap = el("span", "kmaker-step");
    stepWrap.append(stepInput, el("span", "dim", t("kmaker.rowStepUnit")));
    const stepNote = el("p", "modal-hint kmaker-hint", "");
    const stepRow = row(t("kmaker.rowStep"), stepWrap);
    form.append(stepRow, stepNote);

    const rowWrap = el("span", "keymap-rows kmaker-rows");
    const lamps = new Map();
    for (const name of ROWS) {
      const lamp = lampButton({
        label: t(`keymap.row.${name}`), on: s.rows.includes(name),
        onChange: (on) => {
          const next = ROWS.filter((r) => (r === name ? on : s.rows.includes(r)));
          if (next.length === 0) { lamp.setOn(true); return; } // a layout needs a row
          s.rows = next;
          update();
        },
      });
      lamps.set(name, lamp);
      rowWrap.append(lamp.button);
    }
    form.append(row(t("keymap.rows"), rowWrap));

    const nameInput = el("input", "kmaker-name");
    nameInput.type = "text";
    nameInput.addEventListener("input", () => { nameEdited = nameInput.value.trim() !== ""; });
    form.append(row(t("kmaker.name"), nameInput));
    dlg.append(form);

    // ── the picture and what it reaches ──
    const stage = el("div", "kmaker-stage");
    const canvas = el("canvas", "kmaker-board");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("kmaker.previewLabel"));
    stage.append(canvas);
    dlg.append(stage);
    const notesLine = el("p", "kmaker-notes", "");
    const notationLine = el("p", "kmaker-notation", "");
    const reachLine = el("p", "dim kmaker-reach", "");
    dlg.append(notesLine, notationLine, reachLine);

    const { row: btnRow, proceed: okBtn, cancel: cancelBtn, alternatives: [bothBtn] } = actionRow({
      cancel: true,
      alternatives: forNotation ? [] : [{ label: t("kmaker.makeWithNotation"), className: "kmaker-with-notation" }],
      proceed: t(forNotation ? "kmaker.makeNotation" : "kmaker.make"),
    });
    dlg.append(btnRow);

    // ── recomputing ──
    let spec = null;
    /** The notation a MOS in any tuning system defines (notationMade), and
     *  the layout the board shows: the notation's in the workshop. */
    let made = null, shown = null;
    let layout = new Map();
    const held = new Set();

    /** Bring every control in line with `s` and the frame, then rebuild the
     *  layout. A choice the frame cannot play is moved to the first one it
     *  can, so the form never sits on a greyed option. */
    function update() {
      if (forNotation) { s.mode = "any"; s.kind = "mos"; }
      const frame = makerFrame(s.mode, preset);
      modeSeg.set(s.mode);
      frameHint.textContent = s.mode === "tuning" ? t("kmaker.frameHint.tuning", { tuning: preset.name })
        : tuningUsable ? t("kmaker.frameHint.any") : t("kmaker.frameHint.anyOnly");

      for (const k of SCALE_KINDS) kindSeg.enable(k, kindAvailable(k, frame));
      if (!kindAvailable(s.kind, frame)) s.kind = SCALE_KINDS.find((k) => kindAvailable(k, frame)) ?? s.kind;
      kindSeg.set(s.kind);

      pentaRow.hidden = s.kind !== "penta";
      heptaRow.hidden = s.kind !== "hepta";
      equaveRow.hidden = patternRow.hidden = sizeRow.hidden = mosModeRow.hidden = s.kind !== "mos";
      pentaSeg.set(s.penta);
      heptaSel.value = s.hepta;
      if (s.kind === "mos") updateMos(frame);

      updateTonic(frame);
      const scale = scaleOf(s, frame);
      // Piano needs large steps for its black keys; the setting is kept, and
      // comes back with the next scale that has them.
      const arr = scale ? arrangementOf(s, scale) : s.arrangement;
      arrSeg.enable("piano", !scale || pianoAvailable(scale));
      arrSeg.set(arr);
      const ch = scale && scaleChroma(scale);
      blackRow.hidden = arr !== "piano" || !ch || ch.c === ch.s;
      blackSeg.set(s.blackKeys);
      const k = scale?.steps.length ?? 7;
      const unit = arr === "piano" ? "deck" : "row";
      const rs = arr === "piano" ? deckStepOf(s, k) : rowStepOf(s, k);
      stepInput.value = String(rs);
      stepRow.querySelector(".modal-label").textContent = t(`kmaker.${unit}Step`);
      stepNote.textContent = stepNoteText(unit, rs, k, scale);
      for (const [name, lamp] of lamps) lamp.setOn(s.rows.includes(name));

      // The notation this MOS defines, and the layout in its degrees: what
      // the workshop makes, and what "Make layout and notation" makes.
      made = s.mode === "any" && s.kind === "mos" && scale ? notationMade() : null;
      if (!nameEdited) nameInput.value = forNotation ? made?.def.name ?? "" : autoName(frame, scale);
      spec = scale ? makeScaleKeymap({ ...s, name: nameInput.value }, frame) : null;
      shown = forNotation ? made?.layout ?? null : spec;
      okBtn.disabled = forNotation ? made === null || notationSlot < 0 : spec === null;
      okBtn.title = forNotation && notationSlot < 0 ? t("kmaker.noNotationSlot") : "";
      if (bothBtn) {
        bothBtn.hidden = !(s.mode === "any" && s.kind === "mos");
        bothBtn.disabled = made === null || !hasSong || notationSlot < 0;
        bothBtn.title = !hasSong ? t("kmaker.withNotationNoSong")
          : notationSlot < 0 ? t("kmaker.noNotationSlot") : t("kmaker.withNotationTitle");
      }
      describe(frame, scale);
      paint();
    }

    /** What starting each row (deck) `rs` scale notes above the last one means
     *  for a scale of `k`. */
    function stepNoteText(unit, rs, k, scale) {
      const equave = scale && t(`kmaker.equaveNoun.${scale.equave}`);
      if (rs === k) {
        return s.kind === "mos" && scale ? t(`kmaker.${unit}StepNote.equave`, { equave }) : t(`kmaker.${unit}StepNote.period`);
      }
      // A scale longer than a piano's row of white keys: it needs the
      // keyboard above to finish, which only four rows (or three) have.
      if (unit === "deck" && k > PIANO_ROW && rs === PIANO_ROW && scale) {
        const rows = ROWS.filter((r) => s.rows.includes(r)).reverse();
        const two = rows.some((r) => pianoRow(r, rows[0]).deck > 0);
        return t(two ? "kmaker.deckStepNote.wrap" : "kmaker.deckStepNote.wrapOneDeck", { equave, n: k });
      }
      if (rs === PIANO_ROW) return t(`kmaker.${unit}StepNote.run`);
      return rs < PIANO_ROW ? t(`kmaker.${unit}StepNote.overlap`, { n: PIANO_ROW - rs })
        : t(`kmaker.${unit}StepNote.gap`, { n: rs - PIANO_ROW });
    }

    /** The notation the MOS defines (keymapscale.js mosNotation), as the preset
     *  it would be in the slot it would take, and the layout written in its
     *  degrees: the same scale, mode and arrangement, its tonic the degree
     *  nearest the semitone picked. Null when it is not a valid definition. */
    function notationMade() {
      const def = mosNotation(s.mos);
      if (!def || validateDef(def).length > 0) return null;
      const np = finePreset(defToPreset({ ...def, slot: Math.max(notationSlot, 0) }));
      const nf = makerFrame("tuning", np);
      const eq = naturalEquave(nf);
      const step = equaveCents(eq, nf) / nf.n;
      const tonic = ((Math.round((s.tonic * 100) / step) % nf.n) + nf.n) % nf.n;
      const settings = { ...s, mode: "tuning", mos: { ...s.mos, equave: eq }, tonic };
      const scale = scaleOf(settings, nf);
      if (!scale) return null;
      const name = nameEdited && !forNotation ? nameInput.value
        : autoName(nf, scale, { preset: np, tonic, mode: "tuning" });
      const layout = makeScaleKeymap({ ...settings, name }, nf);
      return layout ? { def, preset: np, frame: nf, scale, tonic, layout } : null;
    }

    /** An equal division's name: n-TET of the octave, n-EDT, n-EDF. */
    const etName = (equave, n) => t(`kmaker.et.${equave}`, { n });

    function updateMos(frame) {
      // The equave first: what is playable depends on it. One with nothing
      // playable stays listed, greyed; the choice moves off it to the
      // tuning's own, else the first that has something.
      const patterns = mosPatterns();
      const playableIn = (e) => (p) => mosSizes(p.a, p.b, frame, e).length > 0;
      const choices = equaveChoices(frame);
      fillSelect(equaveSel, choices.map((e) => [e, equaveLabel(e, frame), patterns.some(playableIn(e))]));
      let eq = equaveOf(s.mos.equave, frame);
      if (!patterns.some(playableIn(eq))) {
        const own = equaveOf(null, frame);
        eq = patterns.some(playableIn(own)) ? own : choices.find((e) => patterns.some(playableIn(e))) ?? eq;
      }
      s.mos = { ...s.mos, equave: eq };
      equaveSel.value = eq;

      const playable = playableIn(eq);
      fillSelect(patternSel, patterns.map((p) => [`${p.a},${p.b}`,
        p.periods > 1 ? t("kmaker.patternOptionMulti", { a: p.a, b: p.b, n: p.periods })
          : t("kmaker.patternOption", { a: p.a, b: p.b }),
        playable(p),
        t("kmaker.patternGroup", { n: p.size })]));
      if (!patterns.some((p) => p.a === s.mos.a && p.b === s.mos.b && playable(p))) {
        // The diatonic pattern where the tuning has it, else the first it has.
        const pick = patterns.find((p) => p.a === 5 && p.b === 2 && playable(p)) ?? patterns.find(playable);
        if (pick) s.mos = { ...s.mos, a: pick.a, b: pick.b, mode: 0 };
      }
      patternSel.value = `${s.mos.a},${s.mos.b}`;

      const sizes = mosSizes(s.mos.a, s.mos.b, frame, eq);
      fillSelect(sizeSel, sizes.map(([L, sm]) => [`${L},${sm}`, frame.mode === "any"
        ? t("kmaker.sizeOption.any", { L, s: sm, et: etName(eq, s.mos.a * L + s.mos.b * sm) })
        : t("kmaker.sizeOption.tuning", { L, s: sm })]));
      if (!sizes.some(([L, sm]) => L === s.mos.L && sm === s.mos.s)) {
        const d = defaultMosSize(sizes);
        if (d) s.mos = { ...s.mos, L: d[0], s: d[1] };
      }
      sizeSel.value = `${s.mos.L},${s.mos.s}`;

      // Numbered, not called bright or dark: outside the diatonic those words
      // describe nothing anyone hears. The diatonic's own modes keep their names.
      const modes = mosModes(s.mos.a, s.mos.b);
      const diatonic = mosIsDiatonic(s.mos.a, s.mos.b, eq);
      fillSelect(mosModeSel, modes.map((w, i) => [i, diatonic
        ? t("kmaker.mosModeNamed", { i: i + 1, word: w, name: t(`kmaker.hepta.${DIATONIC_MODES[i]}`) })
        : t("kmaker.mosModeOption", { i: i + 1, word: w })]));
      s.mos.mode = Math.min(s.mos.mode, modes.length - 1);
      mosModeSel.value = String(s.mos.mode);
    }

    /** "Tritave (3/1)", and in a tuning how many of its degrees that is and
     *  how far off. */
    function equaveLabel(e, frame) {
      const name = t(`kmaker.equave.${e}`, { cents: (Math.round(equaveCents(e, frame) * 10) / 10).toString() });
      const st = equaveSteps(e, frame);
      if (!st) return name;
      const c = Math.abs(st.error).toFixed(1);
      return c === "0.0" ? t("kmaker.equaveExact", { name, n: st.n })
        : t(st.error < 0 ? "kmaker.equaveFlat" : "kmaker.equaveSharp", { name, n: st.n, c });
    }

    /** The tonic list: the tuning's degrees by their own names, or the twelve
     *  semitones from C. */
    function updateTonic(frame) {
      const deg = frame.unit === "deg";
      const n = deg ? frame.n : 12;
      const opts = [];
      for (let i = 0; i < n; i++) {
        const note = deg ? noteForDegree(4, i, preset) : semiToNote(4, i);
        const name = noteLabel(note, deg ? preset : TET12, { octave: false });
        opts.push([i, deg ? t("kmaker.tonicDegree", { name, n: i }) : name]);
      }
      fillSelect(tonicSel, opts);
      if (!(s.tonic >= 0 && s.tonic < n)) s.tonic = 0;
      tonicSel.value = String(s.tonic);
    }

    function tonicName(frame, p = preset, tonicValue = s.tonic) {
      const deg = frame.unit === "deg";
      const note = deg ? noteForDegree(4, tonicValue, p) : semiToNote(4, tonicValue);
      return noteLabel(note, deg ? p : TET12, { octave: false });
    }

    /** The layout's name in `frame` — the song's tuning or any, or (`o`) the
     *  notation a MOS defines, with the tonic in its degrees. */
    function autoName(frame, scale, o = {}) {
      const p = o.preset ?? preset, mode = o.mode ?? s.mode;
      const tonic = tonicName(frame, p, o.tonic ?? s.tonic);
      let name;
      if (s.kind === "penta") name = t(`kmaker.name.penta.${s.penta}`, { tonic });
      else if (s.kind === "hepta") name = t(`kmaker.name.hepta.${s.hepta}`, { tonic });
      else {
        // The wiki's ⟨equave⟩ suffix, spelt with ASCII brackets: a layout name
        // is drawn in fonts that may not carry ⟨ ⟩. Nothing for the octave.
        const eq = scale?.equave ?? "octave";
        const equave = eq === "octave" ? ""
          : eq === "period" ? `<${Math.round(frame.cents * 10) / 10}c>`
          : `<${{ tritave: "3/1", fifth: "3/2" }[eq]}>`;
        name = t("kmaker.name.mos", { tonic, a: s.mos.a, b: s.mos.b, L: s.mos.L, s: s.mos.s, mode: s.mos.mode + 1, equave });
      }
      if (scale && arrangementOf(s, scale) === "inkey") name = t("kmaker.name.inKey", { name });
      else if (scale && s.blackKeys === "flat") {
        const ch = scaleChroma(scale);
        if (ch.c !== ch.s) name = t("kmaker.name.flats", { name });
      }
      // A layout in degrees is only right in its own tuning, so it says which.
      return mode === "tuning" && scale ? t("kmaker.name.inTuning", { name, tuning: p.name }) : name;
    }

    /** The scale's notes as the song will spell them, and what the board reaches. */
    function describe(frame, scale) {
      if (!scale) {
        notesLine.replaceChildren(t("kmaker.unavailable", { tuning: preset.name }));
        reachLine.textContent = "";
        return;
      }
      const parts = [el("span", "dim", `${t("kmaker.notes")} `)];
      for (const off of scaleOffsets(scale)) {
        const v = s.tonic + off;
        const note = unitNote(frame.unit, 4, v, preset);
        parts.push(noteGlyph(note, preset), " ");
      }
      const steps = s.kind === "mos" ? scale.word.split("").join(" ") : scale.steps.join(" ");
      parts.push(el("span", "dim", ` · ${t("kmaker.steps")} ${steps}`));
      if (frame.mode === "any") parts.push(el("span", "dim", ` · ${t("kmaker.exactIn", { et: etName(scale.equave, scale.period) })}`));
      notesLine.replaceChildren(...parts);
      // The notation it would make: the scale's notes as that notation spells
      // them, from the tonic's nearest degree.
      notationLine.hidden = made === null;
      if (made) {
        const np = [el("span", "dim", `${t("kmaker.notationLine", { name: made.def.name })} `)];
        for (const off of scaleOffsets(made.scale)) np.push(noteGlyph(noteForDegree(4, made.tonic + off, made.preset), made.preset), " ");
        notationLine.replaceChildren(...np);
      }
      const st = keymapStats(shown ?? spec, boardPreset(), octave);
      reachLine.textContent = st.total > 0
        ? t("kmaker.reach", { n: st.reachable, total: st.total, dup: st.duplicates })
        : t("kmaker.reachRaw", { n: st.reachable, dup: st.duplicates });
    }

    /** The notation the board is drawn and played in: the one being made, in
     *  the workshop; else the song's. */
    const boardPreset = () => (forNotation && made ? made.preset : preset);

    function paint() {
      const dpr = uiDpr();
      const W = Math.max(320, Math.round(stage.clientWidth || 600));
      const board = shown ?? { rows: s.rows, x: 0, y: 0, overrides: {}, unit: "deg",
        origin: { code: "KeyA", value: 0 } };
      const bp = boardPreset();
      const ext = boardExtent(board, "full", ortho);
      const H = Math.round(Math.min(W * (ext.h / ext.w), 260));
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.style.width = `${W}px`; }
      if (canvas.height !== Math.round(H * dpr)) { canvas.height = Math.round(H * dpr); canvas.style.height = `${H}px`; }
      const g = canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      layout = paintKeymapBoard(g, { spec: board, preset: bp, octave, w: W, h: H, size: "full", ortho, held, legend });
    }

    // ── audition: a click on a cap sounds it ──
    canvas.addEventListener("pointerdown", (e) => {
      if (!shown || !play) return;
      const code = capAt(layout, toLayout(e.offsetX), toLayout(e.offsetY));
      const note = code && keymapNote(shown, code, octave, boardPreset());
      if (!code || note === null) return;
      play(code, note);
      held.add(code);
      paint();
      const release = () => {
        window.removeEventListener("pointerup", release);
        stop?.(code);
        held.delete(code);
        paint();
      };
      window.addEventListener("pointerup", release);
    });

    // ── audition by jamming: the keyboard plays the picture's layout ──
    const jammed = new Set();
    /** keydown → true when it was a key of the layout (and is consumed). A
     *  select keeps its arrows but loses its type-ahead, which nothing here
     *  needs; a modifier chord is a shortcut, never a note. */
    function jamDown(e) {
      if (!shown || !play || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return false;
      const note = keymapNote(shown, e.code, octave, boardPreset());
      if (note === null) return false;
      e.preventDefault();
      if (e.repeat || jammed.has(e.code)) return true;
      jammed.add(e.code);
      held.add(e.code);
      play(e.code, note);
      paint();
      return true;
    }
    function jamUp(code) {
      if (!jammed.delete(code)) return;
      stop?.(code);
      held.delete(code);
      paint();
    }
    const jamAllUp = () => { for (const code of [...jammed]) jamUp(code); };
    dlg.addEventListener("keyup", (e) => { e.stopPropagation(); jamUp(e.code); });
    // A key let go in another window sends no keyup here.
    window.addEventListener("blur", jamAllUp);

    // ── finishing ──
    const ro = new ResizeObserver(() => paint());
    const finish = (result) => {
      ro.disconnect();
      jamAllUp();
      window.removeEventListener("blur", jamAllUp);
      lastSettings = structuredClone(s);
      dlg.close();
      dlg.remove();
      resolve(result);
    };
    cancelBtn.addEventListener("click", (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener("cancel", () => finish(null));
    // Never leak a key to the piano or the transport behind the dialog.
    // Enter is Proceed from a text or number field, as in every other dialog.
    dlg.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (jamDown(e)) return;
      if (e.key === "Enter" && e.target.tagName === "INPUT") {
        e.preventDefault();
        e.target.dispatchEvent(new Event("change"));
        okBtn.click();
      }
    });
    okBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (forNotation) {
        if (!made || notationSlot < 0) return;
        finish({ layout: null, notation: { ...made.def, name: nameInput.value.trim() || made.def.name } });
        return;
      }
      if (!spec) return;
      const name = nameInput.value.trim() || autoName(makerFrame(s.mode, preset), scaleOf(s, makerFrame(s.mode, preset)));
      finish({ layout: { ...spec, name }, notation: null });
    });
    bothBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      if (!made || !hasSong || notationSlot < 0) return;
      finish({ layout: made.layout, notation: made.def });
    });

    document.body.appendChild(dlg);
    dlg.showModal();
    update();
    ro.observe(stage);
  });
}
