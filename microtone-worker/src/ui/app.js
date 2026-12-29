// Microtone.js application shell (M6): document open/save (OPFS + import/
// export), editing dispatch (record mode, jam keyboard, undo/redo), Timeline
// + Cues + Files views. Samples/Instruments/Project views come with M7.

import { parseTaud } from "../../core/format/taud-parse.js";
import { readTaud } from "../../core/format/taud-read.js";
import { Document, combineTpif, setSavedBy, BANK_SECTIONS } from "../doc/document.js";
import { tsarBank, tsarPoolNeed } from "../doc/tsarbank.js";
import { bankParsed } from "../../core/format/tsar.js";
import { SAMPLEINST_SIZE, POOL_MAX } from "../../core/format/taud-const.js";
import { DocSync } from "../doc/sync.js";
import { UndoStack } from "../doc/undo.js";
import { AudioSystem } from "../../core/audio/audio-system.js";
import { BPM_MIN, BPM_MAX } from "../../core/engine/constants.js";
import { createProfileOverlay } from "./profileoverlay.js";
import { applyPolyphony } from "./polyphony.js";
import { pref, onPrefChange, prefNote, setPrefNote } from "./prefs.js";
import { setNarrowArguments } from "./edit.js";
import { Store } from "./store.js";
import { TimelineView } from "./views/timeline.js";
import { CuesView } from "./views/cues.js";
import { PatternView, FX2_BASE_STEP } from "./views/pattern.js";
import { FilesView } from "./views/files.js";
import { KeymapView } from "./views/keymap.js";
import { EffectorsView } from "./views/effectors.js";
import { EffectorLibrary } from "./effectorlib.js";
import { CalculatorView } from "./views/calculator.js";
import { soundingAt } from "../doc/instcontext.js";
import { SamplesView } from "./views/samples.js";
import { InstrumentsView } from "./views/instruments.js";
import { MasteringView } from "./views/mastering.js";
import { ProjectView } from "./views/project.js";
import { WelcomeView } from "./views/welcome.js";
import { MotifView } from "./views/motif.js";
import { SettingsView } from "./views/settings.js";
import { MasterStrip } from "./views/masterstrip.js";
import { SplitView, VIEWS, MAX_PANES } from "./splitview.js";
import { JamKeyboard } from "./jam.js";
import { InstLookup } from "./instlookup.js";
import { SUB_NOTE, gridStepRow } from "./edit.js";
import { CELL_MODES, CELLS_MINI } from "./narrowcell.js";
import { CommandPalette } from "./palette.js";
import { FindBar } from "./findbar.js";
import { setCellOp } from "../doc/ops.js";
import { emptyPatternBytes } from "../doc/patterntools.js";
import { hex2 } from "./notenames.js";
import { showHelp } from "./popups/help.js";
import { showAbout } from "./popups/about.js";
import { showAgreement } from "./popups/agreement.js";
import { AGREEMENTS, checkAgreement, cookieRecord, fileRecord } from "../../core/docs/agreement.js";
import { showWarmthSplash } from "./popups/warmth.js";
import { showNewProject } from "./popups/newproject.js";
import { showModal, showNotice, showConfirm, showAlert } from "./components/modal.js";
import * as opfs from "../storage/opfs.js";
import { carryOverFromOpfs, oldAppCopy, oldAppTold } from "../storage/carry-over.js";
import { startDesktopUpdates } from "./desktopupdates.js";
import { showBanner } from "./components/banner.js";
import { pickFile, withDialogTitle } from "../storage/import-export.js";
import { convertToTaud, converterFor, CONVERT_ACCEPT } from "../convert/convert.js";
import { isImac, imacSongs } from "../convert/imac.js";
import { isSketch, sketchFileToTaud } from "../../core/sketch/mtsk.js";
import { showImportProgress } from "./popups/importlog.js";
import { showConversionWarnings } from "./popups/convwarnings.js";
import { showProgress } from "./popups/progress.js";
import { fetchDemo } from "./demos.js";
import { getSoundfont, getBundledSoundfont, pickUserSoundfont } from "./soundfont.js";
import { setShowLibrary, librarySoundfonts, loadSoundfont, libraryChangedElsewhere, addSoundfontFiles } from "./sflibrary.js";
import { setShowInstrumentLibrary } from "./instlibrary.js";
import { resolveBanks, rememberBank } from "./adlibbank.js";
import { decodeHandoff, handoffArmed } from "./handoff.js";
import { presetForNotation } from "../../core/tuning/pitchtables.js";
import { keymapClaimsZRow } from "./keymap.js";
import { KeymapLibrary } from "./keymaplib.js";
import { KeymapBar } from "./keymapbar.js";
import { followWindowFocus } from "./windowfocus.js";
import { initTheme, applyTheme, onThemeChange, currentTheme, isThemeName, WARMTH } from "./theme.js";
import { initZoom, onZoomChange, setUiZoom, holdBrowserZoom } from "./zoom.js";
import { initI18n, applyDom, t, changeLang, onLangChange } from "./i18n.js";
import { startTopbar, writeText, audioBadge } from "./topbar.js";
import { escapeNonAscii, unescapeName } from "../../core/format/names.js";
import { ZSTD_LEVEL_SAVE, ZSTD_LEVEL_AUTOSAVE } from "../../core/format/zstd.js";
import { appSignature } from "../../core/format/taud-const.js";
import { appVersion, ABOUT_PAGE } from "./popups/about.js";
import { FILE_APP, newerVersionNote } from "./loaderror.js";
import { withSaveProgress, saveInProgress } from "./saveprogress.js";
import { loadCanvasFonts, refreshCanvasFont } from "./fonts.js";
import { startControlEnhancer } from "./components/spinner.js";
import { lampButton } from "./components/lampbutton.js";
import { ControlSurface, nextPanels } from "./surface.js";
import { barsBefore, barsBeats, barsText, cueRowText } from "./barsbeats.js";
import { startMidiLink } from "./midilink.js";
import { MasterKeyboard, velocityVolume } from "./masterkeyboard.js";
import { LaneChase } from "./lanechase.js";

initTheme(); // before any canvas paints (saved choice ?? OS preference)
followWindowFocus();
initZoom();  // …and before anything measures itself: the factor scales the layout
holdBrowserZoom(); // the browser's own touch zoom stays off: the UI scale in Settings is the zoom
await initI18n(); // strings before any UI is built
applyDom(); // translate the static index.html chrome
const refitTopbar = startTopbar(document.getElementById("topbar")); // one line or two
// The licence agreement (core/docs/agreement.js): read and checked while the app is
// built, so that whoever accepted it waits for nothing; asked for at the end.
const DESKTOP = !!globalThis.__MICROTONE_NATIVE__;
const agreement = checkAgreement({
  read: async () => {
    const res = await fetch(new URL(`../../${AGREEMENTS[DESKTOP ? "desktop" : "web"].file}`, import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },
  record: DESKTOP ? fileRecord({ note: prefNote, setNote: setPrefNote })
    : cookieRecord(document, location.protocol === "https:"),
});
{
  // ?theme=dark|dim|light|airy overrides for this load (and persists like the
  // toggle). The hidden one (themenames.js) is accepted too — on the web it is
  // the only way to it, out of season — but applyTheme declines to persist it.
  const t = new URLSearchParams(location.search).get("theme");
  if (isThemeName(t)) {
    const { applyTheme } = await import("./theme.js");
    applyTheme(t);
  }
}

const $ = (id) => document.getElementById(id);
applyPolyphony(); // offline renders follow it from the start (item 355)
appVersion().then((v) => setSavedBy(FILE_APP, v)); // every file saved from here on says so
// The person's settings that shape the grids (item 412), before any view is
// built: the arguments' width, and what a project opens with.
setNarrowArguments(pref("interface.narrow_arguments"));
const store = new Store();
store.record = true;
store.editStep = 1;
store.fx2Default = pref("interface.second_effect");
store.laneScope = pref("interface.wavescopes");
let audioInitPromise = null;

// The audio profiler: the top bar's audio badge opens and closes it, in the
// browser and the desktop app alike; ?profile=1 opens it at load. It measures
// only while it is open, so it costs nothing the rest of the time.
const PROFILE = new URLSearchParams(location.search).has("profile");
let profileOverlay = null;

// ── audio bring-up (single-flight; owns DocSync creation) ──
// The worklet is warmed up eagerly on load (resume:false → suspended context,
// no sound, no autoplay-policy violation) so store.audio + DocSync exist before
// the first gesture; the first pointer/key then resume()s it (resume:true).
// That is what lets note jamming work without first pressing Play (item 26).
async function ensureAudio({ resume = true } = {}) {
  if (!audioInitPromise) {
    audioInitPromise = (async () => {
      const audio = new AudioSystem();
      await audio.init();
      audio.setMonitorMode(0, store.binaural ? 1 : 0); // #998.3, survives reloads
      applyPolyphony(audio); // item 355: the desktop's choice, the engine's default elsewhere
      if (store.laneScope) audio.setLaneScope(true); // item 358, switched on before audio started
      if (store.lanePeak) audio.setLanePeak(true);   // item 379: a surface attached before audio started
      store.audio = audio;
    })();
  }
  await audioInitPromise;
  if (resume) await store.audio.resume();
  if (store.doc && !store.sync) {
    store.sync = new DocSync(store.audio, store.doc, store.songIndex);
    store.sync.loadAll();
    // mutes toggled before the first audio gesture only exist in the store
    store.voiceMutes.forEach((m, ch) => { if (m) store.audio.setVoiceMute(0, ch, true); });
  }
  store.audio.onOutputChange = refreshAudioBadge;
  refreshAudioBadge();
}

/** The top bar's audio badge: the rate the sound leaves at, and the desktop
 *  app's buffer (the Settings tab can change both). Every pointerdown comes
 *  through here, so it writes only what changed. */
function refreshAudioBadge() {
  const { on, lines, title } = audioBadge(store.audio, t);
  const badge = $("audioBadge");
  const same = badge.classList.contains("on") === on &&
    $("audioRate").textContent === lines[0] && $("audioHow").textContent === lines[1];
  writeText($("audioRate"), lines[0]);
  writeText($("audioHow"), lines[1]);
  if (badge.title !== title) badge.title = title;
  if (same) return;
  badge.classList.toggle("on", on);
  refitTopbar();
}
refreshAudioBadge();
for (const ev of ["pointerdown", "keydown"]) {
  window.addEventListener(ev, () => ensureAudio(), { capture: true });
}
// Warm up the engine now (suspended) so jamming is ready pre-Play. Fire-and-
// forget: a headless/virtual-time boot where addModule never settles just
// leaves audio uninitialised, which the rest of the app already tolerates.
ensureAudio({ resume: false }).catch((e) => console.warn("APP: eager audio warmup failed", e));

/** Open or close the audio profiler (default: the other of the two). The
 *  panel opens at once, waiting for audio if there is none yet. */
async function toggleProfiler(open = profileOverlay === null) {
  if (open === (profileOverlay !== null)) return;
  const badge = $("audioBadge");
  badge.setAttribute("aria-pressed", String(open));
  if (!open) {
    profileOverlay.destroy();
    profileOverlay = null;
    if (store.audio) {
      store.audio.onProfile = null;
      store.audio.setProfiling(false);
    }
    return;
  }
  const overlay = createProfileOverlay({ onClose: () => toggleProfiler(false) });
  profileOverlay = overlay;
  document.body.appendChild(overlay.el);
  await ensureAudio({ resume: false });
  if (profileOverlay !== overlay) return; // closed while the audio came up
  store.audio.onProfile = (p) => overlay.update(p);
  store.audio.setProfiling(true);
}
{
  const badge = $("audioBadge");
  badge.addEventListener("click", () => toggleProfiler());
  badge.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation(); // Space is the transport's everywhere else
    toggleProfiler();
  });
}
if (PROFILE) toggleProfiler(true);

// ── import conversion (tracker/MIDI → .taud via the vendored Python converters) ──

async function convertImport(name, bytes, { sf2: sf2Override = null, bank = null,
                                            rpb = null,
                                            trimPatches = false, stereoSamples = false,
                                            keepDuplicatePatterns = false, realign = null,
                                            quantise = null, quantiseStrength = 100,
                                            onWarnings = null } = {}) {
  let sf2 = sf2Override;
  const conv = converterFor(name);
  if (!sf2 && conv.isMidi) {
    $("stFile").textContent = t("midi.needSf");
    sf2 = await getSoundfont();
    if (!sf2) { $("stFile").textContent = t("midi.cancelled"); return null; }
  }
  // An AdLib song names its instruments instead of storing them, so a bank is
  // not a nicety: the song's own .BNK when one came with it, else the bundled
  // general bank, which resolves nearly every name in the wild.
  let banks = null;
  if (conv.needsBank) {
    banks = await resolveBanks(bank);
    if (!banks.length) {
      $("stFile").textContent = t("status.importFailed",
        { name, err: t("handoff.noBank") });
      return null;
    }
  }
  const progress = showImportProgress(`Importing ${name}`);
  try {
    if (conv.isMidi && sf2.kind === "tsar") {
      // Through a Taud Sound Archive from the library: the converter writes
      // the song alone and names the programs it plays; those are read from
      // the archive as they are, fades fitted to the song's tempo, and the
      // song laid over them — already parsed, for loadBytes.
      const lost = [];   // by the converter, then by the fit below
      const { tpif, programs } = await convertToTaud(name, bytes,
        { tsar: sf2, rpb, keepDuplicatePatterns,
          realign, quantise, quantiseStrength, onStatus: progress.log, onWarnings: (list) => { lost.push(...list); } });
      const song = parseTaud(tpif);
      progress.log(t("midi.tsarPrograms", { count: programs.length, name: sf2.name }));
      // Trimmed, every program keeps only the patches the song strikes: what
      // the Trim box asks for, and what a song too big for the pool gets
      // anyway — then whatever is still too big is shrunk to fit, as the .sf2
      // path does (TAUD_SOUND_ARCHIVE.md §9.4).
      const songDoc = new Document(combineTpif(bankParsed(new Uint8Array(SAMPLEINST_SIZE)), song));
      const trim = trimPatches || tsarPoolNeed(sf2.arc, programs) > POOL_MAX;
      if (trim && !trimPatches) {
        progress.log(t("midi.tsarTrimmed"));
        lost.push({ kind: "zones" });
      }
      const made = await tsarBank(sf2.arc, programs,
        { bpm: song.songs[0]?.bpm ?? 125, fold: !stereoSamples, trim: trim ? songDoc : null,
          onShrunk: (ratio) => { lost.push({ kind: "poolShrunk", percent: Math.round(100 * ratio) }); } })
        .catch((err) => {
          // only an archive of an earlier version cannot shrink its samples
          if (err.pool) throw new Error(t("midi.tsarTooBig", { count: programs.length, name: sf2.name }));
          throw err;
        });
      const { doc: bankDoc, roots } = made;
      if (roots.some((slot, k) => slot !== k + 1)) throw new Error("the archive's programs did not take $01 onwards");
      progress.done();
      if (lost.length) onWarnings?.(lost);
      return { parsed: combineTpif(bankDoc, song) };
    }
    const out = await convertToTaud(name, bytes,
      { sf2, banks, rpb, trimPatches, stereoSamples, keepDuplicatePatterns,
        realign, quantise, quantiseStrength, onStatus: progress.log, onWarnings });
    progress.done();
    return out;
  } catch (err) {
    const last = err.message.trim().split("\n").pop();
    progress.fail(last);
    $("stFile").textContent = t("status.importFailed", { name, err: last });
    console.error("import failed:", err);
    return null;
  }
}

/**
 * An IMAC — a song from The IMS Archive, every variant of it in one file — is
 * a container rather than a song (src/convert/imac.js). Offer the songs inside
 * that can be imported, or take the only one there is; null when there is
 * nothing to import or the choice was cancelled.
 */
async function pickImacSong(name, bytes) {
  let songs;
  try {
    songs = imacSongs(bytes, name);
  } catch (err) {
    $("stFile").textContent = t("status.parseErrorIn", { name, err: err.message });
    return null;
  }
  if (!songs.length) {
    $("stFile").textContent = t("imac.nothing", { name });
    return null;
  }
  if (songs.length === 1) return songs[0];
  const choice = await showModal({
    title: t("imac.title", { name }),
    body: t("imac.body"),
    fields: [{
      name: "song", label: t("imac.song"), type: "select", value: "0",
      options: songs.map((s, i) => ({
        value: String(i),
        label: `${s.variant + 1}. ${s.name}${s.title ? ` \u2014 ${s.title}` : ""}`,
      })),
    }],
    okLabel: t("common.import"),
  });
  return choice ? songs[Number(choice.song)] : null;
}

// ── document loading ──

/** Load a project of the local list by its path ("A/B/x.taud"). */
function loadPath(path, bytes) {
  const { folder, name } = opfs.splitPath(path);
  return loadBytes(name, bytes, { folder });
}

/** A Taud file that would not open: the status bar says what broke (`key`),
 *  and, when a newer Microtone saved the file, a notice says that too. */
async function openFailed(name, err, bytes, key) {
  console.error(`APP: ${name} would not open:`, err);
  $("stFile").textContent = t(key, { name, err: err.message });
  const note = await newerVersionNote(bytes);
  if (note !== null) showAlert(t("import.cantRead", { name, err: `${err.message}. ${note}` }));
}

let loadTurn = 0; // the file loadBytes unpacked last, or is unpacking

