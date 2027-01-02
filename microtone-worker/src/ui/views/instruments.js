// Instruments view (F5) — list + tabbed editor: General (editable scalars),
// Volume/Panning/PF1/PF2 envelope graphs (drag nodes vertically to edit
// values; live playback cursor overlay), Zones (Ixmp rectangle map with live
// trigger overlay), Layers (a metainstrument's layer table) and FM (a type-4
// rack: the same table read as operators, plus the algorithm that wires them —
// item 159) and OPL (a type-8 voice: one chip channel's operators, item 209 —
// IMS Studio's operator editor, theimsarchive-web studio/instpanel.js) and PSG
// (a type-9 voice: two oscillators under the chip's envelopes, instpsg.js).
// Reference: taut_views.mjs instrument tab + openAdvancedInstEdit.

import {
  setInstFieldOp, setInstBytesOp, setEnvDragOp, setEnvPointOp, setEnvArrayOp,
  setMetaRecordOp, setSectionOp, renumberInstrumentOp, deleteInstrumentOp,
  importBankOp, compositeOp, syncBaseStereoPatchOp, rebindBaseStereoPatchOp,
  setMetaLayersOp, withPitchExtOp,
} from "../../doc/ops.js";
import {
  layerDetune, layerLow, layerHigh, layerDetuneFields, layerLowFields, layerHighFields,
  OFFSET_EXT_MIN, OFFSET_EXT_MAX, instDetune, instPanCentre, splitOffset, splitNote, baseExtWith,
  patchExtWith, patchLow, patchHigh, rangeEnds, rangeTop,
} from "../../doc/pitchedit.js";
import {
  metaLayers, metaRecordOf, metaFlags, metaRecordWithFlags,
  duplicateLayer, removeLayer, moveLayer, patchLayer,
  linkCount, clampDetune, clampLayerPitch, fixedPitchFields, META_MAX_LAYERS,
} from "../../doc/metaedit.js";
import { layerVel, layerVelFields, velTyped } from "../../doc/velaxis.js";
import { volEnvMaxOf } from "../../doc/volenv.js";
import { VIB_FADE_TIME, VIB_FADE_DEPTH, vibFadeMode, vibFadePair, switchVibFade } from "../../doc/autovib.js";
import {
  fmOperators, fmProgramOf, fmRecordOf, fmValidate, fmBudget, fmFormula, fmGraph,
  fmWord, fmWordClass, fmWordIndex, fmOperatorsNamed, fmCanAddOperator, fmCanAddWord,
  canRemoveOperator, removeOperator, duplicateOperator, moveOperator, patchOperator,
  insertWord, removeWord, moveWord, setWord,
  FM_OPERATORS, FM_CLASS_OSC, FM_CLASS_MOD, FM_CLASS_FB, FM_CLASS_OP,
  FM_MAX_OPERATORS,
} from "../../doc/fmedit.js";
import {
  planRenumberInstrument, planRenumberInstruments, instrumentCellRefs,
  planDeleteInstrument, planDeleteInstruments, metainstrumentParents,
  classifyMetaChildren, classifySetChildren, uniqueSampleSpansForSet,
} from "../../doc/cleanup.js";
import { planDuplicateInstruments } from "../../doc/bankmerge.js";
import { showNotice, showAlert } from "../components/modal.js";
import { showModal } from "../components/modal.js";
import { AdvancedZoneEditor } from "./instadvanced.js";
import { ZoneLive, paintZoneDots, volumeY, zoneSpan, mapGrip, mapHeight, ZONES_H, zonePrefs, saveZonePrefs } from "../zonemap.js";
import { TOTAL_VOICES } from "../../../core/engine/constants.js";
import { Lamp, liveBrightnessByKey } from "../lamp.js";
import { showImportInstruments, importFromSf2 } from "../popups/importinst.js";
import { getSoundfont, getBundledSoundfont, getTouchSoundfont } from "../soundfont.js";
import { librarySoundfonts, loadSoundfont } from "../sflibrary.js";
import {
  envActiveCount, envAddNode, envRemoveNode, envFollowTailSustain, envClampWrap,
  envClip, envPaste,
} from "../../doc/envedit.js";
import { enhanceControls, mapSpinner, setMapped, parsePitchText } from "../components/spinner.js";
import { hzSpinnerMap } from "../components/hzspinner.js";
import {
  MIX_DB_MAP, centsMap, hexMap, sfResoDbMap, centsOfUnits, unitsOfCents,
  widePitchMap, stepsHex, dbPerSecondMap,
} from "../spinmaps.js";
import { dragGrip, focusGrip } from "../components/dragsort.js";
import { entryTable, entryRow } from "../components/entrytable.js";
import { lampButton } from "../components/lampbutton.js";
import { hex2, rangeToStr } from "../notenames.js";
import { noteGlyph, rangeGlyph } from "../components/noteglyph.js";
import { fmGraphSvg } from "../fmgraph.js";
import {
  oplFields, oplOpBytes, oplKindBytes, oplSwitchBytes, oplChannelBytes, oplConnectionBytes,
  oplPartnerMultBytes, oplPartnerDetuneBytes, oplOperatorCount, oplHasPartner, oplBadge,
  OPL_OP_FIELDS, OPL_KIND_2OP, OPL_KIND_4OP, OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TOM,
  OPL_KIND_TC, OPL_KIND_HH,
} from "../../doc/opledit.js";
import { formantBadge } from "../../doc/formantedit.js";
import { oplGraph, oplGraphCanvas } from "../../doc/oplgraph.js";
import { oplEnvelopeSvg } from "../oplsketch.js";
import { renderFormantTab, formantTabFrame } from "./instformant.js";
import { renderLyricsTab, lyricsTabFrame } from "./instlyrics.js";
import { renderPsgTab, psgTabFrame } from "./instpsg.js";
import { renderFmEasyTab, fmVibratoChip } from "./instfmeasy.js";
import {
  easyDecode, easyOscOf, easyPhaseBytes, easyMultiplierText,
} from "../../doc/fmeasy.js";
import { planEasyConvert, planOplFm } from "../../doc/bankmerge.js";
import { MixingPanel } from "./instmixing.js";
import { pref } from "../prefs.js";
import { psgBadge } from "../../doc/psgedit.js";
import { ANCHOR_NOTE, stepNoteInTable } from "../../../core/tuning/pitchtables.js";
// A fixed-pitch layer's field takes a note WORD, and the query parser is
// already the app's one place that reads "$5000" and "C-4" as the same thing.
import { themeColors } from "../theme.js";
import { canvasMonoFont } from "../fonts.js";
import { unescapeName, escapeNonAscii } from "../../../core/format/names.js";
import { isStereoSample } from "../../doc/document.js";
import {
  baseStereoPatchIndex, packDupCheck, DCT_LANE, envPresent, envCarry, fmPrincipalIsDsp,
  vibWaveOfFlag, flagWithVibWave,
} from "../../../core/engine/inst.js";
import {
  annHex2, annFilter, annFadeout, azimuthLabel, elevationLabel,
  SEG_MINIFLOAT_MAP,
} from "../units.js";
import { SURROUND_STEREO, SURROUND_SPATIAL } from "../../../core/engine/spatial.js";
import { t } from "../i18n.js";
import { setIconLabel } from "../icons.js";
import { uiDpr, toLayout } from "../zoom.js";
import { INTN_FOURCC } from "../../../core/format/inst-notation-section.js";
import { IREL_FOURCC, IREL_KEY, IREL_LIVE } from "../../../core/format/release-section.js";
import { IMOD_FOURCC } from "../../../core/format/inst-mod-section.js";
import { instNotationOptions, instNotationValue, instNotationFromValue } from "../notationpick.js";
import { EnvAxis, paintEnvGraph, attachEnvGraph, envClipButtons } from "../envgraph.js";
import { VIB_SHAPES } from "../vibwaves.js";

const ENV_TABS = [
  { key: "volEnvelopes", loopKey: "volEnvLoop", susKey: "volEnvSustainWord", labelKey: "inst.tabVolEnv",
    max: 63, live: "vol" },
  { key: "panEnvelopes", loopKey: "panEnvLoop", susKey: "panEnvSustainWord", labelKey: "inst.tabPanEnv",
    max: 255, live: "pan" },
];

/**
 * The instrument record carries TWO pitch/filter envelope slots (bytes 19..
 * and 197..) whose ROLE — pitch or filter — is chosen by each slot's m-bit
 * (LOOP-word bit 7), in no set order; when both claim one role the second
 * slot wins (engine resolveActiveEnvelopes). The UI hides that quirk behind
 * plain "Pitch" and "Filter" tabs (taut.js behaviour): each tab resolves the
 * physical slot that currently HOLDS its role. When the role is absent, the
 * tab targets a free slot (or the overridden loser) so that editing can
 * claim it — the first drag sets the slot's P bit + m-bit for the role.
 */
function roleTabDef(inst, wantFilter) {
  const SLOT1 = { key: "pfEnvelopes", loopKey: "pfEnvLoop", susKey: "pfEnvSustainWord" };
  const SLOT2 = { key: "pf2Envelopes", loopKey: "pf2EnvLoop", susKey: "pf2EnvSustainWord" };
  if (hasOnePfSlot(inst)) return onePfTabDef(inst);
  const role1 = envPresent(inst.pfEnvLoop) ? ((inst.pfEnvLoop >>> 7) & 1) === 1 : null;
  const role2 = envPresent(inst.pf2EnvLoop) ? ((inst.pf2EnvLoop >>> 7) & 1) === 1 : null;
  let slot, active;
  if (role2 === wantFilter) { slot = SLOT2; active = true; }        // slot 2 wins
  else if (role1 === wantFilter) { slot = SLOT1; active = true; }
  else if (role1 === null && role2 === null) { slot = wantFilter ? SLOT2 : SLOT1; active = false; }
  else if (role1 === null) { slot = SLOT1; active = false; }
  else if (role2 === null) { slot = SLOT2; active = false; }
  else { slot = SLOT1; active = false; }                            // both hold the other role → loser
  return {
    ...slot,
    labelKey: wantFilter ? "inst.envFilter" : "inst.envPitch",
    max: 255,
    role: wantFilter ? "filter" : "pitch",
    roleActive: active,
    live: wantFilter ? "filter" : "pitch",
  };
}

/**
 * An OPL instrument's second slot holds its patch (TAUD_FILE_FORMAT §7.8) and a
 * formant instrument's its tract (§7.6), so either has ONE pitch/filter
 * envelope, and which of the two it is is the slot's own `m` bit. The editor
 * shows it as one Pitch/Filter tab with that bit as a switch at its top,
 * rather than two tabs both editing the same envelope.
 */
function hasOnePfSlot(inst) {
  return !!(inst?.isOpl || inst?.isPsg || inst?.isFormant);
}

/** The tab definition for that one slot, in whichever role its `m` bit names. */
function onePfTabDef(inst) {
  const filter = ((inst.pfEnvLoop >>> 7) & 1) === 1;
  return {
    key: "pfEnvelopes", loopKey: "pfEnvLoop", susKey: "pfEnvSustainWord",
    labelKey: filter ? "inst.envFilter" : "inst.envPitch",
    max: 255,
    role: filter ? "filter" : "pitch",
    roleActive: envPresent(inst.pfEnvLoop),
    live: filter ? "filter" : "pitch",
  };
}

/** The envelope tabs an instrument has, [key, label] each: one for pitch and
 *  filter together where there is one slot for them (hasOnePfSlot). */
function envTabsOf(inst) {
  return [["env0", t("inst.tabVolEnv")], ["env1", t("inst.tabPanEnv")],
    ...(hasOnePfSlot(inst)
      ? [["pf", t("inst.tabPitchFilter")]]
      : [["pitch", t("inst.tabPitch")], ["filter", t("inst.tabFilter")]])];
}

/** Tab `key` as `inst` has it: going between the two kinds of instrument keeps
 *  the user on the envelope they were looking at. */
function envTabOn(inst, key) {
  if (hasOnePfSlot(inst)) return key === "pitch" || key === "filter" ? "pf" : key;
  return key !== "pf" ? key : inst && ((inst.pfEnvLoop >>> 7) & 1) === 1 ? "filter" : "pitch";
}

/** An envelope tab's header line — "Vol env: present — …", the state word in
 *  the accent colour only while it is present. */
function envHeaderHtml(tabDef, present) {
  const stateWord = escape(t(present ? "inst.envStatePresent" : "inst.envStateAbsent"));
  const state = present ? `<b class="env-present">${stateWord}</b>` : `<b>${stateWord}</b>`;
  return t("inst.envHeaderState", { label: t(tabDef.labelKey), state });
}

/** The columns of a layer table, or (`fm`) of an operator rack's, in the order
 *  they are read in where a row wraps (.entry-wraps): loudness, pitch and the
 *  rest along the first line, then the bounds of the same two under them. */
const entryColumns = (fm) => [
  ["idxCell", "#"],
  ["nameCell", t("meta.subInst")],
  ["mixCell", t(fm ? "fm.level" : "meta.mix")],
  ["detCell", t(fm ? "fm.ratio" : "meta.detune")],
  ...(fm ? [["phaseCell", t("fm.phase")]] : []),
  ["velCell", t("meta.vel")],
  ["rngCell", t("meta.pitchRange")],
  ["advCell", ""],
];

/** "$1F" for a note-addressable slot, "$1F0" for a sub-instrument. */
function hexSlot(x) {
  return "$" + x.toString(16).toUpperCase().padStart(x > 0xff ? 3 : 2, "0");
}

/** "+10", "-$08", "$3", "1F" → a signed amount, hexadecimal; null if it is not one. */
export function parseHexOffset(text) {
  const m = /^\s*([+\-\u2212])?\s*\$?([0-9a-f]+)\s*$/i.exec(String(text ?? ""));
  if (!m) return null;
  const v = parseInt(m[2], 16);
  return m[1] && m[1] !== "+" ? -v : v;
}

export class InstrumentsView {
  constructor(store, host, jam, copy = 0) {
    this.store = store;
    this.host = host;
    this.jam = jam;
    this.copy = copy; // 0 = the first copy, 1 = the other split pane's (item 148.1)
    this.selected = 1;
    this.tab = "general";
    this.visible = false;
    this.dragState = null;
    this.selectedNode = 0; // envelope node targeted by the spinner controls
    this.envAxis = new EnvAxis(); // the envelope graph's log map + zoom (envgraph.js)
    this.advanced = false; // Advanced Edit (Ixmp patch editor, item 49b) active
    this.advEditor = new AdvancedZoneEditor(this);
    this.zoneLive = new ZoneLive(); // the Zones tab's lit zones and dots
    // …and its map's height, one for this view and the layers laid open in it
    const { zonesHeight } = zonePrefs();
    this.zoneSize = { h: Number.isFinite(zonesHeight) ? zonesHeight : ZONES_H };
    this.rootView = this;   // what a laid-open layer's editor is drawn in
    this._flatViews = [];   // the editors laid open in this one (layerEditor)
    this.mixing = new MixingPanel(this); // the Mixing tab (item 217)
    this.lamps = new Map(); // slot -> Lamp (item 169); outlives refresh() rebuilds
    this._lampLastMs = 0;

    this.root = document.createElement("div");
    this.root.className = "split-view";
    this.listEl = document.createElement("div");
    this.listEl.className = "side-list";
    this.right = document.createElement("div");
    this.right.className = "side-detail";
    this.tabBar = document.createElement("div");
    this.tabBar.className = "subtabs";
    this.panel = document.createElement("div");
    this.panel.className = "inst-panel";
    this.right.append(this.tabBar, this.panel);
    this.root.append(this.listEl, this.right);
    host.appendChild(this.root);

    // Select mode: the list picks a SET of instruments for Duplicate, Renumber…
    // and Delete… to act on together. Picking never changes the one the panel
    // edits (`selected`).
    this.selecting = false;
    this.picked = new Set();
    this._pickAnchor = null; // the row a Shift+click range runs from
    // What each FM rack's Easy tab has open: slot → {op, env}, the operator and
    // the envelope of it. A layer laid open is this view's child and shares it.
    this.easyShown = new Map();
    this._childSelected = null; // meta-layer child explicitly opened via "Edit…"
    this._childParent = null;   // the metainstrument it was opened from (breadcrumb)
    // Where Advanced Edit's Back goes when a laid-open layer opened it
    // (openChildAdvanced): {tab, parent, scroll} of the panel it lay in.
    this._advReturn = null;
    this._panelKey = null;      // which panel is drawn (renderPanel keeps its scroll)
    this._gripFocus = null;     // {list, index}: the drag grip a keyboard move left behind
    this._gripPending = false;  // …and whether its drop-it-again microtask is queued
    // An FM rack whose algorithm does not verify, held OUT of the document
    // (see applyFmRack): {slot, ops, program}.
    this._fmDraft = null;
    store.on("doc", () => {
      this.selected = 1; this.advanced = false;
      this._childSelected = null; this._childParent = null;
      this.selecting = false; this.picked.clear(); this._pickAnchor = null;
      this.easyShown.clear();
      if (this.visible) this.refresh();
    });
    store.on("edit", (tags) => {
      // Any document edit arriving while a rack draft is open came from
      // somewhere else — an undo, another view, a popup — because the draft's
      // own edits never reach the document. The draft cannot be reconciled
      // with a document that moved under it, so it goes.
      this._fmDraft = null;
      // Suppress the rebuild WHILE an envelope node or a General-tab slider is
      // being dragged — each drag step fires an inst edit, and re-rendering
      // would detach the canvas/control (killing pointer capture). The graph
      // repaints in-place via drawEnvGraph; sliders update themselves.
      if (this.dragState || this._quiet) return;
      if (!this.visible) return;
      if (tags?.some?.((t) => t.kind === "bank")) this.refresh(); // import/undo — slots changed
      else if (tags?.some?.((t) => t.kind === "lyrics")) { this.renderTabs(); this.renderPanel(); } // item 280
      else if (tags?.some?.((t) => t.kind === "inst" || t.kind === "ixmp")) this.renderPanel();
    });
  }

  show() { this.visible = true; this.refresh(); }
  hide() { this.visible = false; this._fmDraft = null; this.mixing.syncTap(); }

  refresh() {
    const doc = this.store.doc;
    this.listEl.innerHTML = "";
    this.rowEls = [];
    if (!doc) return;
    const bar = document.createElement("div");
    bar.className = "side-toolbar-inst";
    const adopt = (res) => {
      if (!res) return;
      this.selected = res.firstSlot;
      this.jam.currentInst = res.firstSlot;
      this.refresh();
    };
    const addBtn = document.createElement("button");
    addBtn.textContent = t("inst.add");
    addBtn.title = t("inst.addTitle");
    addBtn.addEventListener("click", async () => {
      const choices = await newInstrumentSoundfonts();
      if (choices) {
        adopt(await importFromSf2(this.store, null, null, {
          choices, initial: lastSoundfontChoice(choices), onChoose: rememberSoundfontChoice,
        }));
        return;
      }
      const sf2 = await getSoundfont();
      if (sf2?.kind === "tsar") adopt(await importFromSf2(this.store, sf2.name, null, { tsar: sf2.arc }));
      else if (sf2) adopt(await importFromSf2(this.store, sf2.name, sf2.bytes));
    });
    const importBtn = document.createElement("button");
    importBtn.textContent = t("inst.import");
    importBtn.title = t("inst.importTitle");
    importBtn.addEventListener("click", async () => adopt(await showImportInstruments(this.store)));
    const smpBtn = document.createElement("button");
    smpBtn.textContent = t("inst.newFromSample");
    smpBtn.title = t("inst.newFromSampleTitle");
    smpBtn.addEventListener("click", async () => {
      const { importSampleAsInstrument } = await import("../popups/importsample.js");
      adopt(await importSampleAsInstrument(this.store));
    });
    const paintBtn = document.createElement("button");
    paintBtn.textContent = t("inst.paint");
    paintBtn.title = t("inst.paintTitle");
    paintBtn.addEventListener("click", async () => {
      const { paintNewSample } = await import("../popups/waveformpaint.js");
      adopt(await paintNewSample(this.store));
    });
    const recBtn = document.createElement("button");
    recBtn.textContent = t("inst.record");
    recBtn.title = t("inst.recordTitle");
    recBtn.addEventListener("click", async () => {
      const { recordSample } = await import("../popups/recordsample.js");
      adopt(await recordSample(this.store));
    });
    // Layered metas and FM racks share one button: they are built from the same
    // picker out of the same candidates, and the chooser explains the
    // difference far better than two bare labels in a crowded toolbox did.
    const metaBtn = document.createElement("button");
    metaBtn.textContent = t("inst.newMetaKind");
    metaBtn.title = t("inst.newMetaKindTitle");
    metaBtn.addEventListener("click", async () => {
      const { showNewMetaKind } = await import("../popups/newmeta.js");
      const res = await showNewMetaKind(this.store);
      // Whatever was made opens where it is built: its layers, its rack, or —
      // an OPL instrument having a General tab too — its patch.
      if (res) this.tab = metaTabKey(this.store.doc.instruments[res.firstSlot]);
      adopt(res);
    });
    // Two rows of three, in the order they are reached for: the three ways a
    // slot gets filled from OUTSIDE the project, then the three that make
    // something new inside it.
    bar.append(addBtn, smpBtn, importBtn, recBtn, paintBtn, metaBtn);
    this.listEl.appendChild(bar);
    this._addInstruments = () => addBtn.click(); // the empty panel's own button
    // Only top-level instruments are listed — a metainstrument's sub-instruments
    // are not directly selectable (item 59); edit them via their metainstrument.
    const slots = doc.selectableInstrumentSlots();
    // A meta-layer child opened via the Layers tab's "Edit…" button stays
    // selected across rebuilds (it is not in the list — item 59 keeps it out of
    // ordinary selection); anything else off-list resets to the first slot.
    const keepChild = this._childSelected === this.selected &&
      doc.metaChildSlots().has(this.selected);
    if (slots.length && !slots.includes(this.selected) && !keepChild) {
      this.selected = slots[0];
      this._childSelected = null;
      this._childParent = null;
      if (doc.metaChildSlots().has(this.jam.currentInst)) this.jam.currentInst = slots[0];
    }
    // An undo, a delete or a renumber elsewhere can take a picked slot away.
    for (const p of this.picked) if (!slots.includes(p)) this.picked.delete(p);
    this._listSlots = slots;
    // No instrument at all (item 426): the panel says so instead of drawing
    // slot $01's empty record, every field at zero, as if it were one.
    this._empty = slots.length === 0 && !keepChild;
    for (const slot of slots) {
      const inst = doc.instruments[slot];
      const row = document.createElement("div");
      row.className = "side-row" + (slot === this.selected ? " sel" : "");
      const kind = instKindBadge(inst);
      row.innerHTML =
        `<span class="dot"></span>` +
        `<span class="idx">$${slot.toString(16).toUpperCase().padStart(3, "0")}</span>` +
        `<span class="name">${escape(unescapeName(doc.instrumentName(slot)) || t("inst.unnamed"))}</span>` +
        `<span class="badge-sm">${kind}</span>`;
      row.addEventListener("click", (ev) => {
        // Ctrl/Cmd+click and Shift+click pick, as in any list, and start select
        // mode on the way — with the instrument being edited already in it.
        const add = ev.ctrlKey || ev.metaKey;
        if (this.selecting || add || ev.shiftKey) {
          this.pickListRow(slot, { range: ev.shiftKey, enter: !this.selecting });
          return;
        }
        this.selected = slot;
        this._childSelected = null;
        this._childParent = null;
        this.jam.currentInst = slot;
        this.store.emit("instsel");
        this.refresh();
      });
      this.listEl.appendChild(row);
      this.rowEls.push({ el: row, slot });
    }
    this.listEl.appendChild(this.renderFoot(slots));
    this.syncPicks();
    this.renderTabs();
    this.renderPanel();
  }

