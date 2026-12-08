// Export-instruments popup (item 229): the project's instruments as a .tsii
// bank. Every top-level instrument starts ticked — untick the ones to leave
// out; a metainstrument takes what it is built from whatever the ticks say
// (bankExportClosure). Slot numbers are kept, so the bank still lines up with
// this project's patterns and with any .tpif written against it. Pool regions
// ride along unless their box is cleared.
//
// The bank goes into the instrument library (instlibrary.js, the File view's
// Instruments tab: item 362), which downloads it from there; only where there
// is no storage (a private window) is it downloaded at once. It may carry a
// name, copyright and message of its OWN — the pack's, not the project's
// (TAUD_FILE_FORMAT.md §8) — which start empty.
//
// Or as a SOUND ARCHIVE (.tsar, TAUD_SOUND_ARCHIVE.md §10 "From a project";
// src/doc/tsarexport.js): each ticked instrument a program of one archive —
// itself in slot $01, its layers beside it — saved to the soundfont library
// (File › Soundfonts), where New… offers it to any project. Only sampled and
// layered instruments go that way; the others' rows are greyed out.

import { planBankExport, bankExportSize } from "../../doc/cleanup.js";
import { regionBytes } from "../../doc/sampleregions.js";
import { Document } from "../../doc/document.js";
import { ZSTD_LEVEL_SAVE } from "../../../core/format/zstd.js";
import { unescapeName } from "../../../core/format/names.js";
import { download } from "../../storage/import-export.js";
import * as opfs from "../../storage/opfs.js";
import { packFile, packTitle, packExists, packSections, savePack, showInstrumentLibrary } from "../instlibrary.js";
import { tsarExportable, buildTsarExport } from "../../doc/tsarexport.js";
import { tsarDocs, saveArchive, librarySoundfonts, showSoundfontLibrary } from "../sflibrary.js";
import { downloadBlob } from "../../storage/import-export.js";
import { showModal, showAlert } from "../components/modal.js";
import { showBanner } from "../components/banner.js";
import { withSaveProgress } from "../saveprogress.js";
import { actionRow } from "../components/actions.js";
import { t } from "../i18n.js";

const hex3 = (n) => "$" + n.toString(16).toUpperCase().padStart(3, "0");