async function loadBytes(name, bytes, { sf2 = null, bank = null, saveToOpfs = false,
                                        rpb = null,
                                        trimPatches = false, stereoSamples = false,
                                        keepDuplicatePatterns = false, realign = null,
                                        quantise = null, quantiseStrength = 100,
                                        fromMotif = false, folder = "",
                                        quietUpgrade = false } = {}) {
  // A Taud Motif Language program is not a project but the recipe for one: it
  // opens in the Motif view, which builds it (and shows where it went wrong
  // when it does not build).
  if (/\.tml$/i.test(name)) {
    showView("motif");
    await viewNamed("motif").openSource(name, new TextDecoder().decode(bytes));
    return true;
  }
  // Recognised by its bytes rather than its name, as the songs inside are: the
  // chosen song then takes the ordinary route, with the bank that travelled in
  // its own variant ahead of any dropped alongside.
  if (isImac(bytes)) {
    const pick = await pickImacSong(name, bytes);
    if (!pick) return;
    return loadBytes(pick.name, pick.bytes,
      { sf2, bank: pick.bank ?? bank, saveToOpfs, rpb, trimPatches, stereoSamples,
        keepDuplicatePatterns, realign, quantise, quantiseStrength, folder });
  }
  let converted = false;
  let preParsed = null;
  let lost = null;   // what a song lost in its conversion, said once it is open: {file, list}
  // Only a Taud file the user opens is told it was widened (below): a sketch,
  // a module or MIDI conversion and a Motif build are new projects anyway.
  let foreign = fromMotif || quietUpgrade;
  // A Microtone Touch sketch is the Taud song it stands for, with the Touch
  // instrument pack built in — opened as a new project, never bound to the
  // sketch it came from (core/sketch/mtsk.js).
  if (isSketch(bytes)) {
    try {
      bytes = sketchFileToTaud(bytes);
    } catch (err) {
      $("stFile").textContent = t("status.parseError", { err: err.message });
      return;
    }
    name = name.replace(/\.[^.]+$/, "") + ".taud";
    converted = true;
    foreign = true;
  } else if (converterFor(name)) {
    const out = await convertImport(name, bytes,
      { sf2, bank, rpb, trimPatches, stereoSamples, keepDuplicatePatterns,
        realign, quantise, quantiseStrength, onWarnings: (list) => { lost = { file: name, list }; } });
    if (out === null) return;
    if (out instanceof Uint8Array) bytes = out;
    else preParsed = out.parsed;   // a MIDI through an archive, laid over its programs
    name = name.replace(/\.[^.]+$/, "") + ".taud";
    converted = true;
    foreign = true;
  }

  let parsed = preParsed;
  try {
    const turn = ++loadTurn;
    parsed ??= await readTaud(bytes);
    if (turn !== loadTurn) return;   // another file was opened while this one unpacked
  } catch (err) {
    await openFailed(name, err, bytes, "status.parseError");
    return;
  }

  // .tsii = a sample+instrument bank. Into a loaded project it REPLACES the
  // instrument domain (the taud.mjs "load the companion .tsii first" flow);
  // standalone it seeds a new project.
  if (parsed.kind === "tsii") {
    if (store.doc) {
      if (!(await showConfirm(t("confirm.replaceBank", { name })))) return;
      store.audio?.stop(0);
      store.doc.sampleInstImage = parsed.sampleInstImage;
      store.doc.ixmp = parsed.ixmp.map((e) => ({ instId: e.instId, count: e.count, blob: Uint8Array.from(e.blob), mode: e.mode ?? 0 }));
      store.doc._instruments = null; // re-decode from the new image
      store.doc._instrumentsEdited = false;
      // Carry the bank's name tables + Ixmp/SRgn/IMix sections over; keep song
      // sections. SRgn travels with the bank because a region names POOL bytes,
      // and the pool is exactly what a .tsii replaces (item 175); IMix because
      // the instruments' byte 255 names its blocks (item 217).
      store.doc.projSections = store.doc.projSections.filter(
        (s) => !BANK_SECTIONS.includes(s.fourcc));
      for (const s of parsed.projSections) {
        if (BANK_SECTIONS.includes(s.fourcc)) {
          store.doc.projSections.push({ fourcc: s.fourcc, payload: Uint8Array.from(s.payload) });
        }
      }
      store.doc.dirty = true;
      store.sync?.loadAll();
      store.syncVoiceMutes(); // loadAll resets the engine (item 125) — mutes are ours
      store.emit("doc");
      updateStatus();
    } else {
      await newProject({ fromBank: parsed, bankName: name });
    }
    return;
  }
  // .tpif = one song's patterns over a resident bank (taud.mjs:173). Combine
  // it with the current project's bank when one is loaded, else prompt for
  // the companion .tsii; the result is a full (unsaved) .taud document.
  if (parsed.kind === "tpif") {
    let bank;
    if (store.doc?.sampleInstImage) {
      store.doc._rebuildInstRegion(); // decoded inst edits are canonical
      bank = store.doc;
    } else {
      $("stFile").textContent = t("status.tpifNeedsBank", { name });
      const bankFile = await pickFile(".tsii,.taud", t("dialog.tpifBank", { name }));
      if (!bankFile) return;
      const bankBytes = new Uint8Array(await bankFile.arrayBuffer());
      try {
        bank = await readTaud(bankBytes);
      } catch (err) {
        await openFailed(bankFile.name, err, bankBytes, "status.parseErrorIn");
        return;
      }
      if (!bank.sampleInstImage) {
        $("stFile").textContent = t("status.noBankIn", { name: bankFile.name });
        return;
      }
    }
    parsed = combineTpif(bank, parsed);
    name = name.replace(/\.[^.]+$/, "") + ".taud";
    converted = true; // synthesised container — load it unsaved
  }
  // A Motif build is new until it is saved, like a conversion.
  if (fromMotif) converted = true;

  if (store.doc?.dirty) {
    if (!(await showConfirm(t("confirm.discardNamed", { name: store.fileName ?? t("common.currentProject") })))) return false;
  }
  // Built whole before the open project is let go: a file that parses and
  // still cannot be made a project of leaves that one as it is.
  let doc;
  const openedVersion = parsed.fmtVer ?? 2;
  try {
    doc = new Document(parsed);
    // Format 3 is the only format the editor writes (file format §5.1): a
    // version-1/2 project widens as it opens, its notes onto the 65536-TET grid.
    // The file itself is untouched until it is saved.
    if (!doc.wideCells) doc.upgradeToWideCells();
    // …and its instruments' volume envelopes go to 0…255 like its other volumes
    // (§7.2, byte 14 bit 6), an old format-3 project's included.
    doc.upgradeVolEnvelopes();
    // An auto-vibrato fades in by its sweep or its rate, never both (the engine
    // plays the sweep): the Instruments view shows one.
    doc.settleVibratoFades();
  } catch (err) {
    await openFailed(name, err, bytes, "status.parseError");
    return;
  }
  store.audio?.stop(0);
  store.doc = doc;
  store.clearMutes(); // per-song UI state (taut finishLoadCommon)
  store.clearFx2();   // …and the second effect to how a project opens
  if (!fromMotif) resetCueSheet(); // (a song built again keeps the sheet it is watched on)
  store.fileName = name;
  store.folder = folder;
  store.songIndex = 0;
  store.cursor = { row: 0, ch: 0, sub: 0, nib: 0 };
  store.pitchPreset = presetForNotation(store.doc.meta.songMeta[0]?.notation ?? 120, store.doc);
  keymapLib.applyForPreset(store.pitchPreset, store.doc.meta.songMeta[0]?.notation ?? 120);
  store.undo = new UndoStack(store.doc, (dirty) => {
    store.sync?.onDirty(dirty);
    // A lane insert shifts the mute array along with the patterns; the tag
    // is direction-free because UndoStack replays the forward op's tags. A
    // "format" tag re-pushes the whole document, which resets the engine (item
    // 125) — the mutes are the desk's, so they go back down after it.
    if (dirty.some((tg) => tg.kind === "voices" || tg.kind === "format")) store.syncVoiceMutes();
    followSongNotation(dirty);
    store.emit("edit", dirty);
    updateStatus();
  });
  store.sync = null; // (re)created by ensureAudio
  if (store.audio) {
    store.sync = new DocSync(store.audio, store.doc, 0);
    store.sync.loadAll();
  }

  // the welcome screen's Recent list sorts on this (every copy of it)
  eachView("timeline", (_obj, entry) => entry.welcome.noteOpened(store.localPath));

  // Invalidate the views' cached song state (Timeline songMap crop, etc.) for
  // the NEW document BEFORE showView draws — otherwise the first frame paints
  // with the previous song's map and, if the canvas dims are unchanged, that
  // stale crop can persist (item 49a: crop-to-length failed on a file-tab reload).
  store.emit("doc");
  // hides the welcome screen: a document is loaded now (a Motif build keeps
  // the program on screen, unless the Timeline is what is showing)
  if (!fromMotif) showView("timeline");
  else if (!split.views.includes("motif")) showView("timeline");
  if (converted) store.doc.dirty = true; // imported, not yet saved anywhere
  if (converted && saveToOpfs && (await opfs.available())) {
    // Files-tab MIDI import: the CONVERSION RESULT lands in OPFS right away.
    const doc = store.doc;
    const path = store.localPath;
    await withSaveProgress(store, async (progress) => {
      const serial = doc.editSerial;
      await opfs.write(path, await doc.toSaveBytes(ZSTD_LEVEL_SAVE, progress));
      if (doc.editSerial === serial) doc.dirty = false;
    });
    store.emit("saved", path);
  }
  updateStatus();
  if (lost) showConversionWarnings(lost.file, lost.list);
  if (openedVersion < 3 && !foreign) {
    showNotice({ title: t("fmt3.title"), body: t("fmt3.body", { name, ver: openedVersion }), clickAnywhere: true });
  }
  warnImixProblems(store.doc);
}

/**
 * Item 217: say ONCE, as a project loads, that some of its mixing-chain
 * equipment is not something this version knows (it is kept, saved back
 * unchanged, and skipped by playback) or that a chain contradicts itself
 * (dropped: its instruments play dry). Nothing is said for a file without
 * either, which is every file this version writes.
 */
function warnImixProblems(doc) {
  const problems = doc?.imixMap().problems ?? [];
  if (problems.length === 0) return;
  const lines = [];
  const unknown = problems.filter((p) => p.kind === "unknown");
  const invalid = problems.filter((p) => p.kind === "invalid");
  if (unknown.length > 0) {
    const what = [...new Set(unknown.flatMap((p) => p.detail))].join(", ");
    lines.push(t("imix.warnUnknown", { what, chains: unknown.map((p) => p.id).join(", ") }));
  }
  if (invalid.length > 0) {
    lines.push(t("imix.warnInvalid", { chains: invalid.map((p) => `${p.id} (${p.detail})`).join("; ") }));
  }
  showNotice({ title: t("imix.warnTitle"), body: lines.join(" ") });
}

function updateStatus() {
  const doc = store.doc;
  // An online project says so: its Save goes to the server, not this browser.
  const where = store.onlineProject ? ` (${t("status.onlineTag")})` : "";
  $("stFile").textContent = doc
    ? `${store.fileName ?? "untitled"}${where} — ${unescapeName(doc.meta.projectName ?? "untitled")} · ${songStatus(doc)} · ${doc.channelCount}ch`
    : t("status.noFile");
  $("stDirty").hidden = !doc?.dirty || saveInProgress(); // a save's bar stands in for it
  // A transposed keyboard reads as the octave with its offset, "4+3".
  $("octDisp").textContent = jam.transpose === 0 ? String(jam.octave)
    : `${jam.octave}${jam.transpose > 0 ? "+" : "\u2212"}${Math.abs(jam.transpose)}`;
  $("instDisp").textContent = hex2(jam.currentInst);
  refreshInstName();
  $("stepDisp").textContent = String(store.editStep);
  updateUndoUI();
  updateHint();
}

/** "1 song", or of several, which one the editor is on (the Project tab
 *  chooses it, by the numbers this says). */
function songStatus(doc) {
  if (doc.songs.length === 1) return "1 song";
  const name = unescapeName(doc.meta.songMeta[store.songIndex]?.name ?? "");
  return t("status.songOf", { n: doc.songs.length, song: name ? `${store.songIndex}: ${name}` : store.songIndex });
}

/** The top bar's name for the instrument in hand. */
function refreshInstName() {
  const name = store.doc ? unescapeName(store.doc.instrumentName(jam.currentInst)) : "";
  const el = $("instName");
  if (el.textContent !== name) el.textContent = name;
}

/** Contextual status-bar hint (item 78): text follows the active view — and,
 *  on the grid views, the record mode. No doc → a "get started" prompt. */
/** "status.hint.<view>Rec", or its Shift-sentinel variant under a Z-row map. */
function recHintKey(view) {
  return keymapClaimsZRow(store.keymap)
    ? `status.hint.${view}RecZ`
    : `status.hint.${view}Rec`;
}

function updateHint() {
  const el = $("stHint");
  if (!el) return;
  let key = "status.hint"; // generic / no-doc prompt
  if (store.doc || store.view === "files" || store.view === "motif" || store.view === "settings") {
    switch (store.view) {
      // A layout that has claimed the bottom row moves the sentinels onto
      // Shift, so the hint that names them has to say the same thing.
      case "timeline": key = store.record ? recHintKey("timeline") : "status.hint.timeline"; break;
      case "pattern":  key = store.record ? recHintKey("pattern") : "status.hint.pattern"; break;
      case "cues": key = "status.hint.cues"; break;
      case "samples": key = "status.hint.samples"; break;
      case "instruments": key = "status.hint.instruments"; break;
      case "mastering": key = "status.hint.mastering"; break;
      case "project": key = "status.hint.project"; break;
      case "files": key = "status.hint.files"; break;
      case "motif": key = "status.hint.motif"; break;
      case "settings": key = "status.hint.settings"; break;
    }
  }
  el.textContent = t(key);
}

function updateUndoUI() {
  const u = store.undo;
  const canU = !!u?.canUndo();
  const canR = !!u?.canRedo();
  $("undoBtn").disabled = !canU;
  $("redoBtn").disabled = !canR;
  const nU = u?.undoStack.length ?? 0;
  const nR = u?.redoStack.length ?? 0;
  $("undoCount").textContent = String(nU);
  $("redoCount").textContent = String(nR);
  $("undoStat").classList.toggle("none", !nU && !nR);
  $("undoStat").title = t("topbar.undoCount", { undo: nU, redo: nR });
}
store.on("saved", updateStatus);
store.on("edit", updateUndoUI);
store.on("edit", refreshInstName); // a rename
store.on("instsel", updateStatus); // an instrument chosen in a view
store.on("status", updateStatus); // e.g. project rename
store.on("view", updateHint);     // per-view contextual hint (item 78)
updateHint();                     // initial no-doc prompt

/** The starter set a new project begins with (item 426): Microtone Touch's
 *  instrument pack — seven melodic instruments and an eight-piece kit, small
 *  and synthesised — as the committed .tsii. Null when it cannot be had (the
 *  project then starts empty, as it did before there was one). */
