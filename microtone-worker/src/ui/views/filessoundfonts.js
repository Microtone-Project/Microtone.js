// The File view's Soundfonts tab — the soundfont library (sflibrary.js):
// soundfonts added here (.sf2 files, a folder of SFZ or of EXS24 instruments,
// an instrument bank (.tsii), or a Taud Sound Archive as it is) are converted
// in the background into archives and kept in this browser, each with a note
// its owner can leave on it; New… and Import MIDI… offer them beside the
// bundled GeneralUser GS (and New… beside Microtone Touch's instruments). An archive's
// provenance — what it was made from, its copyright, the notes that came with
// its source — is a button's dialog away.
//
// One section per File view copy; all of them draw the same library. A change
// to the list redraws the table; a running conversion's progress only moves its
// own bar. A note being typed survives a redraw (a conversion finishing under
// it), focus, caret and all. An archive can be minified (sflibrary.js
// minifySoundfont), once a warning that it cannot be undone is accepted.

import {
  librarySoundfonts, libraryJobs, addSoundfontFiles, addSfzFolder, cancelJob, setSoundfontNote,
  removeSoundfont, downloadSoundfont, onLibraryChange, onJobProgress, soundfontDetails, minifySoundfont,
  SF_LOSSES,
} from "../sflibrary.js";
import * as opfs from "../../storage/opfs.js";
import { pickFiles, pickFolder } from "../../storage/import-export.js";
import { showModal, showNotice } from "../components/modal.js";
import { setIconLabel } from "../icons.js";
import { t } from "../i18n.js";

const confirmReplace = (title) =>
  showModal({ title: t("sf.replaceAsk", { name: title }), okLabel: t("sf.replace") });

export class SoundfontSection {
  constructor() {
    this.el = document.createElement("section");
    this.el.className = "files-soundfonts";
    this._seq = 0;
    this._shown = false;
    onLibraryChange(() => { if (this._shown) this.render(); });
    onJobProgress((job) => this._progress(job));
  }

  /** Draw the tab (again). `shown` false stops redraws while another tab is up. */
  async render(shown = true) {
    this._shown = shown;
    if (!shown) return;
    const seq = ++this._seq;
    const ok = await opfs.available();
    const fonts = ok ? await librarySoundfonts() : [];
    if (seq !== this._seq) return; // a newer render is on its way

    const bar = document.createElement("div");
    bar.className = "files-bar";
    // The desktop keeps them as files in a folder of the person's own.
    const where = opfs.location("soundfonts");
    const add = button(t("sf.add"), () => this.add());
    add.title = where ? t("sf.addTitleNative", { folder: where }) : t("sf.addTitle");
    add.disabled = !ok;
    const addSfz = button(t("sf.addSfz"), () => this.addSfz());
    addSfz.title = where ? t("sf.addSfzTitleNative", { folder: where }) : t("sf.addSfzTitle");
    addSfz.disabled = !ok;
    const addExs = button(t("sf.addExs"), () => this.addSfz(true));
    addExs.title = where ? t("sf.addExsTitleNative", { folder: where }) : t("sf.addExsTitle");
    addExs.disabled = !ok;
    bar.append(add, addSfz, addExs);
    if (where) {
      const show = button(t("files.showFolder"), () => opfs.reveal("soundfonts"));
      show.title = where;
      bar.append(show);
    }

    const blurb = el("p", "files-blurb", where ? t("sf.blurbNative", { folder: where }) : t("sf.blurb"));
    const parts = [bar, blurb];
    if (!ok) {
      parts.push(el("p", "files-warn", t("files.opfsWarn")));
    } else {
      const table = document.createElement("table");
      table.className = "files-table sf-table";
      const head = document.createElement("tr");
      for (const key of ["sf.colName", "sf.colNote", "files.colSize", "sf.colAdded"]) head.append(el("th", "", t(key)));
      head.append(el("th", "", ""));
      table.createTHead().append(head);
      const body = table.createTBody();
      const jobs = libraryJobs();
      for (const job of jobs) body.append(this._jobRow(job));
      const converting = new Set(jobs.map((j) => j.file));
      for (const sf of fonts) body.append(this._fontRow(sf, converting));
      if (jobs.length === 0 && fonts.length === 0) {
        const tr = document.createElement("tr");
        const td = el("td", "dim", t("sf.none"));
        td.colSpan = 5;
        tr.append(td);
        body.append(tr);
      }
      parts.push(table);
    }
    const cli = el("p", "files-disclaimer", t("sf.cliHint") + " ");
    const script = (name, label) => {
      const a = el("a", "", label);
      a.href = new URL(`../../../${name}`, import.meta.url).href;
      a.download = name;
      return a;
    };
    cli.append(script("sf2taudify.py", t("sf.cliLink")));
    parts.push(cli, el("p", "files-disclaimer", where ? t("sf.disclaimerNative", { folder: where }) : t("sf.disclaimer")));

    // Keep a note that is being typed: the table is rebuilt under it.
    const typing = this.el.contains(document.activeElement) && document.activeElement.classList.contains("sf-note")
      ? { file: document.activeElement.dataset.file, value: document.activeElement.value,
          a: document.activeElement.selectionStart, b: document.activeElement.selectionEnd }
      : null;
    this.el.replaceChildren(...parts);
    if (typing) {
      const input = [...this.el.querySelectorAll(".sf-note")].find((i) => i.dataset.file === typing.file);
      if (input) {
        input.value = typing.value;
        input.focus();
        input.setSelectionRange(typing.a, typing.b);
      }
    }
  }

