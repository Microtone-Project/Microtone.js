// Advanced Edit (item 49b) — whole-panel Ixmp patch editor over the Instruments
// view's `div.side-detail`, entered via the Zones subtab's "Advanced Edit…"
// button (taut_views.mjs openAdvancedInstEdit is the read-only layout
// reference; the web version adds editing: every patch parameter, add /
// duplicate / delete / reorder). Layout: patch list (left, in the order the
// reader chooses) + zone map (top-right, live trigger overlay; its pitch zoom,
// its grip and the list's orders are ui/zonemap.js) + selected-patch form +
// envelope sub-tabs (Vol/Pan/Filter/Pitch with draggable node graphs, + Wave
// scope).
//
// Every edit clones the decoded patch list, mutates the clone, re-encodes with
// writePatchesBlob and applies ONE setInstPatchesOp — undo/redo is byte-exact
// and playback re-syncs eagerly via the {kind:"ixmp"} dirty tag. Edits that
// can change the sample census (bind/ptr/len, add/delete/duplicate) fold an
// SNam realignment payload into the same op, so pool-order names survive.

import { setInstPatchesOp, withPitchExtOp } from "../../doc/ops.js";
import {
  patchLow, patchHigh, patchDetune, patchLowFields, patchHighFields, patchDetuneFields, pitchPatchesOf,
  rangeEnds, rangeTop,
} from "../../doc/pitchedit.js";
import {
  writePatchesBlob, makeInstPatch, patchVibratoInherits, baseStereoPatchIndex, envPresent, envCarry,
} from "../../../core/engine/inst.js";
import { encodeNameTable } from "../../doc/cleanup.js";
import { VIB_SHAPES } from "../vibwaves.js";
import {
  envActiveCount, envAddNode, envRemoveNode, envFollowTailSustain, envClampWrap,
  envClip, envPaste,
} from "../../doc/envedit.js";
import { noteToStr, rangeToStr, hex4 } from "../notenames.js";
import { velRangeText, patchVel, patchVelFields } from "../../doc/velaxis.js";
import { hzSpinnerMap } from "../components/hzspinner.js";
import { ATTEN_DB_MAP, centsMap, sfResoDbMap, widePitchMap } from "../spinmaps.js";
import { volEnvMaxOf } from "../../doc/volenv.js";
import { VIB_FADE_TIME, VIB_FADE_DEPTH, vibFadeMode, vibFadePair, switchVibFade } from "../../doc/autovib.js";
import { themeColors } from "../theme.js";
import { canvasMonoFont } from "../fonts.js";
import { unescapeName } from "../../../core/format/names.js";
import {
  annFadeout, annFilter, annHex2, SEG_MINIFLOAT_MAP,
} from "../units.js";
import { enhanceControls, mapSpinner } from "../components/spinner.js";
import { lampButton } from "../components/lampbutton.js";
import { t } from "../i18n.js";
import { uiDpr, toLayout } from "../zoom.js";
import { EnvAxis, paintEnvGraph, attachEnvGraph, envClipButtons, envGraphSize } from "../envgraph.js";
import {
  PitchWindow, attachZoneMap, mapGrip, mapHeight, MAP_H, noteTicks, patchOrder, PATCH_SORTS,
  ZoneLive, paintZoneDots, volumeY, zoneSpan, zonePrefs, saveZonePrefs,
} from "../zonemap.js";

// The four patch envelope blocks. `mbit` is the LOOP-word role marker written
// when the editor CREATES the block (bit 7: 1 = filter, 0 = pitch — spec Note
// 7; vol/pan have no role bit). `base*` name the base-inst fields the fresh
// block is seeded from (filter/pitch resolve their base slot dynamically).
const ENV_KINDS = [
  { key: "volEnv", loopKey: "volEnvLoop", susKey: "volEnvSustain", labelKey: "adv.volEnv",
    max: 63, defVal: 0x3f, mbit: null, base: "vol",
    live: "vol" },
  { key: "panEnv", loopKey: "panEnvLoop", susKey: "panEnvSustain", labelKey: "adv.panEnv",
    max: 255, defVal: 0x80, mbit: null, base: "pan",
    live: "pan" },
  { key: "filterEnv", loopKey: "filterEnvLoop", susKey: "filterEnvSustain", labelKey: "adv.filterEnv",
    max: 255, defVal: 0x80, mbit: 1, base: "role",
    live: "filter" },
  { key: "pitchEnv", loopKey: "pitchEnvLoop", susKey: "pitchEnvSustain", labelKey: "adv.pitchEnv",
    max: 255, defVal: 0x80, mbit: 0, base: "role",
    live: "pitch" },
];
const ENV_WAVE = 4; // the fifth sub-tab: sample wavescope

/** Mark patch block `q`'s `kind` envelope present (LOOP-word P bit 13). Every
 *  node edit does, as on the base instrument's tabs: the engine ignores the
 *  nodes of an envelope without it, the volume one included (item 207). */
function claimPresence(q, kind) {
  q[kind.loopKey] = (q[kind.loopKey] | 0x2000) & 0xffff;
}


function clonePatch(p) {
  const cloneEnv = (e) => (e === null ? null : e.map((n) => ({ value: n.value, offset: n.offset })));
  return { ...p, volEnv: cloneEnv(p.volEnv), panEnv: cloneEnv(p.panEnv),
           filterEnv: cloneEnv(p.filterEnv), pitchEnv: cloneEnv(p.pitchEnv) };
}