function fmtBytes(n) {
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The file name an export of the project `fileName` gets. */
export function bankFileName(fileName) {
  const base = (fileName ?? "untitled.taud").replace(/\.[^.]+$/, "") || "untitled";
  return base + ".tsii";
}

/**
 * Selection dialog → .tsii in the instrument library (or a download where
 * there is no storage). `badgeOf(inst)` is the list's kind badge (the
 * Instruments view's own). Resolves true once the bank is on its way, false
 * when cancelled.
 */
export async function showExportBank(store, { badgeOf = () => "" } = {}) {
  const doc = store.doc;
  if (!doc?.sampleInstImage) return false;
  const slots = doc.selectableInstrumentSlots();
  const regions = doc.sampleRegions();
  const toLibrary = await opfs.available();

  return new Promise((resolve) => {
    const dlg = el("dialog", "modal import-modal");
    const h = el("h3", "", t("bankExport.title"));
    const hint = el("p", "dim", t("bankExport.hint"));

    // What it goes out as: a bank (.tsii) or a sound archive (.tsar).
    const formatRow = el("div", "import-opt bank-format");
    formatRow.append(el("span", "modal-label", t("bankExport.format")));
    const radio = (value, label, checked) => {
      const l = el("label", "");
      const r = document.createElement("input");
      r.type = "radio";
      r.name = "bank-export-format";
      r.value = value;
      r.checked = checked;
      l.append(r, " ", label);
      formatRow.append(l);
      return r;
    };
    const asBank = radio("tsii", t("bankExport.formatTsii"), true);
    const asTsar = radio("tsar", t("bankExport.formatTsar"), false);
    asTsar.parentElement.title = t("bankExport.formatTsarTitle");
    const archive = () => asTsar.checked;
    const exportable = new Map(slots.map((s) => [s, tsarExportable(doc, s)]));

    const bar = el("div", "import-bar");
    const allBtn = el("button", "", t("common.all"));
    const noneBtn = el("button", "", t("common.none"));
    const tally = el("span", "import-tally");
    bar.append(allBtn, noneBtn, tally);

    const list = el("div", "import-list");
    const boxes = [];
    for (const slot of slots) {
      const row = el("label", "import-row");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = true;
      box.dataset.slot = slot;
      row.append(box, el("span", "idx", hex3(slot)),
        el("span", "name", unescapeName(doc.instrumentName(slot)) || t("inst.unnamed")),
        el("span", "badge-sm", badgeOf(doc.instruments[slot])));
      list.appendChild(row);
      boxes.push(box);
    }

    let regionBox = null;
    const opts = [];
    if (regions.length > 0) {
      const opt = el("label", "import-opt");
      regionBox = document.createElement("input");
      regionBox.type = "checkbox";
      regionBox.checked = true;
      const bytes = regions.reduce((n, r) => n + regionBytes(r), 0);
      opt.append(regionBox, el("span", "", t("bankExport.regions", { n: regions.length, size: fmtBytes(bytes) })));
      opt.title = t("bankExport.regionsTitle");
      opts.push(opt);
    }

    // The pack: its file in the library, and the strings it carries.
    const form = el("div", "modal-form bank-pack");
    const field = (labelKey, input, titleKey) => {
      const label = el("label", "modal-field");
      label.append(el("span", "modal-label", t(labelKey)), input);
      if (titleKey) label.title = t(titleKey);
      form.append(label);
      return input;
    };
    const text = (value, placeholder, max) => {
      const i = document.createElement("input");
      i.type = "text";
      i.value = value;
      i.maxLength = max;
      if (placeholder) i.placeholder = placeholder;
      return i;
    };
    const fileInput = field("bankExport.file", text(packTitle(bankFileName(store.fileName)), "", 120),
      toLibrary ? "bankExport.fileTitle" : null);
    const labelOf = (input) => input.parentElement.querySelector(".modal-label");
    const nameInput = field("bankExport.packName", text("", t("bankExport.optional"), 200), "bankExport.packNameTitle");
    const cprInput = field("bankExport.packCopyright", text("", t("bankExport.optional"), 200));
    const msg = document.createElement("textarea");
    msg.rows = 3;
    msg.maxLength = 4000;
    msg.placeholder = t("bankExport.optional");
    const msgInput = field("bankExport.packMessage", msg);
    const errEl = el("p", "import-error");
    errEl.hidden = true;

    const { row: btnRow, proceed: okBtn, cancel: cancelBtn } = actionRow({
      cancel: true,
      proceed: toLibrary
        ? { label: t("bankExport.save") }
        : { label: t("bankExport.export"), icon: "download", iconAfter: true },
    });

    dlg.append(h, hint, formatRow, bar, list, ...opts, form, errEl, btnRow);
    document.body.appendChild(dlg);

    const usable = (b) => !archive() || exportable.get(Number(b.dataset.slot));
    const picked = () => boxes.filter((b) => b.checked && usable(b)).map((b) => Number(b.dataset.slot));
    const updateTally = () => {
      const chosen = picked();
      const size = bankExportSize(doc, chosen);
      tally.textContent = t("bankExport.tally", {
        n: chosen.length, of: boxes.filter(usable).length, size: fmtBytes(size.sampleBytes),
      });
      okBtn.disabled = chosen.length === 0;
    };
    // The format: an archive takes only what it can carry, and has a name,
    // copyright and comment of its own where a pack has its strings.
    const showFormat = () => {
      const tsar = archive();
      hint.textContent = t(tsar ? "bankExport.hintTsar" : "bankExport.hint");
      for (const b of boxes) {
        const ok = usable(b);
        b.disabled = !ok;
        b.closest(".import-row").classList.toggle("dim", !ok);
        b.closest(".import-row").title = ok ? "" : t("bankExport.notInArchive");
      }
      for (const o of opts) o.hidden = tsar;
      labelOf(nameInput).textContent = t(tsar ? "bankExport.archiveName" : "bankExport.packName");
      labelOf(msgInput).textContent = t(tsar ? "bankExport.archiveComment" : "bankExport.packMessage");
      nameInput.parentElement.title = t(tsar ? "bankExport.archiveNameTitle" : "bankExport.packNameTitle");
      if (toLibrary) fileInput.parentElement.title = t(tsar ? "bankExport.fileTitleTsar" : "bankExport.fileTitle");
      updateTally();
    };
    asBank.addEventListener("change", showFormat);
    asTsar.addEventListener("change", showFormat);
    list.addEventListener("change", updateTally);
    allBtn.addEventListener("click", () => { boxes.forEach((b) => { b.checked = true; }); updateTally(); });
    noneBtn.addEventListener("click", () => { boxes.forEach((b) => { b.checked = false; }); updateTally(); });
    updateTally();

    const finish = (result) => { dlg.close(); dlg.remove(); resolve(result); };
    cancelBtn.addEventListener("click", (e) => { e.preventDefault(); finish(false); });
    dlg.addEventListener("cancel", () => finish(false));
    dlg.addEventListener("keydown", (e) => e.stopPropagation());
    okBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      if (archive()) {
        await exportArchive();
        return;
      }
      const file = packFile(fileInput.value.trim() || packTitle(bankFileName(store.fileName)));
      if (!opfs.validName(file)) {
        errEl.textContent = t("bankExport.badName");
        errEl.hidden = false;
        fileInput.focus();
        return;
      }
      if (toLibrary && await packExists(file)
          && !(await showModal({ title: t("sf.replaceAsk", { name: packTitle(file) }), okLabel: t("sf.replace") }))) {
        return;
      }
      const pack = { name: nameInput.value, copyright: cprInput.value, message: msgInput.value };
      // Planned now, from the document as it stands; the dialog goes before
      // the compression so the status bar's progress is what is seen.
      const plan = planBankExport(doc, picked(), { regions: regionBox?.checked ?? true, pack: packSections(pack) });
      finish(true);
      const bytes = await withSaveProgress(store, (progress) =>
        new Document(plan).toSaveBytes(ZSTD_LEVEL_SAVE, progress));
      if (!toLibrary) {
        download(bytes, file);
        return;
      }
      try {
        await savePack(file, bytes, pack);
      } catch (err) {
        console.error("Instrument pack:", err);
        showAlert(t("bankExport.saveFailed", { name: packTitle(file), err: err.message ?? String(err) }));
        download(bytes, file);
        return;
      }
      showBanner({
        text: t("bankExport.saved", { name: packTitle(file) }),
        actions: [
          { label: t("sf.show"), onClick: () => showInstrumentLibrary(), primary: true },
          { label: t("sf.dismiss") },
        ],
      });
    });

    /** The ticked instruments as one sound archive, into the soundfont library. */
    const exportArchive = async () => {
      const title = (fileInput.value.trim() || packTitle(bankFileName(store.fileName))).replace(/\.tsar$/i, "");
      if (!opfs.validName(title + ".tsar")) {
        errEl.textContent = t("bankExport.badName");
        errEl.hidden = false;
        fileInput.focus();
        return;
      }
      if (toLibrary && (await librarySoundfonts()).some((f) => f.title === title)
          && !(await showModal({ title: t("sf.replaceAsk", { name: title }), okLabel: t("sf.replace") }))) {
        return;
      }
      const chosen = picked();
      finish(true);
      const source = store.fileName || "untitled.taud";
      const m = doc.meta?.songMeta?.[0] ?? {};
      const notes = [m.composer && `${t("bankExport.notesComposer")}: ${m.composer}`,
                     m.copyright && `${t("bankExport.notesCopyright")}: ${m.copyright}`].filter(Boolean).join("\n");
      let blob;
      try {
        blob = buildTsarExport(doc, chosen, {
          source, copyright: cprInput.value, notes, name: nameInput.value, comment: msgInput.value,
          software: "Microtone", docs: await tsarDocs(),
        });
      } catch (err) {
        console.error("Sound archive:", err);
        showAlert(t("bankExport.archiveFailed", { err: err.message ?? String(err) }));
        return;
      }
      if (!toLibrary) {
        downloadBlob(blob, title + ".tsar");
        return;
      }
      try {
        await saveArchive(title, blob, source);
      } catch (err) {
        console.error("Sound archive:", err);
        showAlert(t("bankExport.saveFailed", { name: title, err: err.message ?? String(err) }));
        downloadBlob(blob, title + ".tsar");
        return;
      }
      showBanner({
        text: t("bankExport.archiveSaved", { name: title }),
        actions: [
          { label: t("sf.show"), onClick: () => showSoundfontLibrary(), primary: true },
          { label: t("sf.dismiss") },
        ],
      });
    };
    dlg.showModal();
  });
}