  async add() {
    // .sfArk and .sfz are offered only to say what to do with them instead
    // const files = await pickFiles(".sf2,.gz,.sfark,.sfz", t("dialog.addSoundfonts"));
    const files = await pickFiles(".sf2,.gz,.sfz,.exs,.tsar,.tsii", t("dialog.addSoundfonts"));
    if (files.length === 0) return;
    await addSoundfontFiles(files, { confirmReplace });
  }

  /** A folder of SFZ instruments, or with `exs` of EXS24 ones. */
  async addSfz(exs = false) {
    const files = await pickFolder(t(exs ? "dialog.addExsFolder" : "dialog.addSfzFolder"));
    if (files.length === 0) return;
    await addSfzFolder(files, { confirmReplace, exs });
  }

  _fontRow(sf, converting = new Set()) {
    const tr = document.createElement("tr");
    const name = el("td", "sf-name", sf.title);
    if (sf.source) name.title = t("sf.madeFrom", { name: sf.source });
    if (sf.kind === "sf2") name.append(" ", el("span", "dim", t("sf.legacy")));
    const noteTd = document.createElement("td");
    const note = document.createElement("input");
    note.type = "text";
    note.className = "sf-note";
    note.dataset.file = sf.file;
    note.value = sf.note;
    note.maxLength = 500;
    note.placeholder = t("sf.notePlaceholder");
    note.setAttribute("aria-label", t("sf.noteLabel", { name: sf.title }));
    // Saved when the field is left or Enter is pressed; Esc puts it back.
    note.addEventListener("change", () => setSoundfontNote(sf.file, note.value));
    note.addEventListener("keydown", (e) => {
      if (e.key === "Enter") note.blur();
      else if (e.key === "Escape") { note.value = sf.note; note.blur(); }
    });
    noteTd.append(note);
    const actions = document.createElement("td");
    if (sf.kind === "tsar") {
      const info = button(t("sf.detailsButton"), () => this.details(sf));
      info.title = t("sf.details", { name: sf.title });
      const mini = button(t("sf.minify"), () => this.minify(sf));
      mini.title = t("sf.minifyTitle", { name: sf.title });
      mini.disabled = converting.has(sf.file);
      actions.append(info, mini);
    }
    const dl = iconButton("download", () => downloadSoundfont(sf.file));
    dl.title = sf.kind === "tsar" ? t("sf.download") : t("sf.downloadLegacy");
    const del = iconButton("close", async () => {
      if (await showModal({ title: t("files.deleteAsk", { name: sf.title }), okLabel: t("common.delete") })) {
        await removeSoundfont(sf.file);
      }
    });
    del.title = t("common.delete");
    actions.append(dl, del);
    tr.append(name, noteTd, el("td", "", mib(sf.size)), el("td", "", new Date(sf.mtime).toLocaleString()), actions);
    return tr;
  }