function escape(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function clampN(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

const annHex4 = (v) => "$" + hex4(v & 0xffff);
const noteName = (v) => noteToStr(v);

export class AdvancedZoneEditor {
  constructor(iv) {
    this.iv = iv;          // owning InstrumentsView (store / panel / selected)
    this.selIdx = 0;       // selected list row; patches.length = the base row
    this.envKind = 0;      // 0..3 = ENV_KINDS, 4 = Wave
    this.selNode = 0;      // env node targeted by the spinners
    this.envAxis = new EnvAxis(); // env graph's log map + zoom (envgraph.js)
    this.dragState = null; // env node drag {idx, gestureId}
    this._liveSig = "~";
    this.live = new ZoneLive(); // the map's lit zones and dots
    this.mapWindow = new PitchWindow(); // the map's zoom, which outlives its canvas
    const prefs = zonePrefs();
    this.sortBy = PATCH_SORTS.includes(prefs.sort) ? prefs.sort : PATCH_SORTS[0];
    this.mapH = Number.isFinite(prefs.mapHeight) ? prefs.mapHeight : MAP_H;
  }

  get store() { return this.iv.store; }
  get doc() { return this.iv.store.doc; }
  get slot() { return this.iv.selected; }
  get inst() { return this.doc.instruments[this.slot]; }
  patches() { return this.inst.extraPatches ?? []; }

  // ── edit plumbing ──────────────────────────────────────────────────────────

  /**
   * Clone the patch list, run `mutate(patches)`, encode and apply ONE
   * setInstPatchesOp. `census: true` additionally realigns SNam when the edit
   * changes the (ptr:len) census (pool order IS the name mapping). Quiet apply
   * — the caller repaints what it needs (a full render() after discrete edits;
   * canvas-only during drags).
   */
  _commit(mutate, { gestureId = null, census = false, mode = undefined } = {}) {
    const doc = this.doc;
    const patches = this.patches().map(clonePatch);
    mutate(patches);
    const blob = patches.length > 0 ? writePatchesBlob(patches) : null;
    let snam;
    if (census) {
      const keyOf = (e) => `${e.ptr}:${e.len}`;
      const before = doc.sampleList();
      const after = doc.sampleList(new Map([[this.slot, patches.length ? patches : null]]));
      const changed = before.length !== after.length ||
        before.some((e, i) => keyOf(e) !== keyOf(after[i]));
      if (changed && doc.projSections.some((s) => s.fourcc === "SNam")) {
        const byKey = new Map(before.map((e) => [keyOf(e), e.name]));
        snam = encodeNameTable(after.map((e) => byKey.get(keyOf(e)) ?? ""));
      }
    }
    // The patches carry their pitch extensions (dLo / dHi / dDetune, file
    // format §9.18) through the clone, so the patch group goes with the list
    // in the same step — a reorder or a removal takes each zone's with it.
    this.iv.applyQuiet(withPitchExtOp(setInstPatchesOp(this.slot, blob, snam, gestureId, mode), this.slot,
      { patches: pitchPatchesOf(patches) }, gestureId));
    this.iv.refreshListBadge(this.slot);
  }

  /** Discrete (non-drag) edit: commit then rebuild the whole panel. */
  _edit(mutate, opts = {}) {
    this._commit(mutate, opts);
    this.render();
  }

  /** What a trigger does when several patches contain it (§9.10): 0 first
   *  match, 1 round robin, 2 random. In the last two the hidden base stereo
   *  patch is marked a FALLBACK first, so it never joins the rotation. */
  setPatchMode(mode) {
    if (mode === (this.inst.patchMode ?? 0)) return;
    const shadow = this.shadowIdx;
    this._edit((ps) => {
      if (mode !== 0 && shadow >= 0 && ps[shadow]) ps[shadow].fallback = true;
    }, { mode });
  }

  /** Mutate one field of the selected patch. */
  _field(name, value, opts = {}) {
    const i = this.selIdx;
    this._edit((ps) => { if (ps[i]) ps[i][name] = value; }, opts);
  }

  /** Mutate several fields of the selected patch at once — a pitch and the
   *  delta beside it (pitchedit.js patchLowFields…). */
  _fields(fields, opts = {}) {
    const i = this.selIdx;
    this._edit((ps) => { if (ps[i]) Object.assign(ps[i], fields); }, opts);
  }

  // ── panel construction ─────────────────────────────────────────────────────

  render() {
    const panel = this.iv.panel;
    // render() rebuilds the whole panel (map/detail/env all depend on the
    // selection). Clearing panel.innerHTML collapses the scroll regions, so the
    // independently-scrolling list + main columns snap back to the top; capture
    // their offsets now and restore them once the content is rebuilt (item 64).
    // (.side-detail is capped to the pane and no longer scrolls in advanced
    // mode — kept for robustness in case a host has no definite height.)
    const paneEl = this.iv.right;
    const prevPaneScroll = paneEl?.scrollTop ?? 0;
    const prevListScroll = panel.querySelector(".adv-list")?.scrollTop ?? 0;
    const prevMainScroll = panel.querySelector(".adv-main")?.scrollTop ?? 0;
    panel.innerHTML = "";
    const doc = this.doc;
    const inst = this.inst;
    const patches = this.patches();
    this.selIdx = clampN(this.selIdx, 0, patches.length); // patches.length = base row
    // The base stereo patch (item 90/180) isn't a real zone — it exists only
    // to add channels to the instrument's OWN base sample, and its rectangle
    // always wins over the base record, so hand-editing it here as if it were
    // an ordinary zone is exactly how it goes stale. Hide it from the list,
    // the map and selection; it stays reachable (kept in sync) through the
    // base instrument's own Sample section instead.
    this.shadowIdx = baseStereoPatchIndex(inst);
    if (this.selIdx === this.shadowIdx) this.selIdx = patches.length;
    const visibleCount = patches.length - (this.shadowIdx >= 0 ? 1 : 0);
    this._census = doc.sampleList();
    this._liveSig = "~";

    // header: back + title + patch ops
    const head = document.createElement("div");
    head.className = "adv-head";
    const back = this.btn(t("adv.back"), t("adv.backTitle"), () => this.iv.closeAdvanced());
    back.classList.add("adv-back");
    const title = document.createElement("span");
    title.className = "adv-title";
    const nm = unescapeName(doc.instrumentName(this.slot) || "");
    title.textContent = `${t("adv.title")} — $${this.slot.toString(16).toUpperCase().padStart(2, "0")}` +
      `${nm ? " " + nm : ""} — ${visibleCount === 1 ? t("adv.patch1") : t("adv.patches", { n: visibleCount })}`;
    const spacer = document.createElement("span");
    spacer.className = "adv-spacer";
    const sel = this.selIdx < patches.length ? this.selIdx : -1;
    head.append(back, title, spacer,
      this.btn(t("adv.add"), t("adv.addTitle"), () => this.addPatch()),
      this.btn(t("adv.duplicate"), t("adv.duplicateTitle"), () => this.duplicatePatch(), sel < 0),
      this.btn("▲", t("adv.moveUpTitle"), () => this.movePatch(-1), sel <= 0),
      this.btn("▼", t("adv.moveDownTitle"), () => this.movePatch(1), sel < 0 || sel >= patches.length - 1),
      this.btn(t("adv.delete"), t("adv.deleteTitle"), () => this.deletePatch(), sel < 0));
    panel.appendChild(head);

    // body: list | (map + detail + env)
    const body = document.createElement("div");
    body.className = "adv-body";
    const list = document.createElement("div");
    list.className = "adv-list";
    this.buildList(list, patches, inst);
    const main = document.createElement("div");
    main.className = "adv-main";
    this.mapCanvas = document.createElement("canvas");
    this.mapCanvas.className = "adv-map";
    this.mapCanvas.title = t("adv.mapTitle");
    this.mapWindow.bind(doc, this.slot);
    attachZoneMap(this.mapCanvas, this.mapWindow, {
      ext: () => this.mapRange(),
      pick: (x, y) => this.mapPick(x, y),
      paint: () => this.drawMap(),
    });
    main.append(this.mapCanvas, mapGrip(t("adv.mapGripTitle"), {
      usual: MAP_H,
      height: () => envGraphSize(this.mapCanvas).h,
      set: (h) => { this.mapH = mapHeight(h, main.clientHeight); this.drawMap(); },
      done: () => saveZonePrefs({ mapHeight: this.mapH }),
    }));
    const detail = document.createElement("div");
    detail.className = "adv-detail";
    if (sel >= 0) this.buildDetail(detail, patches[sel]);
    else this.buildBaseDetail(detail, inst);
    main.appendChild(detail);
    this.buildEnvSection(main, patches[sel] ?? null);
    body.append(list, main);
    panel.appendChild(body);

    this.drawMap();
    this.drawEnvArea();
    // Restore scroll AFTER the canvases are sized and the controls have their
    // steppers, which make the panel taller (scrollHeight is settled).
    enhanceControls(panel);
    list.scrollTop = prevListScroll;
    main.scrollTop = prevMainScroll;
    if (paneEl) paneEl.scrollTop = prevPaneScroll;
  }

  /** Select list row `i` (patches.length = the base row), and bring the row
   *  into view: the map picks patches from anywhere in the list. */
  select(i) {
    this.selIdx = i;
    this.selNode = 0;
    this.render();
    this.revealRow();
  }

  /** Scroll the patch list, and nothing around it, to the selected row. */
  revealRow() {
    const list = this.iv.panel.querySelector(".adv-list");
    const row = list?.querySelector(".adv-row.sel");
    if (!row) return;
    const box = list.getBoundingClientRect(), r = row.getBoundingClientRect();
    if (r.top < box.top) list.scrollTop -= toLayout(box.top - r.top);
    else if (r.bottom > box.bottom) list.scrollTop += toLayout(r.bottom - box.bottom);
  }

  btn(label, title, onClick, disabled = false) {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.disabled = disabled;
    b.addEventListener("click", onClick);
    return b;
  }

  // ── patch list ─────────────────────────────────────────────────────────────

  /** Sample label from the census (SNam name by pool order, else $ptr·len). */
  sampleLabel(ptr, len) {
    const e = this._census.find((c) => c.ptr === ptr && c.len === len);
    const name = e ? unescapeName(e.name || "") : "";
    return name || `$${ptr.toString(16).toUpperCase()}·${len}`;
  }

  /** ENV_KINDS[i] as this instrument reads it: a patch's volume envelope is in
   *  its instrument's units (byte 14 bit 6), 0…255 or 0…63, full volume the
   *  value a fresh block holds. */
  envKindDef(i) {
    const kind = ENV_KINDS[i];
    if (kind.key !== "volEnv") return kind;
    const max = volEnvMaxOf(this.inst.loopMode);
    return { ...kind, max, defVal: max };
  }

  /** True when patch `i`'s rectangle intersects an EARLIER patch's (spec Note
   *  1: overlapping zones are invalid — first match wins at trigger time).
   *  The hidden base stereo patch (item 180) is excluded — it isn't a real
   *  zone, so it can't make a genuine one "overlap". */
  overlapsEarlier(patches, i) {
    const p = patches[i], [softP, loudP] = patchVel(p);
    for (let j = 0; j < i; j++) {
      if (j === this.shadowIdx || patches[j].fallback) continue;
      const q = patches[j], [softQ, loudQ] = patchVel(q);
      // Pitch by value (§9.18): two zones meeting inside a unit do not overlap.
      if (patchLow(p) <= patchHigh(q) && patchLow(q) <= patchHigh(p) &&
          softP <= loudQ && softQ <= loudP) return true;
    }
    return false;
  }

  /** A captioned row of pushbuttons above the list: `items` as [value, label
   *  key, title key]. Without a patch there is nothing for it to work on. */
  listChoice(headKey, items, value, onPick) {
    const row = document.createElement("div");
    row.className = "adv-mode";
    const head = document.createElement("div");
    head.className = "adv-list-head";
    head.textContent = t(headKey);
    const seg = document.createElement("div");
    seg.className = "mst-seg";
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", t(headKey));
    for (const [v, label, title] of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = t(label);
      b.title = t(title);
      b.disabled = this.patches().length === 0;
      b.classList.toggle("active", v === value);
      b.setAttribute("aria-pressed", String(v === value));
      b.addEventListener("click", () => onPick(v));
      seg.appendChild(b);
    }
    row.append(head, seg);
    return row;
  }

  /** List the patches by `by` (PATCH_SORTS). The document is not touched: the
   *  numbers, which are the match order, stay with their patches. */
  setSort(by) {
    if (by === this.sortBy) return;
    this.sortBy = by;
    saveZonePrefs({ sort: by });
    this.render();
    this.revealRow();
  }

  buildList(host, patches, inst) {
    // What overlapping zones do (§9.10), flipped while listening. The mode
    // lives in the instrument's patch list, so it waits for a first patch.
    const mode = inst.patchMode ?? 0;
    host.append(
      this.listChoice("adv.modeHead", [
        [0, "adv.modeFirst", "adv.modeFirstTitle"],
        [1, "adv.modeRoundRobin", "adv.modeRoundRobinTitle"],
        [2, "adv.modeRandom", "adv.modeRandomTitle"],
      ], mode, (m) => this.setPatchMode(m)),
      this.listChoice("adv.sortHead", [
        ["number", "adv.sortNumber", "adv.sortNumberTitle"],
        ["pitch", "adv.sortPitch", "adv.sortPitchTitle"],
        ["velocity", "adv.sortVelocity", "adv.sortVelocityTitle"],
        ["sample", "adv.sortSample", "adv.sortSampleTitle"],
      ], this.sortBy, (by) => this.setSort(by)));

    const head = document.createElement("div");
    head.className = "adv-list-head";
    head.textContent = t("adv.listHead");
    host.appendChild(head);
    this.listRows = [];
    const mkRow = (i, label, rangeTxt, warn) => {
      const row = document.createElement("div");
      row.className = "side-row adv-row" + (i === this.selIdx ? " sel" : "");
      row.innerHTML =
        `<span class="dot"></span>` +
        `<span class="idx">${i < patches.length ? i.toString(16).toUpperCase().padStart(2, "0") : t("adv.baseRow")}</span>` +
        (warn ? (mode === 0
          ? `<span class="adv-warn" title="${escape(t("adv.overlapWarn"))}">⚠</span>`
          : `<span class="adv-alt" title="${escape(t("adv.alternativeMark"))}">⇄</span>`) : "") +
        `<span class="name">${escape(label)}</span>` +
        `<span class="adv-range">${escape(rangeTxt)}</span>`;
      row.addEventListener("click", () => {
        // A zoomed map scrolls to a zone picked here that it does not show.
        const p = patches[i];
        if (p) this.mapWindow.reveal(patchLow(p), rangeTop(patchHigh(p)), this.mapRange());
        this.select(i);
      });
      host.appendChild(row);
      this.listRows.push({ el: row, idx: i });
    };
    for (const i of patchOrder(patches, this.sortBy, (p) => this.sampleLabel(p.samplePtr, p.sampleLength))) {
      if (i === this.shadowIdx) continue; // item 180 — not a real zone
      const p = patches[i];
      mkRow(i, this.sampleLabel(p.samplePtr, p.sampleLength) +
        (p.hasChanBlock && p.chanCount > 1 ? ` [${t("smp.stereoTag")}]` : ""),
        `${rangeToStr(...rangeEnds(patchLow(p), patchHigh(p)))} · ${velRangeText(patchVel(p))}`,
        this.overlapsEarlier(patches, i));
    }
    mkRow(patches.length,
      inst.sampleLength > 0 ? this.sampleLabel(inst.samplePtr, inst.sampleLength) : t("adv.noSample"),
      t("adv.baseFallback"), false);
  }

  // ── zone map ───────────────────────────────────────────────────────────────

  /** Pitch extent: union of VISIBLE patch rectangles (taut fallback
   *  0x1000..0x9000) — the hidden base stereo patch (item 180) is always
   *  full-range and would otherwise zoom every stereo instrument's map out to
   *  the whole keyboard regardless of its real zones. */
  mapRange() {
    let lo = Infinity, hi = -Infinity;
    this.patches().forEach((p, i) => {
      if (i === this.shadowIdx) return;
      if (patchLow(p) < lo) lo = patchLow(p);
      if (rangeTop(patchHigh(p)) > hi) hi = rangeTop(patchHigh(p));
    });
    if (!isFinite(lo)) { lo = 0x1000; hi = 0x9000; }
    if (hi <= lo) hi = lo + 1;
    return { lo, hi };
  }

  /** The map as it is painted, in its own pixels: the window on the pitch
   *  axis, X unclamped (a zone runs on past the edge), Y the note volume,
   *  0…255. */
  mapGeom() {
    const { w, h } = envGraphSize(this.mapCanvas);
    const { lo, hi } = this.mapWindow.window(this.mapRange());
    const plotH = h - 14; // bottom strip = pitch labels
    return {
      w, h, lo, hi, plotH,
      X: (note) => ((note - lo) / (hi - lo)) * (w - 1),
      Y: volumeY(plotH),
    };
  }

  /** Patch `p`'s rectangle on the map, or null when it is out of the window. */
  zoneRect(g, p) {
    const lo = patchLow(p), hi = rangeTop(patchHigh(p)); // values, extension and all (§9.18)
    if (hi < g.lo || lo > g.hi) return null;
    const x = g.X(lo);
    return { x, w: Math.max(g.X(hi) - x, 2), ...zoneSpan(p, g.Y) };
  }

  drawMap() {
    const canvas = this.mapCanvas;
    if (!canvas || !canvas.isConnected) return;
    const dpr = uiDpr();
    const main = canvas.parentElement;
    const w = Math.max(240, main.clientWidth - 2);
    const h = mapHeight(this.mapH, main.clientHeight);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const C = themeColors();
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.cvBg;
    ctx.fillRect(0, 0, w, h);
    const g = this.mapGeom();
    const patches = this.patches();

    // base backdrop (the fallback zone) — selected state included
    ctx.globalAlpha = this.selIdx === patches.length ? 0.30 : 0.15;
    ctx.fillStyle = C.dim;
    ctx.fillRect(0, 0, w, g.plotH);
    ctx.globalAlpha = 1;

    // notes along the pitch axis: a hairline and a name each
    ctx.font = canvasMonoFont(9);
    for (const { note, label } of noteTicks(g, w)) {
      const x = g.X(note);
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = C.border;
      ctx.fillRect(Math.round(x), 0, 1, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.dim;
      if (x + 3 + ctx.measureText(label).width <= w) ctx.fillText(label, x + 3, h - 3);
    }

    // Every voice sounding THIS instrument, a layer's or an operator's
    // included (item 353), lights its zone and stands as a dot at its note.
    const lit = this.live.read(this.store.audio, this.slot);
    this._liveSig = lit.sig;

    patches.forEach((p, i) => {
      if (i === this.shadowIdx) return; // item 180 — not a real zone
      const rect = this.zoneRect(g, p);
      if (rect === null) return;
      const { x, y, w: pw, h: ph } = rect;
      const selP = i === this.selIdx;
      const live = lit.keys.has(`${p.samplePtr}:${p.sampleLength}`);
      ctx.globalAlpha = selP ? 0.7 : live ? 0.55 : 0.35;
      ctx.fillStyle = selP ? C.accent : live ? C.playCursor : `hsl(${(i * 47) % 360} 50% 55%)`;
      ctx.fillRect(x, y, pw, ph);
      ctx.globalAlpha = selP || live ? 1 : 0.45;
      ctx.strokeStyle = selP ? C.accent : live ? C.playCursor : C.envLine;
      ctx.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = selP ? C.fg : C.dim;
      ctx.font = canvasMonoFont(10);
      const left = Math.max(x, 0); // a zone that begins off the map keeps its number
      const top = Math.max(y, this.mapWindow.zoomed ? 3 : 0); // clear of the zoom's bar
      if (Math.min(x + pw, w) - left > 14) ctx.fillText(i.toString(16).toUpperCase(), left + 2, top + 10);
    });

    paintZoneDots(ctx, C.live, lit.dots, g.X, g.Y, w, g.plotH);

    // zoomed: where the window lies along all the zones, as the envelope
    // graph's bar shows it
    if (this.mapWindow.zoomed) {
      const all = this.mapRange();
      const at = (note) => ((note - all.lo) / (all.hi - all.lo)) * w;
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = C.border;
      ctx.fillRect(0, 0, w, 3);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = C.accent;
      ctx.fillRect(at(g.lo), 0, Math.max(at(g.hi) - at(g.lo), 2), 3);
      ctx.globalAlpha = 1;
    }
  }

  /** Select the zone under a point of the map; the backdrop is the base row. */
  mapPick(x, y) {
    const g = this.mapGeom();
    const patches = this.patches();
    let hit = patches.length; // base backdrop
    for (let i = 0; i < patches.length; i++) {
      if (i === this.shadowIdx) continue; // item 180 — not a real zone, not clickable
      const r = this.zoneRect(g, patches[i]);
      if (r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) { hit = i; break; }
    }
    if (hit !== this.selIdx) this.select(hit);
  }

  // ── detail form ────────────────────────────────────────────────────────────

  group(host, title) {
    const head = document.createElement("div");
    head.className = "inst-group-head";
    head.textContent = title;
    host.appendChild(head);
    const box = document.createElement("div");
    box.className = "adv-rows";
    host.appendChild(box);
    return box;
  }

  /** label + number spinner (+ live annotation fn) committing on change. */
  num(label, value, min, max, onCommit, ann = null, title = "", pitch = "", map = null) {
    const l = document.createElement("label");
    l.className = "env-ctl adv-num";
    if (title) l.title = title;
    l.append(document.createTextNode(label));
    const inp = document.createElement("input");
    inp.type = "number"; inp.value = value; inp.min = min; inp.max = max;
    // A pitch field ("units" | "cents") also takes 700c, 3/2, [-1 1> and $100.
    if (pitch) inp.dataset.mtPitch = pitch;
    // A mapped field (spinmaps.js, components/hzspinner.js) shows its own units
    // — $hex, cents, dB, Hz — and steps the stored ones.
    if (map) mapSpinner(inp, map, value);
    // A `fine` map (a pitch at 65536-TET, §9.18) keeps sixteenths of a unit.
    const read = () => {
      const v = map ? inp.rawValue : (Number(inp.value) || 0);
      return clampN(map?.fine ? Math.round(v * 16) / 16 : Math.round(v), min, max);
    };
    const annEl = document.createElement("span");
    annEl.className = "sl-ann";
    if (ann) annEl.textContent = ann(value);
    inp.addEventListener("input", () => {
      if (ann && !map) annEl.textContent = ann(read());
    });
    inp.addEventListener("change", () => {
      if (ann) annEl.textContent = ann(read());
      onCommit(read());
    });
    l.append(inp);
    if (ann) l.append(annEl);
    return l;
  }

  /** A volume-gate bound, labelled like num(): the Layers tab's field
   *  (InstrumentsView.velBoundIn). */
  velNum(label, volume, title, onCommit) {
    const l = document.createElement("label");
    l.className = "env-ctl adv-num";
    l.append(document.createTextNode(label), this.iv.velBoundIn(volume, onCommit, title, ""));
    return l;
  }

  chk(label, checked, onChange, title = "") {
    return lampButton({ label, on: checked, onChange, title, className: "env-chk" }).button;
  }

  sel(label, value, options, onChange, title = "") {
    const l = document.createElement("label");
    l.className = "env-ctl adv-num";
    if (title) l.title = title;
    l.append(document.createTextNode(label));
    const s = document.createElement("select");
    for (const [val, txt] of options) {
      const o = document.createElement("option");
      o.value = val; o.textContent = txt;
      s.appendChild(o);
    }
    s.value = String(value);
    s.addEventListener("change", () => onChange(s.value));
    l.append(s);
    return l;
  }

  row(box, ...kids) {
    const d = document.createElement("div");
    d.className = "env-row";
    d.append(...kids);
    box.appendChild(d);
    return d;
  }

  /** The patch's auto-vibrato fade-in, as the Vibrato group's (InstrumentsView
   *  vibFadeRows, src/doc/autovib.js): a Time / Depth choice and ONE number —
   *  the sweep or the rate, the other kept at 0. Depth chosen at 0 is held for
   *  this patch until the number is left at 0 again. */
  vibFadeCtls(p) {
    const key = `${this.slot}:${this.selIdx}`;
    const mode = vibFadeMode(p.vibratoSweep, p.vibratoRate, this._vibFadeHeld === key);
    const depth = mode === VIB_FADE_DEPTH;
    return [
      this.sel(t("adv.vibFade"), mode,
        [[VIB_FADE_TIME, t("inst.vibFadeTime")], [VIB_FADE_DEPTH, t("inst.vibFadeDepth")]], (m) => {
          const pair = switchVibFade(p.vibratoSweep, p.vibratoRate, p.vibratoDepth, m);
          this._vibFadeHeld = m === VIB_FADE_DEPTH && pair.rate === 0 ? key : null;
          if (pair.sweep === p.vibratoSweep && pair.rate === p.vibratoRate) this.render();
          else this._fields({ vibratoSweep: pair.sweep, vibratoRate: pair.rate });
        }, t("inst.vibFadeTitle")),
      this.num(t(depth ? "adv.vibRate" : "adv.vibSweep"), depth ? p.vibratoRate : p.vibratoSweep, 0, 255, (v) => {
        if (v === 0) this._vibFadeHeld = null;
        const pair = vibFadePair(mode, v);
        this._fields({ vibratoSweep: pair.sweep, vibratoRate: pair.rate });
      }, annHex2, t(depth ? "inst.vibRateTitle" : "inst.vibSweepTitle")),
    ];
  }

  buildDetail(host, p) {
    // Zone rectangle
    const zone = this.group(host, t("adv.zoneGroup")), [velLo, velHi] = patchVel(p);
    this.row(zone,
      // Values at 65536-TET (§9.18): the high end is the last pitch inside.
      this.num(t("adv.pitchLo"), patchLow(p), 0, 0xffff + 15 / 16, (v) => this._fields(patchLowFields(v)), noteName,
        "", "", widePitchMap(this.store.pitchPreset, { min: 0, max: 0xffff + 15 / 16 })),
      this.num(t("adv.pitchHi"), patchHigh(p), 0, 0xffff + 15 / 16, (v) => this._fields(patchHighFields(v)),
        (v) => noteName(Math.floor(v)), "", "", widePitchMap(this.store.pitchPreset, { high: true, min: 0, max: 0xffff + 15 / 16 })));
    this.row(zone,
      this.velNum(t("adv.volLo"), velLo, t("adv.volLoTitle"), (v) => this._fields(patchVelFields(v, velHi))),
      this.velNum(t("adv.volHi"), velHi, t("adv.volHiTitle"), (v) => this._fields(patchVelFields(velLo, v))));

    // Sample binding
    const smp = this.group(host, t("adv.sampleGroup"));
    const curKey = `${p.samplePtr}:${p.sampleLength}`;
    const opts = this._census.map((e) => [
      `${e.ptr}:${e.len}`,
      `${String(e.index).padStart(2, "0")} ${this.sampleLabel(e.ptr, e.len)} (${e.len})`,
    ]);
    if (!this._census.some((e) => `${e.ptr}:${e.len}` === curKey)) {
      opts.unshift([curKey, `$${p.samplePtr.toString(16).toUpperCase()}·${p.sampleLength}`]);
    }
    this.row(smp, this.sel(t("adv.bind"), curKey, opts, (key) => {
      const e = this._census.find((c) => `${c.ptr}:${c.len}` === key);
      if (!e) return;
      this._edit((ps) => {
        const q = ps[this.selIdx];
        if (!q) return;
        q.samplePtr = e.ptr; q.sampleLength = e.len;
        q.samplingRate = e.rate;
        q.playStart = 0;
        q.loopStart = e.loopStart; q.loopEnd = e.loopEnd;
        q.loopMode = (q.loopMode & ~0x03) | (e.loopMode & 0x03);
        // Binding follows the sample's own channel layout (item 90): a stereo
        // census entry brings its 's' block, a mono one drops it.
        const extra = e.chanPtrs ?? [];
        q.hasChanBlock = extra.length > 0;
        q.chanCount = 1 + extra.length;
        q.chanMode = e.chanMode ?? 0;
        q.chanPtrs = [...extra];
      }, { census: true });
    }, t("adv.bindTitle")));
    this.row(smp,
      this.num(t("adv.playStart"), p.playStart, 0, 0xffff, (v) => this._field("playStart", v)),
      this.num(t("adv.rate"), p.samplingRate, 0, 0xffff, (v) => this._field("samplingRate", v)),
      this.num(t("adv.detune"), patchDetune(p), -0x8000, 0x7fff + 15 / 16,
        (v) => this._fields(patchDetuneFields(v)), null,
        "", "", centsMap(this.store.pitchPreset, -0x8000, 0x7fff + 15 / 16)));
    this.row(smp,
      this.sel(t("smp.loop"), p.loopMode & 0x03, [
        ["0", t("smp.loopOff")], ["1", t("smp.loopForward")],
        ["2", t("smp.loopPingpong")], ["3", t("smp.loopOneshot")],
      ], (v) => this._field("loopMode", (p.loopMode & ~0x03) | (Number(v) & 0x03))),
      this.num(t("smp.loopStart"), p.loopStart, 0, 0xffff, (v) => this._field("loopStart", v)),
      this.num(t("smp.loopEnd"), p.loopEnd, 0, 0xffff, (v) => this._field("loopEnd", v)),
      this.chk(t("smp.sustain"), (p.loopMode & 0x04) !== 0,
        (on) => this._field("loopMode", on ? p.loopMode | 0x04 : p.loopMode & ~0x04)));

    // Channels (Ixmp 's' block, item 90). Channel 2 is another pool span of
    // the SAME length — the geometry above describes both — so the picker only
    // offers same-length samples.
    const chanRow = this.row(smp,
      this.chk(t("adv.stereo"), p.hasChanBlock && p.chanCount > 1, (on) => {
        this._edit((ps) => {
          const q = ps[this.selIdx];
          if (!q) return;
          if (on) {
            const alt = this._census.find((e) => e.len === q.sampleLength && e.ptr !== q.samplePtr);
            q.hasChanBlock = true;
            q.chanCount = 2;
            q.chanMode = 0;
            q.chanPtrs = [alt ? alt.ptr : q.samplePtr];
          } else {
            q.hasChanBlock = false;
            q.chanCount = 1;
            q.chanPtrs = [];
          }
        }, { census: true });
      }, t("adv.stereoTitle")));
    if (p.hasChanBlock && p.chanCount > 1) {
      const cur2 = String(p.chanPtrs[0] ?? 0);
      const opts2 = this._census
        .filter((e) => e.len === p.sampleLength)
        .map((e) => [String(e.ptr), `${String(e.index).padStart(2, "0")} ${this.sampleLabel(e.ptr, e.len)}`]);
      if (!opts2.some(([v]) => v === cur2)) {
        opts2.unshift([cur2, `$${(p.chanPtrs[0] ?? 0).toString(16).toUpperCase()}`]);
      }
      chanRow.append(
        this.sel(t("adv.chan2"), cur2, opts2,
          (v) => this._edit((ps) => { ps[this.selIdx].chanPtrs = [Number(v) >>> 0]; }, { census: true }),
          t("adv.chan2Title")),
        this.sel(t("adv.chanMode"), String(p.chanMode ?? 0),
          [["0", t("adv.chanModeDiscrete")], ["1", t("adv.chanModeMatrix")]],
          (v) => this._field("chanMode", Number(v) & 0x0f), t("adv.chanModeTitle")));
    }

    // Per-patch overrides (sentinels defer to the base instrument)
    const ov = this.group(host, t("adv.overridesGroup"));
    const panRow = this.row(ov,
      this.chk(t("adv.panOverride"), p.defaultPan !== 0xff,
        (on) => this._field("defaultPan", on ? 0x80 : 0xff), t("adv.inheritTitle")));
    if (p.defaultPan !== 0xff) {
      panRow.append(this.num("", p.defaultPan, 0, 254, (v) => this._field("defaultPan", Math.min(v, 0xfe)), annHex2));
    }
    const nvRow = this.row(ov,
      this.chk(t("adv.noteVolOverride"), p.defaultNoteVolume !== 0,
        (on) => this._field("defaultNoteVolume", on ? 0xff : 0), t("adv.inheritTitle")));
    if (p.defaultNoteVolume !== 0) {
      nvRow.append(this.num("", p.defaultNoteVolume, 1, 255, (v) => this._field("defaultNoteVolume", Math.max(v, 1)), annHex2));
    }
    // Auto-vibrato is ONE override, not five (item 170): the $FF waveform
    // sentinel plus four zeroes is what "inherit" looks like on the wire, so
    // the panel shows the whole block behind a single switch instead of four
    // number boxes whose zeroes silently cancelled the base record's vibrato.
    // Switching it on seeds from the base instrument, so ticking the box alone
    // changes nothing audible.
    const vibOwn = !patchVibratoInherits(p);
    const vibRow = this.row(ov,
      this.chk(t("adv.vibOverride"), vibOwn, (on) => this._edit((ps) => {
        const q = ps[this.selIdx];
        if (!q) return;
        const base = this.inst;
        q.vibratoWaveform = on ? base.vibratoWaveform : 0xff;   // an LFO_WAVE code: bits 0…3
        q.vibratoSpeed = on ? base.vibratoSpeed : 0;
        q.vibratoSweep = on ? base.vibratoSweep : 0;
        q.vibratoDepth = on ? base.vibratoDepth : 0;
        q.vibratoRate = on ? base.vibratoRate : 0;
      }), t("adv.vibOverrideTitle")));
    if (vibOwn) {
      vibRow.append(
        this.sel(t("adv.vibWave"), p.vibratoWaveform === 0xff ? "255" : String(p.vibratoWaveform & 0x0f),
          [["255", t("adv.vibInherit")], ...VIB_SHAPES.map((w) => [String(w.code), t(w.key)])],
          (v) => this._field("vibratoWaveform", Number(v))),
        this.num(t("adv.vibSpeed"), p.vibratoSpeed, 0, 255, (v) => this._field("vibratoSpeed", v), annHex2),
        this.num(t("adv.vibDepth"), p.vibratoDepth, 0, 255, (v) => this._field("vibratoDepth", v), annHex2),
        ...this.vibFadeCtls(p));
    }

    // Extra block ('x'): fadeout / filter / attenuation
    const ex = this.group(host, t("adv.extraGroup"));
    this.row(ex, this.chk(t("adv.extraPresent"), p.hasExtra, (on) => {
      this._edit((ps) => {
        const q = ps[this.selIdx];
        if (!q) return;
        q.hasExtra = on;
        if (on && q.fadeoutStep === 0 && q.extraCutoff === 0xff && q.extraResonance === 0xff) {
          // seed from the base record so enabling is a no-op audibly
          const inst = this.inst;
          q.filterSfMode = inst.filterSfMode;
          q.fadeoutStep = inst.volumeFadeoutLow | ((inst.fadeoutHigh & 0x0f) << 8);
          q.extraCutoff = inst.defaultCutoff16;
          q.extraResonance = inst.defaultResonance16;
          q.extraInitialAttenOctet = 0;
        }
      });
    }, t("adv.extraPresentTitle")));
    if (p.hasExtra) {
      // Fadeout / cutoff / resonance carry the SAME units as the base-record
      // fields, so annotate them like the basic edit: fadeout → ticks-to-cut,
      // and cutoff/resonance in Hz/dB (SoundFont mode) or off/hex (IT mode).
      this.row(ex,
        this.sel(t("inst.filterModeLabel"), p.filterSfMode ? "1" : "0",
          [["0", "ImpulseTracker"], ["1", "SoundFont2"]],
          (v) => this._field("filterSfMode", v === "1")),
        this.num(t("adv.fadeout"), p.fadeoutStep, 0, 0xffff, (v) => this._field("fadeoutStep", v), annFadeout),
        // SoundFont mode reads the filter in Hz and dB (IT mode keeps its
        // 0…254 bytes); the attenuation is decibels in either.
        p.filterSfMode
          ? this.num(t("adv.cutoff"), p.extraCutoff, 0, 0xffff, (v) => this._field("extraCutoff", v), null,
            "", "", hzSpinnerMap({ off: 0xffff, offLabel: t("inst.annOff") }))
          : this.num(t("adv.cutoff"), p.extraCutoff, 0, 0xffff, (v) => this._field("extraCutoff", v), annFilter),
        p.filterSfMode
          ? this.num(t("adv.resonance"), p.extraResonance, 0, 0xffff, (v) => this._field("extraResonance", v), null,
            "", "", sfResoDbMap())
          : this.num(t("adv.resonance"), p.extraResonance, 0, 0xffff, (v) => this._field("extraResonance", v), annFilter),
        this.num(t("adv.atten"), p.extraInitialAttenOctet, 0, 255,
          (v) => this._field("extraInitialAttenOctet", v), null, "", "", ATTEN_DB_MAP));
    }
  }

  buildBaseDetail(host, inst) {
    const info = document.createElement("div");
    info.className = "detail-info";
    info.textContent = t("adv.baseDetail");
    host.appendChild(info);
    if (inst.sampleLength > 0) {
      const line = document.createElement("div");
      line.className = "detail-info";
      line.textContent =
        `${this.sampleLabel(inst.samplePtr, inst.sampleLength)} · ${inst.sampleLength} B · ` +
        `${inst.samplingRate} Hz@C4 · loop ${annHex4(inst.sampleLoopStart)}‥${annHex4(inst.sampleLoopEnd)}`;
      host.appendChild(line);
    }
  }

  // ── envelope / wave section ───────────────────────────────────────────────

  buildEnvSection(host, p) {
    const tabs = document.createElement("div");
    tabs.className = "subtabs adv-envtabs";
    ENV_KINDS.forEach((k, i) => {
      const b = document.createElement("button");
      b.textContent = t(k.labelKey);
      b.className = i === this.envKind ? "active" : "";
      b.addEventListener("click", () => { this.envKind = i; this.selNode = 0; this.render(); });
      tabs.appendChild(b);
    });
    const wb = document.createElement("button");
    wb.textContent = t("adv.wave");
    wb.className = this.envKind === ENV_WAVE ? "active" : "";
    wb.addEventListener("click", () => { this.envKind = ENV_WAVE; this.render(); });
    tabs.appendChild(wb);
    // source tag: does the selected patch override this envelope?
    const src = document.createElement("span");
    src.className = "adv-envsrc dim";
    if (this.envKind !== ENV_WAVE && p) {
      src.textContent = p[ENV_KINDS[this.envKind].key] !== null ? t("adv.srcPatch") : t("adv.srcBase");
    }
    tabs.appendChild(src);
    host.appendChild(tabs);

    const box = document.createElement("div");
    box.className = "adv-envbox";
    host.appendChild(box);
    this.envBox = box;

    if (this.envKind === ENV_WAVE) {
      this.waveCanvas = document.createElement("canvas");
      this.waveCanvas.className = "adv-wavecv";
      box.appendChild(this.waveCanvas);
      this.envCanvas = null;
      return;
    }
    this.waveCanvas = null;
    const kind = this.envKindDef(this.envKind);
    if (!p) {
      // base row: read-only pointer to the normal tabs
      const note = document.createElement("div");
      note.className = "detail-info";
      note.textContent = t("adv.baseEnvNote");
      box.appendChild(note);
      this.envCanvas = null;
      return;
    }
    const has = p[kind.key] !== null;
    box.appendChild(this.chk(t("adv.envOverride", { env: t(kind.labelKey) }), has,
      (on) => this.setEnvBlock(kind, on), t("adv.envOverrideTitle")));
    if (!has) {
      const note = document.createElement("div");
      note.className = "detail-info";
      note.textContent = t("adv.envUsesBase");
      box.appendChild(note);
      this.envCanvas = null;
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "env-canvas adv-envcv";
    canvas.title = t("env.graphTitle");
    box.appendChild(canvas);
    this.envCanvas = { canvas, kind, patchIdx: this.selIdx };
    this.envAxis.bind(`${this.slot}:${this.selIdx}:${kind.key}`);
    attachEnvGraph(canvas, this.envAxis, {
      env: () => this.curEnv(),
      max: kind.max,
      begin: (idx) => {
        this.selNode = idx;
        this.dragState = { idx, gestureId: `advenv${Date.now()}` };
      },
      change: (idx, change) => this.envDragStep(kind, idx, change),
      end: (dragged) => {
        this.dragState = null;
        if (dragged) this.render();
      },
      paint: () => this.drawEnv(),
    });
    box.appendChild(this.buildEnvControls(p, kind));
  }

  /** Toggle a patch env block: ON seeds from the base instrument's matching
   *  envelope (present bit forced + role m-bit for filter/pitch — spec Note 7)
   *  so the override starts audibly identical; OFF removes the block (the
   *  patch defers to the base again). */
  setEnvBlock(kind, on) {
    const inst = this.inst;
    this._edit((ps) => {
      const q = ps[this.selIdx];
      if (!q) return;
      if (!on) {
        q[kind.key] = null; q[kind.loopKey] = 0; q[kind.susKey] = 0;
        return;
      }
      let nodes = null, loop = 0, sus = 0;
      if (kind.base === "vol") {
        nodes = inst.volEnvelopes; loop = inst.volEnvLoop; sus = inst.volEnvSustainWord;
      } else if (kind.base === "pan") {
        nodes = inst.panEnvelopes; loop = inst.panEnvLoop; sus = inst.panEnvSustainWord;
      } else {
        // filter/pitch: the base slot currently HOLDING the role (slot 2 wins)
        const want = kind.mbit;
        const role1 = envPresent(inst.pfEnvLoop) ? (inst.pfEnvLoop >>> 7) & 1 : null;
        const role2 = envPresent(inst.pf2EnvLoop) ? (inst.pf2EnvLoop >>> 7) & 1 : null;
        if (role2 === want) { nodes = inst.pf2Envelopes; loop = inst.pf2EnvLoop; sus = inst.pf2EnvSustainWord; }
        else if (role1 === want) { nodes = inst.pfEnvelopes; loop = inst.pfEnvLoop; sus = inst.pfEnvSustainWord; }
      }
      if (nodes !== null && envPresent(loop)) {
        q[kind.key] = nodes.map((n) => ({ value: n.value, offset: n.offset }));
        q[kind.loopKey] = loop & 0xffff;
        q[kind.susKey] = sus & 0xffff;
      } else {
        // base has none: a single-node hold envelope (value-0x3F terminator for
        // vol — Impulse Tracker's cut rule ramps a value-0 terminator out instantly)
        q[kind.key] = Array.from({ length: 25 }, () => ({ value: kind.defVal, offset: 0 }));
        q[kind.loopKey] = 0x2000;
        q[kind.susKey] = 0;
      }
      // the block's role is fixed by its kind — stamp the m-bit accordingly
      if (kind.mbit !== null) {
        q[kind.loopKey] = (q[kind.loopKey] & ~0x80) | (kind.mbit ? 0x80 : 0);
      }
    });
  }

  buildEnvControls(p, kind) {
    const env = p[kind.key];
    const active = envActiveCount(env);
    this.selNode = clampN(this.selNode, 0, active - 1);
    const selN = this.selNode;
    const node = env[selN];
    const wrap = document.createElement("div");
    wrap.className = "env-controls";

    const editEnv = (fn) => this._edit((ps) => {
      const q = ps[this.selIdx];
      if (q && q[kind.key] !== null) fn(q, q[kind.key]);
    });
    // …and one that reshapes the nodes, which also makes the block present.
    const editNodes = (fn) => editEnv((q, e) => { fn(q, e); claimPresence(q, kind); });
    const setWordBit = (wordKey, bit, on) => editEnv((q) => {
      q[wordKey] = on ? (q[wordKey] | (1 << bit)) & 0xffff : q[wordKey] & ~(1 << bit) & 0xffff;
    });
    const setWordField = (wordKey, shift, mask, val) => editEnv((q) => {
      const v = clampN(val | 0, 0, mask);
      q[wordKey] = ((q[wordKey] & ~(mask << shift)) | (v << shift)) & 0xffff;
    });

    this.row(wrap,
      this.num(t("env.node"), selN, 0, active - 1, (v) => { this.selNode = v; this.render(); }),
      this.num(t("env.value"), node.value, 0, kind.max,
        (v) => editNodes((q, e) => { e[selN].value = v; })),
      (() => {
        // Seconds on screen, one minifloat CODE per press (item 156.2) — the
        // General tab's segment field works the same way, from the same map.
        const l = this.num(t("env.seg"), 0, 0, 255, () => {});
        const inp = l.querySelector("input");
        mapSpinner(inp, SEG_MINIFLOAT_MAP, node.offset);
        inp.addEventListener("change", () => editNodes((q, e) => {
          e[selN].offset = inp.rawValue;
        }));
        return l;
      })(),
      this.btn("＋", t("adv.addNodeTitle"), () => this.addEnvNode(kind, env, selN), active >= 25),
      this.btn("－", t("adv.removeNodeTitle"), () => this.removeEnvNode(kind, env, selN),
        active <= 1 || selN === 0),
      ...(this._envClip = envClipButtons(this.store,
        () => envClip(env, p[kind.loopKey], p[kind.susKey], kind.max),
        (clip) => this.pasteEnv(kind, clip))).buttons);

    const susW = p[kind.susKey];
    this.row(wrap,
      this.chk(t("env.sustain"), ((susW >> 5) & 1) !== 0, (on) => setWordBit(kind.susKey, 5, on),
        t("env.sustainTitle")),
      this.num(t("env.start"), (susW >> 8) & 0x1f, 0, active - 1, (v) => setWordField(kind.susKey, 8, 0x1f, v)),
      this.num(t("env.end"), susW & 0x1f, 0, active - 1, (v) => setWordField(kind.susKey, 0, 0x1f, v)));
    const loopW = p[kind.loopKey];
    this.row(wrap,
      this.chk(t("env.loop"), ((loopW >> 5) & 1) !== 0, (on) => setWordBit(kind.loopKey, 5, on),
        t("env.loopTitle")),
      this.num(t("env.start"), (loopW >> 8) & 0x1f, 0, active - 1, (v) => setWordField(kind.loopKey, 8, 0x1f, v)),
      this.num(t("env.end"), loopW & 0x1f, 0, active - 1, (v) => setWordField(kind.loopKey, 0, 0x1f, v)));
    this.row(wrap,
      this.chk(t("env.present"), envPresent(loopW), (on) => setWordBit(kind.loopKey, 13, on),
        t("env.presentTitle")),
      // The patch's own carry bit (item 169.1): a patch that replaces the base
      // record's envelope replaces its LOOP word too, so it must be able to say
      // this for itself — otherwise a zone could never carry.
      this.chk(t("env.carry"), envCarry(loopW), (on) => setWordBit(kind.loopKey, 6, on),
        t("env.carryTitle")),
      this.chk(t("env.logTimescale"), this.envAxis.log,
        (on) => { this.envAxis.setLog(on); this.drawEnv(); }, t("env.logTimescaleTitle")));
    return wrap;
  }

  /** Paste `clip` (doc/envedit.js envClip) over the patch's `kind` envelope:
   *  nodes, sustain, loop and carry, made present, its role bit stamped by its
   *  kind as setEnvBlock stamps it. */
  pasteEnv(kind, clip) {
    this._edit((ps) => {
      const q = ps[this.selIdx];
      if (!q || q[kind.key] === null) return;
      const res = envPaste(clip, q[kind.loopKey], q[kind.susKey], kind.max);
      q[kind.key] = res.nodes;
      q[kind.susKey] = res.sus;
      q[kind.loopKey] = kind.mbit === null ? res.loop : (res.loop & ~0x80) | (kind.mbit ? 0x80 : 0);
      this.selNode = 0;
    });
  }

  addEnvNode(kind, env, selN) {
    const res = envAddNode(env, selN, kind.max);
    if (res === null) return;
    const active = envActiveCount(env);
    this._edit((ps) => {
      const q = ps[this.selIdx];
      const e = q?.[kind.key];
      if (!e) return;
      for (let i = 0; i < res.nodes.length; i++) {
        e[i] = { value: res.nodes[i].value, offset: res.nodes[i].offset };
      }
      // A sustain point holding on the old tail follows the new one (item 181).
      if (res.appended) {
        q[kind.susKey] = envFollowTailSustain(q[kind.susKey], active - 1, active);
      }
      // setEnvBlock stamps the P bit when the override goes on, but the
      // block's own "Envelope present" box can take it off again.
      claimPresence(q, kind);
      this.selNode = res.selected;
    });
  }

  removeEnvNode(kind, env, selN) {
    const res = envRemoveNode(env, selN);
    if (res === null) return;
    this._edit((ps) => {
      const q = ps[this.selIdx];
      const e = q?.[kind.key];
      if (!e) return;
      for (let i = 0; i < res.nodes.length; i++) {
        e[i] = { value: res.nodes[i].value, offset: res.nodes[i].offset };
      }
      // Wrap indices that pointed past the new tail come back into range.
      q[kind.susKey] = envClampWrap(q[kind.susKey], res.active);
      q[kind.loopKey] = envClampWrap(q[kind.loopKey], res.active);
      this.selNode = res.selected;
    });
  }

  // ── envelope graph (the shared one: envgraph.js) ──────────────────────────

  /** Current selected patch's env for the open tab (fresh objects each edit). */
  curEnv() {
    const p = this.patches()[this.selIdx];
    const kind = this.envCanvas?.kind;
    return p && kind ? p[kind.key] : null;
  }

  drawEnv() {
    if (!this.envCanvas || !this.envCanvas.canvas.isConnected) return;
    const env = this.curEnv();
    if (!env) return;
    const { canvas, kind } = this.envCanvas;
    const p = this.patches()[this.selIdx];
    // live cursor: only voices that resolved THIS patch (sample identity match)
    const live = [];
    const audio = this.store.audio;
    if (audio && p) {
      for (const v of audio.getSoundingVoices(this.slot)) {
        if (v.samplePtr !== p.samplePtr || v.sampleLength !== p.sampleLength) continue;
        live.push(v.env(kind.live));
      }
    }
    paintEnvGraph(canvas, Math.max(240, canvas.parentElement.clientWidth - 2), 180, {
      env, max: kind.max, axis: this.envAxis,
      sus: p[kind.susKey], loop: p[kind.loopKey], selected: this.selNode, live,
    });
  }

  /** One step of a node drag, into the patch blob under the gesture's id. */
  envDragStep(kind, idx, change) {
    this._commit((ps) => {
      const q = ps[this.selIdx];
      const en = q?.[kind.key];
      if (!en) return;
      en[idx].value = change.value;
      if (change.prevOffset !== undefined) en[idx - 1].offset = change.prevOffset;
      if (change.offset !== undefined) en[idx].offset = change.offset;
      claimPresence(q, kind);
    }, { gestureId: this.dragState.gestureId });
  }

  // ── wave scope ─────────────────────────────────────────────────────────────

  /** Selected row's sample view {ptr, len, loopStart, loopEnd, list} or
   *  null — `list` its loop list's loops (§9.23), else empty. */
  selSample() {
    const patches = this.patches();
    if (this.selIdx < patches.length) {
      const p = patches[this.selIdx];
      return { ptr: p.samplePtr, len: p.sampleLength, loopStart: p.loopStart, loopEnd: p.loopEnd,
               list: this.loopListOf(this.selIdx) };
    }
    const inst = this.inst;
    if (inst.sampleLength <= 0) return null;
    return { ptr: inst.samplePtr, len: inst.sampleLength,
             loopStart: inst.sampleLoopStart, loopEnd: inst.sampleLoopEnd, list: this.loopListOf(0xffff) };
  }

  /** The loops of this instrument's record's (0xffff) or patch's loop list,
   *  looked up once per edit: the wave is drawn every frame. */
  loopListOf(patch) {
    const key = this.doc.editSerial;
    if (this._loopMemo?.key !== key || this._loopMemo.doc !== this.doc) {
      this._loopMemo = { key, doc: this.doc, entries: this.doc.loopEntries() };
    }
    return this._loopMemo.entries.find((e) => e.inst === this.slot && e.patch === patch)?.loops ?? [];
  }

  drawWave() {
    const canvas = this.waveCanvas;
    if (!canvas || !canvas.isConnected) return;
    const dpr = uiDpr();
    const w = Math.max(240, canvas.parentElement.clientWidth - 2);
    const h = 140;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const C = themeColors();
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.cvBg;
    ctx.fillRect(0, 0, w, h);
    const smp = this.selSample();
    if (!smp || smp.len <= 0 || !this.doc.sampleBin) {
      ctx.fillStyle = C.dim;
      ctx.font = canvasMonoFont(11);
      ctx.fillText(t("adv.noSample"), 8, 20);
      return;
    }
    const bytes = this.doc.sampleBin.subarray(smp.ptr, smp.ptr + smp.len);
    // loop region shading
    if (smp.loopEnd > smp.loopStart) {
      const x0 = (smp.loopStart / smp.len) * w;
      const x1 = (smp.loopEnd / smp.len) * w;
      ctx.fillStyle = C.waveLoop;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(x0, 0, Math.max(x1 - x0, 1), h);
      ctx.globalAlpha = 1;
    }
    // Centre-anchored bars, as every other sample display draws (item 109) —
    // each column is filled from the zero line out to its peak.
    const baseY = h / 2;
    ctx.fillStyle = C.waveMid;
    ctx.fillRect(0, Math.round(baseY), w, 1);
    ctx.fillStyle = C.wave;
    for (let col = 0; col < w; col++) {
      const start = Math.floor((col * smp.len) / w);
      const end = Math.min(smp.len, Math.floor(((col + 1) * smp.len) / w) || start + 1);
      let mn = 255, mx = 0;
      const step = Math.max(1, Math.floor((end - start) / 8));
      for (let i = start; i < end; i += step) {
        const v = bytes[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      if (mn > mx) continue;
      const yT = Math.min(baseY, h - (mx / 255) * h);
      const yB = Math.max(baseY, h - (mn / 255) * h);
      ctx.fillRect(col, yT, 1, Math.max(1, yB - yT));
    }
    // The loop list (§9.23): a numbered bar per loop along the top.
    ctx.font = canvasMonoFont(9);
    smp.list.forEach((l, k) => {
      const x0 = (l.start / smp.len) * w, x1 = (Math.min(l.end, smp.len) / smp.len) * w;
      ctx.fillStyle = C.accent2;
      ctx.fillRect(x0, 3 + k * 8, Math.max(1, x1 - x0), 3);
      ctx.fillText(String(k + 1), Math.min(w - 8, x1 + 2), 8 + k * 8);
    });
    // live play-position hairlines for voices sounding this sample
    const audio = this.store.audio;
    if (audio) {
      ctx.fillStyle = C.playCursor;
      for (const v of audio.getSoundingVoices(this.slot)) {
        if (v.samplePtr !== smp.ptr || v.sampleLength !== smp.len) continue;
        const pos = v.samplePos;
        if (pos < 0) continue;
        ctx.fillRect((pos / smp.len) * w - 1, 0, 2, h);
      }
    }
  }

  drawEnvArea() {
    if (this.envKind === ENV_WAVE) this.drawWave();
    else this.drawEnv();
  }

  // ── patch list ops ─────────────────────────────────────────────────────────

  /** Fresh patch bound to the base sample over the full pitch/vel range. The
   *  auto-vibrato block is left at its inherit sentinel ($FF waveform, four
   *  zeroes) — since item 170 that IS the way to say "whatever the instrument
   *  says", and it keeps tracking the base record if that is edited later. */
  freshPatch() {
    const inst = this.inst;
    return makeInstPatch({
      pitchStart: 0x0020, pitchEnd: 0xffff, volumeStart: 0, volumeEnd: 63,
      samplePtr: inst.samplePtr, sampleLength: inst.sampleLength,
      playStart: inst.samplePlayStart, loopStart: inst.sampleLoopStart,
      loopEnd: inst.sampleLoopEnd, samplingRate: inst.samplingRate,
      sampleDetune: inst.sampleDetuneSigned, loopMode: inst.loopMode & 0x07,
      dDetune: inst.dSampleDetune || 0, // the instrument's detune to the sixteenth (§9.18)
    });
  }

  addPatch() {
    const at = Math.min(this.selIdx + 1, this.patches().length);
    this._edit((ps) => { ps.splice(at, 0, this.freshPatch()); }, { census: true });
    this.selIdx = at;
    this.render();
    this.revealRow();
  }

  duplicatePatch() {
    const i = this.selIdx;
    if (i >= this.patches().length) return;
    this._edit((ps) => { ps.splice(i + 1, 0, clonePatch(ps[i])); }, { census: true });
    this.selIdx = i + 1;
    this.render();
    this.revealRow();
  }

  deletePatch() {
    const i = this.selIdx;
    if (i >= this.patches().length) return;
    this._edit((ps) => { ps.splice(i, 1); }, { census: true });
    this.selIdx = Math.min(i, this.patches().length);
    this.render();
  }

  movePatch(dir) {
    const i = this.selIdx;
    const n = this.patches().length;
    const j = i + dir;
    if (i >= n || j < 0 || j >= n) return;
    this._edit((ps) => { const [p] = ps.splice(i, 1); ps.splice(j, 0, p); });
    this.selIdx = j;
    this.render();
    this.revealRow();
  }

  // ── live overlay (called from InstrumentsView.frame) ──────────────────────

  frame() {
    const audio = this.store.audio;
    if (!audio || !this.mapCanvas?.isConnected) return;
    // repaint the map only when what is lit on it changes; env/wave cursors
    // repaint while any voice of this instrument sounds (plus one frame after,
    // to erase the last hairline)
    const lit = this.live.read(audio, this.slot);
    const any = lit.dots.length > 0;
    if (lit.sig !== this._liveSig) this.drawMap();
    if (any || this._hadLive) this.drawEnvArea();
    this._hadLive = any;
  }
}