  /** The foot of the list: Select and Export… (item 229: the bank goes out
   *  from the foot of the list it is made of), and in select mode the count,
   *  All / None and the three actions on the picked set. Built on every
   *  refresh; a pick changes it in place (syncPicks). */
  renderFoot(slots) {
    const foot = document.createElement("div");
    foot.className = "side-foot-inst";
    const mk = (label, title, onClick, cls = "") => {
      const b = document.createElement("button");
      b.textContent = label;
      b.title = title;
      if (cls) b.className = cls;
      b.addEventListener("click", onClick);
      return b;
    };
    const ui = this._footUi = {};
    ui.select = mk(t("inst.select"), t("inst.selectTitle"), () => this.setSelecting(!this.selecting),
      "toggle inst-select-btn");
    ui.select.disabled = slots.length === 0 && !this.selecting;
    const top = document.createElement("div");
    top.className = "inst-foot-line";
    if (!this.selecting) {
      const exportBtn = mk(t("inst.export"), t("inst.exportTitle"), async () => {
        const { showExportBank } = await import("../popups/exportbank.js");
        await showExportBank(this.store, { badgeOf: instKindBadge });
      });
      exportBtn.disabled = slots.length === 0;
      top.append(ui.select, exportBtn);
      foot.appendChild(top);
      return foot;
    }
    foot.classList.add("selecting");
    ui.count = document.createElement("span");
    ui.count.className = "inst-sel-count";
    ui.count.setAttribute("aria-live", "polite");
    ui.all = mk(t("inst.selectAll"), t("inst.selectAllTitle"), () => {
      this.picked = new Set(this._listSlots ?? []);
      this.syncPicks();
    });
    ui.none = mk(t("inst.selectNone"), t("inst.selectNoneTitle"), () => {
      this.picked.clear();
      this._pickAnchor = null;
      this.syncPicks();
    });
    top.append(ui.select, ui.count, ui.all, ui.none);
    const acts = document.createElement("div");
    acts.className = "inst-foot-acts";
    ui.dup = mk(t("inst.duplicate"), t("inst.duplicateManyTitle"), () => this.duplicatePicked(), "inst-dup-many");
    ui.renum = mk(t("inst.renumber"), t("inst.renumberManyTitle"), () => this.renumberPicked(), "inst-renum-many");
    ui.del = mk(t("inst.delete"), t("inst.deleteManyTitle"), () => this.deletePicked(), "inst-del-many");
    acts.append(ui.dup, ui.renum, ui.del);
    foot.append(top, acts);
    return foot;
  }

  /** Select mode on or off; off forgets the picks. */
  setSelecting(on) {
    this.selecting = on;
    this.picked.clear();
    this._pickAnchor = null;
    this.refresh();
  }

  /** Pick or unpick a row: a plain pick toggles it, a `range` pick takes every
   *  row from the last one picked through this one. `enter` starts select mode
   *  first, seeded with the instrument the panel is editing. */
  pickListRow(slot, { range = false, enter = false } = {}) {
    const slots = this._listSlots ?? [];
    if (enter) {
      this.selecting = true;
      this.picked.clear();
      if (slots.includes(this.selected)) {
        this.picked.add(this.selected);
        this._pickAnchor = this.selected;
      }
    }
    const a = slots.indexOf(this._pickAnchor);
    if (range && a >= 0) {
      const b = slots.indexOf(slot);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.picked.add(slots[i]);
    } else if (this.picked.has(slot) && !(enter && range)) {
      this.picked.delete(slot);
    } else {
      this.picked.add(slot);
    }
    this._pickAnchor = slot;
    if (enter) this.refresh(); // the foot changes shape
    else this.syncPicks();
  }

  /** Bring the rows and the foot into line with `picked`, in place — a pick
   *  changes nothing in the document, so it does not rebuild the view. */
  syncPicks() {
    for (const r of this.rowEls ?? []) {
      const on = this.selecting && this.picked.has(r.slot);
      if (r.el.classList.contains("picked") !== on) r.el.classList.toggle("picked", on);
      if (this.selecting) r.el.setAttribute("aria-selected", String(on));
      else r.el.removeAttribute("aria-selected");
    }
    const ui = this._footUi;
    if (!ui) return;
    ui.select.textContent = this.selecting ? t("inst.selectDone") : t("inst.select");
    ui.select.setAttribute("aria-pressed", String(this.selecting));
    if (!this.selecting) return;
    const n = this.picked.size;
    const text = n ? t("inst.selected", { n }) : t("inst.selectHint");
    if (ui.count.textContent !== text) ui.count.textContent = text;
    ui.none.disabled = n === 0;
    ui.all.disabled = n === (this._listSlots?.length ?? 0);
    ui.dup.disabled = ui.renum.disabled = ui.del.disabled = n === 0;
  }

  /** The picked slots, in number order. */
  pickedSlots() {
    const used = new Set(this.store.doc?.usedInstrumentSlots() ?? []);
    return [...this.picked].filter((s) => used.has(s)).sort((a, b) => a - b);
  }

