// The Settings tab (items 336, 412): the person's own choices, kept per
// computer and never in a song (prefs.js: the browser's storage on the
// website, ~/Microtone/config.toml on the desktop), and the desktop's native
// audio host. The website and the desktop show the same categories; where a
// thing is the browser's to choose, the category says so and shows what the
// browser chose.
//
// Laid out as the Samples and Instruments views are: categories down the left
// (the side list), the chosen one's controls on the right. A change applies at
// once — the host closes the device and opens it again while the engine keeps
// playing — so there is nothing to commit and no Apply button. A setting the
// device refuses puts the previous one back, and the tab says why.
//
//   User interface  the language; the UI scale; the theme, the fancy ones
//                   behind a fourth button; narrow arguments in the grids, with a preview;
//                   what a project opens with (second effect, wavescopes, the
//                   Cues view's picture or text); the Sample Lab in the Samples
//                   view; a layered instrument's layers laid open (item 412)
//   Shortcuts    the keys: a preset, and every command's own (shortcutpanel.js)
//   Audio        the audio system (API), the device, WASAPI's mode, the sample
//                rate, the buffer (ASIO: the driver's own size, and its
//                settings window; JACK: the server's rate and size, shown);
//                in a browser, what the browser opened
//   Performance  the polyphony limit (item 355); the audio thread's load,
//                the engine's, dropouts, and (desktop) the real-time
//                scheduling the thread was granted
//   MIDI         the keyboards and the control surface (item 379): the same
//                panel as the top bar's MIDI badge opens (midipanel.js)
//   Soundfonts   minify every soundfont added to the library (item 412)
//
// A category is an entry in CATEGORIES with a builder.

import { t, currentLang, pickerLangs, changeLang, DEBUG_LANG } from "../i18n.js";
import { profileVerdict } from "../profileoverlay.js";
import { nativeApiName } from "../../../core/audio/native-engine.js";
import { POLYPHONY_CHOICES } from "../../../core/engine/constants.js";
import { polyphonySetting, choosePolyphony, polyphonyChoosable } from "../polyphony.js";
import { buildMidiPanel } from "../midipanel.js";
import { buildShortcutPanel } from "../shortcutpanel.js";
import { shortcutStore } from "../shortcutstore.js";
import { pref, setPref, onPrefChange, prefsWhere } from "../prefs.js";
import { lampButton } from "../components/lampbutton.js";
import { cellGeom } from "../edit.js";
import { paintNoteCell, paintVolPanCell, paintFxCell, paintArgs } from "../cellpaint.js";
import { presetForNotation } from "../../../core/tuning/pitchtables.js";
import { themeColors, onThemeChange, applyTheme } from "../theme.js";
import { FANCY_THEMES } from "../themenames.js";
import { canvasFont } from "../fonts.js";
import { uiDpr, uiZoom, zoomChoices, zoomLabel } from "../zoom.js";

const CATEGORY_KEY = "microtone-settings-category";
const BUFFERS = [64, 128, 256, 512, 1024, 2048];
// Rates a device lists that are worth offering (RtAudio probes a long list).
const RATES = [44100, 48000, 88200, 96000, 176400, 192000];

const CATEGORIES = [
  { key: "interface", label: "settings.cat.interface" },
  { key: "shortcuts", label: "settings.cat.shortcuts" },
  { key: "audio", label: "settings.cat.audio" },
  { key: "performance", label: "settings.cat.performance" },
  { key: "midi", label: "settings.cat.midi" },
  { key: "soundfonts", label: "settings.cat.soundfonts" },
];

// WASAPI's three ways to play (desktop-qt/src/wasapi.h), in the host's words.
const MODES = ["shared", "lowLatency", "exclusive"];

/** The buffer sizes worth offering where a mode or a driver has limits: the
 *  usual ones inside them, the shortest it allows and the longest. With
 *  `driver` (an ASIO driver, which keeps a size of its own) 0 comes first:
 *  "the driver's", whatever its settings window says. */
export function bufferChoices(limits, driver = false) {
  if (driver) return [0, ...bufferChoices(limits)];
  if (!limits) return BUFFERS;
  const min = limits.min || 0, max = limits.max || Infinity, step = limits.step || 1;
  const fits = (n) => n >= min && n <= max && n % step === 0;
  const out = BUFFERS.filter(fits);
  if (min > 0 && !out.includes(min)) out.unshift(min);
  if (Number.isFinite(max) && !out.includes(max)) out.push(max);
  return out;
}