async function loadStarterBank() {
  try {
    const res = await fetch(new URL("../../assets/MicrotoneTouch.tsii", import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bank = parseTaud(new Uint8Array(await res.arrayBuffer()));
    return bank.kind === "tsii" ? bank : null;
  } catch (err) {
    console.warn("The starter instruments could not be loaded:", err);
    return null;
  }
}

/** New Project wizard — optionally seeded from a .tsii instrument bank. */
async function newProject({ fromBank: givenBank = null, bankName = null } = {}) {
  const result = await showNewProject({ fromBank: givenBank, bankName });
  if (!result) return;
  if (store.doc?.dirty) {
    if (!(await showConfirm(t("confirm.discard")))) return;
  }
  const fromBank = givenBank ?? (result.starter ? await loadStarterBank() : null);
  const is64 = result.channels === 64;
  const chans = is64 ? 64 : 32;
  const projName = result.name || "untitled";
  // Every project is born in format version 3 — the wide cell (§5.5); the
  // surround model only chooses how its panning column reads.
  const surroundModel = result.surroundModel ?? 0;
  const wide = true;

  // Empty pattern: FINE-by-zero in both columns (the converter convention),
  // which in the wide cell is one selector byte instead of two.
  const emptyPat = emptyPatternBytes(wide);
  // Cue 0: one private pattern per lane (pattern n on lane n).
  const cue0 = new Uint16Array(64).fill(0x7fff);
  const patterns = [];
  for (let ch = 0; ch < chans; ch++) {
    cue0[ch] = ch;
    patterns.push(Uint8Array.from(emptyPat));
  }

  const enc = new TextEncoder();
  const projSections = [];
  if (is64) {
    const xhdr = new Uint8Array(256);
    xhdr[0] = 0x01;
    projSections.push({ fourcc: "xHDR", payload: xhdr });
  }
  if (fromBank) {
    for (const s of fromBank.projSections) {
      if (BANK_SECTIONS.includes(s.fourcc)) {
        projSections.push({ fourcc: s.fourcc, payload: Uint8Array.from(s.payload) });
      }
    }
  }
  const escapedProjName = escapeNonAscii(projName);
  projSections.push({ fourcc: "PNam", payload: Uint8Array.from([...enc.encode(escapedProjName), 0]) });

  const parsedShape = {
    kind: "taud",
    fmtVer: wide ? 3 : 2,
    is64Channel: is64,
    signature: appSignature(), // the Qt desktop build names its OS (TAUD_FILE_FORMAT.md §2.2)
    sampleInstImage: fromBank ? fromBank.sampleInstImage : new Uint8Array(SAMPLEINST_SIZE),
    songs: [{
      numVoices: chans,
      numPats: patterns.length,
      bpm: result.bpm,
      tickRate: result.tickRate,
      tuningBaseNote: result.baseNote,
      tuningFreq: result.baseFreq,
      globalFlags: 0,
      globalVolume: 0x80,
      mixingVolume: 0x80,
      surroundModel,
      numCuesStored: 1,
      patterns,
      cues: [cue0],
    }],
    projSections,
    ixmp: fromBank ? fromBank.ixmp : [],
    meta: {
      projectName: escapedProjName,
      songMeta: { 0: {
        notation: result.notation, beatPri: result.beatPri, beatSec: result.beatSec,
        name: escapedProjName, composer: escapeNonAscii(result.composer || ""),
        copyright: escapeNonAscii(result.copyright || ""),
      } },
    },
  };
  store.audio?.stop(0);
  store.doc = new Document(parsedShape);
  store.doc.upgradeVolEnvelopes(); // a starting bank's envelopes, as on open
  store.doc.smetEdited = true; // bake the fresh sMet on first save
  store.doc.dirty = true;
  store.clearMutes(); // the desk as a file opens with it (loadBytes)
  store.clearFx2();
  resetCueSheet();
  store.fileName = null;
  store.folder = "";
  store.songIndex = 0;
  store.cursor = { row: 0, ch: 0, sub: 0, nib: 0 };
  store.pitchPreset = presetForNotation(result.notation, store.doc);
  keymapLib.applyForPreset(store.pitchPreset, result.notation);
  store.undo = new UndoStack(store.doc, (dirty) => {
    store.sync?.onDirty(dirty);
    // A lane insert shifts the mute array along with the patterns; the tag
    // is direction-free because UndoStack replays the forward op's tags. A
    // "format" tag re-pushes the whole document, which resets the engine (item
    // 125) — the mutes are the desk's, so they go back down after it.
    if (dirty.some((tg) => tg.kind === "voices" || tg.kind === "format")) store.syncVoiceMutes();
    followSongNotation(dirty);
    store.emit("edit", dirty);
    updateStatus();
  });
  store.sync = null;
  if (store.audio) {
    store.sync = new DocSync(store.audio, store.doc, 0);
    store.sync.loadAll();
  }
  store.emit("doc"); // invalidate view caches before the first draw (item 49a)
  showView("timeline"); // hides the welcome screen: a document is loaded now
  updateStatus();
}

$("newBtn").addEventListener("click", () => newProject());
// Open takes native containers + tracker files; MIDI goes through the
// dedicated Import MIDI… button (explicit soundfont choice). Drag-drop and
// ?load= still accept .mid via the automatic bundled-else-picker path.
// `.bnk` is here so an AdLib song and its bank can be picked TOGETHER; a bank
// on its own is not a project and loadFileSet ignores it.
const OPEN_ACCEPT = ".taud,.tsii,.tpif,.bnk,.tml,.tsar," +
  CONVERT_ACCEPT.split(",").filter((e) => !e.startsWith(".mid")).join(",");
$("fileInput").accept = OPEN_ACCEPT;
$("fileInput").multiple = true;
/** The toolbar's Open… (and the welcome screen's): the page's own file input. */
const openFilePicker = () => withDialogTitle("open", t("dialog.open"), () => $("fileInput").click());
$("openBtn").addEventListener("click", openFilePicker);

/** Pick a .mid + soundfont, convert, load. `toOpfs` (Files-tab button) also
 *  persists the conversion result into OPFS. */
async function importMidiInteractive({ toOpfs = false, folder = "" } = {}) {
  const file = await pickFile(".mid,.midi", t("dialog.importMidi"));
  if (!file) return;
  const bundledAvail = (await getBundledSoundfont()) !== null;
  // The File view's soundfont library (item 265) offers its fonts here too:
  // each is stored already converted, so a MIDI imports through one as it
  // would through the bundled GeneralUser GS.
  const library = await librarySoundfonts().catch(() => []);
  const archives = library.filter((sf) => sf.kind === "tsar").map((sf) => `lib:${sf.file}`);
  const choice = await showModal({
    title: t("midi.title", { name: file.name }),
    body: t("midi.body"),
    // Value settings first, then the tick-box options: with the boxes in one
    // column and the controls in another, the dialog reads as a form. Each
    // option's explanation is a `hint` under it rather than a parenthesis
    // inside its label — the label is the NAME of the setting, and a name you
    // have to read to the end of to find the checkbox is not one.
    fields: [{
      name: "sf", label: t("midi.soundfont"), type: "select",
      value: bundledAvail ? "bundled" : "own",
      options: [
        ...(bundledAvail ? [{ value: "bundled", label: t("midi.bundled") }] : []),
        ...library.map((sf) => ({ value: `lib:${sf.file}`, label: t("midi.library", { name: sf.title }) })),
        { value: "own", label: t("midi.chooseSf2") },
      ],
    }, {
      // Rows-per-beat: pins midi2taud's grid (else auto from time signatures
      // + onset analysis). Choices mirror the converter's --rpb argparse.
      name: "rpb", label: t("midi.rpb"), type: "select", value: "auto",
      options: [
        { value: "auto", label: t("midi.rpbAuto") },
        ...[2, 4, 8, 16, 32, 64].map((n) => ({ value: String(n), label: String(n) })),
      ],
    }, {
      // Item 183: for a MIDI whose declared tempo does not describe its own
      // events — a beat that is 1.2 or 1.35 quarter notes long, so bar lines
      // fall mid-phrase and rows/beat means nothing. The converter rescales
      // every tick AND every tempo by one factor, so the performance keeps its
      // real-time timing and the music's own beat becomes the quarter note.
      // "Detect" reads the grid off the note onsets and is inert on a file
      // that is already aligned; the BPM box below overrules it.
      name: "realign", label: t("midi.realign"), type: "select", value: "off",
      hint: t("midi.realignHint"),
      options: [
        { value: "off", label: t("midi.realignOff") },
        { value: "auto", label: t("midi.realignAuto") },
      ],
    }, {
      // The punch-in half of the same setting, and the only thing that can help
      // a file whose GRID is fine and whose tempo NUMBER is simply wrong — that
      // case leaves no trace in the event positions for detection to find.
      name: "realignBpm", label: t("midi.realignBpm"), type: "number",
      value: "", min: 15, max: 800, placeholder: t("midi.realignBpmPlaceholder"),
      hint: t("midi.realignBpmHint"),
    }, {
      // Item 168: quantisation is OFF by default, and the hint says what it
      // costs — this is the one import option that rewrites the performance
      // rather than how it is encoded, and a MIDI that was PLAYED (rather than
      // stepped in) usually wants its timing left alone. "Auto" snaps to the
      // subdivision the onsets already use, which is the grid the piece is
      // written on; "row" snaps to the tracker's own rows.
      name: "quantise", label: t("midi.quantise"), type: "select", value: "off",
      hint: t("midi.quantiseHint"),
      options: [
        { value: "off", label: t("midi.quantiseOff") },
        { value: "auto", label: t("midi.quantiseAuto") },
        { value: "row", label: t("midi.quantiseRow") },
        ...[4, 8, 16].map((n) => ({ value: String(n), label: t("midi.quantiseNth", { n }) })),
      ],
    }, {
      // Item 75: the converter keeps every preset's full zone map by default, so
      // imported instruments stay playable beyond the notes this song uses and
      // Housekeeping cleans up on demand. Ticking this restores the old
      // trim-to-triggered behaviour — worth it for a preset-heavy MIDI whose
      // untrimmed pool would overflow 8 MB (that path resamples EVERYTHING down).
      name: "trim", label: t("midi.trimPatches"), type: "checkbox", value: false,
      hint: t("midi.trimPatchesHint"),
    }, {
      // Item 90.1: SoundFont instruments built from a stereo sample pair are
      // mixed to mono by default — stereo doubles their pool cost, and pool
      // overflow resamples the WHOLE bank down.
      name: "stereo", label: t("midi.stereoSamples"), type: "checkbox", value: false,
      hint: t("midi.stereoSamplesHint"),
    }, {
      // The converter pools byte-identical patterns, so a repeated bar (and
      // every silent column) is ONE pattern the cue sheet points at several
      // times — edit it in one cue and every other cue changes with it. Ticking
      // this gives each cue×lane cell its own pattern, which is what you want
      // when the import is a starting point for editing rather than a finished
      // song. Costs pattern slots (32767 cap), barely any file size.
      name: "nodedup", label: t("midi.keepDupPatterns"), type: "checkbox", value: false,
      hint: t("midi.keepDupPatternsHint"),
    }],
    okLabel: t("common.import"),
  });
  if (!choice) return;
  // A typed BPM outranks the select: it is the more specific answer, and it is
  // the only one that helps when the events carry no evidence of the mistake.
  let realign = choice.realign === "auto" ? "auto" : null;
  const typedBpm = String(choice.realignBpm ?? "").trim();
  if (typedBpm !== "") {
    const bpm = Number(typedBpm);
    if (!Number.isFinite(bpm) || bpm < 15 || bpm > 800) {
      $("stFile").textContent = t("midi.realignBadBpm", { bpm: typedBpm });
      return;
    }
    realign = bpm;
  }
  const sf2 = choice.sf === "bundled" ? await getBundledSoundfont()
    : choice.sf.startsWith("lib:") ? await loadSoundfont(choice.sf.slice(4)).catch(() => null)
    : await pickUserSoundfont({ archives: true }).catch((err) => {
      $("stFile").textContent = t("status.importFailed", { name: file.name, err: err.message });
      return null;
    });
  if (!sf2) { $("stFile").textContent = t("midi.cancelled"); return; }
  await loadBytes(file.name, new Uint8Array(await file.arrayBuffer()),
    {
      sf2, saveToOpfs: toOpfs, folder, rpb: choice.rpb,
      trimPatches: choice.trim === true,
      stereoSamples: choice.stereo === true,
      keepDuplicatePatterns: choice.nodedup === true,
      realign,
      quantise: choice.quantise,
    });
}
$("importMidiBtn").addEventListener("click", () => importMidiInteractive());
/** Load the first file of a picked/dropped set, pairing an AdLib song with a
 *  .BNK dropped alongside it — the two halves of one .ims arrive together far
 *  more often than not, and the bank is what makes the song audible. */
async function loadFileSet(files) {
  let list = [...files];
  // A sound archive is no project but a soundfont ready to play: it goes into
  // the soundfont library as it is, and the library is shown.
  const archives = list.filter((f) => /\.tsar(\.gz)?$/i.test(f.name));
  if (archives.length) {
    list = list.filter((f) => !archives.includes(f));
    const taken = await addSoundfontFiles(archives, {
      confirmReplace: (title) => showModal({ title: t("sf.replaceAsk", { name: title }), okLabel: t("sf.replace") }),
    });
    if (taken) {
      showView("files");
      viewNamed("files")?.setTab("soundfonts");
    }
    if (list.length === 0) return;
  }
  const bnk = list.find((f) => /\.bnk$/i.test(f.name));
  const bank = bnk
    ? { name: bnk.name, bytes: new Uint8Array(await bnk.arrayBuffer()) }
    : null;
  const song = list.find((f) => f !== bnk);
  if (!song) {
    // A bank on its own is not a project: keep it for the songs to come.
    if (bank && rememberBank(bank)) $("stFile").textContent = t("bank.remembered", { name: bank.name });
    return;
  }
  await loadBytes(song.name, new Uint8Array(await song.arrayBuffer()), { bank });
}

$("fileInput").addEventListener("change", async (e) => {
  await loadFileSet(e.target.files);
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  await loadFileSet(e.dataTransfer.files);
});
// Set once the app has asked "Discard unsaved changes?" itself and been told
// yes (item 375): the leave that follows is that answer, so the browser's own
// "Leave this page?" must not ask it a second time.
let leaveConfirmed = false;
window.addEventListener("beforeunload", (e) => {
  if (store.doc?.dirty && !leaveConfirmed) e.preventDefault();
});

/** An op moved a song's notation (a Retune, its undo or its redo, item 393):
 *  the page's preset and the keyboard's layout follow the current song's. */
function followSongNotation(dirty) {
  if (!dirty.some((tg) => tg.kind === "songNotation" && tg.song === store.songIndex)) return;
  const notation = store.doc.meta.songMeta[store.songIndex]?.notation ?? 120;
  store.pitchPreset = presetForNotation(notation, store.doc);
  keymapLib.applyForPreset(store.pitchPreset, notation);
  store.emit("doc"); // every note is spelled anew, and the Project view's selector moved
}

function selectSong(index) {
  store.songIndex = Math.min(Math.max(index, 0), store.doc.songs.length - 1);
  store.clearMutes(); // per-song state (taut finishLoadCommon)
  store.clearFx2();
  store.cursor = { row: 0, ch: 0, sub: 0, nib: 0 };
  store.pitchPreset = presetForNotation(store.doc.meta.songMeta[store.songIndex]?.notation ?? 120, store.doc);
  keymapLib.applyForPreset(store.pitchPreset,
    store.doc.meta.songMeta[store.songIndex]?.notation ?? 120);
  if (store.audio) {
    store.audio.stop(0);
    store.sync = new DocSync(store.audio, store.doc, store.songIndex);
    store.sync.loadAll();
  }
  store.emit("doc");
  updateStatus();
}

// Edit song `index`'s own metadata — offered per-row on the Project tab's song
// list. All three sMet strings, since a project of several songs is exactly
// where a per-song composer and copyright mean something; the write goes
// through ProjectView.changeSongMeta so there is one code path. The inputs show
// the DECODED text; changeSongMeta re-escapes on save.
async function editSongInteractive(index) {
  if (!store.doc) return;
  const sm = store.doc.meta.songMeta[index];
  const result = await showModal({
    title: t("song.editTitle", { n: index }),
    fields: [
      { name: "name", label: t("files.name"), value: unescapeName(sm?.name ?? "") },
      { name: "composer", label: t("song.composer"), value: unescapeName(sm?.composer ?? "") },
      { name: "copyright", label: t("song.copyright"), value: unescapeName(sm?.copyright ?? "") },
    ],
    okLabel: t("common.apply"),
  });
  if (result === null) return;
  viewNamed("project").changeSongMeta({
    name: result.name, composer: result.composer, copyright: result.copyright,
  }, index);
  updateStatus();
}

// Project view add/remove-song: switch to the target song.
store.on("songs", (payload) => selectSong(payload?.select ?? store.songIndex));
store.on("doc", updateStatus); // keep the dirty dot in sync on doc-level edits
// The Radar and Binaural buttons appear with the song's surround model — which
// arrives on a load ("doc") and can be switched in the Project view ("edit").
store.on("doc", refreshToolbox);
store.on("edit", refreshToolbox);

// ── views ──
// EVERY view can be open twice (item 148.1) — one copy per split pane, each
// with its own host element, scroll position and selection, so two Timelines
// can sit at different bars of the same song. That is why nothing here is a
// singleton any more: the shell builds a view through VIEW_SPEC, once per
// pane that asks for it, and reaches copies through viewNamed/eachView.
const jam = new JamKeyboard(store);
// The jam keyboard's layout library (item 187). An app preference, so it is
// built before any view and restored from storage at boot — the keyboard has
// to play the right notes from the first keystroke, document or no document.
const keymapLib = new KeymapLibrary(store);
window.__microtoneEnsureAudio = ensureAudio; // pattern preview needs lazy audio

/** New instrument from a pooled sample (item 40): adopt it + jump to it. */
function adoptNewInstrument(slot) {
  jam.currentInst = slot;
  eachView("instruments", (v) => { v.selected = slot; });
  store.emit("instsel");
  showView("instruments");
  updateStatus();
}

/**
 * Load one of the bundled demo songs (item 163). Half a megabyte over the
 * network, so it gets a real progress bar rather than a silent pause; the
 * bytes then go through the ordinary load path, which means the
 * discard-unsaved-work prompt applies exactly as it does to any other open.
 *
 * Nothing is written to OPFS: a demo is fetched from assets/ every time, and
 * only a Save the user asks for makes a local copy.
 */
async function loadDemo(entry) {
  const progress = showProgress(t("demos.loading", { title: entry.title ?? entry.file }));
  let bytes;
  try {
    bytes = await fetchDemo(entry, (f) => progress.set(f));
  } catch (err) {
    progress.fail(t("demos.loadFail", { title: entry.title ?? entry.file }));
    console.error(`DEMO: ${entry.file} failed`, err);
    return;
  }
  progress.done();
  await loadBytes(entry.file, bytes, { quietUpgrade: true });
}

/** Welcome screen (item 104) — the Timeline tab's content before a project is
 *  loaded. Everything it offers is an existing entry point, wired here rather
 *  than re-implemented. */
const WELCOME_HOOKS = {
  newProject: () => newProject(),
  open: openFilePicker,
  importMidi: () => importMidiInteractive(),
  openRecent: async (path) => loadPath(path, await opfs.read(path)),
  browseFiles: () => showView("files"),
  help: () => showHelp(),
  openDemo: (entry) => loadDemo(entry),
};

/** The notes the song has sounding on the Timeline cursor's row, for the
 *  Calculator (item 513): each lane's, drums left out. */
function cursorNotes() {
  const loc = store.doc && viewNamed("timeline")?.locate(store.cursor.row);
  if (!loc) return [];
  const out = [];
  for (let ch = 0; ch < store.doc.channelCount; ch++) {
    const { note, inst } = soundingAt(store.song, ch, loc.entry.cue, loc.rowInCue);
    if (note !== 0 && !store.doc.isDrumKit(inst)) out.push(note);
  }
  return out;
}

/** The Notation Maker with a new notation in it, which a calculator's chain
 *  made. */
async function makeNotation(add) {
  const { showNotationMaker } = await import("./popups/notationmaker.js");
  await showNotationMaker(store, { jam, add });
}

/** The effectors a person keeps for every project (item 512). */
const effectorLib = new EffectorLibrary();

/**
 * How each view is built: the host element it draws into — `id` names the one
 * index.html already declares, which the FIRST copy reuses (those ids are what
 * the smoke tests address) — and how to construct it. `copy` is 0 for the
 * first and counts up through the copies the other panes build (up to three);
 * the Patterns view cares, since its per-column second-effect flags live in the
 * store keyed by pane index, and so does the Instruments view's Mixing tab.
 */
const VIEW_SPEC = {
  timeline: {
    host: { id: "timeline", tag: "canvas", cls: "view-canvas" },
    make: (el) => new TimelineView(store, el),
  },
  cues: {
    host: { id: "cuesCanvas", tag: "canvas", cls: "view-canvas" },
    make: (el) => new CuesView(store, el, { onVisual: (on) => setCueSheetVisual(on) }),
  },
  pattern: {
    host: { id: "patternHost" },
    make: (el, copy) => new PatternView(store, el, jam, { fx2Base: copy * FX2_BASE_STEP }),
  },
  samples: {
    host: { id: "samplesHost" },
    make: (el) => new SamplesView(store, el, { onNewInstrument: adoptNewInstrument }),
  },
  instruments: {
    host: { id: "instrumentsHost" },
    make: (el, copy) => new InstrumentsView(store, el, jam, copy),
  },
  mastering: {
    host: { id: "masteringHost" },
    make: (el) => new MasteringView(store, el),
  },
  project: {
    host: { id: "projectHost" },
    make: (el) => new ProjectView(store, el, {
      editSong: (i) => editSongInteractive(i),
      selectSong,
      jam, // the Notation Maker's MOS workshop auditions on it
    }),
  },
  files: {
    host: { id: "filesHost", cls: "files-host" },
    make: (el) => new FilesView(store, el, {
      openBytes: (name, bytes, opts) => loadBytes(name, bytes, opts),
      currentDoc: () => ({ doc: store.doc, fileName: store.fileName }),
      songIndex: () => store.songIndex,
      importMidi: (folder) => importMidiInteractive({ toOpfs: true, folder }),
      editSong: (i) => editSongInteractive(i),
      openDemo: (entry) => loadDemo(entry),
      // A stored pack imported from the File view's Instruments tab: show it.
      showInstruments: (slot) => adoptNewInstrument(slot),
    }),
  },
  effectors: {
    host: { id: "effectorsHost" },
    make: (el) => new EffectorsView(store, el, jam, effectorLib),
  },
  calculator: {
    host: { id: "calculatorHost" },
    make: (el, copy) => new CalculatorView(store, el, jam, { copy, cursorNotes, makeNotation }),
  },
  keymap: {
    host: { id: "keymapHost" },
    make: (el) => new KeymapView(store, el, keymapLib, jam),
  },
  motif: {
    host: { id: "motifHost" },
    make: (el) => new MotifView(store, el, {
      loadBuilt: (name, bytes) => loadBytes(name, bytes, { fromMotif: true }),
    }),
  },
  settings: {
    host: { id: "settingsHost" },
    make: (el) => new SettingsView(store, el),
  },
};

// Fixtures that stay single whatever the split does: the instrument lookup is
// one panel the shell docks to the left of whichever pane holds a grid (item
// 168), and the master strip sits beside the whole split.
const instLookup = new InstLookup(store, jam, $("instLookup"), () => updateStatus());
// The active layout, drawn under whichever pane holds a grid (item 187).
const keymapBar = new KeymapBar(store, jam, $("keymapBar"), () => updateStatus(), enterCapNote);
const masterStrip = new MasterStrip(store, $("masterStrip"));
masterStrip.onToggle = () => refreshToolbox();

/** Toolbox buttons that depend on the document, not on the view. */
function refreshToolbox() {
  const surround = (store.doc?.songs[store.songIndex]?.surroundModel ?? 0) !== 0;
  // Every song has a pan space to place things in: the Panner draws a stereo
  // song's as a half-circle, so only the surround-only toggles follow the model.
  $("tbPanner").hidden = !store.doc;
  $("tbToSample").hidden = !store.doc;
  $("tbRadar").hidden = !surround;
  $("tbRadar").textContent = t(store.surroundMeters ? "toolbox.radarOn" : "toolbox.radarOff");
  $("tbBinaural").hidden = !surround;
  $("tbBinaural").textContent = t(store.binaural ? "toolbox.binauralOn" : "toolbox.binauralOff");
  $("tbBinaural").classList.toggle("active", store.binaural);
  // Second effect column (§5.5): only a format-v3 project HAS one, and the
  // button is the all-lanes switch — the per-lane one is on the lane
  // header's right-click menu (Timeline) and each column's E2 button (Patterns).
  refreshFx2Btn();
  // Master strip (item 98) — a Timeline fixture, so the button only means
  // anything while a pane is showing one (item 148).
  $("tbMaster").hidden = !store.viewOpen("timeline");
  // The last group's separator goes when the whole group has (a Patterns
  // view on its own, in a stereo song).
  $("tbMasterSep").hidden = $("tbMaster").hidden && $("tbBinaural").hidden;
  refreshCellsBtn();
  refreshScopeBtn();
  // A plain "Master", lit while the strip is open — as Instruments is at the
  // toolbox's other end (item 324).
  $("tbMaster").classList.toggle("active", masterStrip.visible);
}

// The views that mean something with nothing loaded: the Timeline (which is
// where the welcome screen lives), the File tab (browse OPFS, import
// something) and the Keymap tab, which edits a preference rather than a song
// and previews against 12-TET until one is open (as the Calculator does). Item 104.1 — before this,
// going to the File tab with no document was a one-way trip, because the
// Timeline tab was as inert as the rest.
const NO_DOC_VIEWS = ["timeline", "files", "keymap", "calculator", "motif", "settings"];

/** The Settings tab: the desktop's since item 336 (its audio host, item 379's
 *  MIDI), the website's as well since item 412 — the same categories in both,
 *  each saying what is the browser's to choose where it is. */
const SETTINGS_TAB = true;

/** Is this view reachable at all right now? (The dead-end tabs say so rather
 *  than silently swallowing the click — item 104.1.) */
function viewEnabled(name) {
  if (name === "settings") return SETTINGS_TAB;
  return !!store.doc || NO_DOC_VIEWS.includes(name);
}

/** paneViews[i] holds pane i's copy of each view it has ever shown, as
 *  {el, els, obj} (+ the welcome screen on a Timeline entry). */
const paneViews = Array.from({ length: MAX_PANES }, () => new Map());
/** …and how many copies of each view exist, so a second one knows it is one. */
const viewCopies = new Map();

// The view area: one to four panes, each with its own tabs (items 148, 335).
const split = new SplitView($("splitHost"), {
  onChange: (how) => applyViews(how),
  // The rest of applyViews waits for the press to end (see _pressFocus).
  onFocus: () => { store.view = split.view; },
  enabled: viewEnabled,
  onAdopt: (from, to, name) => adoptPaneView(from, to, name),
});

/** The element a view draws into. The first copy takes the one index.html
 *  declares; a second gets an id-less twin in its own pane's stage. */
function hostFor(stage, spec, first) {
  if (first) return $(spec.id);
  const el = document.createElement(spec.tag ?? "div");
  el.className = spec.cls ?? "view-dom";
  el.hidden = true;
  stage.appendChild(el);
  return el;
}

function makeView(name, stage, copy) {
  const spec = VIEW_SPEC[name];
  const el = hostFor(stage, spec.host, copy === 0);
  const entry = { el, els: [el], obj: spec.make(el, copy) };
  if (name === "timeline") {
    // The welcome screen is what the Timeline shows before a project is loaded
    // (item 104), so it belongs to the Timeline's pane and travels with it.
    entry.welcomeEl = hostFor(stage, { id: "welcomeHost" }, copy === 0);
    entry.welcome = new WelcomeView(store, entry.welcomeEl, WELCOME_HOOKS);
    entry.els.push(entry.welcomeEl);
  }
  return entry;
}

/** Pane `pane`'s copy of `name`, built on first use. */
function ensureView(pane, name) {
  const existing = paneViews[pane].get(name);
  if (existing) return existing;
  const copy = viewCopies.get(name) ?? 0;
  viewCopies.set(name, copy + 1);
  const entry = makeView(name, split.stage(pane), copy);
  paneViews[pane].set(name, entry);
  return entry;
}

/** Move a view's copy (and its host elements) between panes — what closing
 *  pane 0 does, so the survivor you keep is the one you were looking at. */
function adoptPaneView(from, to, name) {
  const entry = paneViews[from].get(name);
  if (!entry) return;
  const displaced = paneViews[to].get(name) ?? null;
  paneViews[to].set(name, entry);
  if (displaced) paneViews[from].set(name, displaced);
  else paneViews[from].delete(name);
  for (const el of entry.els) split.stage(to).appendChild(el);
  if (displaced) for (const el of displaced.els) split.stage(from).appendChild(el);
  entry.obj.rehost?.();       // a canvas measures whichever stage it is in now
  displaced?.obj.rehost?.();
}

/** The copy of `name` the keyboard is talking to: the focused pane's when that
 *  pane is showing it, else the first other pane's that is, else the first
 *  copy (which always exists — pane 0 builds all of them at boot, so the
 *  smoke tests can drive a view that is not on screen). */
function viewNamed(name) {
  if (split.paneView(split.focus) === name) return paneViews[split.focus].get(name).obj;
  const i = split.paneOf(name);
  if (i >= 0) return paneViews[i].get(name).obj;
  for (const map of paneViews) { const e = map.get(name); if (e) return e.obj; }
  return null;
}
/** The Timeline copy you are working in (item 381): the focused pane's, else
 *  the one focused last while it is still on screen, else the first shown.
 *  Goto (Ctrl+G) moves this copy alone; Find still centres every copy. Kept
 *  as the VIEW, not a pane number: closing a pane moves views between panes.
 *  Called every frame, so "focused last" is caught as the keyboard moves. */
let activeTimelineView = null;
function activeTimeline() {
  const shown = (v) => {
    for (let i = 0; i < paneViews.length; i++) {
      if (split.paneView(i) === "timeline" && paneViews[i].get("timeline")?.obj === v) return true;
    }
    return false;
  };
  if (split.paneView(split.focus) === "timeline") {
    activeTimelineView = paneViews[split.focus].get("timeline")?.obj ?? null;
  } else if (!activeTimelineView || !shown(activeTimelineView)) {
    const i = split.paneOf("timeline");
    activeTimelineView = i >= 0 ? paneViews[i].get("timeline")?.obj ?? null : null;
  }
  return activeTimelineView;
}
/** Every copy of `name` that exists, shown or not — invalidations, rebuilds. */
function eachView(name, fn) {
  for (const map of paneViews) { const e = map.get(name); if (e) fn(e.obj, e); }
}
/** …and only the copies a pane is actually showing — re-renders. */
function eachOpenView(name, fn) {
  for (let i = 0; i < paneViews.length; i++) {
    const e = split.paneView(i) === name ? paneViews[i].get(name) : null;
    if (e) fn(e.obj, e);
  }
}
/** Repaint every grid copy: record mode, theme, canvas font, the raw-note and
 *  panner toggles — all of them change what a grid draws, in any pane. */
function invalidateGrids() {
  for (const name of ["timeline", "cues", "pattern"]) eachView(name, (v) => v.invalidate());
}

// Pane 0 gets all eight up front, the way the shell always built them: the
// hosts are in index.html already, several views are driven before they are
// first shown (the smoke tests, the language switch), and it keeps "the first
// copy" a fixed, predictable thing.
for (const name of VIEWS) ensureView(0, name);

/** Go to a view: the pane already showing it takes the keyboard, otherwise the
 *  focused pane switches to it. (A tab CLICK goes through SplitView, which
 *  will happily give both panes the same view.) */
function showView(name) { split.reveal(name); }

/** A tab key (F1…F7, Shift+F7, F9, Shift+F9, Ctrl+, and a control surface's
 *  function keys): the FOCUSED pane switches to that tab, as clicking the tab
 *  in it would — even when another pane already shows the view. Jumping to
 *  that other pane instead (showView) took the keyboard away from the pane
 *  you were working in. */
function showTab(name) { split.setView(split.focus, name); }

// A soundfont converted in the background says so in a banner; its Show
// button comes here.
setShowLibrary(() => {
  showView("files");
  viewNamed("files")?.setTab("soundfonts");
});
// …and so does an instrument pack Export… saved into the library.
setShowInstrumentLibrary(() => {
  showView("files");
  viewNamed("files")?.setTab("instruments");
});

/** One view's show/hide, per pane copy. `on` = its pane is showing it. */
function applyEntry(name, entry, on) {
  const noDoc = !store.doc;
  if (name === "timeline") {
    const welcome = on && noDoc;
    entry.welcomeEl.hidden = !welcome;
    welcome ? entry.welcome.show() : entry.welcome.hide();
    entry.el.hidden = !on || noDoc;
    if (on && !noDoc) entry.obj.resize();
    return;
  }
  entry.el.hidden = !on;
  switch (name) {
    case "cues": if (on) entry.obj.resize(); break;
    case "files": if (on) entry.obj.refresh(); break;
    default: on ? entry.obj.show() : entry.obj.hide(); break;
  }
}

/**
 * Reflect the pane layout onto the views: build what a pane now needs, then
 * show/hide every copy that exists. Driven by "is THIS pane showing it", so
 * the same view being open in both panes is just two copies both on. Runs
 * after every split change; everything in it is idempotent.
 *
 * `focusOnly`: only the keyboard moved between panes, so no pane shows
 * anything new and the views are left alone — several rebuild their DOM on
 * show (the Instruments, Project and Samples views), which would replace the
 * text box the press into that pane had just focused, and the first click
 * into it would be lost. The docking below still follows the focus.
 */
function applyViews({ focusOnly = false } = {}) {
  const noDoc = !store.doc;
  const open = split.views; // one or two view names, in pane order
  store.views = open;
  store.view = split.view;
  const has = (v) => open.includes(v);

  for (let i = 0; i < paneViews.length && !focusOnly; i++) {
    const shown = split.paneView(i);
    if (shown) ensureView(i, shown);
    for (const [name, entry] of paneViews[i]) applyEntry(name, entry, name === shown);
  }
  // The instrument lookup docks against a GRID (item 168) — hand it to the
  // focused pane when that is one, else to whichever pane holds a grid at
  // all. Prepended, not appended: it is the flex row's LEFT-most sibling of
  // stage(i), same as the master strip's own right-hand edge.
  const gridPane = store.view === "timeline" || store.view === "pattern"
    ? split.focus
    : Math.max(split.paneOf("timeline"), split.paneOf("pattern"));
  if (gridPane >= 0) {
    const dockHost = split.dockHost(gridPane);
    if ($("instLookup").parentElement !== dockHost) dockHost.prepend($("instLookup"));
    // …and the keymap strip under the whole of that pane, so it spans the grid
    // rather than taking width off its side.
    const paneRoot = split.paneRoot(gridPane);
    if ($("keymapBar").parentElement !== paneRoot) paneRoot.append($("keymapBar"));
  }
  keymapBar.applyVisibility();

  $("toolbox").hidden = !(has("timeline") || has("pattern")) || noDoc;
  refreshToolbox();
  // The cursor is shared, but a narrow cell shows only some of its columns
  // (item 254) and each Timeline has its own width (item 381): the one taking
  // the keyboard seats the cursor on a column it shows.
  if (store.view === "timeline" && store.doc) {
    const c = store.cursor, was = `${c.sub},${c.nib}`;
    paneViews[split.focus].get("timeline")?.obj.seatCursor();
    if (`${c.sub},${c.nib}` !== was) store.emit("cursor");
  }
  $("placeholder").hidden = true;
  store.emit("view");
}

// ── transport ──
async function playFrom(cue, row) {
  if (!store.doc) return;
  scrubbing = false; // a play is a play: scrub mode's stop leaves it alone (item 389)
  await ensureAudio(); // guarantees store.sync exists for the loaded doc
  store.sync.flushPatterns();
  // The song's own starting tempo, speed and volumes — where the chase sets
  // out from, and what the last play's T / A / V had moved (item 215).
  const song = store.song;
  store.audio.setBPM(0, song.bpm);
  store.audio.setTickRate(0, song.tickRate > 0 ? song.tickRate : 6);
  store.audio.setSongGlobalVolume(0, song.globalVolume);
  store.audio.setSongMixingVolume(0, song.mixingVolume);
  // Every lane as the song leaves it at (cue, row), not at its defaults.
  store.audio.chaseTrackerRow(0, cue, row);
  store.audio.play(0);
}

/** Where a "play from cue"/"play from cursor" starts, honouring the active
 *  view. The Cues view drives its OWN row cursor (item 39) — the Timeline
 *  cursor doesn't move while you navigate cues, so playing from the Timeline
 *  cursor there ignored the selected cue. Every other view maps the Timeline
 *  cursor's absolute row to its cue/row. Clamped to the materialised cue list. */
function playCursor() {
  if (store.view === "cues") {
    const nCues = store.song?.cues.length ?? 0;
    const cue = Math.min(Math.max(viewNamed("cues").cursor.cue, 0), Math.max(nCues - 1, 0));
    return { cue, row: 0 };
  }
  const loc = viewNamed("timeline").locate(store.cursor.row);
  return { cue: loc ? loc.entry.cue : 0, row: loc ? loc.rowInCue : 0 };
}

// The transport's keys. ▶ starts where Enter does and |◀ goes to the first row
// — both also while the song plays, as a control surface's do.
$("firstBtn").addEventListener("click", () => surfaceGoTo(0));
$("cueBtn").addEventListener("click", () => playFrom(playCursor().cue, 0));
$("playBtn").addEventListener("click", () => { const p = playCursor(); playFrom(p.cue, p.row); });
$("stopBtn").addEventListener("click", () => store.audio?.stop(0));
// Follow: a lamp pushbutton in the transport, lit while the grids scroll
// with the playhead. Its label is static text, relabelled by applyDom. Each
// pane has a Follow of its own (item 381) — two Timelines, one scrolling and
// one held — and the lamp shows and sets the FOCUSED pane's; the frame loop
// relights it as the keyboard moves. `store.follow` reads and writes the same.
const followLamp = lampButton({ label: t("topbar.follow"), on: split.follow, onChange: (on) => { split.follow = on; } });
followLamp.button.id = "follow";
followLamp.button.querySelector(".lamp-text").dataset.i18n = "topbar.follow";
$("follow").replaceWith(followLamp.button);
Object.defineProperty(store, "follow", {
  get: () => split.follow,
  set: (on) => { split.follow = on; followLamp.setOn(split.follow); },
  configurable: true,
  enumerable: true,
});

/** A keymap strip cap, clicked in record mode (item 207): note entry into the
 *  grid the strip is docked under, which the click has already handed the
 *  keyboard (the split's capture-phase pointerdown). True when it entered. */
function enterCapNote(code) {
  if (!store.record) return false;
  const entered = store.view === "timeline" ? viewNamed("timeline").enterCapNote(code, jam)
    : store.view === "pattern" ? viewNamed("pattern").enterCapNote(code)
    : false;
  if (entered) updateStatus();
  return entered;
}

function setRecord(on) {
  store.record = on;
  $("recBtn").classList.toggle("on", on);
  invalidateGrids();
  updateHint(); // record mode changes the grid-view hint (item 78)
}
$("recBtn").addEventListener("click", () => setRecord(!store.record));
$("undoBtn").addEventListener("click", () => store.undo?.undo());
$("redoBtn").addEventListener("click", () => store.undo?.redo());

// ── About (brand click) ──
$("brandBtn").addEventListener("click", () => showAbout());

// ── reload (refresh the page back to the initial state) ──
$("reloadBtn").addEventListener("click", async () => {
  if (store.doc?.dirty && !(await showConfirm(t("confirm.discard")))) return;
  leaveConfirmed = true;
  location.reload();
});

// ── on-screen help (mirrors the '?' key; works regardless of view/doc) ──
$("helpBtn").addEventListener("click", () => showHelp());

// ── UI scale (items 198.4, 510: chosen in Settings) ──
// The browser's own Ctrl+± cannot be driven from a page, so this is the app
// scaling itself: one `zoom` on the root, which takes the grids, the chrome
// and the popups with it. Every canvas re-measures on the way through (their
// backing stores carry the factor, see zoom.js).
onZoomChange(() => {
  refitTopbar();
  // The root's layout width really does change, so most canvases are woken by
  // their own ResizeObserver — but one whose host did not move (a fixed-size
  // popup canvas) would keep a stale backing store, so re-measure everything.
  for (const name of VIEWS) eachView(name, (v) => v.resize?.());
  invalidateGrids();
});

// ── the language (chosen in Settings, applied live — no reload; item 29) ──
// Re-apply the imperatively-set (non data-i18n) labels + re-render dynamic views.
onLangChange(() => {
  refreshAudioBadge();
  $("tbRaw").textContent = t(store.rawNoteView ? "toolbox.rawOn" : "toolbox.rawOff");
  refreshGhostsBtn();
  refreshPitchPlotBtn();
  refreshKeymapBarBtn();
  split.refresh();  // the panes' split/close button titles (item 148)
  refreshToolbox(); // the other imperatively-labelled toolbox buttons
  eachView("pattern", (v) => v.buildBar());
  palette.refresh();
  instLookup.render();
  for (const name of ["samples", "instruments", "project", "files", "effectors", "calculator", "keymap", "settings"]) {
    eachOpenView(name, (v) => v.refresh());
  }
  // The Mastering view's labels are all built at rebuild time (item 178).
  eachOpenView("mastering", (v) => v.rebuild());
  eachView("motif", (v) => v.applyLabels());
  updateStatus();
  refitTopbar();
});

// ── the theme (chosen in Settings) ──
// The Warmth edition announces itself every time it is switched on, the way
// the plugins it parodies do. A boot INTO warmth happens before this listener
// exists, so the bottom of the file catches that one.
onThemeChange((name) => { if (name === WARMTH) showWarmthSplash(); });
onThemeChange(() => {
  // repaint every canvas + refresh DOM views that cache colours implicitly
  refreshCanvasFont(); // --cv-font could be themed too
  invalidateGrids();
  eachOpenView("samples", (v) => v.refresh());
  eachOpenView("instruments", (v) => v.renderPanel());
});

// ── the person's settings (item 412) ──
// The Settings tab writes them (prefs.js); what they change on screen
// follows here, at once. Those that are read when a thing is drawn (the
// Sample Lab in the Samples view, the layers laid open, minifying on import)
// only need the views that draw them redrawn.
onPrefChange((id, value) => {
  switch (id) {
    case "interface.theme":
      if (currentTheme() !== value) applyTheme(value);
      break;
    case "interface.language":
      changeLang(value); // swaps the strings, applyDom, and fires onLangChange
      break;
    case "interface.scale":
      setUiZoom(value);
      break;
    case "interface.narrow_arguments":
      setNarrowArguments(value);
      // every column after the note has moved: a block selection's band
      // means nothing any more, and the grids are laid out again
      eachView("timeline", (v) => v.cellsChanged());
      eachView("pattern", (v) => { v.layout(); v.invalidate(); }); // more panes may fit
      store.emit("cursor");
      break;
    case "interface.second_effect":
      store.fx2Default = value;
      if (store.doc) store.setAllFx2(value);
      break;
    case "interface.wavescopes":
      if (store.laneScope !== value) setLaneScope(value);
      break;
    case "interface.cue_sheet":
      // Nothing now: it is what the next session or the next file starts with
      // (resetCueSheet), and the sheet on screen is the header switch's.
      break;
    case "interface.sample_lab":
      eachOpenView("samples", (v) => v.refresh());
      break;
    case "interface.flat_layers":
      eachOpenView("instruments", (v) => v.renderPanel());
      break;
    default: break;
  }
});

// ── canvas grid webfont (--cv-font) ──
// Canvas text never triggers a webfont download on its own; force-load the
// faces at the sizes the grids draw (12px timeline/cues, 13px patterns) and
// repaint once the real font is in (early paints show the fallback stack).
loadCanvasFonts([13, 14], () => invalidateGrids());

// ── toolbox (Timeline / Patterns) ──
$("tbRetune").addEventListener("click", () => viewNamed("project").openRetune());
store.rawNoteView = false;
$("tbRaw").textContent = t("toolbox.rawOff");
function toggleRawNotes() {
  store.rawNoteView = !store.rawNoteView;
  $("tbRaw").textContent = t(store.rawNoteView ? "toolbox.rawOn" : "toolbox.rawOff");
  $("tbRaw").classList.toggle("active", store.rawNoteView);
  invalidateGrids();
}
$("tbRaw").addEventListener("click", toggleRawNotes);
// Ghost cells — the pattern-ditto repeats AND the bend trails, one switch for
// both: each says "nothing is written here, but this is what plays", and a
// reader who wants the grid to show only what was typed wants neither. ON by
// default; the state itself lives in the Store, so a view built before this
// runs already has it.
function refreshGhostsBtn() {
  const btn = $("tbGhosts");
  btn.textContent = t(store.ghosts ? "toolbox.ghostsOn" : "toolbox.ghostsOff");
  btn.classList.toggle("active", store.ghosts);
}
refreshGhostsBtn();
$("tbGhosts").addEventListener("click", () => {
  store.ghosts = !store.ghosts;
  refreshGhostsBtn();
  invalidateGrids();
});
// Absolute-pitch plot (item 198.5) — the melodic contour drawn behind the note
// and instrument cells, with a register tab in their left gutter. ON by
// default since item 324 (it was off: "what shape did I write" turned out to
// be a question asked most of the time).
//
// REMEMBERED, unlike the other drawing toggles: a preference you have to
// re-assert every visit is not a preference. Per browser, like the theme and
// the zoom, and never part of a song. Only "off" is stored ("0"); the "1" an
// earlier version stored for "on" reads as on, as nothing does.
const PITCH_PLOT_KEY = "microtone-pitchplot";
try {
  store.pitchPlot = localStorage.getItem(PITCH_PLOT_KEY) !== "0";
} catch { /* private mode — it simply starts on, as it would anyway */ }
function refreshPitchPlotBtn() {
  const btn = $("tbPitchPlot");
  btn.textContent = t(store.pitchPlot ? "toolbox.pitchPlotOn" : "toolbox.pitchPlotOff");
  btn.classList.toggle("active", store.pitchPlot);
}
refreshPitchPlotBtn();
$("tbPitchPlot").addEventListener("click", () => {
  store.pitchPlot = !store.pitchPlot;
  try {
    if (store.pitchPlot) localStorage.removeItem(PITCH_PLOT_KEY); // on is the default: store nothing
    else localStorage.setItem(PITCH_PLOT_KEY, "0");
  } catch { /* private mode */ }
  refreshPitchPlotBtn();
  invalidateGrids();
});
// Narrow Timeline cells (item 254): full, two slots, one — for watching a
// 32- or 64-lane song whole rather than a handful of its lanes. Remembered
// per browser like the pitch plot, and like it never part of a song. Each
// Timeline copy has its own (item 381): the button shows and steps the active
// one's, and the width chosen last is what the browser keeps and what a new
// copy starts on.
const CELLS_KEY = "microtone-timelinecells";
try {
  const m = Number(localStorage.getItem(CELLS_KEY));
  store.timelineCells = m >= 0 && m < CELL_MODES ? m | 0 : 0;
} catch { /* private mode — full cells, as anyway */ }
// any built before this ran
eachView("timeline", (v) => { v.cells = store.timelineCells; v.cellsChanged(); v.resize(); });
/** The Timeline copy the Cells button is for: the active one. */
const cellsTimeline = () => activeTimeline() ?? viewNamed("timeline");
function refreshCellsBtn() {
  const btn = $("tbCells");
  btn.hidden = !store.viewOpen("timeline");
  const mode = cellsTimeline()?.cells ?? store.timelineCells;
  btn.textContent = t(["toolbox.cellsFull", "toolbox.cellsTwo", "toolbox.cellsOne", "toolbox.cellsMini"][mode]);
  btn.classList.toggle("active", mode !== 0);
}
/** Step the active Timeline's Cells width by `dir`: a click goes on to the
 *  next, a right-click back to the one before (item 377), round the ends
 *  either way. Another Timeline on screen keeps its own. */
function stepCells(dir) {
  const v = cellsTimeline();
  if (v) setCells(v, (v.cells + dir + CELL_MODES) % CELL_MODES);
}
/** Mini and back: the active Timeline to mini cells, or from mini back to the
 *  width it had before (full, if it was never anything else). A control
 *  surface's Global View. */
function toggleMiniCells() {
  const v = cellsTimeline();
  if (!v) return;
  if (v.cells === CELLS_MINI) setCells(v, v.cellsBeforeMini ?? 0);
  else { v.cellsBeforeMini = v.cells; setCells(v, CELLS_MINI); }
}
function setCells(v, mode) {
  v.cells = mode;
  store.timelineCells = v.cells;
  try {
    if (store.timelineCells !== 0) localStorage.setItem(CELLS_KEY, String(store.timelineCells));
    else localStorage.removeItem(CELLS_KEY);
  } catch { /* private mode */ }
  refreshCellsBtn();
  // Every column has moved and the header may be shorter: re-measure.
  v.cellsChanged();
  v.resize();
  store.emit("cursor"); // the cursor may now stand on another column
}
$("tbCells").addEventListener("click", () => stepCells(1));
$("tbCells").addEventListener("contextmenu", (e) => {
  e.preventDefault();
  stepCells(-1);
});
refreshCellsBtn();
// The visual cue sheet (item 397): the Cues view as blocks a pixel per row
// rather than lines of pattern numbers, switched in the view's own header
// corner (the toolbox is not there with the Cues view alone). One state for
// every Cues copy, never part of a song and never remembered: Settings → User
// interface's "Cues view at the start" (item 412) says what a session and each
// file begin with, and neither changes the other after that (item 506).
function setCueSheetVisual(on) {
  store.cueSheetVisual = on;
  eachView("cues", (v) => v.setVisual(on));
}
/** Back to the sheet the person's setting starts with: a session, a file. */
function resetCueSheet() {
  setCueSheetVisual(pref("interface.cue_sheet") === "visual");
}
resetCueSheet(); // (any view built before this ran, too)
// Second effect column (§5.5) — hidden by default, because most songs never
// write one and it costs six characters of the widest column on screen. This
// button is the ALL-lanes switch: on when anything is showing it, and one
// click puts every lane and every pattern column back the other way.
function refreshFx2Btn() {
  const btn = $("tbFx2");
  const wide = store.doc?.wideCells === true;
  btn.hidden = !wide;
  const on = wide && store.fx2AllShown();
  btn.textContent = t(on ? "toolbox.fx2On" : "toolbox.fx2Off");
  btn.classList.toggle("active", on);
}
$("tbFx2").addEventListener("click", () => store.setAllFx2(!store.fx2AllShown()));
store.on("fx2", () => refreshFx2Btn());
// Lane wavescopes (item 358): a scope in every Timeline lane header, showing
// that lane's own signal. A diagnostic, so off unless Settings → User
// interface says to start with them (item 412); the button's own switch is
// not remembered. The engine's tap runs only while it is on.
function refreshScopeBtn() {
  const btn = $("tbScope");
  btn.hidden = !store.viewOpen("timeline");
  btn.textContent = t(store.laneScope ? "toolbox.scopeOn" : "toolbox.scopeOff");
  btn.classList.toggle("active", store.laneScope);
}
function setLaneScope(on) {
  store.laneScope = on;
  store.audio?.setLaneScope(store.laneScope);
  refreshScopeBtn();
  // the header got taller/shorter — every Timeline's row layout follows
  eachView("timeline", (v) => { v.resize(); v.invalidate(); });
}
$("tbScope").addEventListener("click", () => setLaneScope(!store.laneScope));
refreshScopeBtn();
// Surround radar (#998.6): expands every Timeline lane header into a
// top-down dial. Collapsed, the pan strip already shows that dial's horizontal
// shadow, so the toggle is "show me the other axis", not a different reading.
store.surroundMeters = false;
$("tbRadar").addEventListener("click", () => {
  store.surroundMeters = !store.surroundMeters;
  $("tbRadar").textContent = t(store.surroundMeters ? "toolbox.radarOn" : "toolbox.radarOff");
  $("tbRadar").classList.toggle("active", store.surroundMeters);
  // the header got taller/shorter — every Timeline's row layout follows
  eachView("timeline", (v) => { v.resize(); v.invalidate(); });
});
// Binaural monitoring (#998.3): the stereo fold cannot render height, and it
// mirrors the rear arc onto the front, so a surround song is monitored through
// a head model by DEFAULT — otherwise you would be authoring positions you
// cannot hear. Turning it off is how you check the downmix everyone else gets.
// (The default lives in the Store — audio bring-up reads it before this runs.)
$("tbBinaural").addEventListener("click", () => {
  store.binaural = !store.binaural;
  store.audio?.setMonitorMode(0, store.binaural ? 1 : 0);
  refreshToolbox();
});
// Spatial panner (#998.6) — the circle / sphere in a surround song, the front
// half-circle in a stereo one.
$("tbPanner").addEventListener("click", async () => {
  const { showPanner } = await import("./popups/panner.js");
  await showPanner(store, cursorCellTarget());
  invalidateGrids();
});
// To sample (item 242) — the Timeline's block, or the Patterns view's selection
// or whole pattern, rendered into a sample that one trigger then replaces. The
// grid the keyboard is in decides, else whichever grid is open.
$("tbToSample").addEventListener("click", async () => {
  if (!store.doc) return;
  const name = store.view === "timeline" || store.view === "pattern" ? store.view
    : store.viewOpen("timeline") ? "timeline" : "pattern";
  const { patternToSample } = await import("./pattosample.js");
  if (await patternToSample(store, viewNamed(name)?.renderSpec() ?? null)) invalidateGrids();
});
// Master strip (item 98): the mastering panel down the right-hand edge —
// vectorscopes, RMS/peak metering and the song's global-volume fader. Visible
// by default; hiding it also drops the engine's analysis tap.
$("tbMaster").addEventListener("click", () => {
  masterStrip.toggle();
  refreshToolbox();
});
// Quick instrument lookup toggle (persists per session).
// Keymap strip (item 187) — the layout drawn under the grid, off by default.
function refreshKeymapBarBtn() {
  const on = keymapBar.visible;
  $("tbKeymapBar").textContent = t(on ? "toolbox.keymapBarOn" : "toolbox.keymapBarOff");
  $("tbKeymapBar").classList.toggle("active", on);
}
refreshKeymapBarBtn();
$("tbKeymapBar").addEventListener("click", () => {
  keymapBar.toggle();
  refreshKeymapBarBtn();
});

$("tbInstList").classList.toggle("active", instLookup.visible);
$("tbInstList").addEventListener("click", () => {
  $("tbInstList").classList.toggle("active", instLookup.toggle());
});

// ── wheelable topbar controls (hover + wheel) ──
function onWheelCtl(id, fn) {
  $(id).addEventListener("wheel", (e) => {
    e.preventDefault();
    const d = e.deltaY !== 0 ? e.deltaY : e.deltaX;
    fn(d < 0 ? 1 : -1);
  }, { passive: false });
}
// Step the current (jam/entry) instrument by dir through the selectable
// (top-level) slots — never land on a metainstrument's sub-instrument (item 59).
// Wrap-free clamp at the ends. Shared by the topbar instCtl wheel and Alt+←/→.
function stepCurrentInst(dir) {
  if (!store.doc) return;
  const slots = store.doc.selectableInstrumentSlots();
  if (slots.length === 0) return;
  let i = slots.indexOf(jam.currentInst);
  if (i < 0) i = 0;
  else i = Math.min(Math.max(i + dir, 0), slots.length - 1);
  jam.currentInst = slots[i];
  updateStatus();
  store.emit("instsel");
}
// The input step: how many rows the cursor moves after a note or a finished
// field is entered — 0 keeps it where it is, for writing several columns of
// one row. [ ] and the wheel on the top bar's Step read-out.
const EDIT_STEP_MAX = 16;
function stepEditStep(dir) {
  store.editStep = Math.min(Math.max(store.editStep + dir, 0), EDIT_STEP_MAX);
  updateStatus();
}
onWheelCtl("octCtl", (dir) => { jam.octaveDelta(dir); store.emit("octave"); updateStatus(); });
onWheelCtl("instCtl", (dir) => stepCurrentInst(dir));
onWheelCtl("stepCtl", (dir) => stepEditStep(dir));

// Selection mode (the backtick): while it is on, every cursor movement —
// the arrows, Page/Home/End and the Shift+Ctrl(+Alt) jumps — extends the
// block instead, as though Shift were held. What it buys is the big jumps:
// Shift is already part of those chords, so without a mode there is no way to
// say "select as far as the next cue". Esc, or the backtick again, ends it;
// so does leaving the grids, where it would mean nothing.
store.selMode = false;
function setSelMode(on) {
  store.selMode = !!on;
  lightLamp("selModeLamp", store.selMode);
}
/** One of the display's two lamps (select, scrub). */
function lightLamp(id, on) {
  $(id).classList.toggle("lit", on);
  $(id).setAttribute("aria-pressed", String(on));
}
$("selModeLamp").addEventListener("click", () => { if (store.selMode || selView()) setSelMode(!store.selMode); });
store.on("view", () => { if (store.selMode && !selView()) setSelMode(false); });

// Scrub mode (item 389): the Timeline's cursor moves are LISTENED to — every
// row the up and down keys (held, they repeat) or a control surface's jog
// wheel take the cursor onto is played, so turning the wheel walks through the
// song by ear. Each step plays on from that row for about a row's time and
// stops when nothing follows; a step onto the row playback has just reached
// lets it run on, so a steady turn plays the song through. A song already
// playing (Enter, Play) is left alone. Ctrl+` or the surface's Scrub button
// switches it; the session's, not the song's.
store.scrub = false;
let scrubbing = false;  // the playing is the scrub's own
let scrubUntil = 0;     // …and it stops at this time (performance.now)
function setScrub(on) {
  store.scrub = !!on;
  lightLamp("scrubLamp", store.scrub);
  if (!store.scrub) endScrub();
}
function endScrub() {
  // Unconditionally: a play just asked for may not have reported itself yet
  // (the engine's playing flag arrives with its next snapshot).
  if (scrubbing) store.audio?.stop(0);
  scrubbing = false;
}
/** Hear the song at absolute row `row` (scrub mode). */
function scrubRow(row) {
  const audio = store.audio;
  if (!store.scrub || !store.doc) return;
  if (audio?.isPlaying() && !scrubbing) return; // a song playing is not scrubbed
  const loc = viewNamed("timeline")?.locate(row);
  if (!loc) return;
  const song = store.song;
  const speed = audio?.getTickRate() || song.tickRate || 6;
  const bpm = audio?.getBPM() || song.bpm || 125;
  // A row lasts `speed` ticks of 2.5 / BPM seconds; the next step is waited
  // for a little longer than that before the sound stops.
  const rowMs = (speed * 2500) / bpm;
  scrubUntil = performance.now() + Math.max(rowMs * 1.5, 250);
  // Playback that has just reached this row (or the one before it) runs on.
  if (scrubbing && audio?.isPlaying()) {
    const at = audio.getCuePosition(), r = audio.getTrackerRow();
    if (at === loc.entry.cue && (r === loc.rowInCue || r + 1 === loc.rowInCue)) return;
  }
  playFrom(loc.entry.cue, loc.rowInCue); // (which forgets any scrub, synchronously)
  scrubbing = true;
}
/** Per frame: the scrub's sound stops when no step came in time. */
function scrubFrame() {
  if (!scrubbing) return;
  if (performance.now() > scrubUntil) endScrub();
}
$("scrubLamp").addEventListener("click", () => setScrub(!store.scrub));
const NAV_CODES = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "PageUp", "PageDown", "Home", "End"]);

