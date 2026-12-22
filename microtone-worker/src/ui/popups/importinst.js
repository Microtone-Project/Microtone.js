// Import-instruments popup — pick a .taud/.tsii/.sf2/.bnk source and merge
// chosen instruments (samples + Ixmp patches + meta layers) into the current
// project via bankmerge.planImport + the invertible importBankOp. An .sf2 or
// .bnk source gets a preset/patch picker instead: the chosen entries are
// built into a .tsii bank by the canonical midi2taud/opl2taud machinery
// (src/convert/sf2bank.py, src/convert/bnkbank.py, under Pyodide) — an .sf2 at
// the destination song's BPM — then merged through the same pipeline. A .bnk
// patch becomes a two-operator OPL instrument (Metainstrument type 8) — there is no
// song here to say which of them, if any, were rhythm-mode drums. A Taud Sound
// Archive (.tsar — the soundfont library keeps them) needs no converter: its
// programs are already built, read where the file lies and imported as they are
// (src/doc/tsarbank.js), the fades fitted to the song's tempo.

import { readTaud } from "../../../core/format/taud-read.js";
import { POOL_MAX } from "../../../core/format/taud-const.js";
import { sampleSpans } from "../../doc/document.js";
import { Document } from "../../doc/document.js";
import { bankInventory, planImport, poolFreeBytes } from "../../doc/bankmerge.js";
import { importBankOp } from "../../doc/ops.js";
import { pickFile } from "../../storage/import-export.js";
import { listSf2Presets, buildSf2Bank, listBnkPresets, buildBnkBank } from "../../convert/convert.js";
import { t } from "../i18n.js";
import { loadErrorText } from "../loaderror.js";
import { actionRow } from "../components/actions.js";
import { showModal, showAlert } from "../components/modal.js";
import { addSoundfontFiles } from "../sflibrary.js";
import { openTsar, programBank, TSAR_NO_BANK, TSAR_NO_PROGRAM, TSAR_FLAG_MULTICHANNEL, TSAR_FLAG_DRUM_KIT }
  from "../../../core/format/tsar.js";
import { tsarBank } from "../../doc/tsarbank.js";
import { slotDemand } from "../../doc/cleanup.js";
import { planReplaceInstrument, replaceInstrumentOp, replaceBudget, trimBankTo } from "../../doc/replaceinst.js";
import { foldLevels } from "../../doc/levelfold.js";
import { renderInstrumentPreview } from "../../../core/audio/offline-render.js";
import { SamplePreview } from "../samplepreview.js";

const hex3 = (n) => "$" + n.toString(16).toUpperCase().padStart(3, "0");

function fmtBytes(n) {
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}

/**
 * File pick → selection dialog → apply. Resolves with {firstSlot, count}
 * after a successful import, null when cancelled/failed.
 */
export async function showImportInstruments(store) {
  if (!store.doc) return null;
  const file = await pickFile(".taud,.tsii,.sf2,.bnk,.tsar", t("dialog.instruments"));
  if (!file) return null;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".tsar")) {
    // read where it lies: only the programs picked are ever read whole
    let arc;
    try {
      arc = await openTsar(file);
    } catch (err) {
      showAlert(t("import.cantRead", { name: file.name, err: err.message }));
      return null;
    }
    return importFromSf2(store, file.name, null, { tsar: arc, libraryFile: file });
  }
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  if (lower.endsWith(".sf2")) {
    return importFromSf2(store, file.name, fileBytes, { libraryFile: file });
  }
  if (lower.endsWith(".bnk")) {
    return importFromBnk(store, file.name, fileBytes);
  }
  return importFromBank(store, file.name, fileBytes);
}

/**
 * A .taud or .tsii's instruments → selection dialog → apply: Import… after
 * its file pick, and the File view's Instruments tab with a stored pack.
 * Resolves as showImportInstruments does.
 */