  /** Duplicate every picked instrument (item 114's copy, many at once): one
   *  undo step, and the picks move onto the copies, so the next action — a
   *  renumber, most likely — takes them. */
  duplicatePicked() {
    const doc = this.store.doc;
    const slots = this.pickedSlots();
    if (!doc || slots.length === 0) return;
    const plan = planDuplicateInstruments(doc, slots);
    if (plan.error) { showAlert(plan.error); return; }
    this.store.undo.apply(importBankOp(plan));
    this.picked = new Set(plan.duplicates.map((d) => d.destSlot));
    this._pickAnchor = null;
    this.selected = plan.duplicates[0].destSlot;
    this._childSelected = null;
    this._childParent = null;
    this.advanced = false;
    this.jam.currentInst = this.selected;
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Move every picked instrument's number by the same amount (planRenumber-
   *  Instruments): one undo step. Pattern cells follow only when asked, as for
   *  one instrument. */
  async renumberPicked() {
    const doc = this.store.doc;
    const slots = this.pickedSlots();
    if (!doc || slots.length === 0) return;
    const refs = slots.reduce((n, s) => n + instrumentCellRefs(doc, s).length, 0);
    const res = await showModal({
      title: t("renum.manyTitle", { n: slots.length }),
      body: t("del.manyBodyList", { list: slots.map(hexSlot).join(", ") }) + " " +
        (refs > 0 ? t("renum.manyBodyRefs", { n: refs }) : t("renum.manyBody")),
      fields: [
        { name: "by", label: t("renum.offset"), type: "text", value: "+01" },
        { name: "cells", label: t("renum.manyRemapPatterns"), type: "checkbox", value: false },
      ],
      okLabel: t("renum.ok"),
    });
    if (!res) return;
    const by = parseHexOffset(res.by);
    if (by === null) { showAlert(t("renum.badOffset")); return; }
    const plan = planRenumberInstruments(doc, slots.map((s) => [s, s + by]),
      { remapPatterns: res.cells === true });
    if (plan.error) { showAlert(plan.error); return; }
    // Follow the moves BEFORE applying: the edit refreshes the list on the
    // spot, and would prune picks and a selection that still name old numbers.
    const map = new Map(plan.moves);
    const moved = (s) => map.get(s) ?? s;
    this.picked = new Set([...this.picked].map(moved));
    this._pickAnchor = null;
    this.selected = moved(this.selected);
    if (this._childSelected !== null) this._childSelected = moved(this._childSelected);
    if (this._childParent !== null) this._childParent = moved(this._childParent);
    if (this._advReturn?.parent != null) this._advReturn.parent = moved(this._advReturn.parent);
    this.jam.currentInst = moved(this.jam.currentInst);
    this.store.undo.apply(renumberInstrumentOp(plan));
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Delete every picked instrument in one undo step: the single delete's
   *  dialog, summed over the set (planDeleteInstruments). */
  async deletePicked() {
    const doc = this.store.doc;
    const slots = this.pickedSlots();
    if (!doc || slots.length === 0) return;
    if (slots.length === 1) {
      // One instrument is the ordinary delete, with its own wording.
      const keep = this.selected;
      this.selected = slots[0];
      this._childSelected = null;
      this._childParent = null;
      await this.deleteInstrument();
      if (doc.selectableInstrumentSlots().includes(keep)) this.selected = keep;
      if (!doc.usedInstrumentSlots().includes(slots[0])) this.picked.clear(); // not on Cancel
      this.refresh();
      return;
    }
    const set = new Set(slots);
    const refs = slots.reduce((n, s) => n + instrumentCellRefs(doc, s).length, 0);
    const parents = [...new Set(slots.flatMap((s) => metainstrumentParents(doc, s).map((p) => p.slot)))]
      .filter((p) => !set.has(p)).sort((a, b) => a - b);
    const { autoChildren, lowChildren } = classifySetChildren(doc, slots);
    const spans = uniqueSampleSpansForSet(doc, [...slots, ...autoChildren]);
    const uniqueBytes = spans.reduce((n, s) => n + s.len, 0);

    const bodyParts = [t("del.manyBodyList", { list: slots.map(hexSlot).join(", ") })];
    if (refs > 0) bodyParts.push(t("del.manyBodyRefs", { n: refs }));
    if (parents.length > 0) {
      bodyParts.push(t("del.manyBodyMeta", { n: parents.length, metas: parents.map(hexSlot).join(", ") }));
    }
    if (autoChildren.length > 0) {
      bodyParts.push(t("del.manyBodyAutoChildren", { n: autoChildren.length, list: autoChildren.map(hexSlot).join(", ") }));
    }
    if (lowChildren.length > 0) {
      const list = lowChildren.map((c) => t("del.lowChild", { slot: hexSlot(c.slot), n: c.patternRefs })).join(", ");
      bodyParts.push(t("del.bodyLowChildren", { n: lowChildren.length, list }));
    }
    if (bodyParts.length === 1) bodyParts.push(t("del.manyBodyClean"));

    const fields = [];
    if (refs > 0) {
      fields.push({ name: "reassign", label: t("del.reassignTo"), type: "text",
        value: "", placeholder: t("del.reassignPlaceholder") });
    }
    if (lowChildren.length > 0) {
      fields.push({ name: "deleteLow", type: "checkbox", value: false,
        label: t("del.deleteLow", { n: lowChildren.length }) });
    }
    if (spans.length > 0) {
      fields.push({ name: "free", type: "checkbox", value: true,
        label: t("del.manyFreeSamples", { n: spans.length, kb: (uniqueBytes / 1024).toFixed(1) }) });
    }
    const res = await showModal({
      title: t("del.manyTitle", { n: slots.length }),
      body: bodyParts.join(" "),
      fields,
      okLabel: t("del.ok"),
    });
    if (!res) return;

    let reassignTo = null;
    if (refs > 0) {
      const raw = String(res.reassign ?? "").replace(/^\$/, "").trim();
      if (raw !== "") {
        reassignTo = parseInt(raw, 16);
        if (!/^[0-9a-f]+$/i.test(raw) || reassignTo < 1 || reassignTo > 0xff) {
          showAlert(t("del.badNumber"));
          return;
        }
        if (set.has(reassignTo)) { showAlert(t("del.reassignInSet")); return; }
      }
    }
    const plan = planDeleteInstruments(doc, slots, {
      freeSamples: spans.length > 0 && res.free === true,
      reassignTo,
      deleteLowChildren: lowChildren.length > 0 && res.deleteLow === true,
    });
    if (plan.error) { showAlert(plan.error); return; }
    this.store.undo.apply(deleteInstrumentOp(plan));

    this.picked.clear();
    this._pickAnchor = null;
    const used = doc.usedInstrumentSlots();
    this._childSelected = null;
    this._childParent = null;
    if (!doc.selectableInstrumentSlots().includes(this.selected)) {
      this.selected = doc.selectableInstrumentSlots()[0] ?? 1;
    }
    this.advanced = false;
    if (!used.includes(this.jam.currentInst)) this.jam.currentInst = this.selected;
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Light the list rows of instruments any voice is playing right now — the
   *  dot's brightness (item 169), not just on/off, follows lamp.js's volume-
   *  driven, slewed, probabilistic-sum ballistics. A meta's layer children
   *  play sub-instrument slots, so those light too (getVoiceInstrument
   *  already resolves a layer child's voice back to the meta's own slot). */
  updateLiveDots() {
    if (!this.rowEls) return;
    const audio = this.store.audio;
    const now = performance.now();
    const dt = this._lampLastMs ? now - this._lampLastMs : 16;
    this._lampLastMs = now;
    const brightByKey = audio
      ? liveBrightnessByKey(audio, TOTAL_VOICES, (vi) => audio.getVoiceInstrument(vi))
      : new Map();
    for (const r of this.rowEls) {
      let lamp = this.lamps.get(r.slot);
      if (!lamp) this.lamps.set(r.slot, lamp = new Lamp());
      r.el.style.setProperty("--lamp", lamp.update(brightByKey.get(r.slot) ?? 0, dt).toFixed(3));
    }
  }

  renderTabs() {
    this.tabBar.innerHTML = "";
    if (this._empty) return;
    const inst = this.store.doc?.instruments[this.selected];
    const metaTab = inst?.isFm ? ["fm", t("inst.tabFm")] : ["meta", t("inst.tabLayers")];
    const envTabs = envTabsOf(inst);
    const shown = envTabOn(inst, this.tab);
    if (shown !== this.tab) this.tab = shown;
    // An OPL instrument is an ordinary one around a chip channel: its patch
    // first, then everything an ordinary one has but the keyboard map.
    // A formant instrument likewise: its tract first, then an ordinary
    // instrument's tabs (its sample, the glottal source, is on General).
    // An FM rack in Easy Mode (item 247) leads with its Easy tab; the FM tab
    // beside it is the same rack, word for word.
    const easyTab = inst?.isFm && metaFlags(inst).easy ? [["fmeasy", t("inst.tabFmEasy")]] : [];
    const tabs = inst?.isMeta
      ? [...easyTab, metaTab, ["metaopts", t("inst.tabMetaOptions")]]
      : inst?.isOpl
        ? [["opl", t("inst.tabOpl")], ["general", t("inst.tabGeneral")], ...envTabs]
        : inst?.isPsg
        ? [["psg", t("inst.tabPsg")], ["general", t("inst.tabGeneral")], ...envTabs]
        // A lyric instrument (item 280) leads with its lyrics: the Formant tab
        // then holds what every syllable shares.
        : inst?.isFormant
          ? [...(inst.isLyric ? [["lyrics", t("inst.tabLyrics")]] : []),
            ["formant", t("inst.tabFormant")], ["general", t("inst.tabGeneral")], ...envTabs]
          : [["general", t("inst.tabGeneral")], ...envTabs, ["zones", t("inst.tabZones")]];
    // Every kind has a mixing chain (item 217): its last tab, after everything
    // that makes the sound, as the chain comes after the voices in the mix.
    if (inst) tabs.push(["mixing", t("inst.tabMixing")]);
    // A tab this instrument has not got is snapped to its first one, in either
    // direction: a metainstrument has no envelopes and an ordinary instrument
    // has no layer table, so simply keeping `this.tab` across a selection
    // change would leave the panel drawing nothing.
    const keys = tabs.map(([k]) => k);
    if (!keys.includes(this.tab)) this.tab = keys[0];
    for (const [key, label] of tabs) {
      const b = document.createElement("button");
      b.textContent = label;
      b.className = this.tab === key ? "active" : "";
      b.addEventListener("click", () => { this.tab = key; this.renderTabs(); this.renderPanel(); });
      this.tabBar.appendChild(b);
    }
  }

  /** Redraw the panel. The SAME panel drawn again — after an edit, an undo —
   *  stays scrolled where it was; another instrument or tab does not. */
  renderPanel() {
    const key = () => `${this.selected}/${this.tab}/${this.advanced}`;
    if (key() === this._panelKey) this.keepScroll(() => this.drawPanel());
    else this.drawPanel();
    this._panelKey = key();
  }

  /** Run `draw`, which empties the panel (or a laid-open layer's) and fills it
   *  again, with the pane scrolled the same afterwards. It has to be put back:
   *  the graphs measure the pane while they are built, and a panel that is
   *  still nearly empty then has nothing to be scrolled down to. */
  keepScroll(draw) {
    const top = this.right.scrollTop;
    draw();
    this.scrollPane(top);
    // a row moved by keyboard has the focus on its grip: keep that in view
    if (this._gripPending) document.activeElement?.scrollIntoView({ block: "nearest" });
  }

  /** Scroll the pane to `top` of a panel just drawn. Its controls get their
   *  steppers first (the enhancer would do it a microtask later), as they make
   *  the panel taller: the end of it could not be reached yet. */
  scrollPane(top) {
    enhanceControls(this.panel);
    this.right.scrollTop = top;
  }

  drawPanel() {
    const doc = this.store.doc;
    if (!doc) return;
    this._flatViews = [];
    if (this._empty) {
      this.tabBar.hidden = true;
      this.panel.classList.remove("adv-active");
      this.panel.innerHTML = "";
      this.panel.appendChild(this.emptyState());
      this.mixing.syncTap();
      return;
    }
    const inst = doc.instruments[this.selected];
    // Advanced Edit (item 49b): a whole-panel Ixmp patch editor replaces the
    // tab bar + panel until its Back button (metas fall back to the tabs).
    if (this.advanced && inst?.isMeta) this.advanced = false;
    this.tabBar.hidden = this.advanced;
    // adv-active makes the panel fill the detail pane so the patch-list
    // separator reaches the bottom of the available space (item 63).
    this.panel.classList.toggle("adv-active", this.advanced);
    // The selected row's badge follows every edit that re-renders the panel,
    // an undo included — an OPL kind, a PSG mix model, an Ixmp zone count.
    this.refreshListBadge(this.selected);
    if (this.advanced) {
      this.advEditor.render();
      return;
    }
    // Leaving the rack — another tab, another instrument — drops its unfinished
    // algorithm: it was never in the document, and the banner said so.
    if (this._fmDraft && !(this.tab === "fm" && this.selected === this._fmDraft.slot)) {
      this._fmDraft = null;
    }
    this.panel.innerHTML = "";
    this._envSlot = null;
    if (inst) this.panel.appendChild(this.nameRow());
    if (this.tab === "general") this.renderGeneral(inst);
    else if (envTabsOf(inst).some(([key]) => key === this.tab)) this.renderEnvTab(inst, this.tab);
    else if (this.tab === "zones") this.renderZones(inst);
    else if (this.tab === "meta") this.renderMeta(inst);
    else if (this.tab === "fm") this.renderFm(inst);
    else if (this.tab === "fmeasy") renderFmEasyTab(this, inst);
    else if (this.tab === "opl") this.renderOpl(inst);
    else if (this.tab === "psg") renderPsgTab(this, inst);
    else if (this.tab === "formant") renderFormantTab(this, inst);
    else if (this.tab === "lyrics") renderLyricsTab(this, inst);
    else if (this.tab === "metaopts") this.renderMetaOptions(inst);
    else if (this.tab === "mixing") this.mixing.render(this.panel);
    this.mixing.syncTap();
  }

  /** What the panel shows while the project has no instruments (item 426):
   *  what to do about it, and the list's New… to do it with. */
  emptyState() {
    const box = document.createElement("div");
    box.className = "inst-empty";
    const head = document.createElement("h3");
    head.textContent = t("inst.emptyTitle");
    const body = document.createElement("p");
    body.textContent = t("inst.emptyBody");
    const add = document.createElement("button");
    add.textContent = t("inst.add");
    add.title = t("inst.addTitle");
    add.addEventListener("click", () => this._addInstruments?.());
    box.append(head, body, add);
    return box;
  }

  /** A base-record field edit. When `key` is one of the sample-geometry
   *  fields a base stereo patch duplicates (item 180 — that patch's rectangle
   *  always wins over the base record, so its own copy is what actually
   *  plays), the same value is mirrored into it in the SAME undo step. */
  setField(key, value) {
    const sync = syncBaseStereoPatchOp(this.store.doc, this.selected, { [key]: value });
    this.store.undo.apply(sync
      ? compositeOp([setInstFieldOp(this.selected, key, value), sync])
      : setInstFieldOp(this.selected, key, value));
  }

  /** Editable instrument-name row (INam), shown atop every tab so it's reachable
   *  for meta insts too. Commits via setSectionOp (undoable, cosmetic — no
   *  device effect); updates the list-row label in place without a full rebuild
   *  so the input keeps focus during typing. */
  nameRow() {
    const doc = this.store.doc;
    const slot = this.selected;
    const row = document.createElement("div");
    row.className = "inst-name-row";
    // A layer child opened via the Meta tab (item 71) has no list row to return
    // from — a breadcrumb chip walks back to the metainstrument that owns it.
    if (this._childSelected === slot && this._childParent !== null) {
      const parent = this._childParent;
      const back = document.createElement("button");
      back.className = "inst-parent-chip";
      setIconLabel(back, "prev", "$" + parent.toString(16).toUpperCase().padStart(3, "0") + " " +
        (unescapeName(doc.instrumentName(parent)) || t("inst.unnamed")));
      back.title = t("inst.backToMeta");
      back.addEventListener("click", () => {
        this._childSelected = null;
        this._childParent = null;
        this.selected = parent;
        this.tab = "meta";
        this.refresh();
      });
      row.appendChild(back);
    }
    const idx = document.createElement("span");
    idx.className = "inst-name-idx";
    idx.textContent = "$" + slot.toString(16).toUpperCase().padStart(3, "0");
    const input = document.createElement("input");
    input.type = "text";
    input.className = "inst-name-input";
    input.value = unescapeName(doc.instrumentName(slot)) || "";
    input.placeholder = t("inst.namePlaceholder");
    input.title = t("inst.nameTitle");
    input.addEventListener("change", () => {
      const escaped = escapeNonAscii(input.value.trim());
      if (escaped === (doc.instrumentName(slot) ?? "")) return;
      // The instrument's own notation is guarded by its name (INtn, §9.20):
      // the rename carries it, in the same undo step.
      // …and so are its release triggers, at either end (IRel, §9.22).
      const intn = doc.instNotationRenamed(slot, escaped);
      const irel = doc.releasesRenamed(slot, escaped);
      // …and what it makes of its lane's controllers (IMod, §9.25).
      const imod = doc.instModsRenamed(slot, escaped);
      const rename = setSectionOp("INam", doc.buildInstrumentNames(slot, escaped));
      const ops = [rename];
      if (intn !== undefined) ops.push(setSectionOp(INTN_FOURCC, intn));
      if (irel !== undefined) ops.push(setSectionOp(IREL_FOURCC, irel));
      if (imod !== undefined) ops.push(setSectionOp(IMOD_FOURCC, imod));
      this.store.undo.apply(ops.length === 1 ? rename : compositeOp(ops));
      this.refreshListLabel(slot);
      this.store.emit("status"); // status bar / other views pick up the name
    });
    const dupBtn = document.createElement("button");
    dupBtn.className = "inst-dup-btn";
    dupBtn.textContent = t("inst.duplicate");
    dupBtn.title = t("inst.duplicateTitle");
    dupBtn.addEventListener("click", () => this.duplicateInstrument());
    const renumBtn = document.createElement("button");
    renumBtn.className = "inst-renum-btn";
    renumBtn.textContent = t("inst.renumber");
    renumBtn.title = t("inst.renumberTitle");
    renumBtn.addEventListener("click", () => this.renumber());
    const delBtn = document.createElement("button");
    delBtn.className = "inst-del-btn";
    delBtn.textContent = t("inst.delete");
    delBtn.title = t("inst.deleteTitle");
    delBtn.addEventListener("click", () => this.deleteInstrument());
    row.append(idx, input, dupBtn, renumBtn, delBtn);
    return row;
  }

  /** Duplicate the selected instrument (item 114): a derivative copy that
   *  SHARES its source's samples — one slot, no pool bytes — so tweaking one
   *  field (fadeout, an envelope, the filter) needs no re-import. No dialog:
   *  the copy is one undo step away, and the selection moves onto it so the
   *  tweak can start immediately. A metainstrument copies its layer children
   *  too, so editing the copy's layers can't change the original's sound. */
  duplicateInstrument() {
    const doc = this.store.doc;
    const slot = this.selected;
    if (!doc || !doc.usedInstrumentSlots().includes(slot)) return;
    const plan = planDuplicateInstruments(doc, [slot]);
    if (plan.error) { showAlert(plan.error); return; }
    this.store.undo.apply(importBankOp(plan));

    // The copy is a top-level instrument even when the source was a layer child
    // (item 59 keeps children off the list), so the breadcrumb ends here.
    this.selected = plan.duplicates[0].destSlot;
    this._childSelected = null;
    this._childParent = null;
    this.advanced = false;
    this.jam.currentInst = this.selected;
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Delete the selected instrument. The dialog adapts to the situation: notes
   *  reference it (offer reassign, else leave dangling); it is a metainstrument
   *  layer child (rewire the parents); it is a metainstrument (cascade-delete its
   *  now-orphaned $100+ sub-instruments, offer to delete its $01–$FF ones); and/or
   *  it uniquely owns samples (offer to free them). One undo step; selection moves
   *  off the slot. */
  async deleteInstrument() {
    const doc = this.store.doc;
    const slot = this.selected;
    if (!doc || !doc.usedInstrumentSlots().includes(slot)) return;
    const wide = slot > 0xff;
    const label = "$" + slot.toString(16).toUpperCase().padStart(wide ? 3 : 2, "0");
    const name = unescapeName(doc.instrumentName(slot)) || t("inst.unnamed");

    const hex3 = (x) => "$" + x.toString(16).toUpperCase().padStart(3, "0");
    const refs = instrumentCellRefs(doc, slot);      // note references (all songs; [] for $100+)
    const parents = metainstrumentParents(doc, slot); // metas to rewire (deleting a child)
    // Metainstrument cascade: $100+ orphans auto-delete; $01–$FF children opt-in.
    const { autoChildren, lowChildren } = classifyMetaChildren(doc, slot);
    // Samples freed by the always-deleted set (this inst + its auto-cascade kids).
    const spans = uniqueSampleSpansForSet(doc, [slot, ...autoChildren]);
    const uniqueBytes = spans.reduce((n, s) => n + s.len, 0);

    const bodyParts = [];
    if (refs.length > 0) bodyParts.push(t("del.bodyRefs", { n: refs.length }));
    if (parents.length > 0) {
      bodyParts.push(t("del.bodyMeta", { n: parents.length, metas: parents.map((p) => hex3(p.slot)).join(", ") }));
    }
    if (autoChildren.length > 0) {
      bodyParts.push(t("del.bodyAutoChildren", { n: autoChildren.length, list: autoChildren.map(hex3).join(", ") }));
    }
    if (lowChildren.length > 0) {
      const list = lowChildren.map((c) => t("del.lowChild", { slot: hex3(c.slot), n: c.patternRefs })).join(", ");
      bodyParts.push(t("del.bodyLowChildren", { n: lowChildren.length, list }));
    }
    if (refs.length === 0 && parents.length === 0 && autoChildren.length === 0 && lowChildren.length === 0) {
      bodyParts.push(t("del.bodyClean"));
    }

    const fields = [];
    if (refs.length > 0) {
      fields.push({ name: "reassign", label: t("del.reassignTo"), type: "text",
        value: "", placeholder: t("del.reassignPlaceholder") });
    }
    if (lowChildren.length > 0) {
      fields.push({ name: "deleteLow", type: "checkbox", value: false,
        label: t("del.deleteLow", { n: lowChildren.length }) });
    }
    if (spans.length > 0) {
      fields.push({ name: "free", type: "checkbox", value: true,
        label: t("del.freeSamples", { n: spans.length, kb: (uniqueBytes / 1024).toFixed(1) }) });
    }

    const res = await showModal({
      title: t("del.title", { slot: label, name }),
      body: bodyParts.join(" "),
      fields,
      okLabel: t("del.ok"),
    });
    if (!res) return;

    let reassignTo = null;
    if (refs.length > 0) {
      const raw = String(res.reassign ?? "").replace(/^\$/, "").trim();
      if (raw !== "") {
        reassignTo = parseInt(raw, 16);
        if (!Number.isFinite(reassignTo) || reassignTo < 1 || reassignTo > 0xff) {
          showAlert(t("del.badNumber"));
          return;
        }
      }
    }
    const freeSamples = spans.length > 0 && res.free === true;
    const deleteLowChildren = lowChildren.length > 0 && res.deleteLow === true;

    const plan = planDeleteInstrument(doc, slot, { freeSamples, reassignTo, deleteLowChildren });
    if (plan.error) { showAlert(plan.error); return; }
    this.store.undo.apply(deleteInstrumentOp(plan));

    // Move selection off the deleted slot. A layer child returns to its parent
    // (unless the parent was itself deleted/emptied); anything else falls to the
    // first remaining selectable instrument.
    const removed = new Set([...plan.emptiedMetas, slot, ...plan.autoChildren, ...plan.deletedLowChildren]);
    const parentAlive = this._childParent !== null && !removed.has(this._childParent) &&
      doc.usedInstrumentSlots().includes(this._childParent);
    if (this._childSelected === slot && parentAlive) {
      this.selected = this._childParent;
      this._childSelected = null;
      this._childParent = null;
      this.tab = metaTabKey(doc.instruments[this.selected]);
    } else {
      this._childSelected = null;
      this._childParent = null;
      const remaining = doc.selectableInstrumentSlots();
      this.selected = remaining[0] ?? 1;
    }
    this.advanced = false;
    if (this.jam.currentInst === slot || !doc.usedInstrumentSlots().includes(this.jam.currentInst)) {
      this.jam.currentInst = this.selected;
    }
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Renumber the selected instrument (item 73). Wiring references (Ixmp slot
   *  id, INam, metainstrument layers) always follow; pattern cells only when the
   *  user asks — moving an instrument out from under its notes is a musical
   *  decision, so the box is off by default. */
  async renumber() {
    const doc = this.store.doc;
    const from = this.selected;
    if (!doc || !doc.usedInstrumentSlots().includes(from)) return;
    const refs = instrumentCellRefs(doc, from).length;
    const res = await showModal({
      title: t("renum.title", { slot: "$" + from.toString(16).toUpperCase().padStart(2, "0") }),
      body: refs > 0 ? t("renum.bodyRefs", { n: refs }) : t("renum.body"),
      fields: [
        { name: "to", label: t("renum.to"), type: "text",
          value: from.toString(16).toUpperCase().padStart(2, "0") },
        { name: "cells", label: t("renum.remapPatterns"), type: "checkbox", value: false },
      ],
      okLabel: t("renum.ok"),
    });
    if (!res) return;
    const to = parseInt(String(res.to).replace(/^\$/, ""), 16);
    if (!Number.isFinite(to)) { showAlert(t("renum.badNumber")); return; }
    const plan = planRenumberInstrument(doc, from, to, { remapPatterns: res.cells === true });
    if (plan.error) { showAlert(plan.error); return; }
    this.store.undo.apply(renumberInstrumentOp(plan));
    this.selected = to;
    if (this._childSelected === from) this._childSelected = to;
    if (this.jam.currentInst === from) this.jam.currentInst = to;
    this.store.emit("instsel");
    this.store.emit("status");
    this.refresh();
  }

  /** Repaint one list row's name span in place (after a rename). */
  refreshListLabel(slot) {
    const r = this.rowEls?.find((e) => e.slot === slot);
    const nameEl = r?.el.querySelector(".name");
    if (nameEl) nameEl.textContent = unescapeName(this.store.doc.instrumentName(slot)) || t("inst.unnamed");
  }

  /** Repaint one list row's kind badge (IXMP·n) after a patch edit. */
  refreshListBadge(slot) {
    const r = this.rowEls?.find((e) => e.slot === slot);
    const badge = r?.el.querySelector(".badge-sm");
    if (!badge) return;
    const inst = this.store.doc.instruments[slot];
    badge.textContent = instKindBadge(inst);
  }

  /** Open a metainstrument's layer child (item 71) in its own base editor.
   *  Children are kept out of the list (item 59), so `_childSelected` pins the
   *  selection across rebuilds and `_childParent` feeds the breadcrumb back. */
  openChild(slot, parentSlot) {
    this._childSelected = slot;
    this._childParent = parentSlot;
    this.selected = slot;
    this.advanced = false;
    this.tab = metaTabKey(this.store.doc?.instruments[slot]);
    this.refresh();
  }

  openAdvanced() {
    this._advReturn = null;
    this.advanced = true;
    this.renderPanel();
  }

  /** Advanced Edit on sub-instrument `slot`, from its editor laid open in this
   *  panel (layerEditor): it takes the whole panel, and Back returns to the
   *  panel the layer lay in, not to the layer's own tabs. */
  openChildAdvanced(slot) {
    const back = {
      tab: this.tab,
      parent: this._childSelected === this.selected ? this._childParent : null,
      scroll: this.right.scrollTop,
    };
    this.openChild(slot, this.selected);
    this.tab = "zones";
    this.openAdvanced();
    this._advReturn = back;
  }

  closeAdvanced() {
    const back = this._advReturn;
    this._advReturn = null;
    this.advanced = false;
    // Only while the layer is still the one shown: another instrument picked
    // from the list meanwhile has its own tabs to go back to.
    if (back && this._childSelected === this.selected && this._childParent !== null) {
      this.selected = this._childParent;
      this._childSelected = back.parent !== null ? this.selected : null;
      this._childParent = back.parent;
      this.tab = back.tab;
      this.refresh();
      this.scrollPane(back.scroll);
      return;
    }
    this.renderTabs();
    this.renderPanel();
  }

  /** Apply an inst op WITHOUT rebuilding the panel — for slider drags whose
   *  widgets update themselves in place (a rebuild would detach the control
   *  mid-drag). The engine still re-syncs via the dirty tag. */
  /** The Filter group's "Switch filter off" (item 354): not a toggle — it
   *  writes the cutoff that means off in either mode, $FFFF (byte 182 ← $FF,
   *  252 ← $FF: the IT cutoff is byte 182 alone, so $FF there is its off too),
   *  as one undo step. Turning it back on is moving the cutoff. */
  filterOffRow() {
    const row = document.createElement("div");
    row.className = "slider-row";
    const lab = document.createElement("span");
    lab.className = "sl-label";
    const box = document.createElement("div");
    box.className = "sl-buttons";
    const btn = document.createElement("button");
    btn.className = "inst-filter-off";
    btn.textContent = t("inst.filterOff");
    btn.title = t("inst.filterOffTitle");
    btn.addEventListener("click", () =>
      this.store.undo.apply(setInstBytesOp(this.selected, [[182, 0xff], [252, 0xff]])));
    box.append(btn);
    row.append(lab, box);
    return row;
  }

  /** The OPL tab's "Convert to FM rack" (item 356): the instrument becomes
   *  an Easy Mode rack of sample operators in place, one undo step, and the
   *  tab moves to it; what the rack could not carry over is said after. */
  oplToFmRow(slot) {
    const row = document.createElement("div");
    row.className = "slider-row";
    const lab = document.createElement("span");
    lab.className = "sl-label";
    const box = document.createElement("div");
    box.className = "sl-buttons";
    const btn = document.createElement("button");
    btn.className = "inst-opl-to-fm";
    btn.textContent = t("opl.toFm");
    btn.title = t("opl.toFmTitle");
    btn.addEventListener("click", () => {
      const plan = planOplFm(this.store.doc, slot);
      if (plan.error) {
        showNotice({ title: t("opl.toFmFail"), body: t(`opl.toFmWhy.${plan.reason}`) });
        return;
      }
      this.store.undo.apply(importBankOp(plan));
      this.tab = "fmeasy";
      this.refresh();
      if (plan.lost.length > 0) {
        showNotice({
          title: t("opl.toFmDone"),
          body: t("opl.toFmLost", { list: plan.lost.map((k) => t(`opl.toFmLost.${k}`)).join(t("opl.toFmListSep")) }),
        });
      }
    });
    box.append(btn);
    row.append(lab, box);
    return row;
  }

  applyQuiet(op) {
    this._quiet = true;
    try { this.store.undo.apply(op); }
    finally { this._quiet = false; }
  }

  /** A titled group of stacked field rows (taut.js drawGroupHeader layout —
   *  Volume / Panning / Filter / Vibrato / Note actions / …). */
  group(title, ...rows) {
    const head = document.createElement("div");
    head.className = "inst-group-head";
    head.textContent = title;
    this.panel.appendChild(head);
    const box = document.createElement("div");
    box.className = "inst-rows";
    box.append(...rows.filter(Boolean));
    this.panel.appendChild(box);
  }

  /** label · editable number spinner · annotation · range slider. `onChange`
   *  receives (value, gestureId); a range drag reuses one gestureId so it
   *  collapses to a single undo step. `opts`: {ann, wide, log, signedLog,
   *  pitch} — `pitch` ("units" | "cents") lets the spinner take 700c and 3/2. When
   *  `log` the slider TRAVEL is logarithmic (fine control at the low end) while
   *  the spinner/annotation still show the real value; slider bottom pins to
   *  `min` (which may be 0 = "off"), the rest spans log(max(min,1))..log(max).
   *  `signedLog` is the two-sided variant: position 0 = value 0 at the centre,
   *  ±1..±N log-spaced out to ±max|min| — fine control near zero in BOTH
   *  directions (used by the full-range signed detune slider). */
  sliderRow(label, value, min, max, onChange, opts = {}) {
    const row = document.createElement("div");
    row.className = "slider-row" + (opts.wide ? " wide" : "");
    const lab = document.createElement("span");
    lab.className = "sl-label"; lab.textContent = label;
    if (opts.title) lab.title = opts.title;
    const num = document.createElement("input");
    num.type = "number"; num.className = "sl-num";
    num.min = min; num.max = max; num.value = value;
    if (opts.pitch) num.dataset.mtPitch = opts.pitch; // 700c, 3/2, [-1 1>, $100 too
    // A mapped field (spinmaps.js, components/hzspinner.js) shows the value in
    // its own units — cents, dB, Hz, $hex — and steps the stored ones.
    if (opts.map) mapSpinner(num, opts.map, value);
    const ann = document.createElement("span");
    ann.className = "sl-ann";
    const range = document.createElement("input");
    range.type = "range"; range.className = "sl-range";

    // Value ⇄ slider-position mapping. Linear by default; logarithmic when
    // opts.log (position 0..LOG_STEPS, 0 → min, 1..N → exp-spaced [lo, max]).
    const LOG_STEPS = 1000;
    const lo = Math.max(min, 1);
    const mag = Math.max(Math.abs(min), Math.abs(max), 2); // signedLog span
    const symDenom = Math.log(1 + mag);                    // symlog normaliser
    const toPos = (v) => {
      if (opts.signedLog) {
        // Symmetric log (matplotlib symlog): log(1+|v|) is near-LINEAR through
        // zero, so 0 sits exactly at the centre, ±1 land at distinct, visible
        // positions, and the scale only compresses toward the extremes. (Pure
        // log has no value at 0 and collapses every |v|<=1 onto the centre.)
        const s = v < 0 ? -1 : 1;
        const a = Math.min(Math.abs(v), mag);
        return Math.round(s * (Math.log(1 + a) / symDenom) * LOG_STEPS);
      }
      if (!opts.log) return v;
      if (v <= min) return 0;
      const t = (Math.log(Math.max(v, lo)) - Math.log(lo)) / (Math.log(max) - Math.log(lo));
      return Math.round(1 + t * (LOG_STEPS - 1));
    };
    const fromPos = (p) => {
      if (opts.signedLog) {
        const s = p < 0 ? -1 : 1;
        const t = Math.abs(p) / LOG_STEPS;
        return s * Math.round(Math.exp(t * symDenom) - 1);
      }
      if (!opts.log) return p;
      if (p <= 0) return min;
      const t = (p - 1) / (LOG_STEPS - 1);
      return Math.round(Math.exp(Math.log(lo) + t * (Math.log(max) - Math.log(lo))));
    };
    range.min = opts.signedLog ? -LOG_STEPS : (opts.log ? 0 : min);
    range.max = opts.signedLog ? LOG_STEPS : (opts.log ? LOG_STEPS : max);
    range.step = 1;
    // `off` (linear sliders only): a stored value outside [min, max] that means
    // "switched off" (a SoundFont cutoff's $FFFF). The slider gets one more
    // stop past `max` for it, as the IT cutoff's $FF is its own top stop.
    const OFF = opts.off ?? null;
    const isOff = (v) => OFF !== null && v === OFF;
    const offPos = max + 1;
    if (OFF !== null) range.max = offPos;
    const posOf = (v) => (isOff(v) ? offPos : toPos(clampN(v, min, max)));
    range.value = posOf(value);

    // `annNode` hands back an element (a note glyph) where `ann` hands back text.
    const paint = (v) => {
      if (opts.annNode) ann.replaceChildren(opts.annNode(v));
      else if (opts.ann) ann.textContent = opts.ann(v);
    };
    paint(value);

    let gid = null;
    const commit = (v, g) => {
      // `fine`: a pitch at 65536-TET keeps its sixteenths of a unit (§9.18).
      if (!isOff(v)) v = clampN(opts.fine ? Math.round(v * 16) / 16 : Math.round(v), min, max);
      if (opts.map) setMapped(num, v); else num.value = v;
      range.value = posOf(v); paint(v);
      onChange(v, g);
    };
    range.addEventListener("pointerdown", () => { gid = "sl" + Date.now() + Math.random(); });
    range.addEventListener("keydown", () => { if (!gid) gid = "sl" + Date.now(); });
    range.addEventListener("input", () => {
      const p = parseFloat(range.value);
      commit(OFF !== null && p >= offPos ? OFF : fromPos(p), gid ?? ("sl" + Date.now()));
    });
    range.addEventListener("change", () => { gid = null; });
    num.addEventListener("change", () =>
      commit(opts.map ? num.rawValue : parseInt(num.value || "0", 10), null));

    row.append(lab, num, ann, range);
    return row;
  }

  /** Spinner-only row (values whose range is too wide for a useful slider). */
  numRow(label, value, min, max, onChange, opts = {}) {
    const row = document.createElement("div");
    row.className = "slider-row noslider";
    const lab = document.createElement("span");
    lab.className = "sl-label"; lab.textContent = label;
    if (opts.title) lab.title = opts.title;
    const num = document.createElement("input");
    num.type = "number"; num.className = "sl-num wide"; num.min = min; num.max = max; num.value = value;
    if (opts.map) mapSpinner(num, opts.map, value);
    const ann = document.createElement("span");
    ann.className = "sl-ann";
    if (opts.ann) ann.textContent = opts.ann(value);
    num.addEventListener("change", () => {
      const v = clampN(opts.map ? num.rawValue : parseInt(num.value || "0", 10), min, max);
      if (opts.map) setMapped(num, v); else num.value = v;
      if (opts.ann) ann.textContent = opts.ann(v);
      onChange(v);
    });
    row.append(lab, num, ann);
    return row;
  }

  /** label · native <select> row (the spinner enhancer turns it into the app's
   *  own picker). `options` is [[value, text], …]; `groups` optionally splits
   *  them into <optgroup>s as [[caption, [[value, text], …]], …]. */
  pickRow(label, value, options, onChange, groups = null, title = "") {
    const row = document.createElement("div");
    row.className = "slider-row pick";
    const lab = document.createElement("span");
    lab.className = "sl-label"; lab.textContent = label;
    if (title) lab.title = title;
    const sel = document.createElement("select");
    sel.className = "sl-pick";
    const addOpt = (parent, [v, text, title]) => {
      const o = document.createElement("option");
      o.value = String(v);
      o.textContent = text;
      if (title) o.title = title;
      parent.appendChild(o);
    };
    for (const opt of options) addOpt(sel, opt);
    for (const [caption, opts] of groups ?? []) {
      if (opts.length === 0) continue;
      const g = document.createElement("optgroup");
      g.label = caption;
      for (const opt of opts) addOpt(g, opt);
      sel.appendChild(g);
    }
    sel.value = String(value);
    sel.addEventListener("change", () => onChange(sel.value));
    row.append(lab, sel);
    return row;
  }

  /**
   * "Sample ptr" as a LIST as well as a number (item 175.2).
   *
   * The architectural conflict, and how it is resolved: there is no link
   * between an instrument and a sample to bind a picker to. A Taud instrument
   * owns a raw pointer and a length, and the Samples list is a CENSUS derived
   * from every instrument's pointer and length — the arrow points the other
   * way round from the one a dropdown implies. So this picker does not select
   * a row; it COPIES one. Choosing an entry writes that entry's pointer,
   * length, rate and loop into this record (everything the census row knows
   * about the sample, and nothing else — envelopes, filter, pan and NNA are
   * the instrument's own), and the row shown afterwards is whatever the census
   * says once it has been recomputed from the records.
   *
   * That is why rows can appear and vanish as you use it: repointing the only
   * user of a sample deletes its row. The list is therefore rebuilt on every
   * render rather than cached, and the current value is matched by ptr:len
   * identity, never by index.
   *
   * Pool REGIONS (item 175) are listed too, in their own group: choosing one
   * points the instrument at the first 65535 bytes of that recording, which is
   * the window the spinners above and the Pool map are then there to move.
   */
  samplePickRow(inst) {
    const doc = this.store.doc;
    const census = doc.sampleList();
    const regions = doc.sampleRegions();
    const key = `${inst.samplePtr}:${inst.sampleLength}`;
    const fmt = (n) => (n >= 1048576 ? (n / 1048576).toFixed(2) + " MB"
      : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");
    const opts = census.map((e) => [
      `s${e.ptr}:${e.len}`,
      `${String(e.index).padStart(3, "0")} ${unescapeName(e.name) || t("smp.namePlaceholder")}` +
        ` · ${fmt(e.len)}${isStereoSample(e) ? " ×2" : ""} · ${annHex6(e.ptr)}`,
    ]);
    const regionOpts = regions.map((r, i) => [
      `r${r.ptr}:${r.len}`,
      `R${String(i).padStart(2, "0")} ${unescapeName(r.name) || t("rgn.namePlaceholder")}` +
        ` · ${fmt(r.len)}${r.chan > 1 ? ` ×${r.chan}` : ""} · ${annHex6(r.ptr)}`,
    ]);
    // "Not in the list" is a real state, not a placeholder: a record with a
    // zero length claims nothing, so the census has no row for it.
    const hasRow = census.some((e) => `${e.ptr}:${e.len}` === key);
    const head = hasRow ? [] : [["", t("inst.smpPickNone")]];
    return this.pickRow(t("inst.smpPick"), hasRow ? `s${key}` : "",
      [...head, ...opts],
      (v) => {
        if (!v) return;
        const [ptr, len] = v.slice(1).split(":").map(Number);
        if (v[0] === "r") {
          const r = regions.find((x) => x.ptr === ptr && x.len === len);
          if (r) this.adoptSample(inst, { ptr: r.ptr, len: Math.min(r.len, 0xffff), rate: r.rate, loopMode: 0, loopStart: 0, loopEnd: 0 });
          return;
        }
        const e = census.find((x) => x.ptr === ptr && x.len === len);
        if (e) this.adoptSample(inst, e);
      },
      regionOpts.length ? [[t("rgn.pickGroup"), regionOpts]] : null, t("inst.smpPickTitle"));
  }

  /** Point the selected instrument at `e` (a census row, or a region window):
   *  pointer, length, rate and loop in ONE undo step. Also keeps the
   *  instrument's base stereo patch (item 90/180) correct: upserted when `e`
   *  is stereo, dropped when it is not — without this, re-binding away from a
   *  stereo sample left the old full-range patch pointing at the OLD sample,
   *  which keeps winning every trigger, so the instrument silently kept
   *  playing the sample you just switched away from. */
  adoptSample(inst, e) {
    const slot = this.selected;
    const newLen = e.len & 0xffff;
    const newRate = Math.max(1, Math.min(0xffff, e.rate | 0));
    const newLoopStart = e.loopStart & 0xffff;
    const newLoopEnd = e.loopEnd & 0xffff;
    // Loop mode and sustain come from the sample; the percussion bit is the
    // INSTRUMENT's own and stays where it was.
    const newLoopMode = (inst.loopMode & ~0x17) | (e.loopMode & 0x17);
    // A play start past the new length would play nothing at all.
    const newPlayStart = inst.samplePlayStart >= newLen ? 0 : inst.samplePlayStart;

    const ops = [
      setInstFieldOp(slot, "samplePtr", e.ptr),
      setInstFieldOp(slot, "sampleLength", newLen),
      setInstFieldOp(slot, "samplingRate", newRate),
      setInstFieldOp(slot, "sampleLoopStart", newLoopStart),
      setInstFieldOp(slot, "sampleLoopEnd", newLoopEnd),
      setInstFieldOp(slot, "loopMode", newLoopMode),
      ...(newPlayStart !== inst.samplePlayStart
        ? [setInstFieldOp(slot, "samplePlayStart", newPlayStart)] : []),
    ];

    const rebind = rebindBaseStereoPatchOp(this.store.doc, slot, {
      samplePtr: e.ptr, sampleLength: newLen, playStart: newPlayStart,
      loopStart: newLoopStart, loopEnd: newLoopEnd, samplingRate: newRate,
      sampleDetune: inst.sampleDetune, loopMode: newLoopMode,
    }, e.chanPtrs ?? [], e.chanMode ?? 0);
    if (rebind) ops.push(rebind);

    this.store.undo.apply(compositeOp(ops));
    this.renderPanel();
  }

  /** label · lamp pushbutton (saying On / Off) row. `opts.hint` writes a line of explanation across the
   *  row's remaining columns — worth the space for a flag whose effect is not
   *  guessable from its name — and `opts.disabled` greys one out where it does
   *  not apply, which says more than leaving it out would. */
  checkRow(label, checked, onChange, { hint = "", disabled = false, title = "" } = {}) {
    const row = document.createElement("div");
    row.className = "slider-row check";
    const lab = document.createElement("span");
    lab.className = "sl-label"; lab.textContent = label;
    if (title) lab.title = title;
    const { button } = lampButton({
      label: [t("common.off"), t("common.on")], on: checked, onChange, title, disabled, className: "sl-check",
    });
    row.append(lab, button);
    if (hint) {
      const h = document.createElement("span");
      h.className = "sl-hint";
      h.textContent = hint;
      row.append(h);
    }
    return row;
  }

  /** label · segmented buttons row. `title` explains the field on its label. */
  selectRow(label, value, options, onChange, title = "") {
    const row = document.createElement("div");
    row.className = "slider-row select";
    const lab = document.createElement("span");
    lab.className = "sl-label"; lab.textContent = label;
    if (title) lab.title = title;
    const group = document.createElement("div");
    group.className = "sl-buttons";
    // An option may carry {glyph, cls}: the button then shows the glyph and
    // keeps the text as its tooltip and accessible name.
    options.forEach(([v, text, look]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = look?.glyph ?? text;
      if (look?.glyph) { b.title = text; b.setAttribute("aria-label", text); }
      b.className = [v === value ? "active" : "", look?.cls ?? ""].filter(Boolean).join(" ");
      b.addEventListener("click", () => onChange(v));
      group.appendChild(b);
    });
    row.append(lab, group);
    return row;
  }

  /** The auto-vibrato's fade-in: a Time / Depth switch and ONE slider
   *  (src/doc/autovib.js). Time is FastTracker 2's sweep, Depth
   *  ImpulseTracker's rate; the slider writes its own and zeroes the other, as
   *  the engine would only play the sweep of the two. Depth chosen at 0 is
   *  remembered (`_vibFadeHeld`) until the value is left at 0 again, when the
   *  switch returns to Time — the file has no flag for it. */
  vibFadeRows(inst) {
    const slot = this.selected;
    const mode = vibFadeMode(inst.vibratoSweep, inst.vibratoRate, this._vibFadeHeld === slot);
    const depth = mode === VIB_FADE_DEPTH;
    const bytes = (pair) => [[176, pair.sweep], [188, pair.rate]];   // sweep, rate
    const toggle = this.selectRow(t("inst.vibFade"), mode,
      [[VIB_FADE_TIME, t("inst.vibFadeTime")], [VIB_FADE_DEPTH, t("inst.vibFadeDepth")]], (m) => {
        if (m === mode) return;
        const cur = this.store.doc.instruments[slot];
        const pair = switchVibFade(cur.vibratoSweep, cur.vibratoRate, cur.vibratoDepth, m);
        this._vibFadeHeld = m === VIB_FADE_DEPTH && pair.rate === 0 ? slot : null;
        if (pair.sweep === cur.vibratoSweep && pair.rate === cur.vibratoRate) this.renderPanel();
        else this.store.undo.apply(setInstBytesOp(slot, bytes(pair)));
      }, t("inst.vibFadeTitle"));
    const slider = this.sliderRow(t(depth ? "inst.vibRate" : "inst.vibSweep"),
      depth ? inst.vibratoRate : inst.vibratoSweep, 0, 255,
      (v, gid) => this.applyQuiet(setInstBytesOp(slot, bytes(vibFadePair(mode, v)), gid)),
      { ann: annHex2, title: t(depth ? "inst.vibRateTitle" : "inst.vibSweepTitle") });
    // A gesture (a drag let go, a typed number) that leaves Depth at 0 puts the
    // switch back to Time; mid-drag it stays where it is.
    if (depth) {
      const settle = () => {
        if (this.store.doc.instruments[slot]?.vibratoRate !== 0) return;
        this._vibFadeHeld = null;
        this.renderPanel();
      };
      slider.querySelector(".sl-range").addEventListener("change", settle);
      slider.querySelector(".sl-num").addEventListener("change", settle);
    }
    return [toggle, slider];
  }

  /** WIDE detune slider spanning the FULL signed 16-bit range (-32768..32767)
   *  on a signed-logarithmic scale — fine control near zero in both directions,
   *  the ±8-octave extremes still reachable — with an editable signed spinner
   *  plus hex-word and cents readout (taut.js detuneRow). */
  detuneRow(inst) {
    const min = -0x8000, max = 0x7fff + 15 / 16;
    const value = instDetune(inst);
    // The box reads cents and steps degrees of the song's notation (spinmaps
    // centsMap); the value in 65536-TET steps — the field and its `IPit`
    // extension together (§9.18) — is the readout beside it, in hex.
    const ann = (v) => `${stepsHex(v)} · 65536-TET`;
    return this.sliderRow(t("inst.detune"), value, min, max,
      (v, gid) => {
        const slot = this.selected;
        const cur = this.store.doc.instruments[slot];
        const { field, ext } = splitOffset(v);
        const nv = field & 0xffff;
        const sync = syncBaseStereoPatchOp(this.store.doc, slot, { sampleDetune: nv }, gid);
        const groups = { base: baseExtWith(cur, 0, ext) };
        // The base stereo patch mirrors the detune, extension and all.
        const bi = sync ? baseStereoPatchIndex(cur) : -1;
        if (bi >= 0) groups.patches = patchExtWith(cur, bi, 2, ext);
        this.applyQuiet(withPitchExtOp(sync
          ? compositeOp([setInstFieldOp(slot, "sampleDetune", nv, gid), sync], gid)
          : setInstFieldOp(slot, "sampleDetune", nv, gid), slot, groups, gid));
      },
      { ann, wide: true, signedLog: true, fine: true, map: centsMap(this.store.pitchPreset, min, max), title: t("inst.detuneTitle") });
  }

  /**
   * The instrument's default position (#998). A stereo song sees the pan byte
   * it always saw; a surround song sees the same byte as the low eight bits of
   * a NINE-bit azimuth (the ninth is record byte 14's bit 5), so the default
   * can sit behind the listener, and a spatial song additionally gets the
   * elevation from byte 254. Both extra fields are hidden in a stereo song
   * because the engine ignores them there — nothing would come of editing them.
   */
  defaultPositionRows(inst) {
    const model = this.store.doc?.songs[this.store.songIndex]?.surroundModel ?? SURROUND_STEREO;
    if (model === SURROUND_STEREO) {
      return [this.sliderRow(t("inst.defaultPan"), inst.defaultPan, 0, 255,
        (v, gid) => this.applyQuiet(setInstFieldOp(this.selected, "defaultPan", v, gid)),
        { ann: annHex2, title: t("inst.defaultPanTitle") })];
    }
    const rows = [
      // One op for the pair: the azimuth's ninth bit lives in another byte, and
      // a drag that wrote them separately would undo in two steps.
      this.sliderRow(t("inst.defaultAzimuth"), inst.defaultAzimuth, 0, 511, (v, gid) =>
        this.applyQuiet(setInstBytesOp(this.selected, [
          [177, v & 0xff],
          [14, (inst.getByteNormal(14) & ~0x20) | (v >= 256 ? 0x20 : 0)],
        ], gid)), { ann: azimuthLabel, title: t("inst.defaultAzimuthTitle") }),
    ];
    if (model === SURROUND_SPATIAL) {
      rows.push(this.sliderRow(t("inst.defaultElevation"), inst.defaultElevation, -128, 127,
        (v, gid) => this.applyQuiet(setInstBytesOp(this.selected, [[254, v & 0xff]], gid)),
        { ann: elevationLabel, title: t("inst.defaultElevationTitle") }));
    }
    return rows;
  }

  /**
   * The General tab's Fadeout field while notes sound (item 345): the step
   * `Z $Exxx` gave a sounding note of this instrument — a held one first, else
   * one fading in the background — in the accent colour, and the record's own
   * value back once none has one. The record itself is never written.
   */
  fadeoutLiveFrame() {
    const live = this._fadeoutLive;
    if (!live || !live.row.isConnected) return;
    const audio = this.store.audio;
    // Asked only while it sounds: a dozen layers laid open are a dozen of these.
    const playing = !!audio?.isPlaying() && audio.getSoundingVoices(live.slot).length > 0;
    if (playing) audio.requestInvertMask(live.slot);
    const states = playing ? audio.getFadeoutState(live.slot) : [];
    const pick = states.find((f) => !f.released) ?? states[0] ?? null;
    const step = pick ? pick.step : -1;
    if (step === live.shown) return;
    live.shown = step;
    const num = live.row.querySelector(".sl-num");
    const ann = live.row.querySelector(".sl-ann");
    const v = step >= 0 ? step : live.record;
    if (document.activeElement !== num) num.value = v;
    ann.textContent = annFadeout(v);
    num.classList.toggle("fmt-live-on", step >= 0);
    num.title = step >= 0 ? t("inst.fadeoutLiveTitle", { fx: fxWord("Z", 0xe000 | step) }) : "";
  }

  /**
   * The FM and Easy tabs while notes sound: the auto-vibrato `S $Apsd` gave
   * an operator, beside that operator, in the accent colour — a held note's
   * first, else one ringing in the background — gone again once no sounding
   * note's operator has one. The operator's instrument is never written.
   */
  fmVibratoLiveFrame() {
    const live = this._fmVibLive;
    if (!live || !this.panel.isConnected) return;
    const audio = this.store.audio;
    const playing = !!audio?.isPlaying();
    if (playing) audio.requestInvertMask(live.slot);
    const states = playing ? audio.getFmVibratoState(live.slot) : [];
    const pick = new Map();
    for (const f of states) {
      const had = pick.get(f.entry);
      if (!had || (had.released && !f.released)) pick.set(f.entry, f);
    }
    const key = [...pick.values()].map((f) => `${f.entry}:${f.speed}:${f.depth}`).sort().join();
    if (key === live.shown) return;
    live.shown = key;
    for (const [entry, { chip, p }] of live.chips) {
      const f = pick.get(entry);
      chip.hidden = !f;
      if (!f) continue;
      const hex = (v) => `$${v.toString(16).toUpperCase().padStart(2, "0")}`;
      chip.textContent = f.speed === 0 || f.depth === 0 ? t("fm.vibLiveOff")
        : t("fm.vibLive", { speed: hex(f.speed), depth: hex(f.depth) });
      const arg = 0xa000 | ((p & 0xf) << 8) | (Math.round(f.speed / 17) << 4) | Math.round(f.depth / 17);
      chip.title = t("fm.vibLiveTitle", { fx: fxWord("S", arg) });
    }
  }

  renderGeneral(inst) {
    const fSet = (key) => (v, gid) => this.applyQuiet(setInstFieldOp(this.selected, key, v, gid));
    const flagSet = (mask, shift) => (v) =>
      this.setField("instrumentFlag", (inst.instrumentFlag & ~(mask << shift)) | ((v & mask) << shift));
    const fadeout = inst.volumeFadeoutLow | ((inst.fadeoutHigh & 0x0f) << 8);
    const sfMode = inst.filterSfMode;
    // NNA UI value: 4 = Key Lift (flag bit 5), else 0..3 (flag bits 0-1).
    const nna = ((inst.instrumentFlag >> 5) & 1) ? 4 : (inst.instrumentFlag & 3);

    const fadeoutRow = this.sliderRow(t("inst.fadeout"), fadeout, 0, 1024, (v, gid) =>
      this.applyQuiet(setInstBytesOp(this.selected,
        [[172, v & 0xff], [173, (inst.fadeoutHigh & 0x30) | ((v >> 8) & 0x0f)]], gid)),
      { ann: annFadeout, log: true, title: t("inst.fadeoutTitle") });
    // What `Z $Exxx` gives sounding notes stands in the field while they sound
    // (fadeoutLiveFrame), as the Formant tab shows S $9 and S $A.
    this._fadeoutLive = { row: fadeoutRow, slot: this.selected, record: fadeout, shown: -1 };
    this.group(t("inst.grpVolume"),
      this.sliderRow(t("inst.globalVol"), inst.instGlobalVolume, 0, 255, fSet("instGlobalVolume"), { ann: annHex2, title: t("inst.globalVolTitle") }),
      this.sliderRow(t("inst.defaultNoteVol"), inst.defaultNoteVolume, 0, 255, fSet("defaultNoteVolume"), { ann: annHex2, title: t("inst.defaultNoteVolTitle") }),
      fadeoutRow,
      this.sliderRow(t("inst.swing"), inst.volumeSwing, 0, 255, fSet("volumeSwing"), { ann: annHex2, title: t("inst.swingTitle") }),
    );

    this.group(t("inst.grpPanning"),
      ...this.defaultPositionRows(inst),
      this.sliderRow(t("inst.pitchPanSep"), inst.pitchPanSeparation, -128, 127, fSet("pitchPanSeparation"), { title: t("inst.pitchPanSepTitle") }),
      this.sliderRow(t("inst.panSwing"), inst.panSwing, 0, 255, fSet("panSwing"), { ann: annHex2, title: t("inst.panSwingTitle") }),
      this.sliderRow(t("inst.pitchPanCentre"), instPanCentre(inst), 0, 0xffff + 15 / 16, (v, gid) => {
        const slot = this.selected;
        const { field, ext } = splitNote(v);
        this.applyQuiet(withPitchExtOp(setInstFieldOp(slot, "pitchPanCentre", field, gid), slot,
          { base: baseExtWith(this.store.doc.instruments[slot], 1, ext) }, gid));
      }, {
        map: widePitchMap(this.store.pitchPreset, { min: 0, max: 0xffff + 15 / 16 }), title: t("inst.pitchPanCentreTitle"),
        fine: true, annNode: (v) => noteGlyph(clampN(v, 0x20, 0xffff + 15 / 16), this.store.pitchPreset),
      }),
      // Pan LOOP word bit 7 = "use default pan" (engine trigger.c:280).
      this.checkRow(t("inst.useDefaultPan"), ((inst.panEnvLoop >> 7) & 1) !== 0,
        (on) => this.setEnvWordBit("panEnvLoop", 7, on), { title: t("inst.useDefaultPanTitle") }),
    );

    this.group(t("inst.grpFilter"),
      this.selectRow(t("inst.filterModeLabel"), sfMode ? 1 : 0, [[0, "ImpulseTracker"], [1, "SoundFont2"]],
        (v) => this.setField("fadeoutHigh", (inst.fadeoutHigh & 0x2f) | (v << 4)), t("inst.filterModeTitle")),
      sfMode
        // SoundFont: 16-bit cutoff (absolute cents, bytes 182/252) → Hz,
        // resonance (centibels above DC gain, bytes 183/253) → dB.
        // $FFFF (and anything from it up, as the engine reads it) is "off".
        ? this.sliderRow(t("inst.cutoff"), inst.defaultCutoff16 >= 0xffff ? 0xffff : inst.defaultCutoff16, 1500, 13500, (v, gid) =>
            this.applyQuiet(setInstBytesOp(this.selected, [[182, (v >> 8) & 0xff], [252, v & 0xff]], gid)),
            { map: hzSpinnerMap({ off: 0xffff, offLabel: t("inst.annOff") }), off: 0xffff, wide: true,
              ann: (v) => (v === 0xffff ? t("inst.annOff") : ""), title: t("inst.cutoffTitle") })
        : this.sliderRow(t("inst.cutoff"), inst.defaultCutoff, 0, 255, fSet("defaultCutoff"), { ann: annFilter, title: t("inst.cutoffTitle") }),
      sfMode
        ? this.sliderRow(t("inst.resonance"), inst.defaultResonance16, 0, 960, (v, gid) =>
            this.applyQuiet(setInstBytesOp(this.selected, [[183, (v >> 8) & 0xff], [253, v & 0xff]], gid)),
            { map: sfResoDbMap(), wide: true, title: t("inst.resonanceTitle") })
        : this.sliderRow(t("inst.resonance"), inst.defaultResonance, 0, 255, fSet("defaultResonance"), { ann: annFilter, title: t("inst.resonanceTitle") }),
      this.filterOffRow(),
    );

    // Each waveform button shows its wave as it plays, from where it starts,
    // in Motif Grid's waveform glyphs — two periods, so the button is a
    // generous target — and names it in the tooltip. Which of them share a
    // waveform through the half-cycle bit is the file's business, not the
    // person's (vibwaves.js).
    const wave = (g) => ({ glyph: g + g, cls: "wave-btn" });
    this.group(t("inst.grpVibrato"),
      this.selectRow(t("inst.vibWaveLabel"), vibWaveOfFlag(inst.instrumentFlag),
        VIB_SHAPES.map((w) => [w.code, t(w.key), wave(w.glyph)]),
        (v) => this.setField("instrumentFlag", flagWithVibWave(inst.instrumentFlag, v)), t("inst.vibWaveTitle")),
      this.sliderRow(t("inst.vibSpeed"), inst.vibratoSpeed, 0, 255, fSet("vibratoSpeed"), { ann: annHex2, title: t("inst.vibSpeedTitle") }),
      this.sliderRow(t("inst.vibDepth"), inst.vibratoDepth, 0, 255, fSet("vibratoDepth"), { ann: annHex2, title: t("inst.vibDepthTitle") }),
      ...this.vibFadeRows(inst),
    );

    this.group(t("inst.grpNoteActions"),
      this.selectRow(t("inst.nna"), nna,
        [[1, t("inst.nnaNoteCut")], [2, t("inst.nnaContinue")],
         [0, t("inst.nnaNoteOff")], [3, t("inst.nnaNoteFade")], [4, t("inst.nnaKeyLift")]],
        (v) => {
          // Key Lift = bit 5 set, NNA bits 0-1 = 00 (the 0b100 "Nnn" pattern);
          // 0..3 = traditional NNA with bit 5 clear. Preserve vib-waveform bits.
          const base = inst.instrumentFlag & ~0x23;
          this.setField("instrumentFlag", v === 4 ? (base | 0x20) : (base | (v & 3)));
        }, t("inst.nnaTitle")),
      // Byte 195 holds two split nibbles (packDupCheck), so each button
      // re-packs both rather than masking bits in place.
      this.selectRow(t("inst.dct"), inst.duplicateCheckType,
        [[0, t("inst.dctNever")], [1, t("inst.dctNote")], [2, t("inst.dctSample")], [3, t("inst.dctInstrument")],
         [DCT_LANE, t("inst.dctLane")]],
        (v) => this.setField("dupCheckFlag", packDupCheck(v, inst.duplicateCheckAction)), t("inst.dctTitle")),
      this.selectRow(t("inst.dca"), inst.duplicateCheckAction,
        [[0, t("inst.dcaCut")], [1, t("inst.dcaOff")], [2, t("inst.dcaFade")]],
        (v) => this.setField("dupCheckFlag", packDupCheck(inst.duplicateCheckType, v)), t("inst.dcaTitle")),
      // Byte 186 bit 6: what Q's retrigger does to the sound it restarts.
      this.selectRow(t("inst.retrig"), (inst.instrumentFlag >> 6) & 1,
        [[0, t("inst.retrigCut")], [1, t("inst.retrigFollow")]],
        flagSet(1, 6), t("inst.retrigTitle")),
    );

    if (inst.isOpl || inst.isPsg) {
      // No sample to point at: what is left of the sample group is the rate the
      // instrument reads its pitch from (its C2SPD) and the percussion flag.
      this.group(t(inst.isPsg ? "psg.grpVoice" : "opl.grpVoice"),
        this.numRow(t("opl.rate"), inst.samplingRate, 0, 65535, (v) => this.setField("samplingRate", v),
          { ann: (v) => (v === 0 ? t("opl.rateDefault") : v + " Hz"), title: t("opl.rateTitle") }),
        this.checkRow(t("inst.percussion"), ((inst.loopMode >> 4) & 1) !== 0,
          (on) => this.setField("loopMode", (inst.loopMode & ~0x10) | (on ? 0x10 : 0)),
          { title: t("inst.percussionTitle") }),
      );
      this.group(t("inst.grpTuning"), this.detuneRow(inst));
      this.notationGroup();
      this.releaseGroup();
      return;
    }

    // Sample section — the visual play/loop/sustain editor lives in a modal
    // (same style as the Samples-tab editor, but scoped to THIS instrument).
    const editRow = document.createElement("div");
    editRow.className = "slider-row";
    const editLab = document.createElement("span");
    editLab.className = "sl-label";
    editLab.textContent = t("inst.playLoopSustain");
    editLab.title = t("inst.sampleEditTitle");
    const editBtn = document.createElement("button");
    editBtn.textContent = t("smp.edit");
    editBtn.title = t("inst.sampleEditTitle");
    editBtn.disabled = inst.sampleLength <= 0;
    editBtn.addEventListener("click", async () => {
      const { openInstSampleEditor } = await import("../popups/sampleeditor.js");
      await openInstSampleEditor(this.store, this.selected);
      this.renderPanel();
    });
    editRow.append(editLab, editBtn);

    this.group(t("inst.grpSample"),
      this.numRow(t("inst.samplePtr"), inst.samplePtr, 0, 8388607, (v) => this.setField("samplePtr", v), { map: hexMap(6, 0, 8388607), title: t("inst.samplePtrTitle") }),
      this.samplePickRow(inst),
      this.numRow(t("inst.sampleLen"), inst.sampleLength, 0, 65535, (v) => this.setField("sampleLength", v), { title: t("inst.sampleLenTitle") }),
      this.numRow(t("inst.rateC4"), inst.samplingRate, 0, 65535, (v) => this.setField("samplingRate", v), { ann: (v) => v + " Hz", title: t("inst.rateC4Title") }),
      this.numRow(t("inst.playStart"), inst.samplePlayStart, 0, 65535, (v) => this.setField("samplePlayStart", v), { title: t("inst.playStartTitle") }),
      this.numRow(t("inst.loopStart"), inst.sampleLoopStart, 0, 65535, (v) => this.setField("sampleLoopStart", v), { title: t("inst.loopPointsTitle") }),
      this.numRow(t("inst.loopEnd"), inst.sampleLoopEnd, 0, 65535, (v) => this.setField("sampleLoopEnd", v), { title: t("inst.loopPointsTitle") }),
      this.selectRow(t("inst.loopMode"), inst.loopMode & 3,
        [[0, t("smp.loopOff")], [1, t("smp.loopForward")], [2, t("smp.loopPingpong")], [3, t("smp.loopOneshot")]],
        (v) => this.setField("loopMode", (inst.loopMode & ~3) | v), t("inst.loopModeTitle")),
      this.checkRow(t("inst.percussion"), ((inst.loopMode >> 4) & 1) !== 0,
        (on) => this.setField("loopMode", (inst.loopMode & ~0x10) | (on ? 0x10 : 0)),
        { title: t("inst.percussionTitle") }),
      editRow,
    );

    this.group(t("inst.grpTuning"), this.detuneRow(inst));
    this.notationGroup();
    this.releaseGroup();
  }

  /**
   * The instrument's own notation (item 374): how its notes are spelled and
   * typed wherever it plays, ahead of its lane's and the song's. A drum kit
   * that says nothing is spelled with the General MIDI drum names. One undo
   * step, carried by the `INtn` section.
   */
  notationGroup() {
    const store = this.store;
    const slot = this.selected;
    const doc = store.doc;
    const opts = instNotationOptions(store, slot);
    // The fixed choices first, then every notation, the project's own last.
    const head = opts.filter((o) => o.value === "auto" || o.value === "follow");
    const all = opts.slice(head.length);
    const customs = doc.customNotations().length;
    const builtIn = all.slice(0, all.length - customs), own = all.slice(all.length - customs);
    const pair = (o) => [o.value, o.label];
    this.group(t("instNota.group"), this.pickRow(t("instNota.label"), instNotationValue(doc.instNotation(slot)),
      head.map(pair), (v) => {
        const payload = doc.instNotationPayloadWith(slot, instNotationFromValue(v));
        store.undo.apply(setSectionOp(INTN_FOURCC, payload));
        this.refresh();
      }, [[t("instNota.builtIn"), builtIn.map(pair)], [t("nota.customGroup"), own.map(pair)]], t("instNota.title")));
  }

  /**
   * The instrument's release instrument (item 404, §9.22): sounded as its note
   * is let go — a piano's damper, a string's fret noise. Any other instrument
   * that has no release of its own; it then counts as this one's child (the
   * list leaves it out, Edit opens it — or, with layered instruments laid
   * open, its editor is laid open below the group). Not on a layer or an operator, whose
   * notes the engine never arms. Whether it sounds when the key leaves
   * the lane under a "continue", whether a note already silent has one, and
   * how much quieter it comes for each second held. One undo step each,
   * carried by the `IRel` section.
   */
  releaseGroup() {
    const store = this.store;
    const slot = this.selected;
    const doc = store.doc;
    // A layer or an operator never has its note let go on a lane of its own:
    // the engine arms the instrument the lane plays, so there is nothing to set.
    if (doc.usedInstrumentSlots().some((s) => doc.instruments[s].sourceSlots?.includes(slot))) return;
    const owners = doc.releaseOwners(slot);
    const hex = (s) => "$" + s.toString(16).toUpperCase().padStart(s > 0xff ? 3 : 2, "0");
    const label = (s) => `${hex(s)} ${unescapeName(doc.instrumentName(s)) || ""}`.trim();
    if (owners.length > 0) {
      // A release instrument has none of its own (§9.22): say whose it is.
      const row = document.createElement("div");
      row.className = "slider-row check";
      const lab = document.createElement("span");
      lab.className = "sl-label";
      lab.textContent = t("rel.isReleaseOf", { insts: owners.map(label).join(", ") });
      lab.title = t("rel.instTitle");
      row.append(lab);
      this.group(t("rel.group"), row);
      return;
    }
    const e = doc.releaseEntry(slot);
    const commit = (value) => {
      store.undo.apply(setSectionOp(IREL_FOURCC, doc.releasePayloadWith(slot, value)));
      this.refresh();
    };
    const choices = doc.usedInstrumentSlots()
      .filter((s) => s !== slot && !doc.releaseEntry(s))
      .map((s) => [s, label(s)]);
    const pick = this.pickRow(t("rel.inst"), e ? e.release : 0, [[0, t("rel.none")], ...choices], (v) => {
      const rel = parseInt(v, 10) || 0;
      commit(rel === 0 ? null : { release: rel, flags: e?.flags ?? 0, decay: e?.decay ?? 0 });
    }, null, t("rel.instTitle"));
    const rows = [pick];
    // With layered instruments laid open (Settings → User interface), the
    // release instrument is laid open too, below the group, in place of Edit.
    const flat = e && pref("interface.flat_layers");
    if (e && !flat) {
      const edit = document.createElement("button");
      edit.className = "rel-edit";
      edit.textContent = t("rel.edit");
      edit.title = t("rel.editTitle");
      edit.addEventListener("click", () => this.openChild(e.release, slot));
      pick.append(edit);
    }
    if (e) {
      rows.push(
        this.checkRow(t("rel.key"), (e.flags & IREL_KEY) !== 0,
          (on) => commit({ ...e, flags: (e.flags & ~IREL_KEY) | (on ? IREL_KEY : 0) }),
          { hint: t("rel.keyHint"), title: t("rel.keyTitle") }),
        this.checkRow(t("rel.live"), (e.flags & IREL_LIVE) !== 0,
          (on) => commit({ ...e, flags: (e.flags & ~IREL_LIVE) | (on ? IREL_LIVE : 0) }),
          { hint: t("rel.liveHint"), title: t("rel.liveTitle") }),
        this.numRow(t("rel.decay"), e.decay, 0, 0xffff, (v) => commit({ ...e, decay: v }),
          { map: dbPerSecondMap(), title: t("rel.decayTitle") }),
      );
    }
    this.group(t("rel.group"), ...rows);
    if (flat) this.renderFlatChild(e.release);
  }

  /** Envelope tab `key` (envTabsOf) of `inst`, at the end of the panel. */
  renderEnvTab(inst, key) {
    if (key === "pf") this.renderOnePf(inst);
    else if (key === "pitch" || key === "filter") this.renderEnv(inst, roleTabDef(inst, key === "filter"));
    else this.renderEnv(inst, ENV_TABS[key === "env1" ? 1 : 0]);
  }

  /**
   * The Pitch/Filter tab of an instrument with ONE pitch/filter slot: a
   * Pitch | Filter switch for the slot's `m` bit first — the role is the
   * first thing to know about this envelope, so it is read before the graph
   * — then the envelope in that role. Switching keeps the nodes; they are
   * read as the other role from then on.
   */
  renderOnePf(inst) {
    const filter = ((inst.pfEnvLoop >>> 7) & 1) === 1;
    const box = document.createElement("div");
    box.className = "inst-rows env-role";
    box.appendChild(this.selectRow(t("inst.pfRole"), filter ? 1 : 0,
      [[0, t("inst.tabPitch")], [1, t("inst.tabFilter")]],
      (v) => { if ((v === 1) !== filter) this.setEnvWordBit("pfEnvLoop", 7, v === 1); }));
    box.firstChild.title = t("inst.pfRoleTitle");
    this.panel.appendChild(box);
    this.renderEnv(inst, onePfTabDef(inst));
  }

  /** The instrument the envelope editor below edits: the selected one, or —
   *  on the FM Easy tab — the operator whose envelope it is showing. */
  get envSlot() { return this._envSlot ?? this.selected; }

  renderEnv(inst, tabDef) {
    // The volume envelope's range is the instrument's own (byte 14 bit 6):
    // 0…255 in every instrument a format-3 project holds, 0…63 in an old one.
    if (tabDef.key === "volEnvelopes") tabDef = { ...tabDef, max: volEnvMaxOf(inst.loopMode) };
    const env = inst[tabDef.key];
    // Pitch/Filter "present" is whether THIS tab currently holds the role
    // (tabDef.roleActive) — the raw loop-key P bit belongs to whichever
    // physical slot resolved to the tab, which may be the OTHER role.
    const present = tabDef.role ? tabDef.roleActive : envPresent(inst[tabDef.loopKey]);
    const head = document.createElement("div");
    head.className = "detail-info";
    head.innerHTML = envHeaderHtml(tabDef, present);
    this.panel.appendChild(head);

    const canvas = document.createElement("canvas");
    canvas.className = "wave-canvas";
    canvas.title = t("env.graphTitle");
    this.panel.appendChild(canvas);
    this.envCanvas = { canvas, env, tabDef, inst, head };
    this.envAxis.bind(`${this.envSlot}:${tabDef.key}`);

    const active = envActiveCount(env);
    this.selectedNode = Math.min(Math.max(this.selectedNode, 0), active - 1);
    this.drawEnvGraph();

    attachEnvGraph(canvas, this.envAxis, {
      env: () => env,
      max: tabDef.max,
      begin: (idx) => this.envDragBegin(idx),
      change: (idx, change) => this.envDragStep(idx, change),
      end: (dragged) => {
        this.dragState = null;
        // Re-render was suppressed during the drag; settle header + spinners now
        // (a role claim can change which slot each tab resolves to).
        if (dragged) this.renderPanel();
      },
      paint: () => this.drawEnvGraph(),
    });

    this.panel.appendChild(this.buildEnvControls(inst, tabDef, env, active));
  }


  setEnvWordBit(key, bit, on) {
    const cur = this.store.doc.instruments[this.envSlot][key];
    const nw = on ? (cur | (1 << bit)) : (cur & ~(1 << bit));
    this.store.undo.apply(setInstFieldOp(this.envSlot, key, nw & 0xffff));
  }

  /** A field of the record whose envelopes are shown. */
  setEnvField(key, value) { this.store.undo.apply(setInstFieldOp(this.envSlot, key, value)); }

  /** Pitch/Filter "envelope present" toggle. Turning it ON CLAIMS the resolved
   *  slot for the role — present bit (13) + role m-bit (bit 7: set = filter,
   *  clear = pitch) — the same claim a first node-drag performs; OFF just clears
   *  the present bit. renderPanel re-runs after (inst edit) and re-resolves the
   *  tab's slot. */
  setRolePresent(tabDef, on) {
    const cur = this.store.doc.instruments[this.envSlot][tabDef.loopKey];
    const nw = on
      ? ((cur | 0x2000) & ~0x80) | (tabDef.role === "filter" ? 0x80 : 0)
      : (cur & ~0x2000);
    this.store.undo.apply(setInstFieldOp(this.envSlot, tabDef.loopKey, nw & 0xffff));
  }

  setEnvWordField(key, shift, mask, val) {
    const cur = this.store.doc.instruments[this.envSlot][key];
    const v = Math.min(Math.max(val | 0, 0), mask);
    const nw = (cur & ~(mask << shift)) | (v << shift);
    this.store.undo.apply(setInstFieldOp(this.envSlot, key, nw & 0xffff));
  }

  /** Insert a node after `sel`: split its segment (interior) or extend the tail.
   *  One undo step, carrying two things the node array alone cannot say (item
   *  181): the envelope is PRESENT, and a sustain point on the old tail
   *  follows the new one. */
  addEnvNode(tabDef, env, sel, max) {
    const res = envAddNode(env, sel, max);
    if (res === null) return;
    const active = envActiveCount(env);
    this.selectedNode = res.selected;
    const ops = [];
    // A claim ARMS the sustain along with the presence bit: the envelope is
    // being built by this very click, so it arrives holding its tail rather
    // than needing two more boxes found first.
    const presenceOp = this.envPresenceClaimOp(tabDef);
    const arm = presenceOp !== null;
    const susOp = res.appended
      ? this.envSustainFollowOp(tabDef, active - 1, active, arm)
      : (arm ? this.envSustainFollowOp(tabDef, -1, -1, true) : null);
    if (susOp !== null) ops.push(susOp);
    ops.push(setEnvArrayOp(this.envSlot, tabDef.key, res.nodes));
    if (presenceOp !== null) ops.push(presenceOp);
    this.store.undo.apply(ops.length === 1 ? ops[0] : compositeOp(ops));
  }

  /** Delete node `sel` (node 0 is anchored at t=0 and cannot be removed), and
   *  pull any wrap index that pointed past the new tail back into range. */
  removeEnvNode(tabDef, env, sel) {
    const res = envRemoveNode(env, sel);
    if (res === null) return;
    this.selectedNode = res.selected;
    const ops = [setEnvArrayOp(this.envSlot, tabDef.key, res.nodes)];
    const inst = this.store.doc.instruments[this.envSlot];
    for (const key of [tabDef.susKey, tabDef.loopKey]) {
      const clamped = envClampWrap(inst[key], res.active);
      if (clamped !== (inst[key] & 0xffff)) {
        ops.push(setInstFieldOp(this.envSlot, key, clamped));
      }
    }
    this.store.undo.apply(ops.length === 1 ? ops[0] : compositeOp(ops));
  }

  /** The op that marks this tab's envelope present, or null when it already
   *  is. A node array is only read when the LOOP word's P bit is set — the
   *  format's sole presence signal, on the Volume tab as on the rest since
   *  item 207 — so EVERY edit that shapes the nodes says so: a drag, the value
   *  and segment fields, adding a node. An envelope you shape is one you mean
   *  to hear. On a Pitch/Filter tab it is the ROLE CLAIM — P bit plus the
   *  m-bit. */
  envPresenceClaimOp(tabDef) {
    const cur = this.store.doc.instruments[this.envSlot][tabDef.loopKey];
    if (tabDef.role) {
      if (tabDef.roleActive) return null;
      const nw = ((cur | 0x2000) & ~0x80) | (tabDef.role === "filter" ? 0x80 : 0);
      return setInstFieldOp(this.envSlot, tabDef.loopKey, nw & 0xffff);
    }
    if (envPresent(cur)) return null;
    return setInstFieldOp(this.envSlot, tabDef.loopKey, (cur | 0x2000) & 0xffff);
  }

  /** Ctrl+C / Ctrl+V on this view (app.js): `op` "copy" or "paste" on the
   *  envelope on screen — a tab's, an FM Easy operator's, or a patch's in
   *  Advanced Edit. False when no envelope is showing, so the key is the
   *  browser's again. */
  envClipboardKey(op) {
    const ed = this.advanced ? this.advEditor : this;
    const clip = ed._envClip;
    if (!clip || !clip.buttons[0].isConnected) return false;
    if (op === "copy") clip.copy();
    else clip.paste();
    return true;
  }

  /** Paste `clip` (doc/envedit.js envClip) over this tab's envelope: its
   *  nodes, sustain, loop and carry, made present — and on a Pitch/Filter tab
   *  given the tab's role, as any edit there claims it. One undo step. */
  pasteEnv(tabDef, clip) {
    const inst = this.store.doc.instruments[this.envSlot];
    const res = envPaste(clip, inst[tabDef.loopKey], inst[tabDef.susKey], tabDef.max);
    const loop = tabDef.role
      ? (res.loop & ~0x80) | (tabDef.role === "filter" ? 0x80 : 0)
      : res.loop;
    this.selectedNode = 0;
    this.store.undo.apply(compositeOp([
      setEnvArrayOp(this.envSlot, tabDef.key, res.nodes),
      setInstFieldOp(this.envSlot, tabDef.susKey, res.sus),
      setInstFieldOp(this.envSlot, tabDef.loopKey, loop & 0xffff),
    ]));
  }

  /** One node edit from the fields below the graph, with the presence claim
   *  it implies — one undo step either way. */
  applyEnvNodeEdit(tabDef, op) {
    const claim = this.envPresenceClaimOp(tabDef);
    this.store.undo.apply(claim === null ? op : compositeOp([op, claim]));
  }

  /** The op that walks an enabled sustain point from `oldLast` to `newLast` —
   *  and, when `arm` is set, switches the sustain on first so a just-claimed
   *  envelope's points move too (doc/envedit.js). Null when nothing changes. */
  envSustainFollowOp(tabDef, oldLast, newLast, arm = false) {
    const cur = this.store.doc.instruments[this.envSlot][tabDef.susKey];
    const nw = envFollowTailSustain(cur, oldLast, newLast, arm);
    return nw === (cur & 0xffff) ? null : setInstFieldOp(this.envSlot, tabDef.susKey, nw);
  }

  /** Spinner/checkbox control panel below the envelope graph. */
  buildEnvControls(inst, tabDef, env, active) {
    const max = tabDef.max;
    const wrap = document.createElement("div");
    wrap.className = "env-controls";
    const sel = this.selectedNode;
    const node = env[sel];

    const spin = (label, value, min, hi, step, onChange) => {
      const l = document.createElement("label");
      l.className = "env-ctl";
      l.append(document.createTextNode(label));
      const inp = document.createElement("input");
      inp.type = "number"; inp.value = value; inp.min = min; inp.max = hi;
      if (step) inp.step = step;
      inp.addEventListener("change", () => onChange(inp.value));
      l.appendChild(inp);
      return l;
    };
    /** …and one whose stored units are not the ones on screen (item 156.2). */
    const spinMapped = (label, map, raw, onChange) => {
      const l = document.createElement("label");
      l.className = "env-ctl";
      l.append(document.createTextNode(label));
      const inp = document.createElement("input");
      mapSpinner(inp, map, raw);
      inp.addEventListener("change", () => onChange(inp.rawValue));
      l.appendChild(inp);
      return l;
    };
    const chk = (label, checked, onChange, title) =>
      lampButton({ label, on: checked, onChange, title, className: "env-chk" }).button;
    const btn = (label, title, onClick, disabled) => {
      const b = document.createElement("button");
      b.textContent = label; b.title = title; b.disabled = !!disabled;
      b.addEventListener("click", onClick);
      return b;
    };
    const row = (...kids) => { const d = document.createElement("div"); d.className = "env-row"; d.append(...kids); return d; };

    // node select + value + segment duration + add/remove
    wrap.appendChild(row(
      spin(t("env.node"), sel, 0, active - 1, 1, (v) => {
        this.selectedNode = Math.min(Math.max(parseInt(v, 10) || 0, 0), active - 1);
        this.renderPanel();
      }),
      spin(t("env.value"), node.value, 0, max, 1, (v) =>
        this.applyEnvNodeEdit(tabDef, setEnvPointOp(this.envSlot, tabDef.key, sel,
          { value: Math.min(Math.max(parseInt(v, 10) || 0, 0), max) }))),
      spinMapped(t("env.seg"), SEG_MINIFLOAT_MAP, node.offset, (code) =>
        this.applyEnvNodeEdit(tabDef, setEnvPointOp(this.envSlot, tabDef.key, sel,
          { offset: code }))),
      btn(t("env.addNode"), t("adv.addNodeTitle"),
        () => this.addEnvNode(tabDef, env, sel, max), active >= 25),
      btn(t("env.removeNode"), t("adv.removeNodeTitle"),
        () => this.removeEnvNode(tabDef, env, sel), active <= 1 || sel === 0),
      ...(this._envClip = envClipButtons(this.store,
        () => envClip(env, inst[tabDef.loopKey], inst[tabDef.susKey], max),
        (clip) => this.pasteEnv(tabDef, clip))).buttons,
    ));

    // sustain point + range
    const susW = inst[tabDef.susKey];
    wrap.appendChild(row(
      chk(t("env.sustain"), ((susW >> 5) & 1) !== 0, (on) => this.setEnvWordBit(tabDef.susKey, 5, on),
        t("env.sustainTitle")),
      spin(t("env.start"), (susW >> 8) & 0x1f, 0, active - 1, 1, (v) => this.setEnvWordField(tabDef.susKey, 8, 0x1f, parseInt(v, 10) || 0)),
      spin(t("env.end"), susW & 0x1f, 0, active - 1, 1, (v) => this.setEnvWordField(tabDef.susKey, 0, 0x1f, parseInt(v, 10) || 0)),
    ));

    // loop point + range
    const loopW = inst[tabDef.loopKey];
    wrap.appendChild(row(
      chk(t("env.loop"), ((loopW >> 5) & 1) !== 0, (on) => this.setEnvWordBit(tabDef.loopKey, 5, on),
        t("env.loopTitle")),
      spin(t("env.start"), (loopW >> 8) & 0x1f, 0, active - 1, 1, (v) => this.setEnvWordField(tabDef.loopKey, 8, 0x1f, parseInt(v, 10) || 0)),
      spin(t("env.end"), loopW & 0x1f, 0, active - 1, 1, (v) => this.setEnvWordField(tabDef.loopKey, 0, 0x1f, parseInt(v, 10) || 0)),
    ));

    // Final row: logarithmic time-axis toggle for the graph above, plus (on
    // Vol/Pan tabs) the envelope-present toggle. Pitch/Filter presence is the
    // role claim, so those tabs show only the log toggle.
    const logChk = chk(t("env.logTimescale"), this.envAxis.log,
      (on) => { this.envAxis.setLog(on); this.drawEnvGraph(); }, t("env.logTimescaleTitle"));
    // "Envelope present" — for Vol/Pan it toggles the LOOP-word P bit directly;
    // for Pitch/Filter (role) tabs it claims/releases the resolved slot's role
    // (item 36), so the lamp tracks roleActive.
    wrap.appendChild(row(
      tabDef.role
        ? chk(t("env.present"), tabDef.roleActive, (on) => this.setRolePresent(tabDef, on),
            t("env.presentTitle"))
        : chk(t("env.present"), envPresent(inst[tabDef.loopKey]),
            (on) => this.setEnvWordBit(tabDef.loopKey, 13, on), t("env.presentTitle")),
      // Envelope carry (item 169.1) — LOOP-word bit 6, and the reason it sits
      // beside "present" rather than in the loop row: it is not part of the
      // wrap region, it decides whether a NEW NOTE inherits this playhead
      // instead of rewinding it, let go or not, while the last one still sounds.
      chk(t("env.carry"), envCarry(inst[tabDef.loopKey]),
        (on) => this.setEnvWordBit(tabDef.loopKey, 6, on), t("env.carryTitle")),
      // …and on the volume envelope, whether the fadeout waits for its end
      // (byte 173 bit 5): the instrument's, for every zone's envelope alike.
      ...(tabDef.loopKey === "volEnvLoop" ? [chk(t("env.fadeWaits"), inst.fadeWaits,
        (on) => this.setEnvField("fadeoutHigh", (inst.fadeoutHigh & 0x1f) | (on ? 0x20 : 0)), t("env.fadeWaitsTitle"))] : []),
      logChk,
    ));
    return wrap;
  }

  /** Paint the envelope graph in place: a drag step, the wheel, playback. */
  drawEnvGraph() {
    const { canvas, env, tabDef, inst } = this.envCanvas;
    // A live playback cursor for THIS envelope's role (tabDef.live: vol /
    // pan / pitch / filter) in every voice playing the instrument whose
    // envelope this is — by the instrument the voice PLAYS, so an Easy FM
    // operator's envelope and a layer's own find their voices (operator 0 /
    // the lead layer on the lane, the rest in the background), which the
    // lanes' pattern-level instrument (the rack's, the layer table's) never
    // would (item 269).
    const live = this.envLive();
    this._envLiveKey = envLiveKey(live);
    paintEnvGraph(canvas, Math.max(200, this.right.clientWidth - 20), 240, {
      env, max: tabDef.max, axis: this.envAxis,
      sus: inst[tabDef.susKey], loop: inst[tabDef.loopKey],
      selected: this.selectedNode, live,
    });
  }

  /** The open envelope tab's live playheads (see drawEnvGraph). */
  envLive() {
    const audio = this.store.audio;
    const live = this.envCanvas?.tabDef.live;
    return audio && live ? audio.getEnvPlayheads(this.envSlot, live) : [];
  }

  /** A graph node was grabbed: it becomes the spinners' node. Shaping an
   *  absent envelope first makes it present (LOOP-word P bit 13), and on an
   *  inactive Pitch/Filter tab claims the role too (m-bit 7: set = filter,
   *  clear = pitch). The claim rides the drag's first step (envDragStep). */
  envDragBegin(idx) {
    this.selectedNode = idx;
    const { tabDef, head } = this.envCanvas;
    const claim = this.envPresenceClaimOp(tabDef);
    this.dragState = { idx, gestureId: `envdrag${Date.now()}`, claim };
    if (claim !== null) {
      if (tabDef.role) tabDef.roleActive = true;
      if (head) head.innerHTML = envHeaderHtml(tabDef, true);
    }
  }

  envDragStep(idx, change) {
    const op = setEnvDragOp(this.envSlot, this.envCanvas.tabDef.key, idx, change,
      this.dragState.gestureId);
    const claim = this.dragState.claim;
    if (claim !== null) {
      // Bundled under the DRAG's own coalesce key, so every later move of the
      // gesture folds into this entry and one undo takes back the shape and
      // the presence together.
      this.dragState.claim = null;
      this.store.undo.apply({
        ...compositeOp([claim, op], this.dragState.gestureId), coalesceKey: op.coalesceKey,
      });
    } else {
      this.store.undo.apply(op);
    }
  }

  renderZones(inst) {
    const bar = document.createElement("div");
    bar.className = "adv-openbar";
    const advBtn = document.createElement("button");
    advBtn.textContent = t("adv.open");
    advBtn.title = t("adv.openTitle");
    advBtn.addEventListener("click", () => this.openAdvanced());
    bar.appendChild(advBtn);
    this.panel.appendChild(bar);
    const head = document.createElement("div");
    head.className = "detail-info";
    const patches = inst.extraPatches ?? [];
    // The base stereo patch (item 90/180) isn't a real zone — it exists only
    // to add channels to the instrument's OWN base sample — so it is left out
    // of the count and off the map below (drawZones).
    const visibleCount = patches.length - (baseStereoPatchIndex(inst) >= 0 ? 1 : 0);
    head.textContent = visibleCount === 1
      ? t("inst.zonesInfo1")
      : t("inst.zonesInfoN", { n: visibleCount });
    this.panel.appendChild(head);
    const canvas = document.createElement("canvas");
    canvas.className = "wave-canvas zones-map";
    const grip = mapGrip(t("adv.mapGripTitle"), {
      usual: ZONES_H,
      height: () => parseFloat(canvas.style.height),
      set: (h) => { this._zoneDragH = mapHeight(h, this.right.clientHeight); this.drawZones(); },
      done: () => this.keepZoneHeight(grip),
    });
    this.panel.append(canvas, grip);
    this.zoneCanvas = { canvas, inst };
    this._zoneDragH = null;
    this.drawZones();
  }

  /** The grip came up: the height is every open zone map's from now on. The
   *  other layers' maps wait for this, as one that grew above the grip would
   *  carry it off from under the pointer; the pane scrolls by as much. */
  keepZoneHeight(grip) {
    if (this._zoneDragH === null) return;
    this.zoneSize.h = this._zoneDragH;
    this._zoneDragH = null;
    saveZonePrefs({ zonesHeight: this.zoneSize.h });
    const at = grip.getBoundingClientRect().top;
    for (const v of this.rootView.openViews()) {
      if (v.zoneCanvas?.canvas.isConnected) v.drawZones();
    }
    this.right.scrollTop += toLayout(grip.getBoundingClientRect().top - at);
  }

  drawZones() {
    if (!this.zoneCanvas) return;
    const { canvas, inst } = this.zoneCanvas;
    const dpr = uiDpr();
    const w = Math.max(200, this.right.clientWidth - 20);
    const h = mapHeight(this._zoneDragH ?? this.zoneSize.h, this.right.clientHeight);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const C = themeColors();
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.cvBg;
    ctx.fillRect(0, 0, w, h);
    const patches = inst.extraPatches ?? [];
    const shadowIdx = baseStereoPatchIndex(inst);
    const X = (noteVal) => (noteVal / 0xffff) * w;
    const Y = volumeY(h);

    const lit = this.zoneLive.read(this.store.audio, this.selected);
    this._zoneLiveSig = lit.sig;

    patches.forEach((p, i) => {
      if (i === shadowIdx) return; // item 180 — not a real zone
      const x = X(patchLow(p)); // values, extension and all (§9.18)
      const pw = Math.max(X(rangeTop(patchHigh(p))) - x, 2);
      const { y, h: ph } = zoneSpan(p, Y);
      const live = lit.keys.has(`${p.samplePtr}:${p.sampleLength}`);
      ctx.globalAlpha = live ? 0.55 : 0.35;
      ctx.fillStyle = live ? C.playCursor : `hsl(${(i * 47) % 360} 50% 55%)`;
      ctx.fillRect(x, y, pw, ph);
      ctx.globalAlpha = live ? 1 : 0.45;
      ctx.strokeStyle = live ? C.playCursor : C.envLine;
      ctx.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.fg;
      ctx.font = canvasMonoFont(10);
      if (pw > 30) {
        // A stereo zone (Ixmp 's') is tagged, since two zones that look alike
        // on the map can differ by costing twice the pool bytes.
        const tag = p.hasChanBlock && p.chanCount > 1 ? ` ${t("smp.stereoTag")}` : "";
        ctx.fillText(`${rangeToStr(...rangeEnds(patchLow(p), patchHigh(p)))}${tag}`, x + 2, y + 11);
      }
    });
    paintZoneDots(ctx, C.live, lit.dots, X, Y, w, h);
  }

  /** Commit a new layer array for metainstrument `slot`. Structural edits
   *  (add / duplicate / remove / reorder) change the layer count in byte 1 and
   *  shift every entry after them, so the whole record is repacked — that is
   *  setMetaRecordOp's job, not setMetaBytesOp's. */
  applyMetaLayers(slot, layers) {
    const inst = this.store.doc.instruments[slot];
    this.store.undo.apply(setMetaLayersOp(slot, metaRecordOf(inst, layers), layers));
    this.refresh();
  }

  /** After a re-render, hand the focus back to the grip a KEYBOARD move just
   *  used, so ↑ ↓ can carry a row several places without re-grabbing it. Only
   *  the list that asked is restored — the FM tab has two of them.
   *
   *  One commit paints the panel TWICE (the store's edit event, then the
   *  caller's own refresh), and the first paint's grip is detached by the
   *  second — so the request survives every paint of that task and is dropped
   *  on the microtask after it, rather than being consumed by the first. */
  restoreGrip(list, root) {
    if (this._gripFocus?.list !== list) return;
    focusGrip(root, this._gripFocus.index);
    if (this._gripPending) return;
    this._gripPending = true;
    queueMicrotask(() => { this._gripFocus = null; this._gripPending = false; });
  }

  /** A level field in decibels over a raw mix octet (the layer table's
   *  mixing control, item 156.2), for the Easy tab. */
  levelInput(octet, onCommit, title = "") {
    const inp = document.createElement("input");
    inp.className = "meta-num";
    if (title) inp.title = title;
    mapSpinner(inp, MIX_DB_MAP, octet);
    inp.addEventListener("change", () => onCommit(inp.rawValue));
    return inp;
  }

  /** A detune field in cents over 4096-TET units, kept within [min, max] and
   *  stepping by degrees of the song's own pitch table, as the layer table's
   *  does — for the Easy tab. */
  detuneInput(units, min, max, onCommit, title = "") {
    const inp = document.createElement("input");
    inp.className = "meta-num";
    if (title) inp.title = title;
    inp.dataset.mtDecTitle = t("meta.detuneDownTitle");
    inp.dataset.mtIncTitle = t("meta.detuneUpTitle");
    mapSpinner(inp, centsMap(this.store.pitchPreset, min, max), units);
    inp.addEventListener("change", () => onCommit(inp.rawValue));
    return inp;
  }

  /** A FIXED pitch — a fixed-pitch layer's or a fixed-frequency operator's
   *  note word (items 179, 266) — typed as `$5000` or as `C-4` and stepped by
   *  degrees of the song's own pitch table, as the detune beside it is. */
  fixedNoteInput(note, onCommit, title = "") {
    const inp = document.createElement("input");
    inp.className = "meta-num";
    if (title) inp.title = title;
    inp.dataset.mtDecTitle = t("meta.detuneDownTitle");
    inp.dataset.mtIncTitle = t("meta.detuneUpTitle");
    // A note at 65536-TET with the extension's octaves (file format §9.18),
    // in steps: `$51555`, and an octave below C0 `−$10000`.
    mapSpinner(inp, widePitchMap(this.store.pitchPreset), note);
    inp.addEventListener("change", () => onCommit(inp.rawValue));
    return inp;
  }

  /**
   * The envelopes of an Easy rack's operator, at the end of the panel: a small
   * tab each, over another instrument than the selected one. `slot` is the
   * operator's own; `principal` the rack's, which Pan shows: operators are
   * added into one signal and panned after that, so nothing ever reads a pan
   * envelope of an operator's (engine spec §5.5.1). `shown` is what the Easy tab
   * has open ({env}), and stays as it is from one operator to the next.
   */
  renderOperatorEnvs(slot, principal, shown) {
    const doc = this.store.doc;
    const op = doc.instruments[slot];
    shown.env = envTabOn(op, shown.env);
    const bar = document.createElement("div");
    bar.className = "subtabs fm-easy-envtabs";
    for (const [key, label] of envTabsOf(op)) {
      const b = document.createElement("button");
      b.textContent = label;
      b.className = key === shown.env ? "active" : "";
      b.addEventListener("click", () => { shown.env = key; this.selectedNode = 0; this.renderPanel(); });
      bar.append(b);
    }
    this.panel.append(bar);
    const pan = shown.env === "env1";
    if (pan) {
      this.panel.append(Object.assign(document.createElement("p"),
        { className: "dim fm-easy-hint", textContent: t("easy.envPanNote") }));
    }
    this._envSlot = pan ? principal : slot;
    this.renderEnvTab(doc.instruments[this._envSlot], shown.env);
  }

  /** One end of a layer's or operator's pitch range, as `$xxxx` (spinmaps
   *  widePitchMap): typed in hex or as a note name, stepped by degrees of the
   *  song's own notation; 0 and $FFFF stay reachable past every note. A VALUE
   *  at 65536-TET (pitchedit.js) — for the `high` end, the last pitch inside
   *  the range. */
  metaPitchIn(value, onCommit, title = "", high = false) {
    const i = document.createElement("input");
    i.className = "meta-num";
    if (title) i.title = title;
    i.dataset.mtDecTitle = t("meta.detuneDownTitle");
    i.dataset.mtIncTitle = t("meta.detuneUpTitle");
    mapSpinner(i, widePitchMap(this.store.pitchPreset, { high }), value);
    i.addEventListener("change", () => onCommit(i.rawValue));
    return i;
  }

  /**
   * One bound of a volume gate — a layer's, an operator's or (through the
   * Advanced tab) an Ixmp patch's — in note volumes, 0…255 (doc/velaxis.js).
   */
  velBoundIn(volume, onCommit, title = "", className = "meta-num") {
    const i = document.createElement("input");
    i.type = "number";
    i.min = 0; i.max = 255; i.step = 1;
    i.value = volume;
    if (className) i.className = className;
    if (title) i.title = title;
    i.addEventListener("change", () => {
      const v = velTyped(i.value, volume);
      i.value = v;
      onCommit(v);
    });
    return i;
  }

  /**
   * An FM operator's PHASE (item 310): where in its cycle every note starts,
   * 0 … 100 %, as a slider over the oscillator's play start (fmeasy.js
   * easyOscOf) — the value lives on the operator's own instrument, so the
   * rack's record has nothing to hold. An operator that is not one looped
   * cycle (an OPL or PSG operator, a one-shot) has no phase to set, and says
   * so. The slider only reports when it is let go: every report rewrites a
   * record and redraws the tab under it.
   */
  phaseControl(oscSlot) {
    const inst = oscSlot > 0 ? this.store.doc.instruments[oscSlot & 0x3ff] : null;
    const osc = easyOscOf(inst);
    const wrap = document.createElement("span");
    wrap.className = "fm-phase";
    const val = document.createElement("span");
    val.className = "fm-phase-val";
    const pct = (frames) => `${((frames / (osc?.cycle ?? 1)) * 100).toFixed(1)}%`;
    if (osc === null) {
      wrap.classList.add("dim");
      val.textContent = "—";
      wrap.title = t("fm.phaseNone");
      wrap.append(val);
      return wrap;
    }
    const range = document.createElement("input");
    range.type = "range";
    range.min = 0; range.max = osc.cycle - 1; range.step = 1;
    range.value = String(osc.phase);
    range.title = t("fm.phaseTitle");
    range.setAttribute("aria-label", t("fm.phase"));
    val.textContent = pct(osc.phase);
    range.addEventListener("input", () => {
      const s = pct(+range.value);
      if (val.textContent !== s) val.textContent = s;
    });
    range.addEventListener("change", () => {
      const p = +range.value;
      if (p === osc.phase) return;
      this.store.undo.apply(setInstBytesOp(oscSlot & 0x3ff, easyPhaseBytes(osc, p)));
      this.refresh();
    });
    wrap.append(range, val);
    return wrap;
  }

  /** A small row-action button. */
  metaIconBtn(name, label, title, onClick, disabled = false) {
    const b = document.createElement("button");
    b.className = "meta-act";
    if (name) setIconLabel(b, name, label);
    else b.textContent = label;
    b.title = title;
    b.disabled = disabled;
    b.addEventListener("click", onClick);
    return b;
  }

  /**
   * The cells a layer row and an operator row have in common: which
   * sub-instrument, mix level, detune and the two gating ranges. Both tables
   * describe the same 10-byte record entry, so they read it the same way; what
   * differs is the ACTIONS, which the caller appends to the returned advCell.
   *
   * `commit(fields)` takes a field patch for this entry alone, so the caller
   * decides whether that goes through patchLayer or patchOperator, and `grip`
   * is the row's drag handle — the tables reorder differently (a rack has to
   * renumber its algorithm), so each caller builds its own.
   *
   * `allowFixed` shows the fixed-pitch switch beside the detune — a layer's
   * (item 179) or an operator's (item 278) — and `fm` says the row is a rack's
   * operator, whose detune is a frequency ratio, so the words fit it.
   */
  metaEntryRow(entry, i, {
    commit, links = 1, lead = false, leadTitle = "", grip = null, allowFixed = false,
    fm = false,
  }) {
    const doc = this.store.doc;
    const preset = this.store.pitchPreset;
    const { tr, cells } = entryRow(entryColumns(fm));
    const { idxCell, nameCell, detCell, rngCell, velCell, advCell } = cells;

    // Entry 0 leads: for a layer table that is priority (the first layer that
    // COVERS a trigger plays on the lane itself and the rest spawn
    // background voices); for a rack it is the PRINCIPAL operator, whose
    // envelope is the note's own.
    idxCell.textContent = String(i);
    if (lead) {
      const star = document.createElement("span");
      star.className = "meta-fg";
      star.textContent = "▸";
      star.title = leadTitle;
      idxCell.prepend(star);
    }
    if (grip) idxCell.prepend(grip);

    // A linked entry shares its sub-instrument with its siblings: editing it
    // edits all of them, which is the point of a unison stack and a trap
    // otherwise — so it is badged, and Unlink is right there.
    const slotTxt = Object.assign(document.createElement("span"), { className: "entry-slot",
      textContent: `$${(entry.instIdx & 0x3ff).toString(16).toUpperCase().padStart(3, "0")} ` });
    const name = unescapeName(doc.instrumentName(entry.instIdx)) || "";
    const nameTxt = Object.assign(document.createElement("span"),
      { className: "entry-name", textContent: name, title: name });
    nameCell.append(slotTxt, nameTxt);
    if (links > 1) {
      const badge = document.createElement("span");
      badge.className = "badge-sm meta-link";
      badge.textContent = t("meta.linked", { n: links });
      badge.title = t("meta.linkedTitle", { n: links });
      nameCell.append(badge);
    }

    // Mix. The record stores a raw PSO octet (0..255, 159 = 0 dB) and nobody
    // mixes in those — so the box reads DECIBELS while − and + still walk one
    // octet at a time, which is item 156.2's mapping in its plainest form.
    // The octet itself stays visible beside it, because it is what the file
    // holds and what a bug report has to quote.
    const mixIn = document.createElement("input");
    mixIn.className = "meta-num";
    mixIn.title = t("meta.mixTitle");
    // mapSpinner FIRST: its own change handler is what settles `rawValue`
    // from a hand-typed decibel figure, and the commit below reads that.
    mapSpinner(mixIn, MIX_DB_MAP, entry.mixOctet);
    mixIn.addEventListener("change", () => commit({ mixOctet: mixIn.rawValue }));
    cells.mixCell.append(
      mixIn,
      Object.assign(document.createElement("span"),
        { className: "dim meta-db", textContent: annHex2(entry.mixOctet) }));

    // Detune. The record stores signed 4096-TET units — a major third is 1365
    // and a chorus detune is 6 — which nobody thinks in, so the field is CENTS
    // while − and + step whole degrees of the song's own pitch table
    // (stepNoteInTable, so unequal tables step to real degrees, not by 341).
    // That is the same one-control shape as every other value in the app
    // (item 156): the pair of arrows this cell used to carry beside the box
    // ARE the spinner's buttons now, with the mapping doing the units.
    //
    // A FIXED-PITCH entry — a non-melodic layer (item 179), a fixed-frequency
    // operator (item 278) — puts a note word in the same field, so the same
    // control reads it as one: an absolute pitch typed as `$5000` or as `C-4`,
    // stepping by the same degrees of the same table. Cents would be nonsense
    // there — the entry is not offset from anything.
    const fixed = allowFixed && entry.fixedPitch === true;
    let centsIn;
    //
    // Both are VALUES at 65536-TET (file format §9.18): the field and its
    // extension byte together, so a ratio can sit on a degree of a format-3
    // song's table to the sixteenth, run past the ±8 octaves sixteen bits
    // hold, and a fixed pitch can sit below C0 (pitchedit.js).
    const det = layerDetune(entry);
    if (fixed) {
      centsIn = this.fixedNoteInput(det, (v) => commit(layerDetuneFields(entry, clampLayerPitch(entry, v))),
        t(fm ? "fm.fixedNoteTitle" : "meta.fixedNoteTitle"));
    } else {
      centsIn = document.createElement("input");
      centsIn.className = "meta-num";
      centsIn.title = t(fm ? "fm.ratioTitle" : "meta.detuneTitle");
      centsIn.dataset.mtDecTitle = t("meta.detuneDownTitle");
      centsIn.dataset.mtIncTitle = t("meta.detuneUpTitle");
      mapSpinner(centsIn, centsMap(preset, OFFSET_EXT_MIN, OFFSET_EXT_MAX), det);
      centsIn.addEventListener("change", () => commit(layerDetuneFields(entry, centsIn.rawValue)));
    }
    // The note the detune lands on, spelled in the SONG's notation (the
    // grids' own spelling) rather than in 12-EDO — the − +
    // buttons already step degrees of this table, so the readout has to agree
    // with them. The value in 65536-TET steps stays as text beside the glyph.
    const detAnn = Object.assign(document.createElement("span"), { className: "dim meta-det-ann" });
    detAnn.append(
      noteGlyph(clampN(fixed ? det : ANCHOR_NOTE + det, 0x20, 0xffff + 15 / 16), preset),
      ` · ${stepsHex(det)}`);
    // The flag itself, in front of the field it re-reads, as on the Easy tab:
    // it decides how the rest of the cell reads, and that is the only thing it
    // changes. The range still decides which keys reach this entry.
    if (allowFixed) {
      detCell.append(lampButton({
        label: t("meta.fixed"), on: fixed, title: t(fm ? "fm.fixedTitle" : "meta.fixedTitle"), className: "meta-fixed",
        onChange: (on) => commit(fixedPitchFields(entry, on)),
      }).button);
    }
    detCell.append(centsIn, detAnn);

    // An operator's oscillator carries two things the entry does not (items
    // 310, 315): where in its cycle a note starts, and a whole-number harmonic
    // in its sampling rate, which the ratio above does not show — so it is
    // badged, as a link is.
    if (fm) {
      cells.phaseCell.append(this.phaseControl(entry.instIdx & 0x3ff));
      const osc = easyOscOf(doc.instruments[entry.instIdx & 0x3ff]);
      const h = osc?.harmonic;
      if (h && (h.k !== 1 || h.octaves !== 0)) {
        const badge = document.createElement("span");
        badge.className = "badge-sm fm-harmonic";
        badge.textContent = easyMultiplierText({ k: h.k, mult: h.octaves });
        badge.title = t("fm.harmonicTitle", { ratio: badge.textContent });
        detCell.append(badge);
      }
    }

    // Gating rectangle. The new-meta hint has always told people to "narrow
    // them on the Layers tab"; until item 113 there was nothing here to narrow.
    const rngAnn = Object.assign(document.createElement("span"), { className: "dim meta-rng-ann" });
    rngAnn.append(rangeGlyph(...rangeEnds(layerLow(entry), layerHigh(entry)), preset, t("range.whole")));
    rngCell.append(
      this.metaPitchIn(layerLow(entry), (v) => commit(layerLowFields(v)), t("meta.pitchLoTitle")),
      this.metaPitchIn(layerHigh(entry), (v) => commit(layerHighFields(v)), t("meta.pitchHiTitle"), true),
      rngAnn);

    const [velLo, velHi] = layerVel(entry);
    velCell.append(
      this.velBoundIn(velLo, (v) => commit(layerVelFields(v, velHi)), t("meta.velLoTitle")),
      this.velBoundIn(velHi, (v) => commit(layerVelFields(velLo, v)), t("meta.velHiTitle")));

    return { tr, advCell };
  }

  renderMeta(inst) {
    const doc = this.store.doc;
    const slot = this.selected;
    const layers = metaLayers(inst);
    const commit = (next) => this.applyMetaLayers(slot, next);
    const full = layers.length >= META_MAX_LAYERS;

    // ── toolbar: how much of the table is spent, and what it costs to play ──
    const bar = document.createElement("div");
    bar.className = "meta-bar";
    const addBtn = document.createElement("button");
    setIconLabel(addBtn, "filePlus", t("meta.addLayers"));
    addBtn.title = t("meta.addLayersTitle");
    addBtn.disabled = full;
    addBtn.addEventListener("click", async () => {
      const { showAddMetaLayers } = await import("../popups/newmeta.js");
      if ((await showAddMetaLayers(this.store, slot)) !== null) this.refresh();
    });
    const tally = document.createElement("span");
    tally.className = "dim meta-tally";
    tally.textContent = `${t("meta.tally", { n: layers.length, max: META_MAX_LAYERS })} · ` +
      `${t("meta.voiceCost", { n: layers.length })}`;
    bar.append(addBtn, tally);
    this.panel.appendChild(bar);

    const { box, table, tbody } = entryTable(entryColumns(false), { wraps: true });

    layers.forEach((l, i) => {
      const links = linkCount(layers, i);
      const { tr, advCell } = this.metaEntryRow(l, i, {
        commit: (fields) => commit(patchLayer(layers, i, fields)),
        links,
        allowFixed: true,
        lead: i === 0,
        leadTitle: t("meta.foregroundTitle"),
        // Order is priority here, so it is dragged rather than stepped: the
        // whole point is putting one layer in FRONT of another, which is one
        // gesture and one undo step however far it travels.
        grip: dragGrip({
          index: i, count: layers.length, title: t("meta.dragTitle"),
          onMove: (from, to, via) => {
            if (via === "key") this._gripFocus = { list: "meta", index: to };
            commit(moveLayer(layers, from, to - from));
          },
        }),
      });

      // Actions. Layer children are not list-selectable (item 59), so "Edit…"
      // is their only entry point: the child opens in its OWN base editor
      // (item 71) — the same tabs a top-level instrument gets. Laid open
      // (Settings, item 412), every child's editor is below the table instead.
      const flat = flatLayers(inst);
      advCell.append(
        this.metaIconBtn("duplicate", "", t("meta.dupTitle"),
          () => commit(duplicateLayer(layers, i)), full),
        this.metaIconBtn(null, t("meta.chord"), t("meta.chordTitleBtn"), async () => {
          const { showChordStack } = await import("../popups/metachord.js");
          if ((await showChordStack(this.store, slot, i)) !== null) this.refresh();
        }, full),
        this.metaIconBtn(null, t("meta.unlink"), t("meta.unlinkTitle"), async () => {
          const { planUnlinkMetaLayer } = await import("../../doc/bankmerge.js");
          const plan = planUnlinkMetaLayer(doc, slot, i);
          if (plan.error) { showAlert(plan.error); return; }
          this.store.undo.apply(importBankOp(plan));
          this.refresh();
        }, links < 2),
        this.metaIconBtn("close", "", t("meta.removeTitle"),
          () => commit(removeLayer(layers, i)), layers.length <= 1),
        ...(flat ? [] : [this.metaIconBtn(null, t("meta.edit"), t("meta.editTitle"),
          () => this.openChild(l.instIdx & 0x3ff, slot))]));

      tbody.appendChild(tr);
    });
    this.panel.appendChild(box);
    this.restoreGrip("meta", table);
    if (flatLayers(inst)) this.renderFlatLayers(layers);
  }

  /**
   * Every layer's own editor below the layer table (item 412: Settings → User
   * interface → "Lay layered instruments open"), each under a heading with
   * its name: the tabs "Edit…" would open, all at once. A sub-instrument
   * several layers share is shown once.
   *
   * Each is drawn by a CHILD of this view — an object whose prototype is the
   * view, with its own instrument, tab, tab bar and panel — so every editor
   * method draws it exactly as it draws the view's own. Its Mixing tab is
   * not among them (the chains' meters have one seat per pane): "Mixing…"
   * by its name opens the layer on that tab in the panel itself. The zones'
   * Advanced Edit is a whole-panel editor too, and its Back comes back here
   * (openChildAdvanced).
   */
  renderFlatLayers(layers) {
    const seen = new Set();
    for (const l of layers) {
      const child = l.instIdx & 0x3ff;
      if (child === 0 || seen.has(child)) continue;
      seen.add(child);
      this.renderFlatChild(child);
    }
  }

  /** Sub-instrument `child`'s own editor, laid open in the panel under a
   *  heading with its name (renderFlatLayers; and the release instrument
   *  under the Release group, releaseGroup). */
  renderFlatChild(child) {
    this._flatTabs ??= new Map();
    const box = document.createElement("section");
    box.className = "flat-layer";
    const head = document.createElement("h3");
    head.className = "flat-layer-head";
    head.textContent = `${hexSlot(child)} ${unescapeName(this.store.doc.instrumentName(child)) || t("inst.unnamed")}`;
    const open = this.metaIconBtn(null, t("meta.flatMixing"), t("meta.flatMixingTitle"), () => {
      this.openChild(child, this.selected);
      this.tab = "mixing";
      this.renderTabs();
      this.renderPanel();
    });
    open.classList.add("flat-layer-open");
    head.append(open);
    const tabBar = document.createElement("div");
    tabBar.className = "subtabs flat-layer-tabs";
    const panel = document.createElement("div");
    panel.className = "inst-panel flat-layer-panel";
    box.append(head, tabBar, panel);
    this.panel.appendChild(box);
    const view = this.layerEditor(child, tabBar, panel);
    this._flatViews.push(view);
    view.renderTabs();
    view.drawPanel();
  }

  /** A child of this view editing sub-instrument `slot` in `tabBar` +
   *  `panel` (see renderFlatLayers). What the view itself must know — a
   *  drag in progress, the edits it is holding back — is the view's own. */
  layerEditor(slot, tabBar, panel) {
    const parent = this;
    const child = Object.create(parent);
    Object.assign(child, {
      selected: slot, tabBar, panel, advanced: false, selectedNode: 0,
      envAxis: new EnvAxis(), _envSlot: null, _childSelected: null, _childParent: null,
      _fmDraft: null, _gripFocus: null, _gripPending: false,
      // its own live overlays, never the ones this view last drew
      _flatViews: [], zoneLive: new ZoneLive(), zoneCanvas: null, envCanvas: null,
      _psgLive: null, _formantLive: null, _fadeoutLive: null, _lyricsLive: null, _fmVibLive: null,
      // no seat on the meters, and no Mixing tab to draw
      mixing: { render() {}, syncTap() {} },
    });
    for (const key of ["dragState", "_quiet"]) {
      Object.defineProperty(child, key, { get: () => parent[key], set: (v) => { parent[key] = v; } });
    }
    // its tab outlives the rebuilds every edit makes
    Object.defineProperty(child, "tab", {
      get: () => parent._flatTabs.get(slot) ?? "general",
      set: (v) => parent._flatTabs.set(slot, v),
    });
    child.advEditor = { render() {} };
    child.openAdvanced = () => parent.openChildAdvanced(slot);
    child.refresh = () => parent.refresh();
    // redrawn on its own (another of its tabs), it stays where it is
    child.renderPanel = () => parent.keepScroll(() => child.drawPanel());
    child.openChild = (s, p) => parent.openChild(s, p);
    const renderTabs = InstrumentsView.prototype.renderTabs;
    child.renderTabs = function () {
      renderTabs.call(this);
      this.tabBar.querySelector(":scope > button:last-child")?.remove();   // Mixing
    };
    return child;
  }

  /**
   * The metainstrument's OPTIONS tab — the record's own flag byte, which has
   * nowhere else to live: the Layers/FM tab is the entry TABLE, and these two
   * bits describe the record as a whole.
   *
   * Both are declared here rather than hand-written, because the byte has room
   * for more and the next one should be one line of this list plus its two
   * strings — not another block of DOM.
   */
  renderMetaOptions(inst) {
    const slot = this.selected;
    const flags = metaFlags(inst);
    const raw = inst.metaRaw?.[0] ?? 0;

    const head = document.createElement("div");
    head.className = "detail-info";
    head.textContent = t(inst.isFm ? "meta.optsLeadFm" : "meta.optsLeadLayered",
      { n: inst.metaLayers?.length ?? 0 }) + ` · ${t("meta.optsByte", { byte: annHex2(raw) })}`;
    this.panel.appendChild(head);

    // field    the metaFlags key the checkbox writes
    // fm       whether the flag means anything in a type-4 rack (§7.4: the
    //          strict bit is the Layered kind's, the percussion bit the
    //          family's) — a flag that does not apply is shown greyed rather
    //          than hidden, so its absence is never a puzzle
    // layered  …and in a Layered record (random phase is a rack's, §7.7)
    const FLAGS = [
      { field: "percussion", label: "inst.percussion", hint: "meta.percussionHint", fm: true, layered: true },
      { field: "strict", label: "meta.strict", hint: "meta.strictHint", fm: false, layered: true },
      { field: "randomPhase", label: "meta.randomPhase", hint: "meta.randomPhaseHint", fm: true, layered: false },
    ];
    const setFlag = (field, on) => {
      this.store.undo.apply(setMetaRecordOp(slot, metaRecordWithFlags(inst, { [field]: on })));
      this.refresh();
    };
    this.group(t("meta.optsFlags"), ...FLAGS.map((f) => {
      const off = inst.isFm ? !f.fm : !f.layered;
      return this.checkRow(t(f.label), flags[f.field], (on) => setFlag(f.field, on), {
        hint: t(f.hint),
        disabled: off,
        title: off ? t(inst.isFm ? "meta.optsLayeredOnly" : "meta.optsFmOnly") : "",
      });
    }));
    // Easy Mode (item 247) is a flag too — the same bit as strict layering,
    // which a rack has no use for — but turning it on can rebuild the rack.
    if (inst.isFm) {
      this.group(t("easy.optsHead"), this.checkRow(t("easy.mode"), flags.easy,
        (on) => this.setEasyMode(slot, on), { hint: t("easy.modeHint") }));
    }
    this.notationGroup();
    this.releaseGroup();
  }

  /**
   * Easy Mode on or off. Off only clears the bit: the rack sounds the same
   * and its Easy tab goes. On sets it when the rack already reads as Easy
   * Mode, puts a principal in front of it when that is all it lacks
   * (bankmerge planEasyConvert), and otherwise says what stands in the way.
   */
  setEasyMode(slot, on) {
    const doc = this.store.doc;
    const inst = doc.instruments[slot];
    if (!on) {
      this.store.undo.apply(setMetaRecordOp(slot, metaRecordWithFlags(inst, { easy: false })));
      this.refresh();
      return;
    }
    const res = planEasyConvert(doc, slot);
    if (res.error) {
      showNotice({ title: t("easy.convertFail"), body: t(`easy.why.${res.reason}`) });
      this.refresh();
      return;
    }
    if (res.kind === "flag") {
      this.store.undo.apply(setMetaRecordOp(slot, metaRecordWithFlags(inst, { easy: true })));
    } else {
      this.store.undo.apply(importBankOp(res.plan));
    }
    this.tab = "fmeasy";
    this.refresh();
  }

  /**
   * Commit a rack — table and algorithm together, since they share one record
   * and any edit to either has to hand the other back untouched.
   *
   * An algorithm mid-edit does not always verify, and a rack that does not
   * verify has no business in the document: the File Format's validity
   * checklist (§10) says a writer never produces one, the engine silences it
   * (§7.7 "a reader MUST verify"), and a record it cannot decode reads back as
   * NO algorithm at all — which is how an unfinished edit used to take the
   * whole patch with it. So it is held HERE instead, painted red with a banner
   * over it, and the document keeps the last rack that worked (and keeps
   * sounding it) until the edit resolves. Whatever the draft accumulated then
   * lands as ONE undo step.
   */
  applyFmRack(slot, ops, program) {
    if (!fmValidate(program, ops.length).ok) {
      this._fmDraft = { slot, ops, program };
      this.refresh();
      return;
    }
    const inst = this.store.doc.instruments[slot];
    // An Easy rack (item 247) takes only what its Easy tab can still show; an
    // edit that would leave Easy Mode is held like an unverified one, and the
    // banner offers to apply it and leave.
    if (metaFlags(inst).easy) {
      const easy = easyDecode(ops, program);
      if (!easy.ok) {
        this._fmDraft = { slot, ops, program, easyReason: easy.reason };
        this.refresh();
        return;
      }
    }
    this._fmDraft = null;
    this.store.undo.apply(setMetaLayersOp(slot, fmRecordOf(inst, ops, program), ops));
    this.refresh();
  }

  /** Apply the held draft with Easy Mode switched off — the banner's way out. */
  applyFmDraftLeavingEasy() {
    const d = this._fmDraft;
    if (!d) return;
    const inst = this.store.doc.instruments[d.slot];
    this._fmDraft = null;
    this.store.undo.apply(setMetaLayersOp(d.slot, fmRecordOf(inst, d.ops, d.program, { easy: false }), d.ops));
    this.refresh();
  }

  /** The strip over a draft held because it would leave Easy Mode. */
  fmEasyWarning(draft) {
    const box = document.createElement("div");
    box.className = "fm-warn";
    box.append(
      Object.assign(document.createElement("strong"), { textContent: t("easy.heldTitle") }),
      " ",
      Object.assign(document.createElement("span"),
        { textContent: `${t(`easy.why.${draft.easyReason}`)} — ${t("easy.heldBody")}` }));
    const leave = document.createElement("button");
    leave.textContent = t("easy.leaveApply");
    leave.title = t("easy.leaveApplyTitle");
    leave.addEventListener("click", () => this.applyFmDraftLeavingEasy());
    const row = document.createElement("div");
    row.className = "fm-easy-lost-actions";
    row.append(leave);
    box.append(row);
    return box;
  }

  /**
   * The FM tab (item 159): the operator rack above, the algorithm below.
   *
   * The two halves are one record, and the meter in the toolbar is there
   * because that is not obvious — a rack does not run out of operators so much
   * as it runs out of BYTES, and the algorithm is what it spends them against.
   */
  renderFm(inst) {
    const doc = this.store.doc;
    const slot = this.selected;
    // The unfinished rack, if the algorithm stopped verifying mid-edit: it is
    // the editor's own copy, not the document's (applyFmRack).
    const draft = this._fmDraft?.slot === slot ? this._fmDraft : null;
    const ops = draft ? draft.ops : fmOperators(inst);
    const program = draft ? draft.program : fmProgramOf(inst);
    const named = fmOperatorsNamed(program, ops.length);
    // What S $Apsd gives an operator of a sounding note shows beside its name
    // (fmVibratoLiveFrame); $p counts past a DSP-only principal.
    const dspPrincipal = fmPrincipalIsDsp(program);
    this._fmVibLive = { slot, chips: new Map(), shown: null };
    const verdict = fmValidate(program, ops.length);
    const budget = fmBudget(ops.length, program.length);
    const commit = (nextOps, nextProg) => this.applyFmRack(slot, nextOps, nextProg);

    // ── toolbar: the rack's size, and what is left of the record ──
    const bar = document.createElement("div");
    bar.className = "meta-bar";
    const addBtn = document.createElement("button");
    setIconLabel(addBtn, "filePlus", t("fm.addOps"));
    addBtn.title = t("fm.addOpsTitle");
    addBtn.disabled = !fmCanAddOperator(ops, program);
    addBtn.addEventListener("click", async () => {
      const { showAddFmOperators } = await import("../popups/newmeta.js");
      if ((await showAddFmOperators(this.store, slot)) !== null) this.refresh();
    });
    // The Timbre designer (item 307) writes the whole rack, as Easy Mode.
    const designBtn = document.createElement("button");
    setIconLabel(designBtn, "music", t("timbre.open"));
    designBtn.title = t("timbre.openTitle");
    designBtn.addEventListener("click", async () => {
      const { showTimbreDesigner } = await import("../popups/timbredesigner.js");
      await showTimbreDesigner(this, slot);
    });
    const tally = document.createElement("span");
    tally.className = "dim meta-tally";
    tally.textContent = t("fm.tally", { n: ops.length, max: FM_MAX_OPERATORS });
    // The memory meter (item 159.1). Operators and algorithm come out of the
    // same 250 bytes, so one bar for both is the only honest way to show it.
    const meter = document.createElement("div");
    meter.className = "fm-meter";
    meter.title = t("fm.meterTitle");
    const fill = document.createElement("span");
    fill.className = "fm-meter-fill";
    fill.style.width = `${Math.min(100, (budget.used / budget.total) * 100)}%`;
    if (budget.free < 20) fill.classList.add("tight");
    meter.append(fill);
    const meterTxt = document.createElement("span");
    meterTxt.className = "dim fm-meter-text";
    meterTxt.textContent = t("fm.bytes", { used: budget.used, total: budget.total });
    bar.append(addBtn, designBtn, tally, meter, meterTxt);
    this.panel.appendChild(bar);
    if (!verdict.ok) this.panel.appendChild(this.fmWarning(verdict, draft !== null));
    else if (draft?.easyReason) this.panel.appendChild(this.fmEasyWarning(draft));
    else if (metaFlags(inst).easy) {
      this.panel.appendChild(Object.assign(document.createElement("p"),
        { className: "dim fm-easy-hint", textContent: t("easy.rawNote") }));
    }

    // ── the rack ──
    const { box, table, tbody } = entryTable(entryColumns(true), { wraps: true });

    ops.forEach((o, i) => {
      const links = linkCount(ops, i);
      const { tr, advCell } = this.metaEntryRow(o, i, {
        commit: (fields) => commit(patchOperator(ops, i, fields), program),
        links,
        lead: i === 0,
        leadTitle: t("fm.principalTitle"),
        // A FIXED-frequency operator (item 278, the DX7's FIXED mode): its
        // frequency field is a note, whatever key strikes the rack.
        allowFixed: true,
        fm: true,
        // Dragging an operator renumbers the algorithm with it (moveOperator is
        // a permutation), so the patch sounds the same wherever it lands —
        // what the drag really chooses is which operator is the principal.
        grip: dragGrip({
          index: i, count: ops.length, title: t("fm.dragTitle"),
          onMove: (from, to, via) => {
            if (via === "key") this._gripFocus = { list: "fm", index: to };
            const r = moveOperator(ops, program, from, to - from);
            commit(r.ops, r.program);
          },
        }),
      });
      // An operator nothing names is dead weight in the record; say so rather
      // than leaving the user to work out why it makes no sound.
      if (named[i] === 0) {
        const badge = document.createElement("span");
        badge.className = "badge-sm fm-unused";
        badge.textContent = t("fm.unused");
        badge.title = t("fm.unusedTitle");
        tr.querySelector(".nameCell").append(badge);
      }
      if (!(dspPrincipal && i === 0)) {
        const chip = fmVibratoChip();
        tr.querySelector(".nameCell").append(chip);
        this._fmVibLive.chips.set(i, { chip, p: dspPrincipal ? i - 1 : i });
      }
      advCell.append(
        // Linked, like a layer's duplicate: a second reading of the same
        // sub-instrument, for the algorithm to wire in at another ratio.
        this.metaIconBtn("duplicate", "", t("fm.dupTitle"), () => {
          const r = duplicateOperator(ops, program, i);
          commit(r.ops, r.program);
        }, !fmCanAddOperator(ops, program)),
        this.metaIconBtn(null, t("meta.unlink"), t("meta.unlinkTitle"), async () => {
          const { planUnlinkMetaLayer } = await import("../../doc/bankmerge.js");
          const plan = planUnlinkMetaLayer(doc, slot, i);
          if (plan.error) { showAlert(plan.error); return; }
          this.store.undo.apply(importBankOp(plan));
          this.refresh();
        }, links < 2),
        this.metaIconBtn("close", "",
          canRemoveOperator(ops, program, i) ? t("fm.removeTitle") : t("fm.removeBlockedTitle"),
          () => { const r = removeOperator(ops, program, i); commit(r.ops, r.program); },
          !canRemoveOperator(ops, program, i)),
        this.metaIconBtn(null, t("meta.edit"), t("fm.editTitle"),
          () => this.openChild(o.instIdx & 0x3ff, slot)));
      tbody.appendChild(tr);
    });
    this.panel.appendChild(box);
    this.restoreGrip("fm", table);

    // ── the algorithm ──
    const algo = this.fmAlgorithm(ops, program, verdict, commit);
    this.panel.appendChild(algo);
    this.restoreGrip("word", algo);
  }

  /**
   * The strip that says what an unverified rack means — the two cases are not
   * the same thing and must not read as if they were. A DRAFT is an edit in
   * progress that the document has not been given (and will not be, until it
   * verifies); anything else is a rack in the document that verifies now as
   * little as it did when it was loaded, and is therefore silent.
   */
  fmWarning(verdict, held) {
    const box = document.createElement("div");
    box.className = "fm-warn";
    box.append(
      Object.assign(document.createElement("strong"),
        { textContent: t(held ? "fm.heldTitle" : "fm.silentTitle") }),
      Object.assign(document.createElement("span"),
        { textContent: `${t(`fm.err.${verdict.error}`)} — ${t(held ? "fm.heldBody" : "fm.silentBody")}` }));
    return box;
  }

  /**
   * The algorithm editor: an expression readout, then the word list.
   *
   * RPN is exactly the notation you would not choose to READ a patch in, so the
   * formula above the list says the same thing the other way round —
   * `0[1[2]] + 3` is "2 modulates 1 modulates 0, and 3 is a carrier beside it".
   * The stack-depth column beside each word is the other half of the same idea:
   * it is what makes an unbalanced program visible before it is saved rather
   * than after it goes silent.
   */
  fmAlgorithm(ops, program, verdict, commit) {
    const doc = this.store.doc;
    const wrap = document.createElement("div");
    wrap.className = "fm-algo";

    const head = document.createElement("div");
    head.className = "fm-algo-head";
    head.append(Object.assign(document.createElement("h4"), { textContent: t("fm.algorithm") }));
    const formula = document.createElement("code");
    formula.className = "fm-formula";
    formula.textContent = verdict.ok ? fmFormula(program, ops.length) : t(`fm.err.${verdict.error}`);
    formula.classList.toggle("bad", !verdict.ok);
    formula.title = verdict.ok ? t("fm.formulaTitle") : t("fm.invalidTitle");
    head.append(formula);
    wrap.append(head);

    // The picture, above the words. It is the same program the formula and the
    // list below describe — one glance instead of one sentence — and it is only
    // drawn when the algorithm verifies, because there is no diagram of a patch
    // that does not resolve.
    const graph = verdict.ok ? fmGraph(program, ops.length) : null;
    if (graph !== null) {
      const frame = document.createElement("div");
      frame.className = "fm-graph-frame";
      frame.title = t("fm.graphTitle");
      frame.append(fmGraphSvg(graph, {
        title: (k) => `${t("fm.operator", { n: k })} · $${(ops[k]?.instIdx & 0x3ff)
          .toString(16).toUpperCase().padStart(3, "0")} ` +
          (unescapeName(doc.instrumentName(ops[k]?.instIdx ?? 0)) || ""),
        outLabel: t("fm.out"),
      }));
      wrap.append(frame);
    }

    const list = document.createElement("div");
    list.className = "fm-words";
    // Red down the side of the list rather than over the controls: every word
    // stays legible and editable — being able to keep working on it is the
    // whole point of holding it here.
    list.classList.toggle("unverified", !verdict.ok);

    const wordRow = (w, i) => {
      const row = document.createElement("div");
      row.className = "fm-word";
      if (!verdict.ok && verdict.at === i) row.classList.add("bad");
      row.append(
        dragGrip({
          index: i, count: program.length, rowSel: ".fm-word",
          title: t("fm.wordDragTitle"),
          onMove: (from, to, via) => {
            if (via === "key") this._gripFocus = { list: "word", index: to };
            commit(ops, moveWord(program, from, to - from));
          },
        }),
        Object.assign(document.createElement("span"),
          { className: "dim fm-word-idx", textContent: String(i) }));

      // What KIND of word this is …
      const cls = document.createElement("select");
      cls.className = "fm-word-class";
      cls.title = t("fm.classTitle");
      for (const [key, label] of [
        [FM_CLASS_OSC, t("fm.classOsc")], [FM_CLASS_MOD, t("fm.classMod")],
        [FM_CLASS_FB, t("fm.classFb")], [FM_CLASS_OP, t("fm.classOp")],
      ]) {
        cls.append(new Option(label, key, false, fmWordClass(w) === key));
      }

      // … and which operator (or which stack operator) it means.
      const arg = document.createElement("select");
      arg.className = "fm-word-arg";
      const isOp = fmWordClass(w) === FM_CLASS_OP;
      arg.title = isOp ? t("fm.opTitle") : t("fm.operandTitle");
      if (isOp) {
        for (const o of FM_OPERATORS) {
          arg.append(new Option(`${o.symbol}  ${t(`fm.op.${o.key}`)}`, String(o.word), false, w === o.word));
        }
      } else {
        for (let k = 0; k < ops.length; k++) {
          arg.append(new Option(t("fm.operator", { n: k }), String(k), false, fmWordIndex(w) === k));
        }
      }
      const rebuild = () => {
        const nextCls = cls.value;
        const value = nextCls === FM_CLASS_OP
          ? (isOp ? Number(arg.value) : FM_OPERATORS[0].word)
          : (isOp ? 0 : Number(arg.value));
        commit(ops, setWord(program, i, fmWord(nextCls, value)));
      };
      cls.addEventListener("change", rebuild);
      arg.addEventListener("change", rebuild);
      row.append(cls, arg);

      // The stack depth this word leaves behind — one number, and the whole
      // reason an RPN patch can be checked by eye.
      const depth = document.createElement("span");
      depth.className = "dim fm-word-depth";
      depth.textContent = `≡ ${verdict.depth[i + 1] ?? verdict.depth[i] ?? 0}`;
      depth.title = t("fm.depthTitle");
      row.append(depth);

      row.append(
        this.metaIconBtn(null, "+", t("fm.wordAddTitle"),
          () => commit(ops, insertWord(program, i, fmWord(FM_CLASS_OSC, 0))),
          !fmCanAddWord(ops, program)),
        this.metaIconBtn("close", "", t("fm.wordRemoveTitle"),
          () => commit(ops, removeWord(program, i))));
      return row;
    };

    program.forEach((w, i) => list.append(wordRow(w, i)));
    if (program.length === 0) {
      const empty = document.createElement("p");
      empty.className = "dim";
      empty.textContent = t("fm.noWords");
      list.append(empty);
    }
    wrap.append(list);

    const add = document.createElement("button");
    setIconLabel(add, "filePlus", t("fm.wordAdd"));
    add.title = t("fm.wordAddTitle");
    add.disabled = !fmCanAddWord(ops, program);
    add.addEventListener("click", () =>
      commit(ops, insertWord(program, program.length - 1, fmWord(FM_CLASS_OSC, 0))));
    wrap.append(add);
    return wrap;
  }

  /**
   * The OPL tab (item 209): IMS Studio's operator editor on a type-8 record.
   * One group per operator, its envelope sketched at the top, then the channel
   * its pair plays on — feedback and connection belong to the channel, not to
   * either operator — and for the noise drums the partner they read. Every
   * field edits the patch's bytes in one undoable step and leaves the panel
   * standing (a held spinner keeps stepping); only the sketches redraw.
   */
  renderOpl(inst) {
    const slot = this.selected;
    const f = oplFields(inst);
    const nOps = oplOperatorCount(f.kind);
    const apply = (pairs, key) => {
      this.applyQuiet(setInstBytesOp(slot, pairs, this.oplGesture(key)));
      this.refreshOplSketches();
      this.refreshListBadge(slot);
    };
    const field = (label, control, title = "") => {
      const row = document.createElement("label");
      row.className = "inst-field";
      if (title) row.title = title;
      const span = document.createElement("span");
      span.textContent = label;
      row.append(span, control);
      return row;
    };
    const num = (value, max, onChange, min = 0, pitch = "") => {
      const input = document.createElement("input");
      input.type = "number";
      input.min = min; input.max = max; input.value = value;
      if (pitch) input.dataset.mtPitch = pitch;
      input.addEventListener("change", () => onChange(clampN(Math.round(+input.value || 0), min, max)));
      return input;
    };
    const check = (value, onChange) => lampButton({
      label: [t("common.off"), t("common.on")], on: !!value, onChange: (on) => onChange(on ? 1 : 0),
    }).button;
    const select = (value, options, onChange) => {
      const sel = document.createElement("select");
      for (const [v, text] of options) sel.appendChild(new Option(text, v, false, v === value));
      sel.addEventListener("change", () => onChange(+sel.value));
      return sel;
    };

    // ── the instrument: what kind of channel, and the chip-wide switches ──
    const kinds = [
      [OPL_KIND_2OP, t("opl.kind2op")], [OPL_KIND_4OP, t("opl.kind4op")],
      [OPL_KIND_BD, t("opl.kindBd")], [OPL_KIND_SD, t("opl.kindSd")], [OPL_KIND_TOM, t("opl.kindTom")],
      [OPL_KIND_TC, t("opl.kindTc")], [OPL_KIND_HH, t("opl.kindHh")],
    ];
    this.group(t("opl.grpChannel"),
      this.selectRow(t("opl.kind"), f.kind, kinds, (v) => {
        this.store.undo.apply(setInstBytesOp(slot, oplKindBytes(inst, v)));
        this.refreshListBadge(slot);
      }),
      this.checkRow(t("opl.deepTremolo"), f.deepTremolo,
        (on) => this.store.undo.apply(setInstBytesOp(slot, oplSwitchBytes(inst, "deepTremolo", on))),
        { title: t("opl.deepTremoloTitle") }),
      this.checkRow(t("opl.deepVibrato"), f.deepVibrato,
        (on) => this.store.undo.apply(setInstBytesOp(slot, oplSwitchBytes(inst, "deepVibrato", on))),
        { title: t("opl.deepVibratoTitle") }),
      this.checkRow(t("opl.nts"), f.nts,
        (on) => this.store.undo.apply(setInstBytesOp(slot, oplSwitchBytes(inst, "nts", on))),
        { title: t("opl.ntsTitle") }),
      this.checkRow(t("opl.lowFnum"), f.lowFnum,
        (on) => this.store.undo.apply(setInstBytesOp(slot, oplSwitchBytes(inst, "lowFnum", on))),
        { title: t("opl.lowFnumTitle") }),
      this.oplToFmRow(slot),
    );

    // ── the algorithm: the operators drawn as the chip's data sheet draws
    // them, in the FM Rack's diagram, beside the two fields that change it —
    // feedback, which only operator 1 has, and the connection, one of two for
    // a pair and one of four for four operators. Both are the channel's, not
    // either operator's, so they sit here rather than under one. ──
    const single = nOps === 1;
    const names = oplOperatorNames(nOps);
    const algorithm = () => {
      const box = document.createElement("div");
      box.className = "inst-group opl-conn";
      const head = document.createElement("div");
      head.className = "inst-group-head";
      head.textContent = t("opl.grpAlgorithm");
      const body = document.createElement("div");
      body.className = "opl-conn-body";
      body.appendChild(oplGraphFrame(f));
      if (!single) {
        const fields = document.createElement("div");
        fields.className = "opl-conn-fields";
        fields.append(
          field(t("opl.fb"),
            num(f.feedback, 7, (v) => apply(oplChannelBytes(inst, 0, "feedback", v), "fb")),
            t("opl.fbTitle")),
          nOps === 4
            ? field(t("opl.cnt"),
              select(f.cntA * 2 + f.cntB, [0, 1, 2, 3].map((c) => [c, t(`opl.cnt4.${c}`)]),
                (v) => apply(oplConnectionBytes(inst, v), "cnt")),
              t("opl.cnt4Title"))
            : field(t("opl.cnt"),
              select(f.cntA, [[0, t("opl.cntFm")], [1, t("opl.cntAdd")]],
                (v) => apply(oplChannelBytes(inst, 0, "cnt", v), "cnt")),
              t("opl.cntTitle")));
        body.appendChild(fields);
      }
      box.append(head, body);
      return box;
    };

    // ── the operators, a grid per pair ──
    const operator = (o) => {
      const box = document.createElement("div");
      box.className = "inst-group opl-op";
      const head = document.createElement("div");
      head.className = "inst-group-head";
      head.textContent = names[o];
      box.append(head, oplEnvelopeSvg(f.ops[o], o));
      for (const fd of OPL_OP_FIELDS) {
        const val = f.ops[o][fd.key];
        const control = fd.max === 1
          ? check(val, (v) => apply(oplOpBytes(inst, o, fd.key, v), `op${o}.${fd.key}`))
          : num(val, fd.max, (v) => apply(oplOpBytes(inst, o, fd.key, v), `op${o}.${fd.key}`));
        box.appendChild(field(t(`opl.f.${fd.key}`), control, t(`opl.f.${fd.key}Title`)));
      }
      return box;
    };
    const partner = () => {
      const box = document.createElement("div");
      box.className = "inst-group opl-chan";
      const head = document.createElement("div");
      head.className = "inst-group-head";
      head.textContent = t("opl.partner");
      box.append(head,
        field(t("opl.partnerMult"),
          num(f.partnerMult, 15, (v) => apply(oplPartnerMultBytes(v), "pmult")),
          t("opl.partnerMultTitle")));
      if (f.kind !== OPL_KIND_SD) {
        // Shown in cents: the field is 4096-TET units from the drum's own
        // pitch, and its extension byte (file format §9.18) adds sixteenths.
        const pdet = document.createElement("input");
        mapSpinner(pdet, centsMap(this.store.pitchPreset, -0x8000, 0x7fff + 15 / 16),
          f.partnerDetune + (inst.opl?.dPartnerDetune || 0));
        pdet.addEventListener("change", () => {
          const { field: w, ext } = splitOffset(pdet.rawValue);
          this.applyQuiet(withPitchExtOp(setInstBytesOp(slot, oplPartnerDetuneBytes(w), this.oplGesture("pdet")),
            slot, { base: baseExtWith(this.store.doc.instruments[slot], 2, ext) }));
          this.refreshOplSketches();
          this.refreshListBadge(slot);
        });
        box.appendChild(field(t("opl.partnerPitch"), pdet, t("opl.partnerPitchTitle")));
      }
      return box;
    };

    const ops = document.createElement("div");
    ops.className = "opl-edit";
    ops.appendChild(algorithm());
    // A grid per pair, so a four-operator patch's second pair starts a row of
    // its own instead of wrapping in beside the first.
    for (let p = 0; p * 2 < nOps; p++) {
      const grid = document.createElement("div");
      grid.className = "inst-grid";
      grid.appendChild(operator(2 * p));
      if (2 * p + 1 < nOps) grid.appendChild(operator(2 * p + 1));
      else if (oplHasPartner(f.kind)) grid.appendChild(partner());
      ops.appendChild(grid);
    }
    if (single) ops.appendChild(Object.assign(document.createElement("p"),
      { className: "dim opl-note", textContent: t("opl.drumNote") }));
    ops.appendChild(Object.assign(document.createElement("p"),
      { className: "dim opl-note", textContent: t("opl.envNote") }));
    this.panel.appendChild(ops);
    this._oplSlot = slot;
  }

  /** One coalescing gesture per field: a run of steps on one spinner — a held
   *  + button, a burst of arrow keys — is one undo step, and a pause of more
   *  than a moment starts the next (IMS Studio's rule, studio/instpanel.js). */
  oplGesture(key) {
    const now = performance.now();
    const k = `${this.selected}:${key}`;
    if (this._oplGestureKey !== k || now - this._oplGestureAt > 700) {
      this._oplGestureId = "opl" + now + Math.random();
    }
    this._oplGestureKey = k;
    this._oplGestureAt = now;
    return this._oplGestureId;
  }

  /** Redraw the envelope sketches and the algorithm diagram after a field
   *  edit, leaving the fields be. */
  refreshOplSketches() {
    const inst = this.store.doc?.instruments[this._oplSlot];
    if (!inst?.isOpl) return;
    const f = oplFields(inst);
    for (const svg of this.panel.querySelectorAll("svg.opl-env[data-op]")) {
      svg.replaceWith(oplEnvelopeSvg(f.ops[+svg.dataset.op], +svg.dataset.op));
    }
    this.panel.querySelector(".opl-graph")?.replaceWith(oplGraphFrame(f));
  }

  /** This view and every editor laid open in it, theirs included. */
  openViews() {
    return [this, ...this._flatViews.flatMap((v) => v.openViews())];
  }

  /** What follows the sound on the open tab. A laid-open layer's editor has a
   *  tab of its own, so each is asked (frame). */
  tabFrame() {
    // Every envelope tab, the Pitch/Filter ones included, repaints when its
    // playheads MOVE — whatever moves them: the song, a note jammed on the
    // keyboard (the song is not playing then, and the graph used to sit
    // still until the tab was drawn again), the last voice falling silent.
    // Nothing sounding, nothing changed, nothing painted.
    if (this.envCanvas?.canvas.isConnected && envLiveKey(this.envLive()) !== this._envLiveKey) {
      this.drawEnvGraph();
    }
    if (this.tab === "zones" && this.zoneCanvas?.canvas.isConnected &&
        this.zoneLive.read(this.store.audio, this.selected).sig !== this._zoneLiveSig) this.drawZones();
    // The PSG tab shows the instrument's live overlay while playing, and puts
    // the record's values back once it stops.
    if (this.tab === "psg") psgTabFrame(this);
    // The Formant tab likewise shows the vowels S $Afgr gave sounding notes,
    // and the General tab the fadeout Z $Exxx gave them (item 345).
    if (this.tab === "formant") formantTabFrame(this);
    if (this.tab === "general") this.fadeoutLiveFrame();
    // …and the FM and Easy tabs the operator vibratos S $Apsd gave them.
    if (this.tab === "fm" || this.tab === "fmeasy") this.fmVibratoLiveFrame();
    // The Lyrics tab marks the syllables being sung (item 280).
    if (this.tab === "lyrics") lyricsTabFrame(this);
  }

  frame() {
    if (!this.visible) return;
    if (this.advanced) this.advEditor.frame();
    else for (const v of this.openViews()) v.tabFrame();
    if (!this.advanced && this.tab === "mixing") this.mixing.frame();
    else this.mixing.syncTap();
    this.updateLiveDots();
  }
}

/** An effect command as the grids spell it, `Z $E040`. */
const fxWord = (op, arg) => `${op}\u00a0$${arg.toString(16).toUpperCase().padStart(4, "0")}`;

/** What an envelope graph's playheads were painted from: node and time per
 *  voice, so a moved, a new or a vanished one repaints. */
function envLiveKey(live) {
  let key = "";
  for (const p of live) key += `${p.idx}:${p.t};`;
  return key;
}

function escape(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function clampN(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/** What the OPL tab calls each of `nOps` operators. */
function oplOperatorNames(nOps) {
  return nOps === 4 ? [1, 2, 3, 4].map((n) => t("opl.opN", { n }))
    : nOps === 1 ? [t("opl.op")] : [t("opl.mod"), t("opl.car")];
}

/**
 * The OPL tab's algorithm diagram (doc/oplgraph.js, painted by the FM Rack's
 * fmGraphSvg): the operators numbered as the data sheet numbers them, named in
 * their tooltips as the groups below name them, and the feedback curl on
 * operator 1 — dashed while Feedback is 0.
 */
function oplGraphFrame(f) {
  const nOps = oplOperatorCount(f.kind);
  const names = oplOperatorNames(nOps);
  const frame = document.createElement("div");
  frame.className = "fm-graph-frame opl-graph";
  frame.title = t("opl.graphTitle");
  // Every connection is drawn on the canvas of the largest, so stepping
  // through them moves nothing else on the tab: not the fields beside it, not
  // the operators below.
  frame.append(fmGraphSvg(oplGraph(nOps, f.cntA, f.cntB, f.feedback), {
    label: (k) => String(k + 1),
    title: (k) => names[k],
    loopTitle: (k, n) => t("opl.fbLoop", { n }),
    outLabel: t("fm.out"),
    canvas: oplGraphCanvas(nOps),
  }));
  return frame;
}

/** What the list row and the detail header say this instrument IS. An FM rack
 *  carries its operator count, because that is the number that tells you what
 *  you are looking at ("FM·4" is a patch; "FM·1" is a sample with extra steps). */
/** New…'s soundfonts: the bundled GeneralUser GS first (when deployed), then
 *  Microtone Touch's instruments, then the File view's library, each with its
 *  note. Null when there is only one to choose — New… then goes as it always
 *  did. */
async function newInstrumentSoundfonts() {
  const [lib, bundled, touch] = await Promise.all([librarySoundfonts(), getBundledSoundfont(), getTouchSoundfont()]);
  const choices = [];
  if (bundled) choices.push({ id: "", label: t("sf.builtIn"), load: async () => bundled });
  if (touch) choices.push({ id: TOUCH_CHOICE, label: t("sf.touchBuiltIn"), note: t("sf.touchNote"), load: async () => touch });
  for (const sf of lib) {
    choices.push({ id: sf.file, label: sf.title, note: sf.note, load: () => loadSoundfont(sf.file) });
  }
  return choices.length > 1 ? choices : null;
}

/** Microtone Touch's id among New…'s choices: no library file can have it
 *  (they all end in .tsar or .sf2.gz). */
const TOUCH_CHOICE = ":touch";

const SF_CHOICE_KEY = "microtone-new-inst-soundfont";

/** The soundfont New… was last used with, while it is still there. */
function lastSoundfontChoice(choices) {
  let id = null;
  try { id = localStorage.getItem(SF_CHOICE_KEY); } catch { /* a convenience only */ }
  return choices.some((c) => c.id === id) ? id : choices[0].id;
}

function rememberSoundfontChoice(id) {
  try { localStorage.setItem(SF_CHOICE_KEY, id); } catch { /* a convenience only */ }
}

/** Which tab an instrument opens on: its rack, its layer table, or General. */
/** Are a layered instrument's layers laid open below its table (Settings →
 *  User interface, item 412)? An FM rack's operators are not layers. */
function flatLayers(inst) {
  return !!inst?.isMeta && !inst.isFm && pref("interface.flat_layers");
}

function metaTabKey(inst) {
  return inst?.isFm ? (metaFlags(inst).easy ? "fmeasy" : "fm") : inst?.isMeta ? "meta" : inst?.isOpl ? "opl"
    : inst?.isPsg ? "psg" : inst?.isLyric ? "lyrics" : inst?.isFormant ? "formant" : "general";
}

function instKindBadge(inst) {
  if (inst.isFm) return `FM·${inst.metaLayers.length}`;
  if (inst.isOpl) return oplBadge(inst);
  if (inst.isPsg) return psgBadge(inst);
  if (inst.isLyric) return `LYR·${inst.lyric.length}`;
  if (inst.isFormant) return formantBadge(inst);
  if (inst.isMeta) return "META";
  const patches = inst.extraPatches;
  if (!patches) return "";
  // The base stereo patch (item 90/180) isn't a real zone, so an instrument
  // whose only patch is that one reads as plain stereo ("ST"), not "IXMP·1".
  const shadowIdx = baseStereoPatchIndex(inst);
  const visible = patches.length - (shadowIdx >= 0 ? 1 : 0);
  if (visible > 0) return `IXMP·${visible}`;
  return shadowIdx >= 0 ? t("smp.stereoTag") : "";
}

const annHex4 = (v) => "$" + (v & 0xffff).toString(16).toUpperCase().padStart(4, "0");
const annHex6 = (v) => "$" + (v & 0xffffff).toString(16).toUpperCase().padStart(6, "0");