// Shift+Alt+↑/↓ walks the layouts in the Keymap tab's order and wraps round.
// Remembering where the walk stood matters because a saved layout may share
// its name with a built-in it shadows, and looking the name up would land on
// the built-in every time and never get past it.
let keymapWalk = -1;
function stepKeymap(dir) {
  const list = keymapLib.entries();
  if (!list.length) return;
  let i = list[keymapWalk]?.name === keymapLib.activeName
    ? keymapWalk : list.findIndex((en) => en.name === keymapLib.activeName);
  i = i < 0 ? 0 : (i + dir + list.length) % list.length;
  keymapWalk = i;
  keymapLib.setActive(list[i].spec);
}

/**
 * The modified arrow keys. Four families, one modifier each:
 *   Alt          the keyboard: ←/→ instrument, ↑/↓ octave
 *   Shift+Alt    the keyboard, finer: ←/→ transpose by a step, ↑/↓ layout
 *   Ctrl         the music: nudge the selection or the cursor's column —
 *                ←/→ by a degree (1 for a number), ↑/↓ by a period (16)
 *   Shift+Ctrl   navigation: ←/→ a lane, ↑/↓ a beat; with Alt as well,
 *                four lanes and a whole cue (a pattern, in Patterns)
 * Shift alone is the block selection and belongs to the views. Returns true
 * when the chord did something.
 */