const pct = (f) => `${Math.round(f * 100)}%`;
const ms = (v, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : "–");

/** Text only when it changed (the frame loop visits an open view 60 times a
 *  second: an unconditional write restyles the page). */
function setText(el, s) {
  if (el.textContent !== s) el.textContent = s;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class SettingsView {
  constructor(store, host) {
    this.store = store;
    this.host = host;
    this.visible = false;
    let saved = null;
    try { saved = localStorage.getItem(CATEGORY_KEY); } catch { /* private window */ }
    this.category = CATEGORIES.some((c) => c.key === saved) ? saved : "interface";
    this._devicesDrawn = null;  // the link's device list the tab last drew
    this.busy = false;       // a HOST_CONFIGURE in flight
    this.error = "";         // why the last setting would not open
    this._link = null;       // the link the tab last drew for
    this._status = null;     // …and the host's status it drew
    this._profilingOurs = false;
    this._perf = null;       // the Performance category's readouts
    this._dropouts = 0;      // xruns since this page opened (or Count again)
    this._lastReport = null;
    this._panel = null;      // the MIDI or the Shortcuts category's panel, while it is shown

    this._preview = null;    // the narrow arguments' preview canvas, while shown
    this._scale = null;      // the UI scale's dropdown, while shown

    this.root = el("div", "split-view settings-view");
    this.list = el("div", "side-list settings-list");
    this.detail = el("div", "side-detail settings-detail");
    this.root.append(this.list, this.detail);
    host.appendChild(this.root);
    // A setting changed here or in another pane's copy: show it as it is now.
    // (Not for the scale: the control that chose it is still being pressed,
    // and resize() below follows.)
    onPrefChange((id) => {
      if (id === "interface.scale") return;
      if (this.visible && (this.category === "interface" || this.category === "soundfonts")) this.refresh();
    });
    // The preview is a canvas, painted from the theme's colours: a new theme
    // repaints it the moment it lands.
    onThemeChange(() => { if (this.visible) this._drawPreview(); });
  }

  /** The UI scale changed: the control shows it, and the preview's canvas is
   *  painted again at the new resolution. */
  resize() {
    if (!this.visible) return;
    if (this._scale) this._scale.value = String(uiZoom());
    this._drawPreview();
  }

  /** The native host's link, once audio has started (the first click). */
  get link() { return this.store.audio?.usingNative ? this.store.audio.native : null; }

  // ── the shell's view protocol ──

  show() {
    this.visible = true;
    this.host.hidden = false;
    // A fresh device list each time the tab is opened: something may have
    // been plugged in since (the host also pushes one when the system says
    // so, as macOS, Windows, PulseAudio, ALSA and an open JACK do). It lands
    // in link.devices, and frame() draws it.
    this.link?.requestDevices();
    this.refresh();
  }

  hide() {
    this.visible = false;
    this._setProfiling(false);
    this._dropPanel();
  }

  _dropPanel() {
    this._panel?.dispose();
    this._panel = null;
  }

  refresh() {
    if (!this.visible) return;
    this._renderList();
    this._renderCategory();
  }

  frame() {
    if (!this.visible) return;
    // Audio starts at the first click or key press, possibly after the tab
    // was drawn: draw it again once the host is there.
    if (this.link !== this._link) this.refresh();
    // The output changed under the tab (another window's Settings, the
    // real-time grant arriving after a reopen), or the devices did: draw it
    // as it is now.
    else if (this._link !== null && !this.busy && (this._link.hello !== this._status ||
             (this.category === "audio" && this._link.devices !== this._devicesDrawn))) this.refresh();
    if (this.category === "performance") this._updatePerformance();
  }

  // ── the side list ──

  _renderList() {
    this.list.replaceChildren();
    for (const c of CATEGORIES) {
      const row = el("div", "side-row" + (c.key === this.category ? " sel" : ""));
      row.append(el("span", "name", t(c.label)));
      row.addEventListener("click", () => this._choose(c.key));
      this.list.append(row);
    }
  }

  _choose(key) {
    if (key === this.category) return;
    this.category = key;
    try { localStorage.setItem(CATEGORY_KEY, key); } catch { /* private window */ }
    this.refresh();
  }

  _renderCategory() {
    this._link = this.link;
    this._status = this._link?.hello ?? null;
    this._perf = null;
    this._dropPanel();
    this._preview = null;
    this._scale = null;
    this.detail.replaceChildren();
    this._setProfiling(this.category === "performance" && !!this.store.audio);
    // The person's own choices: no audio needed.
    if (this.category === "interface") { this._renderInterface(); return; }
    if (this.category === "soundfonts") { this._renderSoundfonts(); return; }
    if (this.category === "shortcuts") {
      this._panel = buildShortcutPanel(shortcutStore, { row: (label, control) => this._row(label, control) });
      this.detail.append(this._panel.root);
      return;
    }
    // MIDI is the page's (the shell only opens the ports), so it needs no
    // audio at all.
    if (this.category === "midi") {
      this._renderMidi();
      return;
    }
    // The polyphony limit is the page's (it governs exports as well), so it
    // is there whether or not the native host is.
    if (this.category === "performance") this._renderPolyphony();
    if (!this.store.audio) {
      this.detail.append(el("p", "set-note", t("profiler.waiting")));
      return;
    }
    if (this.category === "audio") {
      if (this._link !== null) this._renderAudio();
      else this._renderBrowserAudio();
    } else {
      this._renderPerformance();
    }
  }

  // ── the person's settings (item 412) ──

  /** A yes/no setting: a lamp pushbutton saying On or Off (design system:
   *  an on/off on a panel is never a checkbox). */
  _switchRow(label, id, note = null) {
    const lamp = lampButton({
      label: [t("settings.off"), t("settings.on")], on: pref(id),
      onChange: (on) => setPref(id, on),
    });
    lamp.button.dataset.pref = id;
    const out = [this._row(label, lamp.button)];
    if (note) out.push(el("p", "set-note set-indent", note));
    return out;
  }

  /** One of a few choices: a segmented row. `now` is the one in force and
   *  `pick(value)` what a press does, where the setting alone does not say. */
  _choiceRow(label, id, choices, { now = pref(id), pick = (value) => setPref(id, value) } = {}) {
    const seg = el("div", "mst-seg");
    seg.dataset.pref = id;
    for (const [value, text] of choices) {
      const b = el("button", value === now ? "active" : "", text);
      b.type = "button";
      b.dataset.value = String(value);
      b.addEventListener("click", () => pick(value));
      seg.append(b);
    }
    return this._row(label, seg);
  }

  /** Where the settings are kept, at the foot of the person's categories. */
  _whereNote() {
    const w = prefsWhere();
    return el("p", "set-note set-where", w.kind === "file"
      ? t("settings.whereFile", { path: w.path }) : t("settings.whereBrowser"));
  }

  /** The language: the one on screen is marked, which is not the setting's
   *  while ?lang=debug is on (i18n.js). */
  _languageRow() {
    return this._choiceRow(t("settings.language"), "interface.language", Object.entries(pickerLangs()), {
      now: currentLang(),
      pick(code) {
        // the setting's change swaps the language (app.js); where there is no
        // change to hear of, it is swapped here
        if (code === DEBUG_LANG || code === pref("interface.language")) changeLang(code);
        else setPref("interface.language", code);
      },
    });
  }

  _scaleRow() {
    const sel = el("select");
    sel.dataset.pref = "interface.scale";
    for (const z of zoomChoices()) {
      const o = el("option", "", zoomLabel(z));
      o.value = String(z);
      sel.append(o);
    }
    sel.value = String(uiZoom());
    sel.addEventListener("change", () => setPref("interface.scale", Number(sel.value)));
    this._scale = sel;
    return this._row(t("settings.scale"), sel);
  }

  _renderInterface() {
    const look = el("div", "set-section");
    look.append(el("h3", "set-head", t("settings.look")));
    look.append(this._languageRow(), this._scaleRow(), el("p", "set-note set-indent", t("settings.scaleNote")));
    // The theme is applied, and the applying saves it: a press on the saved one
    // too, which is the way out of a hidden one (themenames.js).
    const pick = (name) => applyTheme(name);
    // The fourth button stands for the fancy themes: the one in force, or the
    // first. While one is, a row under it says which.
    const theme = pref("interface.theme"), fancy = FANCY_THEMES.includes(theme);
    look.append(this._choiceRow(t("settings.theme"), "interface.theme",
      [["dark", t("settings.theme.dark")], ["dim", t("settings.theme.dim")], ["light", t("settings.theme.light")],
        [fancy ? theme : FANCY_THEMES[0], t("settings.theme.fancy")]], { pick }));
    if (fancy) {
      look.append(this._choiceRow(t("settings.fancyTheme"), "interface.theme",
        FANCY_THEMES.map((name) => [name, t(`settings.theme.${name}`)]), { pick }));
    }
    look.append(el("p", "set-note set-indent", t("settings.themeNote")));

    const grid = el("div", "set-section");
    grid.append(el("h3", "set-head", t("settings.grids")));
    grid.append(...this._switchRow(t("settings.narrowArgs"), "interface.narrow_arguments", t("settings.narrowArgsNote")));
    grid.append(...this._switchRow(t("settings.secondEffect"), "interface.second_effect", t("settings.secondEffectNote")));
    // The preview: a few rows of a cell as the grids will draw it, with the
    // second effect when a project opens with it.
    const canvas = el("canvas", "set-preview");
    const wrap = el("div", "set-preview-wrap");
    const width = el("p", "set-note");
    wrap.append(canvas, width);
    grid.append(this._row(t("settings.preview"), wrap));
    this._preview = { canvas, width };
    grid.append(...this._switchRow(t("settings.wavescopes"), "interface.wavescopes", t("settings.wavescopesNote")));
    grid.append(this._choiceRow(t("settings.cueSheet"), "interface.cue_sheet",
      [["visual", t("settings.cueSheet.visual")], ["hex", t("settings.cueSheet.hex")]]));
    grid.append(el("p", "set-note set-indent", t("settings.cueSheetNote")));

    const edit = el("div", "set-section");
    edit.append(el("h3", "set-head", t("settings.editors")));
    edit.append(...this._switchRow(t("settings.sampleLab"), "interface.sample_lab", t("settings.sampleLabNote")));
    edit.append(el("p", "set-note set-indent set-warn", t("settings.sampleLabWarn")));
    edit.append(...this._switchRow(t("settings.flatLayers"), "interface.flat_layers", t("settings.flatLayersNote")));

    this.detail.append(look, grid, edit, this._whereNote());
    this._drawPreview();
  }

  /** Paint the preview: three rows of one lane's cell (a note with an
   *  instrument, a volume and a panning, two effects; a slide; an empty row)
   *  in the grids' own painters, at the width the settings give. */
  _drawPreview() {
    const p = this._preview;
    if (!p) return;
    const fx2 = pref("interface.second_effect");
    const g = cellGeom(true, fx2, 0, pref("interface.narrow_arguments"));
    const whole = cellGeom(true, fx2, 0, false);
    const CHAR_W = 8.5, ROW_H = 17, PAD = 6, FONT_PX = 14;
    const cssW = Math.ceil(whole.chars * CHAR_W) + 2 * PAD, cssH = 3 * ROW_H + 2 * PAD;
    const dpr = uiDpr();
    p.canvas.width = Math.round(cssW * dpr);
    p.canvas.height = Math.round(cssH * dpr);
    p.canvas.style.width = `${cssW}px`;
    p.canvas.style.height = `${cssH}px`;
    const ctx = p.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const C = themeColors();
    ctx.fillStyle = C.cvBg;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.font = canvasFont(FONT_PX);
    ctx.textBaseline = "middle";
    const preset = this.store.pitchPreset ?? presetForNotation(120);
    const fxPal = { op: C.fxOp, a1: C.fxA1, a2: C.fxA2, a3: C.fxA3, dim: C.dim, ext: C.fxExt };
    // [note word, instrument, [volume, selector], [azimuth, selector], fx, fx2]
    const rows = [
      [0x5000, 1, [0xe0, 0], [0xc0, 0], [0x11, 0x2277], [0x0d, 0x4000]],   // H $2277, D $4000
      [0, 0, [0x08, 1], [0, 3], [0x0d, 0x0400], [0, 0]],                 // a slide, D $0400
      [0, 0, [0, 3], [0, 3], [0, 0], [0, 0]],
    ];
    rows.forEach(([note, inst, vol, pan, fx, fx2Cell], i) => {
      const x0 = PAD, y = PAD + i * ROW_H;
      paintNoteCell(ctx, note, preset, x0, y, CHAR_W, ROW_H,
        { note: C.fg, sentinel: C.fg2, dim: C.dim, offGrid: C.accent }, false, true);
      ctx.fillStyle = inst ? C.accent2 : C.dim;
      if (!inst) ctx.globalAlpha = 0.4;
      paintArgs(ctx, inst ? "01" : "··", x0 + g.inst * CHAR_W, y + ROW_H / 2, CHAR_W, g.arg);
      ctx.globalAlpha = 1;
      paintVolPanCell(ctx, vol[0], vol[1], false, x0 + g.vol * CHAR_W, y, CHAR_W, ROW_H,
        { ink: C.meter, dim: C.dim, wide: true, arg: g.arg });
      paintVolPanCell(ctx, pan[0], pan[1], true, x0 + g.pan * CHAR_W, y, CHAR_W, ROW_H,
        { ink: C.colPan, dim: C.dim, wide: true, panChars: g.panChars, arg: g.arg });
      paintFxCell(ctx, fx[0], fx[1], x0 + g.fx * CHAR_W, y, CHAR_W, ROW_H, fxPal, false, fx2Cell[0], false, g.arg);
      if (fx2) paintFxCell(ctx, fx2Cell[0], fx2Cell[1], x0 + g.fx2At * CHAR_W, y, CHAR_W, ROW_H, fxPal, false, fx[0], false, g.arg);
    });
    const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString();
    setText(p.width, g.arg === 1
      ? t("settings.previewWhole", { chars: fmt(g.chars) })
      : t("settings.previewNarrow", { chars: fmt(g.chars), whole: fmt(whole.chars) }));
  }

  _renderSoundfonts() {
    const section = el("div", "set-section");
    section.append(el("h3", "set-head", t("settings.library")));
    section.append(...this._switchRow(t("settings.minifyOnImport"), "soundfonts.minify_on_import"));
    const warn = el("p", "set-note set-indent set-warn", t("settings.minifyOnImportWarn"));
    section.append(warn);
    this.detail.append(section, this._whereNote());
  }

  // ── Audio in a browser ──

  /** What the browser opened: its rate, its latency, and which way the
   *  engine reaches it. The device is the system's default, the browser's to
   *  choose. */
  _renderBrowserAudio() {
    const audio = this.store.audio;
    const ctx = audio.context;
    const section = el("div", "set-section");
    section.append(el("h3", "set-head", t("settings.output")));
    section.append(el("p", "set-note", t(globalThis.__MICROTONE_NATIVE__ ? "settings.noNative" : "settings.browserOwns")));
    const value = (s) => el("span", "set-value", s);
    section.append(this._row(t("settings.rate"), value(ctx ? `${ctx.sampleRate} Hz` : "–")));
    const lat = [ctx?.baseLatency, ctx?.outputLatency].map((s) => (Number.isFinite(s) && s > 0 ? s * 1000 : NaN));
    section.append(this._row(t("settings.latency"), value(Number.isFinite(lat[1])
      ? t("settings.latencyValue", { base: ms(lat[0], 1), out: ms(lat[1], 1) })
      : Number.isFinite(lat[0]) ? t("settings.latencyBase", { base: ms(lat[0], 1) }) : "–")));
    const path = audio.usingSab ? "ring" : audio.usingPort ? "port" : "worklet";
    section.append(this._row(t("settings.enginePath"), value(t(`settings.enginePath.${path}`))));
    section.append(el("p", "set-note set-indent", t(`settings.enginePathNote.${path}`)));
    this.detail.append(section);
  }

  // ── Audio ──

  _renderAudio() {
    const link = this._link;
    const now = link.hello;
    const section = el("div", "set-section");
    section.append(el("h3", "set-head", t("settings.output")));

    const devices = link.devices;
    this._devicesDrawn = devices;
    if (devices === null) {
      // The device list is the host's to probe: asked for, and drawn by
      // frame() once it is in link.devices.
      this.detail.append(section);
      section.append(el("p", "set-note", t("settings.applying")));
      link.requestDevices();
      return;
    }
    const apis = devices.apis.filter((a) => a.devices.length > 0);
    const api = apis.find((a) => a.id === now.apiId) ?? apis[0];

    // The audio system: a few named options, flipped while listening.
    const apiSeg = el("div", "mst-seg");
    for (const a of apis) {
      const b = el("button", a.id === now.apiId ? "active" : "", nativeApiName(a.id, a.name));
      b.type = "button";
      b.disabled = this.busy;
      b.addEventListener("click", () => {
        if (a.id !== now.apiId) {
          // An ASIO driver plays at its own size until told otherwise; JACK
          // at its server's, always.
          const bufferFrames = a.driverBuffer || a.serverBuffer ? 0 : now.bufferFrames;
          this._apply({ api: a.id, device: "", rate: 0, bufferFrames, mode: a.modes ? "lowLatency" : "" });
        }
      });
      apiSeg.append(b);
    }
    section.append(this._row(t("settings.api"), apiSeg));

    // The device: a long list, so a dropdown.
    // What the host has open, as a setting: anything below changes one part.
    const asked = {
      api: now.apiId, device: now.deviceChoice ?? "", mode: now.mode ?? "",
      rate: now.rateChoice ?? 0, bufferFrames: now.bufferChoice ?? now.bufferFrames,
    };
    const devSel = el("select", "set-select");
    const def = api?.devices.find((d) => d.isDefault);
    // ASIO has no system default: the host takes the preferred driver, the
    // first of the best tier (desktop-qt/src/asiotiers.h). The key keeps its
    // old name (the translations' record follows keys).
    const defLabel = api?.driverBuffer ? "settings.deviceFirstIs" : "settings.deviceDefaultIs";
    devSel.append(new Option(def ? t(defLabel, { name: def.name }) : t("settings.deviceDefault"), ""));
    for (const d of api?.devices ?? []) devSel.append(new Option(d.name, d.id ?? d.name));
    devSel.value = asked.device;
    devSel.disabled = this.busy;
    devSel.addEventListener("change", () => this._apply({ ...asked, device: devSel.value, rate: 0 }));
    section.append(this._row(t("settings.device"), devSel));
    // ASIO: drivers still being tried in a process of their own (they join
    // the list when they pass), and those left out — known to crash, or that
    // crashed or hung when tried (desktop-qt/src/asiocheck.h).
    if (api?.checking) section.append(el("p", "set-note set-indent", t("settings.asioChecking")));
    if (api?.refused?.length) {
      section.append(el("p", "set-note set-indent", t("settings.asioRefused", {
        names: api.refused.map((r) => `${r.name} (${t(`settings.asioWhy.${r.why}`)})`).join(", "),
      })));
    }

    const device = api?.devices.find((d) => (d.id ?? d.name) === asked.device) ?? def ?? null;
    // WASAPI's mode: three named ways, flipped while listening; one the
    // device does not offer cannot be pressed.
    const modeLimits = api?.modes ? device?.modes?.[asked.mode] ?? null : null;
    if (api?.modes) {
      const modeSeg = el("div", "mst-seg");
      for (const m of MODES) {
        const offered = !!device?.modes?.[m];
        const b = el("button", m === asked.mode ? "active" : "", t(`settings.mode.${m}`));
        b.type = "button";
        b.disabled = this.busy || !offered;
        if (!offered) b.title = t("settings.modeUnavailable");
        b.addEventListener("click", () => {
          if (m !== asked.mode) this._apply({ ...asked, mode: m, rate: m === "exclusive" ? asked.rate : 0 });
        });
        modeSeg.append(b);
      }
      section.append(this._row(t("settings.mode"), modeSeg));
      if (asked.mode) section.append(el("p", "set-note set-indent", t(`settings.modeNote.${asked.mode}`)));
    }

    // The sample rate: the device's, as it lists them — except through a
    // mixer, which runs at its own, and through JACK, whose server sets it.
    const isOpen = api?.id === now.apiId;  // the device shown is the open one
    if (api?.modes && asked.mode !== "exclusive") {
      section.append(this._row(t("settings.rate"), el("span", "set-value", t("settings.mixerRate", { rate: now.rate }))));
    } else if (api?.serverRate) {
      const rate = isOpen ? now.rate : device?.rates?.[0] ?? 0;
      section.append(this._row(t("settings.rate"), el("span", "set-value", t("settings.rateServer", { rate }))));
    } else {
      const rates = (modeLimits?.rates ?? device?.rates ?? []).filter((r) => RATES.includes(r));
      const rateSel = el("select", "set-select");
      // Core Audio: 0 keeps the rate the system has the device at (the open
      // device's is what plays now), and any other changes the device itself.
      const ownRate = api?.keepsDeviceRate ? (api.id === now.apiId ? now.rate : device?.currentRate) : 0;
      rateSel.append(new Option(ownRate ? t("settings.rateDevice", { rate: ownRate }) : t("settings.rateAuto"), "0"));
      for (const r of rates) rateSel.append(new Option(`${r} Hz`, String(r)));
      rateSel.value = String(rates.includes(asked.rate) ? asked.rate : 0);
      rateSel.disabled = this.busy;
      rateSel.addEventListener("change", () => this._apply({ ...asked, rate: Number(rateSel.value) }));
      section.append(this._row(t("settings.rate"), rateSel));
      if (api?.keepsDeviceRate) section.append(el("p", "set-note set-indent", t("settings.rateNoteDevice")));
    }

    // The buffer: the usual sizes, or those the mode (WASAPI) or the open
    // driver (ASIO) allows on this device; the latency each costs is read
    // below. An ASIO driver's own size comes first, and its window beside.
    // JACK's is its server's, shown.
    if (api?.serverBuffer) {
      section.append(this._row(t("settings.buffer"), el("span", "set-value", isOpen
        ? t("settings.bufferServer", { frames: now.bufferFrames }) : t("settings.bufferServerClosed"))));
      section.append(el("p", "set-note set-indent", t("settings.serverNote")));
      this._renderNow(section, now);
      this.detail.append(section);
      return;
    }
    const limits = modeLimits ?? (api?.driverBuffer && isOpen ? now.bufferLimits ?? null : null);
    const bufSeg = el("div", "mst-seg");
    for (const n of bufferChoices(limits, !!api?.driverBuffer)) {
      const b = el("button", n === asked.bufferFrames ? "active" : "", n === 0 ? t("settings.bufferDriver") : String(n));
      b.type = "button";
      b.disabled = this.busy;
      if (n === 0) b.title = t("settings.bufferDriverTitle");
      b.addEventListener("click", () => {
        if (n !== asked.bufferFrames) this._apply({ ...asked, bufferFrames: n });
      });
      bufSeg.append(b);
    }
    const bufCell = el("div", "set-inline");
    bufCell.append(bufSeg, el("span", "set-unit", t("settings.frames")));
    if (api?.driverPanel && isOpen && now.driverPanel) {
      const panel = el("button", "", t("settings.driverPanel"));
      panel.type = "button";
      panel.disabled = this.busy;
      panel.addEventListener("click", () => link.openDriverPanel());
      bufCell.append(panel);
    }
    section.append(this._row(t("settings.buffer"), bufCell));
    if (api?.driverPanel) section.append(el("p", "set-note set-indent", t("settings.driverNote")));
    this._renderNow(section, now);
    this.detail.append(section);
  }

  /** What is open now, in words; and why a setting is not what was asked. */
  _renderNow(section, now) {
    if (this.busy) {
      section.append(el("p", "set-note", t("settings.applying")));
    } else {
      // "WASAPI, exclusive, 24-bit PCM in 32", "ASIO, 32-bit PCM": the mode
      // and the device's own sample format (where nothing mixes before it)
      // are part of what is open.
      const how = [nativeApiName(now.apiId, now.api)];
      if (now.mode) how.push(t(`settings.mode.${now.mode}`).toLocaleLowerCase());
      if (now.format && (now.mode === "exclusive" || !now.mode)) how.push(now.format);
      section.append(el("p", "set-note", t("settings.now", {
        device: now.device, api: how.join(", "), rate: now.rate,
        ms: ms(now.bufferMs, 1), latency: ms(now.latencyMs, 1),
      })));
      section.append(el("p", "set-note", now.rate === now.engineRate
        ? t("settings.unconverted", { rate: now.rate })
        : t("settings.converted", { engine: now.engineRate, rate: now.rate })));
      // A driver that opens at a size of its own (in the shared mode the
      // mixer's period is the rule, and its note says so).
      if (now.bufferChoice && now.bufferChoice !== now.bufferFrames && now.mode !== "shared") {
        section.append(el("p", "set-note", t("settings.bufferGot", { asked: now.bufferChoice, got: now.bufferFrames })));
      }
    }
    // The last run died opening a setting, so this one started on the defaults.
    if (now.recovered) section.append(el("p", "set-note err", t("settings.recovered", { setting: now.recovered })));
    if (this.error) section.append(el("p", "set-note err", t("settings.failed", { error: this.error })));
  }

  _row(label, control) {
    const row = el("div", "set-row");
    row.append(el("span", "set-label", label), control);
    return row;
  }

  async _apply(config) {
    const link = this._link;
    if (!link || this.busy) return;
    this.busy = true;
    this.error = "";
    this.refresh();
    const status = await link.configure(config);
    this.busy = false;
    this.error = status?.error ?? "";
    this.refresh();
  }

  // ── MIDI ──

  _renderMidi() {
    const link = this.store.midiLink;
    if (!link?.available) {
      this.detail.append(el("p", "set-note", t("midiSetup.unavailable")));
      return;
    }
    const panel = buildMidiPanel(link);
    this._panel = panel;
    this.detail.append(panel.root);
    // The desktop asks nobody: the ports are opened here if nothing has yet.
    if (!link.ports) {
      link.ensure().then(() => panel.refresh(), (err) => {
        this.detail.append(el("p", "set-note err", t("surface.refused", { err: err?.message ?? String(err) })));
      });
    }
  }

  // ── Performance ──

  _renderPerformance() {
    const section = el("div", "set-section");
    section.append(el("h3", "set-head", t("settings.cat.performance")));
    section.append(el("p", "set-note", t(this._link !== null ? "settings.perfNote" : "settings.perfNoteBrowser")));
    const value = () => el("span", "set-value");
    const p = {
      verdict: el("p", "set-verdict"),
      detail: el("p", "set-note"),
      callback: value(),
      engine: value(),
      dropouts: value(),
      realtime: value(),
    };
    section.append(p.verdict, p.detail);
    section.append(this._row(t("settings.callback"), p.callback));
    section.append(this._row(t("settings.engine"), p.engine));
    section.append(this._row(t("profiler.dropouts"), p.dropouts));
    // the thread's scheduling is the shell's to ask for; a browser's is its own
    if (this._link !== null) section.append(this._row(t("settings.realtime"), p.realtime));
    const again = el("button", "", t("settings.resetCounts"));
    again.type = "button";
    again.addEventListener("click", () => { this._dropouts = 0; this._updatePerformance(true); });
    section.append(again);
    this.detail.append(section);
    this._perf = p;
    this._lastReport = null;
    this._updatePerformance(true);
  }

  /** The polyphony limit (item 355): how many voices may sound beyond the
   *  lanes' own. Applied at once, to playback and to every export. */
  _renderPolyphony() {
    const section = el("div", "set-section");
    section.append(el("h3", "set-head", t("settings.polyphony")));
    const now = polyphonySetting();
    // The website plays the engine's default: a browser's audio thread has
    // the budget it has (item 355).
    if (!polyphonyChoosable()) {
      const cell = el("div", "set-inline");
      cell.append(el("span", "set-value", String(now)), el("span", "set-unit", t("settings.voicesUnit")));
      section.append(this._row(t("settings.polyphonyLimit"), cell));
      section.append(el("p", "set-note set-indent", t("settings.polyphonyNoteBrowser")));
      this.detail.append(section);
      return;
    }
    const seg = el("div", "mst-seg");
    for (const n of POLYPHONY_CHOICES) {
      const b = el("button", n === now ? "active" : "", String(n));
      b.type = "button";
      b.addEventListener("click", () => {
        if (n === polyphonySetting()) return;
        choosePolyphony(n, this.store.audio);
        for (const other of seg.children) other.classList.toggle("active", other === b);
      });
      seg.append(b);
    }
    const cell = el("div", "set-inline");
    cell.append(seg, el("span", "set-unit", t("settings.voicesUnit")));
    section.append(this._row(t("settings.polyphonyLimit"), cell));
    section.append(el("p", "set-note set-indent", t("settings.polyphonyNote")));
    this.detail.append(section);
  }

  /** The figures, from the host's report (a second at a time); written only
   *  when they moved. */
  _updatePerformance(force = false) {
    const p = this._perf;
    const audio = this.store.audio;
    if (p === null || !audio) return;
    const r = audio.profile;
    if (r !== this._lastReport && r !== null) {
      this._lastReport = r;
      this._dropouts += r.xruns ?? 0;
      force = true;
    }
    if (!force) return;
    const status = this._link?.hello;
    if (status) {
      setText(p.realtime, status.realtime || t("settings.realtimeNone"));
      p.realtime.classList.toggle("warn", !status.realtime);
    }
    setText(p.dropouts, this._dropouts > 0 ? t("settings.dropoutsValue", { n: this._dropouts }) : t("profiler.none"));
    p.dropouts.classList.toggle("warn", this._dropouts > 0);
    if (!r) return;
    setText(p.callback, t("profiler.audioThreadValue", {
      pct: pct(r.cpuFrac ?? 0), mean: ms(r.procMeanMs), max: ms(r.procMaxMs), budget: `${ms(r.quantumMs)} ms`,
    }));
    setText(p.engine, t("settings.engineValue", { pct: pct(r.renderFrac ?? 0), max: ms(r.renderMaxMs) }));
    const v = profileVerdict(r);
    setText(p.verdict, t(`profiler.verdict.${v.key}`));
    p.verdict.dataset.tone = v.tone;
    setText(p.detail, t(`profiler.detail.${v.key}`));
  }

  /** The host reports only while someone is looking: on while the
   *  Performance category is shown, off when it goes — unless the profiler
   *  panel had it on already. */
  _setProfiling(on) {
    const audio = this.store.audio;
    if (!audio) return;
    if (on && !audio.profiling) {
      audio.setProfiling(true);
      this._profilingOurs = true;
    } else if (!on && this._profilingOurs) {
      audio.setProfiling(false);
      this._profilingOurs = false;
    }
  }
}