export async function importFromBank(store, fileName, fileBytes) {
  if (!store.doc) return null;
  const file = { name: fileName };
  let src, parsed;
  try {
    parsed = await readTaud(fileBytes);
    if (parsed.kind === "tpif") throw new Error("a .tpif carries patterns only — no instruments");
    src = new Document(parsed);
  } catch (err) {
    showAlert(t("import.cantRead", { name: file.name, err: await loadErrorText(err, fileBytes) }));
    return null;
  }
  const inventory = bankInventory(src);
  if (inventory.length === 0) {
    showAlert(t("import.noInstruments", { name: file.name }));
    return null;
  }

  const destUsed = new Set(store.doc.usedInstrumentSlots());
  let freeLow = 0;
  for (let s = 1; s <= 255; s++) if (!destUsed.has(s)) freeLow++;
  // A stereo sample occupies one span per channel (item 90).
  const poolUsed = store.doc.sampleList()
    .reduce((n, e) => n + e.len * sampleSpans(e).length, 0);

  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "modal import-modal";
    const h = document.createElement("h3");
    h.textContent = `Import instruments from ${file.name}`;
    const hint = document.createElement("p");
    hint.className = "dim";
    hint.textContent =
      "Selecting a Metainstrument imports its layer instruments too. " +
      "Samples are deduped against the project's pool.";
    const bar = document.createElement("div");
    bar.className = "import-bar";
    const allBtn = document.createElement("button");
    allBtn.textContent = "All";
    const noneBtn = document.createElement("button");
    noneBtn.textContent = "None";
    const tally = document.createElement("span");
    tally.className = "import-tally";
    bar.append(allBtn, noneBtn, tally);

    const list = document.createElement("div");
    list.className = "import-list";
    const boxes = [];
    // ▶ (item 387): hear an instrument before importing it — a note rendered
    // offline by an engine of its own, at the destination song's tuning.
    const preview = new SamplePreview(() => store.audio?.context ?? null);
    const playBtn = (slot) => {
      const b = el("button", "import-play", "\u25B6");
      b.type = "button";
      b.title = t("import.previewTitle");
      b.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const r = renderInstrumentPreview(parsed, slot, { song: store.song });
        if (r) preview.play([r.left, r.right], r.rate);
      });
      return b;
    };
    for (const e of inventory) {
      const row = document.createElement("label");
      row.className = "import-row";
      const box = document.createElement("input");
      box.type = "checkbox";
      // layer children of metas start unchecked — picking the meta pulls them
      box.checked = e.layerOf.length === 0;
      box.dataset.slot = e.slot;
      const badge = e.isFm ? `FM·${e.layerCount}`
        : e.isMeta ? "META" : e.patchCount > 0 ? `IXMP·${e.patchCount}` : "";
      const note = e.layerOf.length > 0 ? `layer of ${e.layerOf.map(hex3).join(" ")}` :
        e.sampleBytes > 0 ? fmtBytes(e.sampleBytes) : "";
      row.append(box, playBtn(e.slot), el("span", "idx", hex3(e.slot)),
        el("span", "name", e.name || "(unnamed)"),
        ...(e.stereo ? [stereoTag()] : []),
        el("span", "badge-sm", badge),
        el("span", "note", note));
      list.appendChild(row);
      boxes.push(box);
    }

    const info = document.createElement("p");
    info.className = "dim";
    info.textContent =
      `Project: ${fmtBytes(poolUsed)} of ${fmtBytes(store.doc.poolSize)} pool used (it grows to ${fmtBytes(POOL_MAX)}) · ` +
      `${freeLow} free note-addressable slots ($01–$FF)`;
    const errEl = document.createElement("p");
    errEl.className = "import-error";
    errEl.hidden = true;

    const { row: btnRow, proceed: okBtn, cancel: cancelBtn } =
      actionRow({ cancel: true, proceed: "Import" });

    dlg.append(h, hint, bar, list, info, errEl, btnRow);
    document.body.appendChild(dlg);

    const picked = () => boxes.filter((b) => b.checked).map((b) => Number(b.dataset.slot));
    const updateTally = () => {
      const slots = new Set(picked());
      let bytes = 0;
      for (const e of inventory) if (slots.has(e.slot)) bytes += e.sampleBytes;
      tally.textContent = `${slots.size} selected · ≤ ${fmtBytes(bytes)} samples`;
      okBtn.disabled = slots.size === 0;
    };
    list.addEventListener("change", updateTally);
    allBtn.addEventListener("click", () => { boxes.forEach((b) => { b.checked = true; }); updateTally(); });
    noneBtn.addEventListener("click", () => { boxes.forEach((b) => { b.checked = false; }); updateTally(); });
    updateTally();

    const finish = (result) => { preview.dispose(); dlg.close(); dlg.remove(); resolve(result); };
    cancelBtn.addEventListener("click", (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener("cancel", () => finish(null));
    dlg.addEventListener("keydown", (e) => e.stopPropagation());
    okBtn.addEventListener("click", (e) => {
      e.preventDefault();
      const plan = planImport(store.doc, src, picked());
      if (plan.error) {
        errEl.textContent = plan.error;
        errEl.hidden = false;
        return;
      }
      store.undo.apply(importBankOp(plan));
      const destSlots = plan.insts.filter((it) => it.topLevel).map((it) => it.destSlot);
      finish({ firstSlot: Math.min(...destSlots), count: plan.insts.length });
    });
    dlg.showModal();
  });
}