function arrowChord(e) {
  const mod = e.ctrlKey || e.metaKey, alt = e.altKey, shift = e.shiftKey;
  const horiz = e.code === "ArrowLeft" || e.code === "ArrowRight";
  // A value or a pitch goes UP to the right and upward…
  const up = e.code === "ArrowRight" || e.code === "ArrowUp" ? 1 : -1;
  // …while the cursor goes FORWARD to the right and downward.
  const fwd = e.code === "ArrowRight" || e.code === "ArrowDown" ? 1 : -1;
  if (!mod) {
    if (!alt) return false;
    if (!shift) {
      if (horiz) stepCurrentInst(up);
      else { jam.octaveDelta(up); store.emit("octave"); }
    } else if (horiz) {
      jam.transposeDelta(up);
      store.emit("octave");
    } else {
      stepKeymap(fwd);
    }
    return true;
  }
  const view = store.view;
  if (!shift) {
    if (alt) return false;
    if (view === "timeline" || view === "pattern") {
      viewNamed(view).nudge(up, !horiz);
      return true;
    }
    // Cues holds pattern numbers, not music, so its Ctrl+←/→ keeps widening a
    // column selection by one lane — to the other command word on a Cmd column.
    if (view === "cues" && horiz) {
      viewNamed("cues").extendColumn(fwd);
      return true;
    }
    return false;
  }
  const lanes = fwd * (alt ? 4 : 1);
  const extend = store.selMode; // selection mode: every jump grows the block
  if (view === "timeline") {
    const tl = viewNamed("timeline");
    if (horiz) extend ? tl.extendSelection(0, lanes) : tl.moveCursor(0, lanes);
    else tl.jumpGrid(fwd, alt, extend);
    return true;
  }
  if (view === "pattern") {
    const pat = viewNamed("pattern");
    // A block cannot span two columns (each is its own pattern), so the
    // column step has nothing to extend into and stays put.
    if (horiz) { if (!extend) pat.stepPane(lanes); }
    else if (alt) pat.jumpPattern(fwd, extend);
    else pat.jumpBeat(fwd, extend);
    return true;
  }
  if (view === "cues" && horiz) {
    const cues = viewNamed("cues");
    extend ? cues.extendSelection(0, lanes) : cues.moveCursor(0, lanes);
    return true;
  }
  return false;
}
// Live tempo and speed tweaks (device only — a T or an A effect can still
// override them, and the next play sets out from the song's own).
onWheelCtl("bpmCtl", (dir) => {
  const audio = store.audio;
  if (!audio) return;
  const cur = audio.getBPM() || store.song?.bpm || 125;
  audio.setBPM(0, Math.min(Math.max(cur + dir, BPM_MIN), BPM_MAX));
});
onWheelCtl("spdCtl", (dir) => {
  const audio = store.audio;
  if (!audio) return;
  const cur = audio.getTickRate() || store.song?.tickRate || 6;
  audio.setTickRate(0, Math.min(Math.max(cur + dir, 1), 127));
});