  /** Minify an archive, once its owner has read that it cannot be undone. */
  async minify(sf) {
    if (await showModal({ title: t("sf.minifyAsk", { name: sf.title }), body: t("sf.minifyWarn"), okLabel: t("sf.minifyOk") })) {
      await minifySoundfont(sf.file);
    }
  }

  /** An archive's provenance and size, as its file states them. */
  async details(sf) {
    const d = await soundfontDetails(sf.file);
    const body = document.createElement("div");
    body.className = "sf-details";
    if (!d) {
      body.append(el("p", "", t("sf.detailsUnread")));
    } else {
      const dl = document.createElement("dl");
      const row = (key, value) => { if (value) dl.append(el("dt", "", t(key)), el("dd", "", value)); };
      row("sf.dSource", d.source);
      row("sf.dName", d.name);
      row("sf.dCopyright", d.copyright);
      row("sf.dContents", t("sf.dCounts", { programs: d.programs, samples: d.samples }));
      row("sf.dComment", d.comment);   // a conversion's "Left out: …"
      // what the samples lost on the way from their recordings (§3.1): a clear
      // bit is no promise, so nothing set reads "none recorded", never "none"
      const lost = SF_LOSSES.filter((x) => d.losses & x.bit);
      const dt = el("dt", "", t("sf.dLosses"));
      dt.title = t("sf.dLossesHint");
      const dd = el("dd", "");
      if (!lost.length) dd.textContent = t("sf.dLossesNone");
      else {
        const ul = el("ul", "sf-losses");
        for (const x of lost) ul.append(el("li", x.harmless ? "sf-loss-harmless" : "", t(x.key)));
        dd.append(ul);
      }
      dl.append(dt, dd);
      body.append(dl);
      if (d.notes) {
        body.append(el("h4", "", t("sf.dNotes")));
        body.append(el("pre", "sf-notes", d.notes));
      }
    }
    await showNotice({ title: sf.title, body, okLabel: t("common.ok") });
  }

  _jobRow(job) {
    const tr = document.createElement("tr");
    tr.className = "sf-job";
    tr.dataset.job = job.id;
    const state = document.createElement("td");
    state.colSpan = 3;
    const bar = document.createElement("progress");
    bar.max = 1;
    if (job.state === "converting") bar.value = job.progress; // indeterminate while it waits
    const label = el("span", "sf-job-state", jobLabel(job));
    state.append(bar, label);
    const actions = document.createElement("td");
    const cancel = iconButton("close", () => cancelJob(job.id));
    cancel.title = t("sf.stopJob", { name: job.title });
    actions.append(cancel);
    tr.append(el("td", "sf-name", job.title), state, actions);
    return tr;
  }

  /** A running job's bar and label, written only when they moved. */
  _progress(job) {
    const tr = this.el.querySelector(`tr.sf-job[data-job="${job.id}"]`);
    if (!tr) return;
    const bar = tr.querySelector("progress");
    if (bar.value !== job.progress) bar.value = job.progress;
    const label = tr.querySelector(".sf-job-state");
    const text = jobLabel(job);
    if (label.textContent !== text) label.textContent = text;
  }
}

function jobLabel(job) {
  const minify = job.kind === "minify";
  if (job.state !== "converting") return t(minify ? "sf.minifyQueued" : "sf.queued");
  // floored: a long last step must not read 100 % while it runs
  const state = t(minify ? "sf.minifying" : "sf.converting", { pct: `${Math.floor(job.progress * 100)}%` });
  const step = stepText(job.step);
  return step ? t("sf.jobStep", { state, step }) : state;
}

/** What a running job says it is doing (sflibrary.js onJobProgress's
 *  `step`), in words, or "" for a step these do not know. */
function stepText(step) {
  const key = STEP_KEYS[step?.step];
  return key ? t(key, step) : "";
}

const STEP_KEYS = {
  start: "sf.stepStart", files: "sf.stepFiles", program: "sf.stepProgram", samples: "sf.stepSamples",
  plan: "sf.stepPlan", zones: "sf.stepZones", write: "sf.stepWrite", store: "sf.stepStore",
};

const mib = (n) => `${(n / 1048576).toFixed(1)} M`;

function el(tag, cls, text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function button(label, onClick) {
  const b = document.createElement("button");
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function iconButton(name, onClick) {
  const b = button("", onClick);
  setIconLabel(b, name);
  return b;
}