/**
 * A ▶ for a row of a converted source (item 387): `build()` resolves the
 * one-entry .tsii bytes for it (an .sf2 preset or a .bnk patch, converted on
 * the first click and kept), and its instrument is heard as the bank-file
 * rows' are. `onError(err)` hears a conversion that failed.
 */
function convertedPlayButton(store, preview, build, onError) {
  const b = el("button", "import-play", "\u25B6");
  b.type = "button";
  b.title = t("import.previewTitle");
  let bank = null;
  b.addEventListener("click", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (b.disabled) return;
    try {
      if (!bank) {
        b.disabled = true;
        b.textContent = "\u2026";
        const built = await build();     // a .tsii's bytes, or (an archive's program) parsed
        bank = built instanceof Uint8Array ? await readTaud(built) : built;
      }
      const slot = new Document(bank).usedInstrumentSlots().find((x) => x <= 255);
      const r = slot ? renderInstrumentPreview(bank, slot, { song: store.song }) : null;
      if (r) preview.play([r.left, r.right], r.rate);
    } catch (err) {
      onError(err);
    } finally {
      b.disabled = false;
      b.textContent = "\u25B6";
    }
  });
  return b;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

/** The Samples list's stereo chip, on an instrument (or preset) that has a
 *  stereo sample. */
function stereoTag() {
  const tag = el("span", "smp-tag", t("smp.stereoTag"));
  tag.title = t("import.stereoTagTitle");
  return tag;
}

/**
 * SF2 source: preset picker (name filter, All/None over visible rows, drums
 * annotated) → build a .tsii from the selection at the destination song's BPM
 * → merge every top-level slot of that bank. Resolves like the main popup.
 * Exported for the Instruments-view New… shortcut. With `choices`
 * ([{ id, label, note?, load() → {name, bytes} | {kind: "tsar", name, arc} }]:
 * the bundled soundfont and the soundfont library) the dialog opens on
 * `initial` and offers the others in a dropdown, showing each one's note;
 * `onChoose(id)` hears every pick. With `tsar` (an open archive) in place of
 * `sf2Bytes` the list is the archive's programs and nothing is converted: the
 * picked programs are imported as they are (tsarBank). With `libraryFile`
 * (the File it was picked as) a Save to library button also keeps the
 * soundfont in the File view's library — converted in the background, whether
 * or not anything is imported now. The Replace choice (`replaceSlot` opens on
 * one) puts ONE picked program in place of an instrument of the project's,
 * with only the zones that instrument's notes reach (replaceinst.js).
 */