// ── contextual command palette (screen bottom) ──
/** The cell under the cursor in whichever grid view is showing, as
 *  {sub, channel, rowLabel, cell, apply(fields)} — or null. Record mode is NOT
 *  required here: the palette adds that rule, the Panner deliberately does not
 *  (you place a source the same way you would run Retune). */
function cursorCellTarget() {
  if (!store.doc) return null;
  if (store.view === "timeline") {
    const target = viewNamed("timeline").cursorCell();
    if (!target) return null;
    return {
      sub: store.cursor.sub,
      channel: store.cursor.ch,
      rowLabel: String(store.cursor.row),
      wide: store.doc.wideCells === true, // format v3's columns (§5.5)
      cell: target.cell,
      apply: (fields, gestureId = null) => store.undo.apply(
        setCellOp(store.songIndex, target.pat, target.rowInCue, fields, gestureId)),
    };
  }
  if (store.view === "pattern") {
    const pat = viewNamed("pattern");
    const pattern = pat.pattern();
    if (!pattern) return null;
    const row = pat.cursor.row;
    return {
      sub: pat.cursor.sub,
      channel: pat.cursor.ch ?? 0,
      rowLabel: String(row),
      wide: store.doc.wideCells === true,
      cell: pattern[row],
      apply: (fields, gestureId = null) => store.undo.apply(
        setCellOp(store.songIndex, pat.patIdx, row, fields, gestureId)),
    };
  }
  return null;
}

function editContext() {
  if (!store.record) return null;
  const ctx = cursorCellTarget();
  // The note column's hint names actual keys, so the palette needs to know
  // which layout those keys are following (item 187).
  return ctx ? { ...ctx, keymap: store.keymap, effectors: store.doc.effectors() } : null;
}
const palette = new CommandPalette($("cmdPalette"), editContext);
for (const topic of ["cursor", "edit", "view", "doc", "keymap"]) {
  store.on(topic, () => palette.refresh());
}

// ── Find (item 177) ──
// The bar owns the criteria and the walk; going to a match is the views' own
// business, because only they know what "there" means — an absolute song row
// and lane on the Timeline, a pattern and a row in Patterns. Every copy of
// the view follows (a split shows the same music twice, and "take me there"
// means both panes). Goto did too until item 381; it now moves the active
// Timeline alone.
const findBar = new FindBar($("findBar"), store, {
  view: () => store.view,
  goSong: (m) => {
    store.cursor.row = m.row;
    store.cursor.ch = m.ch;
    eachView("timeline", (v) => v.centreRow(m.row));
    store.emit("cursor");
    updateStatus();
  },
  goPattern: (m) => {
    const pat = viewNamed("pattern");
    if (!pat) return;
    pat.goTo(m.pat, m.row);
    store.emit("cursor");
    updateStatus();
  },
  // …and where the walk starts from: the ACTIVE pane's pattern and row, since
  // that is the one the keyboard is in.
  patternCursor: () => {
    const pat = viewNamed("pattern");
    return pat ? { pat: pat.patIdx, row: pat.cursor.row } : null;
  },
  // The Cues view (item 386): its cursor, a step onto a match, and the cue
  // sheet's Find & Change from the bar's Change…
  cuesCursor: () => {
    const c = viewNamed("cues")?.cursor;
    return c ? { cue: c.cue, col: c.col } : null;
  },
  goCue: (m) => {
    viewNamed("cues")?.goTo(m.cue, m.col);
    updateStatus();
  },
  cueChange: async (query) => {
    const cues = viewNamed("cues");
    if (cues && await cues.openFindChange(query)) cues.invalidate();
  },
  // The bar is a text field: while it has focus the grid sees no keys at all,
  // so closing it has to give them back.
  focusGrid: () => document.activeElement?.blur?.(),
});
store.on("cursor", () => { if (findBar.open) findBar.paintCount(); });

// The grid views that support block selection + clipboard (item 17; Cues added
// later — it keeps its own cue-word clipboard, store.cueClipboard).
function selView() {
  return ["timeline", "pattern", "cues"].includes(store.view) ? viewNamed(store.view) : null;
}

// A button keeps DOM focus after it is clicked, and a focused button treats
// Enter and Space as "press me again" — so the transport keys would re-open the
// dialog you just used instead of starting playback (item 105). Hand focus back
// to the app after every POINTER activation, so Enter always means play/stop.
//
// `detail === 0` is a click the KEYBOARD synthesised (Enter/Space on a focused
// control, or .click() from our own code): leaving that one focused is what
// keeps tab-through navigation usable. Dialogs are left alone — inside a modal,
// activating the focused button IS what Enter should do, and contextmenu.js
// walks its cells with the same focus.
//
// The button is found on the event's PATH, not from its target: a button whose
// own click handler swaps its contents (the split / close-pane button changes
// its icon) leaves the target detached by the time this runs, and closest()
// from a detached node finds nothing — so the pane button kept the focus and
// the next Space closed the pane again (item 337).
document.addEventListener("click", (e) => {
  if (e.detail === 0) return;
  const btn = e.composedPath().find((el) => el.matches?.("button, a"));
  if (btn && !btn.closest("dialog")) btn.blur();
});

// ── keyboard dispatch ──
// A focused text field is TYPING, and the grid shortcuts (and the jam keyboard)
// must keep their hands off it. TEXTAREA belongs here as much as INPUT does:
// without it the Project tab's message box never sees an Enter, because the
// dispatch below claims the key first.
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform ?? navigator.platform ?? "");
/** The key belongs to a dialog: typed inside one, or typed while a modal one is
 *  up. The second case matters because focus can fall out of a dialog onto
 *  <body> (an element moved in the DOM loses it), and a key aimed at <body>
 *  would otherwise reach the grids and the piano — and the Escape branch below
 *  calls preventDefault, which stops the dialog closing. Everything outside a
 *  modal dialog is inert, so nothing else can want those keys. */
function inDialog(e) {
  return !!e.target.closest?.("dialog") || document.querySelector("dialog:modal") !== null;
}
function isTypingTarget(el) {
  const tag = el?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
    el?.isContentEditable === true;
}

/** Every key the app takes — and a control surface's arrows and chords, which
 *  arrive here as stand-ins (surfaceKey). */
function onKeyDown(e) {
  // Alt+←/→ are the keyboard's instrument keys, and the browser's Back and
  // Forward — which would throw the whole session away mid-edit. Refused up
  // front, before any guard below can return early, so not even an open
  // dialog or an empty workspace lets one through. The exception is a text
  // field on a Mac, where Option+←/→ is the word jump (and not navigation).
  if (e.altKey && !e.ctrlKey && !e.metaKey &&
      (e.code === "ArrowLeft" || e.code === "ArrowRight") &&
      !(IS_MAC && isTypingTarget(e.target))) {
    e.preventDefault();
  }
  // Save works anywhere, any time (item 47.4): before the input/dialog and
  // no-doc guards below, so a focused field or open modal can't swallow it.
  if ((e.ctrlKey || e.metaKey) && e.key === "s") {
    e.preventDefault();
    if (store.doc) viewNamed("files").save();
    return;
  }
  // Firefox binds "/" to Quick Find and "'" to Quick Find (links only), and
  // both fire the moment the key is pressed — so a stray "/" while editing puts
  // a search box over the tracker and swallows everything typed after it. They
  // are the app's keys: "'" is the user-definable sentinel (item 187) and "/"
  // is a piano key under any layout that claims the bottom row. Suppressed
  // unconditionally rather than only when a layout happens to claim them,
  // because a key that steals focus on some layouts and not others is worse
  // than one that never works. Tested on e.key (what the browser acts on) as
  // well as e.code (what a keymap binds), and left alone under a modifier so
  // the browser's own Ctrl chords still work.
  //
  // NOT returning: the key still has to reach the handlers below — Shift+/ is
  // the "?" help popup, and "/" is a note on a Z-row layout.
  if ((e.key === "/" || e.key === "'" || e.code === "Slash" || e.code === "Quote") &&
      !e.ctrlKey && !e.metaKey && !e.altKey &&
      !isTypingTarget(e.target) && !inDialog(e)) {
    e.preventDefault();
  }
  if (!store.doc) {
    // The welcome screen (F1) and the File tab (F9) stay reachable before
    // anything is loaded — and so does the way back (item 104.1). So does the
    // Motif tab (Shift+F7): a program is how a song can begin. The Calculator
    // (Shift+F6) needs no song at all.
    if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target) || inDialog(e)) return;
    const tab = { F1: "timeline", F9: "files" }[e.code] ?? (e.shiftKey ? { F6: "calculator", F7: "motif" }[e.code] : undefined);
    if (tab) { e.preventDefault(); showTab(tab); }
    else if (store.view === "calculator" && viewNamed("calculator").processKey(e)) e.preventDefault();
    return;
  }
  if (isTypingTarget(e.target) || inDialog(e)) return;

  // global chords
  if ((e.ctrlKey || e.metaKey) && e.key === "z") {
    e.preventDefault();
    if (e.shiftKey) store.undo.redo();
    else store.undo.undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "y") {
    e.preventDefault();
    store.undo.redo();
    return;
  }
  // Ctrl/Cmd+Enter — play from the cue under the cursor / stop (item 47.1).
  // Plain Enter (below) keeps playing from the cursor ROW.
  if ((e.ctrlKey || e.metaKey) && e.code === "Enter") {
    e.preventDefault();
    if (store.audio?.isPlaying()) store.audio.stop(0);
    else playFrom(playCursor().cue, 0);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "g") {
    e.preventDefault();
    openGoto();
    return;
  }
  // Ctrl/Cmd+B sets the song's marker on the cursor's row, or clears it there;
  // Ctrl/Cmd+J goes to it — a control surface's Marker and Nudge, for whoever
  // has no surface (item 388). Before the grids' own keys, like Goto.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === "KeyB" || e.code === "KeyJ")) {
    e.preventDefault();
    if (e.code === "KeyB") toggleMarker();
    else gotoMarker();
    updateStatus();
    return;
  }
  // Ctrl/Cmd+F — the find bar (item 177). Only the two grids have somewhere to
  // go, so elsewhere the key is left to the browser's own find, which is the
  // right tool for a DOM view's text.
  if ((e.ctrlKey || e.metaKey) && e.key === "f") {
    if (store.view === "timeline" || store.view === "pattern" || store.view === "cues") {
      e.preventDefault();
      findBar.show();
      return;
    }
  }
  // Ctrl/Cmd+A — block-select the whole column (Timeline / Cues: the cursor's
  // single lane; Patterns: the active pane's pattern). Item 47.5.
  if ((e.ctrlKey || e.metaKey) && e.key === "a") {
    const v = selView();
    if (v?.selectColumn) {
      e.preventDefault();
      v.selectColumn();
      updateStatus();
      return;
    }
  }
  // Ctrl / Alt / Shift+Ctrl / Shift+Alt with an arrow — see arrowChord.
  if (e.code?.startsWith("Arrow") && (e.ctrlKey || e.metaKey || e.altKey)) {
    if (arrowChord(e)) { e.preventDefault(); updateStatus(); }
    return;
  }
  // Shift+Ctrl+V — porous paste: the block's empty cells are holes, so the
  // target keeps whatever is under them. Shift makes the key "V", so it cannot
  // reach the plain paste below; both spellings are taken for Caps Lock's sake.
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "V" || e.key === "v")) {
    const v = selView();
    if (v) {
      e.preventDefault();
      v.paste(true);
      updateStatus();
      return;
    }
  }
  // Block clipboard (Timeline / Patterns / Cues): copy / cut / paste.
  if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "x" || e.key === "v")) {
    const v = selView();
    if (v) {
      e.preventDefault();
      if (e.key === "c") v.copySelection();
      else if (e.key === "x") v.cutSelection();
      else v.paste();
      updateStatus();
      return;
    }
  }
  // Envelope clipboard (item 300): Ctrl+C / Ctrl+V on the Instruments view
  // copy and paste the envelope on screen, as its Copy and Paste buttons do.
  // Text selected on the page is still the browser's to copy.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "c" || e.key === "v") &&
      store.view === "instruments" && !(e.key === "c" && !(window.getSelection()?.isCollapsed ?? true))) {
    if (viewNamed("instruments")?.envClipboardKey(e.key === "c" ? "copy" : "paste")) {
      e.preventDefault();
      return;
    }
  }
  // ` — selection mode on / off (see setSelMode). The key has no other job
  // on the grids: it used to be key-off, which z (Shift+Z under a layout that
  // takes the bottom row) and the ' key still cover.
  if (e.code === "Backquote" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && selView()) {
    e.preventDefault();
    setSelMode(!store.selMode);
    return;
  }
  // Ctrl+` — scrub mode on / off (item 389).
  if (e.code === "Backquote" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    setScrub(!store.scrub);
    return;
  }
  // Escape clears a block selection and ends selection mode; Delete/Backspace
  // blanks a selected block.
  if (e.code === "Escape") {
    const v = selView();
    const wasSelecting = store.selMode;
    setSelMode(false);
    if (v?.hasSelection()) { v.clearSelection(); e.preventDefault(); return; }
    if (wasSelecting) { e.preventDefault(); return; }
  }
  if (e.code === "Delete" || e.code === "Backspace") {
    const v = selView();
    if (v?.hasSelection()) { e.preventDefault(); v.deleteSelection(); updateStatus(); return; }
  }
  if (e.key === "?" && store.view !== "files") {
    e.preventDefault();
    showHelp();
    return;
  }
  // Ctrl+, — the Settings tab (items 336, 412): the key desktop programs
  // keep for their preferences.
  if (e.code === "Comma" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && SETTINGS_TAB) {
    e.preventDefault();
    showTab("settings");
    return;
  }
  // \ — the context menu at the cursor (item 190). The three grids' menus have
  // only ever been reachable with the second mouse button, which a touch screen
  // does not have and a keyboard player should not have to reach for; this is
  // the same menu, over the cell the cursor is on, and its cells are walked
  // with the arrows. ContextMenu is the dedicated key some boards carry, and
  // Shift+F10 the convention everywhere else — all three mean the same thing.
  if ((e.code === "Backslash" || e.code === "ContextMenu" ||
       (e.code === "F10" && e.shiftKey)) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const v = selView();
    if (v?.openMenuAtCursor?.()) { e.preventDefault(); return; }
  }
  // Ctrl+Shift+F8 — split the pane the keyboard is in across its half (item
  // 335); plain F8 below splits a lone pane and closes a split one.
  if (e.code === "F8" && e.shiftKey && (e.ctrlKey || e.metaKey) && !e.altKey) {
    e.preventDefault();
    split.split(split.focus);
    return;
  }
  // (Windows reports AltGr as Ctrl+Alt, and many layouts keep the effect
  // symbols @ # $ ^ under it: that is typing, not a chord.)
  const symbol = e.getModifierState?.("AltGraph") && "!#$%@^:".includes(e.key);
  if ((e.ctrlKey || e.metaKey || e.altKey) && !symbol) return;

  // Selection mode: the plain navigation keys go to the views as their Shift
  // variants. A stand-in event, because a real one's shiftKey is read-only.
  if (store.selMode && NAV_CODES.has(e.code) && selView()) {
    e.preventDefault();
    const shifted = { code: e.code, key: e.key, repeat: e.repeat, shiftKey: true,
      ctrlKey: false, metaKey: false, altKey: false };
    if (store.view === "timeline") timelineNavKey(viewNamed("timeline"), shifted);
    else if (store.view === "pattern") viewNamed("pattern").processKey(shifted);
    else if (e.code !== "Home" && e.code !== "End") viewNamed("cues").processKey(shifted);
    updateStatus();
    return;
  }

  // The Calculator takes digits, signs, Enter and Backspace while no field has
  // the focus: they go to its line.
  if (store.view === "calculator" && viewNamed("calculator").processKey(e)) { e.preventDefault(); return; }

  switch (e.code) {
    // Enter — play from the cursor ROW / stop (item 47.1: the keyboard shortcut
    // deliberately plays from the cursor, not the cue; Ctrl+Enter plays the cue).
    // Shift+Enter — play from the start / stop. (Ctrl+Enter handled as a chord above.)
    case "Enter": {
      e.preventDefault();
      if (store.audio?.isPlaying()) store.audio.stop(0);
      else if (e.shiftKey) playFrom(0, 0);
      else { const p = playCursor(); playFrom(p.cue, p.row); }
      return;
    }
    /* double action: stop playing, or toggle record mode (not both) */
    // Claimed like Enter: a focused button (tabbed to, or left in the other
    // pane) must not ALSO be pressed by it on the release (item 337).
    case "Space": {
      e.preventDefault();
      if (store.audio?.isPlaying())
        store.audio.stop(0);
      else if (store.view === "cues" && viewNamed("cues").cmdEditable()) {
        // Space on a Cmd column opens the command popup — over a command block
        // it fills every word in it. The record toggle is meaningless on the
        // command words, which hold no digits to type.
        viewNamed("cues").openCmdEditor();
      } else
        setRecord(!store.record);
      return;
    }
    // [ ] — the input step down / up. { } do nothing, deliberately: they are
    // swallowed rather than left to the jam so a layout can never claim them.
    case "BracketLeft": case "BracketRight":
      e.preventDefault();
      if (!e.shiftKey) stepEditStep(e.code === "BracketLeft" ? -1 : 1);
      return;
    // Fn goes to the nth TAB, which is the rule the strip has always followed —
    // so the Mastering tab (item 178) taking the sixth place moved Project to
    // F7 and pushed the File tab off the run entirely. It lands on F9 rather
    // than displacing the split binding below.
    case "F1": case "F2": case "F3": case "F4": case "F5": case "F6": case "F7": {
      e.preventDefault();
      // Shift+F7 is the Motif tab, beside Project: both are about the whole project
      if (e.code === "F7" && e.shiftKey) showTab("motif");
      else if (e.code === "F5" && e.shiftKey) showTab("effectors"); // beside the Instruments
      else if (e.code === "F6" && e.shiftKey) showTab("calculator");
      else showTab(VIEWS[parseInt(e.code.slice(1), 10) - 1]);
      return;
    }
    // F8 — split the view area in two / close the pane the keyboard is in
    // (item 148). Shift+F8 walks the keyboard round the panes (Ctrl+Shift+F8,
    // splitting a half across, is above with the other chords).
    case "F8": {
      e.preventDefault();
      if (e.shiftKey) split.focusNext();
      else if (split.isSplit) split.close(split.focus);
      else split.split();
      return;
    }
    // F9 is the File tab (bumped off the Fn run when Mastering took sixth
    // place); the Keymap tab is the tenth and has no number left, so it sits
    // on Shift+F9 beside the other tab that configures rather than composes.
    case "F9": {
      e.preventDefault();
      showTab(e.shiftKey ? "keymap" : "files");
      return;
    }
  }

  if (store.view === "cues") {
    if (viewNamed("cues").processKey(e)) { e.preventDefault(); return; }
    return;
  }

  if (store.view === "pattern") {
    const pat = viewNamed("pattern");
    if (pat.processKey(e)) { e.preventDefault(); updateStatus(); return; }
    // jam-only fallback on the note column / when record is off
    if (!store.record || pat.cursor.sub === SUB_NOTE) {
      if (jam.down(e.code, e.repeat)) { e.preventDefault(); return; }
    }
    return;
  }

  if (store.view === "calculator") { // its Chords tool names the keys held
    if (viewNamed("calculator").playsKeys && jam.down(e.code, e.repeat)) e.preventDefault();
    return;
  }

  if (store.view === "samples" || store.view === "instruments" || store.view === "effectors") {
    // Instrument/sample/effector DOM views audition through the piano keys.
    if (jam.down(e.code, e.repeat)) { e.preventDefault(); return; }
    return;
  }

  // The Keymap tab is the one non-grid view that MUST take the piano keys:
  // pressing a key has to sound it and light its cap. Its own editor keys go
  // first, then everything the active layout claims falls through to the jam.
  if (store.view === "keymap") {
    const km = viewNamed("keymap");
    if (km.processKey(e)) { e.preventDefault(); return; }
    if (jam.down(e.code, e.repeat)) {
      km.onJamKey(e.code);
      e.preventDefault();
      return;
    }
    return;
  }
  // Cues / Mastering / Project / File never jam — piano keys are inert there
  // (item 24). (Cues returns above; the rest fall through to no-op.)
  if (store.view === "mastering" || store.view === "project" || store.view === "files") return;

  if (store.view === "timeline") {
    const timeline = viewNamed("timeline"); // the focused pane's copy
    if (timelineNavKey(timeline, e)) { e.preventDefault(); return; }
    switch (e.code) {
      case "Tab":
        e.preventDefault();
        store.cursor.sub = SUB_NOTE;
        store.cursor.nib = 0;
        timeline.moveCursor(0, e.shiftKey ? -1 : 1);
        return;
      case "Enter": { // pick up the cell's instrument as current
        e.preventDefault();
        const target = timeline.cursorCell();
        if (target && target.cell.instrment !== 0) {
          jam.currentInst = target.cell.instrment;
          updateStatus();
          store.emit("instsel");
        }
        return;
      }
      // Mute/solo on the cursor lane — navigate mode only, like taut
      // (in record mode M and N stay piano keys). A keymap that claims the Z
      // row makes them piano keys in navigate mode too, so they move to Shift
      // there, the same relocation the note-column sentinels get.
      case "KeyM":
      case "KeyN": {
        if (store.record) break;
        if (keymapClaimsZRow(store.keymap) && !e.shiftKey) break;
        e.preventDefault();
        if (e.code === "KeyM") store.toggleMute(store.cursor.ch);
        else store.toggleSolo(store.cursor.ch);
        return;
      }
    }
    if (store.record && timeline.processEditKey(e, jam)) {
      e.preventDefault();
      updateStatus();
      return;
    }
    // jam-only fallback: piano keys audition without recording
    if (!store.record || store.cursor.sub === SUB_NOTE) {
      if (jam.down(e.code, e.repeat)) { e.preventDefault(); return; }
    }
  }
}
window.addEventListener("keydown", onKeyDown);

/** The Timeline's navigation keys — arrows, Page, Home/End, with Shift the
 *  block-extending variants. Shared by the dispatch below and selection mode,
 *  which hands it a Shift stand-in. True when the key was one of them. */
function timelineNavKey(timeline, e) {
  const ext = e.shiftKey;
  switch (e.code) {
    // in scrub mode (item 389) a row the cursor moves onto is heard
    case "ArrowUp": ext ? timeline.extendSelection(-1, 0) : timeline.moveCursor(-1, 0); if (!ext) scrubRow(store.cursor.row); return true;
    case "ArrowDown": ext ? timeline.extendSelection(1, 0) : timeline.moveCursor(1, 0); if (!ext) scrubRow(store.cursor.row); return true;
    case "ArrowLeft": ext ? timeline.extendSelectionSub(-1) : timeline.moveSubCursor(-1); return true;
    case "ArrowRight": ext ? timeline.extendSelectionSub(1) : timeline.moveSubCursor(1); return true;
    case "PageUp": ext ? timeline.extendSelection(-16, 0) : timeline.moveCursor(-16, 0); return true;
    case "PageDown": ext ? timeline.extendSelection(16, 0) : timeline.moveCursor(16, 0); return true;
    case "Home": ext ? timeline.extendSelection(-1e9, 0) : timeline.moveCursor(-1e9, 0); return true;
    case "End": ext ? timeline.extendSelection(1e9, 0) : timeline.moveCursor(1e9, 0); return true;
    default: return false;
  }
}

window.addEventListener("keyup", (e) => {
  // Mirror the keydown guards (chords, focused inputs/dialogs) so a keyup
  // whose keydown never reached jam.down/hold can't hit jam.up's safety net —
  // that net clears the whole jam bank when nothing is held, which would cut
  // an audition the Instruments/Samples view started. Releasing the letter of
  // any Ctrl/Meta chord that doubles as a piano key (S = Save, A = Select All,
  // G = Goto, Y = Redo) must not count as a piano release.
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (isTypingTarget(e.target) || inDialog(e)) return;
  jam.up(e.code);
  if (store.view === "keymap") viewNamed("keymap").onJamKeyUp(e.code);
});
// Focus loss eats the keyup, which would leave the audition sounding for ever.
window.addEventListener("blur", () => jam.allUp());

async function openGoto() {
  if (!store.doc) return;
  const result = await showModal({
    title: t("goto.title"),
    fields: [
      { name: "cue", label: t("goto.cue"), value: "0" },
      { name: "row", label: t("goto.row"), value: "0" },
    ],
    okLabel: t("common.go"),
  });
  if (!result) return;
  const cue = parseInt(result.cue || "0", 16);
  const row = parseInt(result.row || "0", 16);
  const map = store.song.songMap();
  const entry = map.entries[Math.min(cue, map.entries.length - 1)];
  if (!entry) return;
  store.cursor.row = entry.startRow + Math.min(row, entry.rowLimit - 1);
  // Only the Timeline you are working in goes there (item 381); a second one
  // stays on the place it was holding.
  (activeTimeline() ?? viewNamed("timeline"))?.centreRow(store.cursor.row);
  store.emit("cursor");
  if (store.view === "cues") {
    const cues = viewNamed("cues"); // the focused pane's copy
    cues.cursor.cue = entry.cue;
    cues.invalidate();
  }
}

// ── autosave (debounced 45 s after the last edit) + recovery prompt ──
let autosaveTimer = null;
store.on("edit", () => {
  if (autosaveTimer !== null) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(async () => {
    autosaveTimer = null;
    if (!store.doc?.dirty) return;
    if (!(await opfs.available())) return;
    const name = store.localPath ?? "untitled.taud";
    try {
      await opfs.writeAutosave(name, await store.doc.toSaveBytes(ZSTD_LEVEL_AUTOSAVE));
      console.info(`APP: autosaved ${name}`);
    } catch (err) {
      console.warn(`APP: autosave failed: ${err.message}`);
    }
  }, 45000);
});
store.on("saved", (name) => opfs.removeAutosave(name)); // clean save supersedes

(async function offerRecovery() {
  if (!(await opfs.available())) return;
  const autosaves = await opfs.listAutosaves();
  if (autosaves.length === 0) return;
  const newest = autosaves.sort((a, b) => b.mtime - a.mtime)[0];
  const result = await showModal({
    title: t("recover.title"),
    body: t("recover.body", { name: newest.name, when: new Date(newest.mtime).toLocaleString() }),
    fields: [],
    okLabel: t("recover.ok"),
  });
  if (result) {
    await loadPath(newest.name, await opfs.readAutosave(newest.name));
    store.doc.dirty = true; // recovered content is unsaved by definition
    updateStatus();
  } else {
    for (const a of autosaves) await opfs.removeAutosave(a.name);
  }
})();

// ── #import= handoff (item 171) ──
// A sibling page — the IyagiMusic .ims player — sent a song over in the URL,
// with the instrument bank the format needs alongside it. The hash is spent
// before the import starts, so a reload does not repeat it, and the bytes go
// down exactly the drag-and-drop path from there.
if (handoffArmed()) {
  try {
    const handed = decodeHandoff(location.hash);
    history.replaceState(null, "", location.pathname + location.search);
    $("stFile").textContent = t("handoff.receiving", { name: handed.name });
    loadBytes(handed.name, handed.bytes, { bank: handed.bank });
  } catch (err) {
    history.replaceState(null, "", location.pathname + location.search);
    $("stFile").textContent = t("handoff.bad", { err: err.message });
    console.error("APP: handoff failed", err);
  }
}

// ── ?load= bootstrap (demo links; also drives the headless smoke test) ──
const bootParams = new URLSearchParams(location.search);
if (bootParams.has("load")) {
  const url = bootParams.get("load");
  fetch(url).then(async (resp) => {
    // A link opens its song as a demo does: widened to format 3 without a word.
    await loadBytes(url.split("/").pop(), new Uint8Array(await resp.arrayBuffer()), { quietUpgrade: true });
    console.info(`APP: loaded ${url} songs=${store.doc?.songs.length}`);
    if (bootParams.has("view")) showView(bootParams.get("view"));
    if (bootParams.has("autoplay")) {
      await playFrom(0, 0);
      setTimeout(() => {
        console.info(`APP: autoplay check playing=${store.audio?.isPlaying()} cue=${store.audio?.getCuePosition()} row=${store.audio?.getTrackerRow()}`);
      }, 2500);
    }
  }).catch((err) => console.error(`APP: load failed ${err.message}`));
}

// Expose internals for the headless editing smoke test (harmless in prod).
// The view handles are GETTERS: with the screen split there can be two copies
// of a view, and the one that matters is the one the keyboard is on (item
// 148.1). Unsplit — which is how the smoke tests run — they answer exactly the
// single instance they always did.
// Restore the jam layout and the Quote-key setting, then redraw the tab if it
// is already on screen (?view=keymap boots straight into it).
keymapLib.init(store.pitchPreset).then(() => {
  eachOpenView("keymap", (v) => v.refresh());
});

window.__microtone = {
  store, jam, instLookup, masterStrip, split, loadBytes, selectSong, playCursor, paneViews, findBar,
  keymapLib, keymapBar,
  __VIEWS: VIEWS,
  get timeline() { return viewNamed("timeline"); },
  get surface() { return surface; }, // the control surface (item 379)
  get masterKeyboard() { return masterKeyboard; }, // …and the MIDI keyboards
  get midiLink() { return midiLink; },
  get cuesView() { return viewNamed("cues"); },
  get patternView() { return viewNamed("pattern"); },
  get samplesView() { return viewNamed("samples"); },
  get instrumentsView() { return viewNamed("instruments"); },
  get masteringView() { return viewNamed("mastering"); },
  get projectView() { return viewNamed("project"); },
  get filesView() { return viewNamed("files"); },
  get keymapView() { return viewNamed("keymap"); },
  get effectorsView() { return viewNamed("effectors"); },
  get calculatorView() { return viewNamed("calculator"); },
  get motifView() { return viewNamed("motif"); },
  get settingsView() { return viewNamed("settings"); },
  get welcomeView() { return paneViews[split.focus].get("timeline")?.welcome ?? paneViews[0].get("timeline").welcome; },
};

// Paint the initial view (item 104): with nothing loaded that is the welcome
// screen, and it also puts the no-document tabs into their disabled state. A
// ?load= / recovery boot calls showView again once the document is in.
showView(store.view);

// ── frame loop ──
/** A Cues view sharing the screen with a Timeline or Patterns view that has
 *  the keyboard highlights that view's current pattern; otherwise it
 *  highlights its own cursor's. Cheap enough to settle every frame — setLink
 *  only repaints on a change. */
function linkCues() {
  const other = split.paneView(split.focus);
  const src = other === "timeline" || other === "pattern"
    ? paneViews[split.focus].get(other)?.obj.linkPattern() ?? null : null;
  for (let i = 0; i < paneViews.length; i++) {
    if (split.paneView(i) !== "cues") continue;
    paneViews[i].get("cues")?.obj.setLink(i === split.focus ? null : src);
  }
}

/** Write a readout only when it reads differently. A textContent write
 *  replaces the text node even when the string is the same, and that restyles
 *  and re-lays-out the toolbar — and repaints the page, and wakes the control
 *  enhancer's MutationObserver — every frame, playing or not. */
// ── control surface (item 379) ──
// A Mackie Control surface (surface.js) drives the app through this host:
// every strip acts on the lane the cursor is in, the arrows and the jog wheel
// are the keyboard's own keys and chords (onKeyDown), and the knob and the
// fader write at the cursor in record mode.

/** Hand onKeyDown a key as though it had been pressed. A modal dialog still
 *  stops it; a focused text field does not, since nobody is typing on the
 *  surface. */
function surfaceKey(code, { shift = false, ctrl = false, alt = false } = {}) {
  onKeyDown({
    code, key: code, repeat: false, shiftKey: shift, ctrlKey: ctrl, altKey: alt, metaKey: false,
    target: document.body, preventDefault() {}, stopPropagation() {},
  });
}