export function importFromSf2(store, fileName, sf2Bytes,
                              { choices = null, initial = null, onChoose = null, libraryFile = null,
                                tsar = null, replaceSlot = null } = {}) {
  let arc = tsar;                  // the archive up, when the source is one
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "modal import-modal";
    const h = document.createElement("h3");
    const heading = () => { h.textContent = `Import instruments from ${fileName ?? "…"}`; };
    heading();

    const bar = document.createElement("div");
    bar.className = "import-bar";
    const filter = document.createElement("input");
    filter.type = "search";
    filter.placeholder = "filter presets…";
    filter.className = "import-filter";
    const allBtn = el("button", "", "All");
    const noneBtn = el("button", "", "None");
    const tally = el("span", "import-tally", "");
    bar.append(filter, allBtn, noneBtn, tally);

    const list = document.createElement("div");
    list.className = "import-list";
    list.append(el("div", "import-row dim", "reading presets…"));

    // Which soundfont, when there is more than one to take from.
    const source = document.createElement("div");
    source.className = "import-source";
    const pick = document.createElement("select");
    const sourceNote = el("p", "import-source-note dim", "");
    if (choices) {
      const lab = el("label", "", t("sf.pickLabel") + " ");
      for (const c of choices) pick.append(new Option(c.label, c.id));
      pick.value = initial ?? choices[0].id;
      lab.append(pick);
      source.append(lab, sourceNote);
    }

    const statusEl = el("p", "dim", "");
    // Item 90.1: SF2 instruments built from stereo sample pairs can come in as
    // genuine stereo (two pool spans + an Ixmp stereo patch) or be mixed down
    // to mono as they always were. Mono is the default because stereo doubles
    // the pool cost of every such instrument.
    const stereoLab = document.createElement("label");
    stereoLab.className = "import-opt";
    const stereoBox = document.createElement("input");
    stereoBox.type = "checkbox";
    stereoLab.title = t("import.sf2StereoTitle");
    stereoLab.append(stereoBox, document.createTextNode(" " + t("import.sf2Stereo")));
    // An archive keeps what its pedals and wheel bring in (item 422); an .sf2
    // built here has only what sounds at rest.
    const ctlLab = document.createElement("label");
    ctlLab.className = "import-opt";
    ctlLab.title = t("import.controllersTitle");
    const ctlBox = document.createElement("input");
    ctlBox.type = "checkbox";
    ctlBox.checked = true;
    ctlLab.append(ctlBox, document.createTextNode(" " + t("import.controllers")));
    // Replace (item 424): one program in place of one of the project's
    // instruments, bringing only what that instrument's notes reach.
    const replaceLab = el("label", "import-opt", t("import.replaceLabel") + " ");
    replaceLab.title = t("import.replaceTitle");
    const replacePick = document.createElement("select");
    replacePick.append(new Option(t("import.replaceNone"), ""));
    for (const s of store.doc.usedInstrumentSlots().filter((x) => x >= 1 && x <= 0xff)) {
      const name = store.doc.instrumentName(s);
      replacePick.append(new Option(`$${s.toString(16).toUpperCase().padStart(2, "0")}${name ? " " + name : ""}`, String(s)));
    }
    if (replaceSlot !== null && [...replacePick.options].some((o) => o.value === String(replaceSlot))) {
      replacePick.value = String(replaceSlot);
    }
    replaceLab.append(replacePick);
    const replaceNote = el("p", "import-replace-note dim", "");
    const target = () => (replacePick.value === "" ? null : Number(replacePick.value));
    const errEl = el("p", "import-error", "");
    errEl.hidden = true;
    const { row: btnRow, proceed: okBtn, cancel: cancelBtn, alternatives: [saveBtn] } = actionRow({
      cancel: true,
      alternatives: libraryFile ? [{ label: t("sf.saveToLibrary"), title: t("sf.saveToLibraryTitle") }] : [],
      proceed: { label: t("common.import"), disabled: true },
    });
    saveBtn?.addEventListener("click", async () => {
      saveBtn.disabled = true;
      const taken = await addSoundfontFiles([libraryFile], {
        confirmReplace: (title) => showModal({ title: t("sf.replaceAsk", { name: title }), okLabel: t("sf.replace") }),
      });
      if (taken) saveBtn.textContent = t("sf.savedToLibrary");
      else saveBtn.disabled = false;
    });

    dlg.append(h, ...(choices ? [source] : []), bar, list, stereoLab, ctlLab, replaceLab, replaceNote, statusEl, errEl, btnRow);
    document.body.appendChild(dlg);
    const preview = new SamplePreview(() => store.audio?.context ?? null);
    const finish = (result) => { preview.dispose(); dlg.close(); dlg.remove(); resolve(result); };
    cancelBtn.addEventListener("click", (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener("cancel", () => finish(null));
    dlg.addEventListener("keydown", (e) => e.stopPropagation());
    dlg.showModal();
    const showErr = (err) => { errEl.textContent = `preview failed: ${err.message}`; errEl.hidden = false; };

    const rows = []; // {box, row, preset}
    // an .sf2's presets are picked by MIDI address, an archive's programs by number
    const picked = () => rows.filter((r) => r.box.checked).map((r) => r.preset.key ?? [r.preset.bank, r.preset.program]);
    const bpmNow = () => store.doc.songs[store.songIndex ?? 0]?.bpm ?? 125;
    const updateTally = () => {
      const n = picked().length;
      tally.textContent = `${n} selected`;
      okBtn.disabled = n === 0 || (target() !== null && n !== 1);
    };
    // A replacement takes one program: ticking a row unticks the rest.
    const showReplace = () => {
      const slot = target();
      allBtn.disabled = slot !== null;
      okBtn.textContent = slot === null ? t("common.import") : t("import.replaceGo");
      replaceNote.hidden = slot === null;
      if (slot === null) return;
      const name = `$${slot.toString(16).toUpperCase().padStart(2, "0")}`;
      replaceNote.textContent = slotDemand(store.doc, slot)
        ? t("import.replaceTrim", { slot: name })
        : t("import.replaceWhole", { slot: name });
      const on = rows.filter((r) => r.box.checked);
      for (const r of on.slice(1)) r.box.checked = false;
      updateTally();
    };
    replacePick.addEventListener("change", showReplace);
    list.addEventListener("change", (e) => {
      if (target() === null || !e.target.checked) return;
      for (const r of rows) if (r.box !== e.target) r.box.checked = false;
      updateTally();
    });
    const applyFilter = () => {
      const q = filter.value.trim().toLowerCase();
      for (const r of rows) {
        r.row.hidden = q !== "" && !r.preset.name.toLowerCase().includes(q);
      }
    };
    filter.addEventListener("input", applyFilter);
    allBtn.addEventListener("click", () => {
      for (const r of rows) if (!r.row.hidden) r.box.checked = true;
      updateTally();
    });
    noneBtn.addEventListener("click", () => {
      for (const r of rows) r.box.checked = false;
      updateTally();
    });
    list.addEventListener("change", updateTally);

    const status = (line) => { statusEl.textContent = line; };
    let listing = 0; // the newest listing wins when picks overtake each other
    const listPresets = () => {
      const seq = ++listing;
      rows.length = 0;
      ctlLab.hidden = !arc || arc.version === 1;
      list.replaceChildren(el("div", "import-row dim", "reading presets…"));
      updateTally();
      errEl.hidden = true;
      if (arc) return listPrograms(seq);
      return listSf2Presets(sf2Bytes, { onStatus: status }).then((presets) => {
        if (seq !== listing) return;
        list.innerHTML = "";
        for (const p of presets) {
          const row = document.createElement("label");
          row.className = "import-row";
          const box = document.createElement("input");
          box.type = "checkbox";
          // ▶ builds this preset alone (item 387), from the soundfont that
          // listed it, at the song's tempo and the stereo choice of the moment
          const bytes = sf2Bytes;
          const play = convertedPlayButton(store, preview, () => buildSf2Bank(bytes, [[p.bank, p.program]], {
            bpm: store.doc.songs[store.songIndex ?? 0]?.bpm ?? 125, stereo: stereoBox.checked, onStatus: status,
          }), showErr);
          row.append(box, play,
            el("span", "idx", `${p.bank}:${String(p.program).padStart(3, "0")}`),
            el("span", "name", p.name),
            ...(p.stereo ? [stereoTag()] : []),
            el("span", "note", p.bank === 128 ? "drum kit" : ""));
          list.appendChild(row);
          rows.push({ box, row, preset: p });
        }
        applyFilter();
        status(`${presets.length} presets — bank built at ${store.doc.songs[store.songIndex ?? 0]?.bpm ?? 125} BPM (the song's tempo)`);
        updateTally();
        filter.focus();
      }).catch((err) => {
        if (seq !== listing) return;
        errEl.textContent = `Can't read ${fileName}: ${err.message}`;
        errEl.hidden = false;
      });
    };
    // An archive's programs: what each is, and the pool it takes at most.
    const listPrograms = (seq) => {
      if (seq !== listing) return;
      const a = arc;
      list.innerHTML = "";
      for (const p of a.programs) {
        const row = document.createElement("label");
        row.className = "import-row";
        const box = document.createElement("input");
        box.type = "checkbox";
        const play = convertedPlayButton(store, preview,
          () => programBank(a, p.index, { bpm: bpmNow(), fold: !stereoBox.checked }), showErr);
        const addr = p.bank !== TSAR_NO_BANK && p.program !== TSAR_NO_PROGRAM
          ? `${p.bank}:${String(p.program).padStart(3, "0")}` : `#${p.index}`;
        const drum = (p.flags & TSAR_FLAG_DRUM_KIT) !== 0;
        row.append(box, play, el("span", "idx", addr), el("span", "name", p.name),
          ...((p.flags & TSAR_FLAG_MULTICHANNEL) ? [stereoTag()] : []),
          el("span", "note", (drum ? "drum kit · " : "") + fmtBytes(p.poolSize)));
        list.appendChild(row);
        rows.push({ box, row, preset: { name: p.name, key: p.index } });
      }
      applyFilter();
      status(t("import.tsarStatus", { count: a.programs.length, source: a.source, bpm: bpmNow() }));
      updateTally();
      filter.focus();
    };
    // A pick loads its soundfont (a library one is unzipped from storage, an
    // archive opened where it lies) and lists its presets; the bank is built
    // from whichever is up at Import.
    const choose = async () => {
      const c = choices.find((x) => x.id === pick.value);
      sourceNote.textContent = c.note ?? "";
      sourceNote.hidden = !c.note;
      onChoose?.(c.id);
      const seq = ++listing;
      sf2Bytes = null;
      arc = null;
      list.replaceChildren(el("div", "import-row dim", "loading the soundfont…"));
      rows.length = 0;
      updateTally();
      try {
        const sf = await c.load();
        if (seq !== listing) return;
        if (!sf) throw new Error("not available");
        fileName = sf.name;
        if (sf.kind === "tsar") arc = sf.arc;
        else sf2Bytes = sf.bytes;
        heading();
        listPresets();
      } catch (err) {
        if (seq !== listing) return;
        errEl.textContent = `Can't read ${c.label}: ${err.message}`;
        errEl.hidden = false;
      }
    };
    if (choices) {
      pick.addEventListener("change", choose);
      choose();
    } else {
      listPresets();
    }
    showReplace();

    okBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      const selection = picked();
      if (selection.length === 0 || (!sf2Bytes && !arc)) return;
      okBtn.disabled = true;
      errEl.hidden = true;
      try {
        const bpm = bpmNow();
        let src, topLevel;
        const slot = target();
        if (slot !== null) {
          // what the instrument's notes reach, and the room it leaves: an
          // archive's program is cut to it before a sample is read
          const demand = slotDemand(store.doc, slot);
          if (arc) {
            ({ doc: src, roots: topLevel } = await tsarBank(arc, selection,
              { bpm, fold: !stereoBox.checked, controllers: ctlBox.checked, budget: replaceBudget(store.doc, slot), demands: [demand],
                onProgress: (f) => status(t("import.tsarReading", { pct: Math.round(f * 100) })) }));
          } else {
            const tsii = await buildSf2Bank(sf2Bytes, selection, { bpm, stereo: stereoBox.checked, onStatus: status });
            src = new Document(foldLevels(await readTaud(tsii)));
            topLevel = src.usedInstrumentSlots().filter((s) => s <= 255);
            trimBankTo(src, topLevel[0], demand);
          }
          const plan = planReplaceInstrument(store.doc, slot, src, topLevel[0]);
          if (plan.error) {
            errEl.textContent = plan.error;
            errEl.hidden = false;
            okBtn.disabled = false;
            return;
          }
          store.undo.apply(replaceInstrumentOp(plan));
          finish({ firstSlot: slot, count: plan.imp.insts.length });
          return;
        }
        if (arc) {
          // the programs as they are, one bank, in the order listed
          // fitted into the room the project's pool has left (§9.4)
          ({ doc: src, roots: topLevel } = await tsarBank(arc, selection,
            { bpm, fold: !stereoBox.checked, controllers: ctlBox.checked, budget: poolFreeBytes(store.doc),
              onProgress: (f) => status(t("import.tsarReading", { pct: Math.round(f * 100) })) }));
        } else {
          const tsii = await buildSf2Bank(sf2Bytes, selection,
            { bpm, stereo: stereoBox.checked, onStatus: status });
          src = new Document(foldLevels(await readTaud(tsii)));
          topLevel = src.usedInstrumentSlots().filter((s) => s <= 255);
        }
        const plan = planImport(store.doc, src, topLevel);
        if (plan.error) {
          errEl.textContent = plan.error;
          errEl.hidden = false;
          okBtn.disabled = false;
          return;
        }
        store.undo.apply(importBankOp(plan));
        const destSlots = plan.insts.filter((it) => it.topLevel).map((it) => it.destSlot);
        finish({ firstSlot: Math.min(...destSlots), count: plan.insts.length });
      } catch (err) {
        errEl.textContent = `bank build failed: ${err.message}`;
        errEl.hidden = false;
        okBtn.disabled = false;
      }
    });
  });
}