/** Where playback or the cursor stands, as the surface's display reads it. */
function surfacePosition() {
  const map = viewNamed("timeline")?.getMap();
  const song = store.song;
  if (!map || !song) return null;
  const audio = store.audio;
  let cue, row;
  if (audio?.isPlaying()) {
    cue = audio.getCuePosition();
    row = audio.getTrackerRow();
  } else {
    const loc = viewNamed("timeline").locate(store.cursor.row);
    cue = loc?.entry.cue ?? 0;
    row = loc?.rowInCue ?? 0;
  }
  const { pri, sec } = store.beatsAt(cue);
  return {
    cue, row, pri, sec, barsBefore: barsBeforeCue(map, cue),
    speed: audio?.getTickRate() || song.tickRate || 6,
    bpm: audio?.getBPM() || song.bpm,
  };
}

/** Whole bars before cue `cue` (surface.js barsBefore, each cue by its own
 *  row highlights), cached until anything is announced (store.gen). */
let barsCache = { gen: -1, map: null, at: new Map() };
function barsBeforeCue(map, cue) {
  if (barsCache.gen !== store.gen || barsCache.map !== map) barsCache = { gen: store.gen, map, at: new Map() };
  let n = barsCache.at.get(cue);
  if (n === undefined) {
    n = barsBefore(map.entries, cue, (c) => store.beatsAt(c).sec);
    barsCache.at.set(cue, n);
  }
  return n;
}

/** The song row the marker keys work on. In the Cues view that is its own
 *  cursor's cue: the Timeline cursor's row where it sits in that cue, else the
 *  cue's first row (null on a cue past the song's end); elsewhere the Timeline
 *  cursor's row. */
function markerCursorRow() {
  if (!store.doc) return null;
  const row = store.cursor.row;
  if (store.view !== "cues") return row;
  const tl = viewNamed("timeline");
  const entry = tl?.getMap()?.entries[viewNamed("cues").cursor.cue];
  if (!entry) return null;
  return tl.locate(row)?.entry === entry ? row : entry.startRow;
}

/** Set the song's marker on the cursor's row, or clear it when it is there
 *  already (a surface's Marker, Ctrl+B). */
function toggleMarker() {
  const row = markerCursorRow();
  if (row === null) return;
  store.marker = store.marker === row ? null : row;
}

/** Go to the song's marker (a surface's Nudge, Ctrl+J). */
function gotoMarker() {
  const m = store.marker;
  if (m !== null) surfaceGoTo(m);
}
store.on("marker", () => eachView("timeline", (v) => v.invalidate()));
// The top bar's readout switches the song's transport reading (item 388).
$("posWhere").addEventListener("click", () => { store.transportBeats = !store.transportBeats; });

/** Move the cursor to an absolute song row; when playing, play from there. */
function surfaceGoTo(row) {
  const tl = viewNamed("timeline");
  const loc = tl?.locate(row);
  if (!loc) return;
  store.cursor.row = row;
  eachView("timeline", (v) => { v.keepCursorVisible(); v.invalidate(); });
  // The Cues view keeps a cursor of its own: it goes to the row's cue, as
  // Goto takes it there (item 407).
  if (store.view === "cues") {
    const cues = viewNamed("cues"); // the focused pane's copy
    cues.cursor.cue = loc.entry.cue;
    cues.keepCursorVisible();
    cues.invalidate();
  }
  store.emit("cursor");
  updateStatus();
  if (store.audio?.isPlaying()) playFrom(loc.entry.cue, loc.rowInCue);
}

const surfaceHost = {
  ready: () => !!store.doc && !!store.song,
  view: () => store.view,
  viewIndex: () => VIEWS.indexOf(store.view),
  lane: () => (store.doc ? Math.min(store.cursor.ch, store.doc.channelCount - 1) : null),
  surroundModel: () => store.song?.surroundModel ?? 0,
  /** The cursor's cell, writable: only in record mode. */
  editTarget() {
    if (!store.doc || !store.record) return null;
    const target = cursorCellTarget();
    if (!target) return null;
    const fx2 = store.view === "pattern" ? viewNamed("pattern").active.fx2() : store.fx2Chan(target.channel);
    return { cell: target.cell, fx2, apply: target.apply };
  },
  /** The cursor's cell (record mode or not), or null where there is none. */
  cursorCell: () => cursorCellTarget()?.cell ?? null,
  /** Where lane `ch` stands: playing, the engine's own registers; stopped, as
   *  the song arrives at the Timeline cursor's row (lanechase.js). */
  engineLane(ch) {
    const audio = store.audio;
    if (!audio?.isPlaying() && store.doc) {
      const loc = viewNamed("timeline")?.locate(store.cursor.row);
      const at = loc && laneChase.lane(store.doc, store.songIndex, loc.entry.cue, loc.rowInCue, ch);
      if (at) return at;
    }
    if (!audio) return { vol: 255, az: 128, el: 0 }; // full, and centre / front
    return { vol: audio.getVoiceChannelVolume(ch), az: audio.getVoiceChannelAzimuth(ch), el: audio.getVoiceChannelElevation(ch) };
  },
  /** Where the master fader stands: the engine's live global volume while
   *  playing, the project's own when stopped (as the master strip shows it). */
  globalVolume: () => masterStrip.volumeValue(),
  /** The project's global volume, written as the master strip's fader writes it. */
  setGlobalVolume: (v, gestureId) => masterStrip.writeVolume(v, gestureId),
  /** The lane's peak over the latest snapshot (linear, 1.0 = full scale), or
   *  null while nothing is measuring. */
  lanePeak: (ch) => store.audio?.getLanePeak(ch) ?? null,
  setLanePeak(on) {
    store.lanePeak = on;
    store.audio?.setLanePeak(on);
    if (!on) laneChase.release(); // attach and detach both come through here
  },
  muted: (ch) => store.voiceMutes[ch] === true,
  soloed(ch) {
    const n = store.doc?.channelCount ?? 0;
    if (store.voiceMutes[ch]) return false;
    for (let i = 0; i < n; i++) if (i !== ch && !store.voiceMutes[i]) return false;
    return n > 1;
  },
  toggleMute: (ch) => store.toggleMute(ch),
  toggleSolo: (ch) => store.toggleSolo(ch),
  // The second effect: the lane's own setting, or in the Patterns view the
  // column's, which is where that view keeps it.
  fx2(ch) {
    if (store.view === "pattern") return viewNamed("pattern").active.fx2();
    return store.fx2Chan(ch);
  },
  toggleFx2(ch) {
    if (!store.wideCells()) return;
    if (store.view === "pattern") store.toggleFx2Pane(viewNamed("pattern").active.fx2Slot());
    else store.toggleFx2Chan(ch);
    refreshToolbox();
  },
  laneMenu() {
    if (store.view === "timeline") viewNamed("timeline").openLaneMenu();
    else if (store.view === "pattern") viewNamed("pattern").openMenuAtCursor();
  },
  showView(i) {
    const name = VIEWS[i];
    if (name && viewEnabled(name)) showTab(name);
  },
  splitToggle() {
    if (split.isSplit) split.close(split.focus);
    else split.split();
  },
  isSplit: () => split.isSplit,
  paneStep: (dir) => split.focusNext(dir),
  // the Timeline's toolbox: Cells, Raw, and mini cells and back
  stepCells: (dir) => stepCells(dir),
  toggleMiniCells: () => toggleMiniCells(),
  toggleRaw: () => toggleRawNotes(),
  cyclePanels() {
    const next = nextPanels({ inst: instLookup.visible, master: masterStrip.visible });
    if (instLookup.visible !== next.inst) $("tbInstList").classList.toggle("active", instLookup.toggle());
    if (masterStrip.visible !== next.master) masterStrip.setVisible(next.master);
    refreshToolbox();
  },
  record: () => store.record,
  setRecord: (on) => setRecord(on),
  playing: () => !!store.audio?.isPlaying(),
  play() {
    if (!store.doc) return;
    const p = playCursor();
    playFrom(p.cue, p.row);
  },
  stop: () => store.audio?.stop(0),
  /** Stopped: the engine's position goes onto the editor cursor (so nothing
   *  shows where playback stopped) and every Timeline centres on the cursor. */
  clearPlayhead() {
    const tl = viewNamed("timeline");
    const loc = tl?.locate(store.cursor.row);
    if (!loc) return;
    store.audio?.setCuePosition(0, loc.entry.cue);
    store.audio?.setTrackerRow(0, loc.rowInCue);
    eachView("timeline", (v) => v.centreRow(store.cursor.row));
    store.emit("cursor");
    updateStatus();
  },
  /** …and again: the editor cursor to cue 0, row 0, the playback position with it. */
  returnToZero() {
    if (!store.doc) return;
    store.cursor.row = 0;
    surfaceHost.clearPlayhead();
  },
  togglePlay() {
    if (store.audio?.isPlaying()) store.audio.stop(0);
    else surfaceHost.play();
  },
  seekCue(dir) {
    const map = viewNamed("timeline")?.getMap();
    if (!map || map.entries.length === 0) return;
    const audio = store.audio;
    let from = markerCursorRow() ?? store.cursor.row;
    if (audio?.isPlaying()) {
      const e = map.entries[audio.getCuePosition()];
      if (e) from = e.startRow + Math.min(audio.getTrackerRow(), e.rowLimit - 1);
    }
    surfaceGoTo(gridStepRow(map.entries, from, dir, Infinity));
  },
  key: surfaceKey,
  // An open dialog or menu (the lane menu Select opens, a notice): its own
  // keys, its focused control, its own way out.
  dialogOpen: () => document.querySelector("dialog:modal") !== null,
  dialogKey(code) {
    const dlg = document.querySelector("dialog:modal");
    if (!dlg) return;
    const at = dlg.contains(document.activeElement) ? document.activeElement : dlg;
    at.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true }));
  },
  /** The surface's Enter: the focused button (a menu's highlighted cell), as
   *  Enter takes it; from a text field or anything else, the dialog's Proceed,
   *  as Enter there submits it (Save As… after Save). */
  dialogTake() {
    const dlg = document.querySelector("dialog:modal");
    if (!dlg) return;
    const at = document.activeElement;
    const focused = at && at !== dlg && dlg.contains(at) ? at : null;
    if (focused && (focused.tagName === "BUTTON" || focused.getAttribute("role") === "switch")) {
      focused.click();
      return;
    }
    const proceed = dlg.querySelector(".modal-buttons .proceed");
    if (proceed && !proceed.disabled) proceed.click();
    else focused?.click();
  },
  dialogCancel() {
    const dlg = document.querySelector("dialog:modal");
    if (!dlg) return;
    const out = dlg.querySelector(".act-cancel, .act-dismiss");
    if (out) out.click();
    else dlg.dispatchEvent(new Event("cancel", { cancelable: true }));
  },
  /** Scrub mode (item 389): the surface's Scrub button and its lamp. */
  scrub: () => store.scrub,
  setScrub: (on) => setScrub(on),
  selMode: () => store.selMode,
  setSelMode: (on) => { if (selView()) setSelMode(on); },
  undo() { store.undo?.undo(); },
  /** Save, as Ctrl+S: anywhere, any time (Save As… for an untitled project). */
  save() { if (store.doc) viewNamed("files").save(); },
  cursorRow: () => markerCursorRow(),
  /** The focused grid's cursor row (the jog's grid), or null where rows are
   *  not the grid's (the Cues view, the other views). */
  gridRow() {
    if (!store.doc) return null;
    if (store.view === "timeline") return store.cursor.row;
    if (store.view === "pattern") return viewNamed("pattern").cursor.row;
    return null;
  },
  marker: () => store.marker ?? null,
  setMarker(row) { store.marker = row; },
  gotoMarker,
  /** The transport's reading (item 388): bars and beats, or cues and rows —
   *  the song's own, which the top bar's readout shows too. */
  beatsMode: () => store.transportBeats,
  setBeatsMode(on) { store.transportBeats = on; },
  position: surfacePosition,
};
const surface = new ControlSurface(surfaceHost);
// The lanes as the song leaves them at the cursor, for a stopped surface. The
// open document's edits reach it as they reach the live engine; a load or a
// song switch takes it afresh (it compares the document and the song).
const laneChase = new LaneChase();
store.on("edit", (dirty) => laneChase.onDirty(dirty ?? []));

// The master keyboard (item 379): MIDI keys are the piano keys — entered in
// record mode on the grids, auditioned everywhere else (the views where typed
// piano keys are inert too: a MIDI key steals nothing from them).
const keyboardHost = {
  octave: () => jam.octave,
  period() {
    const p = jam.preset();
    return p?.table?.length ?? 0;
  },
  enterNote(id, noteFor, velocity) {
    if (!store.record || !store.doc || document.querySelector("dialog:modal")) return false;
    const volume = velocity === undefined ? undefined : velocityVolume(velocity, store.doc.wideCells === true);
    const entered = store.view === "timeline" ? viewNamed("timeline").enterMidiNote(id, noteFor, volume, jam)
      : store.view === "pattern" ? viewNamed("pattern").enterMidiNote(id, noteFor, volume)
      : false;
    if (entered) updateStatus();
    return entered;
  },
  audition: (id, noteFor) => jam.midiDown(id, noteFor(jam.preset())),
  release: (id) => jam.midiUp(id),
  /** Where the pedal writes: the cursor's cell, in record mode, on a grid
   *  that shows it (not Mini Mode), with no dialog over it. */
  pedalTarget() {
    if (document.querySelector("dialog:modal")) return null;
    if (store.view === "timeline" && viewNamed("timeline").mini()) return null;
    return surfaceHost.editTarget();
  },
};
const masterKeyboard = new MasterKeyboard(keyboardHost);
const midiLink = startMidiLink({ surface, keyboard: masterKeyboard, badge: $("midiBadge"), onBadge: refitTopbar });
refitTopbar(); // the badge shows only where there is MIDI
store.midiLink = midiLink; // the Settings tab's MIDI category

let playLit = false; // ▶ is green, as the engine plays

/** The position counts under the pointer while the song plays, and a click on
 *  it switches its reading: writeText keeps the node that was pressed. */
function showText(id, text) { writeText($(id), text); }

function frame() {
  const audio = store.audio;
  if (audio && store.doc) {
    const cue = audio.getCuePosition(), row = audio.getTrackerRow();
    const map = store.transportBeats ? viewNamed("timeline")?.getMap() : null;
    if (map) {
      // Bars, beats and rows (item 388), counted as the grid bands them.
      const { pri, sec } = store.beatsAt(cue);
      showText("posMode", t("topbar.posBars"));
      showText("posText", barsText(barsBeats({ row, pri, sec, barsBefore: barsBeforeCue(map, cue) })));
    } else {
      showText("posMode", t("topbar.posCueRow"));
      showText("posText", cueRowText(cue, row));
    }
    showText("posBpm", String(audio.getBPM() || "–––"));
    showText("posSpd", String(audio.getTickRate() || "––").padStart(2, "0"));
    const playing = audio.isPlaying();
    if (playing !== playLit) {
      playLit = playing;
      $("playBtn").classList.toggle("on", playing);
      $("playBtn").setAttribute("aria-pressed", String(playing));
    }
  }
  linkCues();
  activeTimeline(); // keeps "the Timeline focused last" current for Goto
  if (followLamp.isOn() !== split.follow) followLamp.setOn(split.follow); // the focused pane's
  // Every view a pane is showing gets a frame, not just the focused one — and
  // two panes on the same view are two copies, each with its own scroll, and
  // each pane its own Follow (item 381).
  for (let i = 0; i < paneViews.length; i++) {
    const name = split.paneView(i);
    const obj = name ? paneViews[i].get(name)?.obj : null;
    if (!obj) continue;
    obj.followsPlayback = split.paneFollows(i);
    obj.frame?.();
  }
  if (store.viewOpen("timeline")) masterStrip.frame();
  instLookup.frame(); // play-indicator lamps (item 169); no-ops while hidden
  midiLink.frame(); // the control surface's lamps, motor fader and displays (item 379)
  scrubFrame();     // scrub mode's sound stops when the cursor does (item 389)
  keymapBar.frame();  // held-key highlight (item 187); no-ops while hidden
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Every number field and dropdown in the app becomes a step-button group
// (item 156). Started here rather than called per view: the panes, the
// popups and the modals all build their own controls, and a watcher is the
// only way none of them can be forgotten.
startControlEnhancer();

// Nothing under it can be used until the agreement is accepted, once per text.
{
  const a = await agreement;
  window.__splash?.done(); // app shell ready — fade out the boot splash (item 67)
  if (a.ask) {
    if (await showAgreement({ ...a, desktop: DESKTOP })) a.accept();
    else {
      if (DESKTOP) window.close(); // the shell quits
      else location.replace(ABOUT_PAGE);
      await new Promise(() => {}); // the page is going: start nothing more
    }
  }
}

// The desktop app keeps projects, soundfonts and keymaps as files in
// ~/Microtone: what earlier builds kept inside this profile goes there, once
// (storage/carry-over.js), and the File view shows it.
carryOverFromOpfs().then((c) => {
  if (!c || c.projects + c.soundfonts + c.keymaps === 0) return;
  eachOpenView("files", (v) => v.refresh());
  showBanner({
    text: t("files.carriedOver", { ...c, folder: opfs.location("root") }),
    actions: [
      { label: t("files.showFolder"), onClick: () => opfs.reveal("projects"), primary: true },
      { label: t("sf.dismiss") },
    ],
  });
}).catch((err) => console.warn("copying the app's stored projects into the folder:", err));

// The desktop app: a newer version, offered in a banner (desktopupdates.js).
startDesktopUpdates({ showBanner, showModal, t, isDirty: () => !!store.doc?.dirty });

// ...and so does what the earlier desktop app kept, which the shell copies at
// every start (desktop-qt/src/oldapp.h): said once, the first time.
oldAppCopy().then(async (c) => {
  if (!c || c.projects + c.soundfonts + c.keymaps === 0) return;
  eachOpenView("files", (v) => v.refresh());
  if (c.soundfonts) libraryChangedElsewhere();
  if (!c.tell) return;
  const beside = c.beside ? " " + t("files.oldAppBeside", c) : "";
  showBanner({
    text: t("files.oldAppCopied", { ...c, folder: opfs.location("root") }) + beside,
    actions: [
      { label: t("files.showFolder"), onClick: () => opfs.reveal("projects"), primary: true },
      { label: t("sf.dismiss") },
    ],
  });
  await oldAppTold();
}).catch((err) => console.warn("bringing over the earlier desktop app's projects:", err));

// Booted straight into the Analogue Warmth Edition (April 1st, a published
// run, ?theme=warmth, or config.toml) — all land before the onThemeChange listener
// above is registered, so the pitch goes out from here, after the shell is up
// and nothing else is about to open over it.
if (currentTheme() === WARMTH) showWarmthSplash();