/**
 * AdLib .BNK source: patch picker (name filter, All/None over visible rows)
 * → build a .tsii from the selection via opl2taud (each patch becomes a
 * two-operator OPL instrument) → merge every top-level slot of that bank.
 * Resolves like the main popup.
 */
export function importFromBnk(store, fileName, bnkBytes) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "modal import-modal";
    const h = document.createElement("h3");
    h.textContent = `Import instruments from ${fileName}`;

    const bar = document.createElement("div");
    bar.className = "import-bar";
    const filter = document.createElement("input");
    filter.type = "search";
    filter.placeholder = "filter patches…";
    filter.className = "import-filter";
    const allBtn = el("button", "", "All");
    const noneBtn = el("button", "", "None");
    const tally = el("span", "import-tally", "");
    bar.append(filter, allBtn, noneBtn, tally);

    const list = document.createElement("div");
    list.className = "import-list";
    list.append(el("div", "import-row dim", "reading patches…"));

    const statusEl = el("p", "dim", "");
    const errEl = el("p", "import-error", "");
    errEl.hidden = true;
    const { row: btnRow, proceed: okBtn, cancel: cancelBtn } =
      actionRow({ cancel: true, proceed: { label: "Import", disabled: true } });

    dlg.append(h, bar, list, statusEl, errEl, btnRow);
    document.body.appendChild(dlg);
    const preview = new SamplePreview(() => store.audio?.context ?? null);
    const finish = (result) => { preview.dispose(); dlg.close(); dlg.remove(); resolve(result); };
    cancelBtn.addEventListener("click", (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener("cancel", () => finish(null));
    dlg.addEventListener("keydown", (e) => e.stopPropagation());
    dlg.showModal();
    const showErr = (err) => { errEl.textContent = `preview failed: ${err.message}`; errEl.hidden = false; };

    const rows = []; // {box, row, patch}
    const picked = () => rows.filter((r) => r.box.checked).map((r) => r.patch.index);
    const updateTally = () => {
      const n = picked().length;
      tally.textContent = `${n} selected`;
      okBtn.disabled = n === 0;
    };
    const applyFilter = () => {
      const q = filter.value.trim().toLowerCase();
      for (const r of rows) {
        r.row.hidden = q !== "" && !r.patch.name.toLowerCase().includes(q);
      }
    };
    filter.addEventListener("input", applyFilter);
    allBtn.addEventListener("click", () => {
      for (const r of rows) if (!r.row.hidden) r.box.checked = true;
      updateTally();
    });
    noneBtn.addEventListener("click", () => {
      for (const r of rows) r.box.checked = false;
      updateTally();
    });
    list.addEventListener("change", updateTally);

    const status = (line) => { statusEl.textContent = line; };
    listBnkPresets(bnkBytes, { onStatus: status }).then((patches) => {
      list.innerHTML = "";
      for (const p of patches) {
        const row = document.createElement("label");
        row.className = "import-row";
        const box = document.createElement("input");
        box.type = "checkbox";
        const play = convertedPlayButton(store, preview,
          () => buildBnkBank(bnkBytes, [p.index], { onStatus: status }), showErr);
        row.append(box, play, el("span", "idx", String(p.index)), el("span", "name", p.name || "(unnamed)"));
        list.appendChild(row);
        rows.push({ box, row, patch: p });
      }
      status(`${patches.length} patches — bank built at ${store.doc.songs[store.songIndex ?? 0]?.bpm ?? 125} BPM (the song's tempo)`);
      updateTally();
      filter.focus();
    }).catch((err) => {
      errEl.textContent = `Can't read ${fileName}: ${err.message}`;
      errEl.hidden = false;
    });

    okBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      const selection = picked();
      if (selection.length === 0) return;
      okBtn.disabled = true;
      errEl.hidden = true;
      try {
        const tsii = await buildBnkBank(bnkBytes, selection, { onStatus: status });
        const src = new Document(await readTaud(tsii));
        const topLevel = src.usedInstrumentSlots().filter((s) => s <= 255);
        const plan = planImport(store.doc, src, topLevel);
        if (plan.error) {
          errEl.textContent = plan.error;
          errEl.hidden = false;
          okBtn.disabled = false;
          return;
        }
        store.undo.apply(importBankOp(plan));
        const destSlots = plan.insts.filter((it) => it.topLevel).map((it) => it.destSlot);
        finish({ firstSlot: Math.min(...destSlots), count: plan.insts.length });
      } catch (err) {
        errEl.textContent = `bank build failed: ${err.message}`;
        errEl.hidden = false;
        okBtn.disabled = false;
      }
    });
  });
}
