// File view — the online projects section, under the browser's own list.
//
// A few working projects kept with the person's SceneID account (the storage
// half is core/storage/online.js). Deliberately NOT presented as storage: the
// heading says "online projects", the count says how many of the few slots
// are taken, and the note under the table says what they are for.
//
// A project opened from here, or saved here, BELONGS here: store.online
// remembers it, and the ordinary Save (button or Ctrl+S) goes back to it —
// with the ETag it was opened with, so a copy saved from another browser in
// the meantime is never silently replaced. Save As still makes a local copy,
// and the document then belongs to the browser again.
//
// Sketches sent from Microtone Touch (.mtsk) are listed here too, in slots of
// their own. One opens as a NEW project made from it, belonging nowhere yet:
// a sketch slot holds sketches, and the phone may send that one again.
//
// Projects MOVE between here and the browser's own list: ticked ones here go
// into the local folder on show (Move to this browser), ticked ones there come
// here (adoptLocal). Either way the new copy is made before the old one is
// deleted, and an open project that moves goes on belonging to its file.

import * as online from "../../../core/storage/online.js";
import * as opfs from "../../storage/opfs.js";
import { ZSTD_LEVEL_SAVE } from "../../../core/format/zstd.js";
import { withSaveProgress } from "../saveprogress.js";
import { download } from "../../storage/import-export.js";
import { showModal, showNotice } from "../components/modal.js";
import { showBanner } from "../components/banner.js";
import { showProgress } from "../popups/progress.js";
import { t } from "../i18n.js";
import { setIconLabel } from "../icons.js";

const MB = 1024 * 1024;

/** SceneID's own "Sign in with SceneID" artwork, cropped from the kit they
 *  hand out to sites that use it (see the comment inside the file). */
const SCENEID_SIGN_IN = new URL("../../../assets/sceneid/sign-in.svg", import.meta.url).href;

/** The desktop app signs in in the system's browser, not a window of its own
 *  (desktop-qt/src/online.h): POSTed here, the shell opens it, and the end
 *  comes back as the broadcast the website's sign-in window sends. */
const DESKTOP_SIGN_IN = globalThis.__MICROTONE_NATIVE__?.online?.signIn ?? null;

/** Error codes with a sentence of their own; anything else gets the generic
 *  one, code included, so a report can say what happened. */
const EXPLAINED = new Set([
  "offline", "signed-out", "quota", "exists", "too-large", "not-taud", "not-found", "bad-name",
]);

export class OnlineSection {
  /**
   * @param callbacks { openBytes(name, bytes), currentDoc() → {doc, fileName},
   *                    refresh() — redraw the whole File view,
   *                    localFolder() — the local folder on show }
   */
  constructor(store, callbacks) {
    this.store = store;
    this.cb = callbacks;
    // What the server said last time; the size check before an upload and
    // the messages quote it.
    this.limit = 8;
    this.sizeLimit = 10 * MB;
    this.sketchLimit = 64;
    // Whether the last answer offered online projects at all; null until the
    // first one comes. Only an unknown answer earns the placeholder.
    this.available = null;
    // The section element render() fills, and how many requests it is
    // waiting on (see waiting()).
    this.host = null;
    this.waits = 0;
    // Whether the last answer had someone signed in, and how many project
    // slots it left free — the local list's Move online asks both.
    this.signedIn = false;
    this.freeSlots = 0;
    // The ticked projects (ids), for Move to this browser, and the controls
    // that show them (syncSelection).
    this.selected = new Set();
    this.selUi = null;
    // Whether the tick column is out (Select … Done), as in the local list.
    this.selecting = false;
  }

  /**
   * Fill `host`, replacing what it showed only once the new answer is
   * complete. It stays hidden wherever there are no online projects to offer
   * — no API on this host, or no way to sign in yet — so the File tab looks
   * exactly as it always did. `stillCurrent()` is false once a newer refresh
   * has started, and then this one gives way.
   *
   * The very first ask has no last answer to keep showing, so a placeholder
   * stands in for it. The stylesheet holds that back for a moment: a host
   * with no API answers at once, and never shows it.
   */
  async render(host, stillCurrent) {
    this.host = host;
    if (host.hidden && this.available === null) {
      host.replaceChildren(...placeholder());
      host.classList.add("files-online-pending");
      host.hidden = false;
    }
    const answer = await this.waiting(this.ask(stillCurrent));
    if (!answer) return;
    const { st, listing, failure } = answer;
    this.available = st.available;
    this.signedIn = st.available && st.signedIn && !!listing;
    host.classList.remove("files-online-pending");
    if (!st.available) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const sketches = listing ? listing.projects.filter((p) => online.isSketchName(p.name)).length : 0;
    const projects = listing ? listing.projects.length - sketches : 0;
    this.freeSlots = Math.max(0, this.limit - projects);
    const head = heading(listing
      ? t("files.online.count", { n: projects, limit: this.limit }) +
        (sketches ? " " + t("files.online.countSketches", { n: sketches, limit: this.sketchLimit }) : "")
      : null);
    const parts = [head];

    if (!st.signedIn) {
      const blurb = document.createElement("p");
      blurb.className = "files-online-blurb";
      blurb.textContent = t("files.online.blurb");
      const bar = document.createElement("div");
      bar.className = "files-bar";
      bar.append(st.signIn === "sceneid"
        ? sceneIdButton(() => this.signIn(st.signIn))
        : mkBtn(t("files.online.signInDev"), () => this.signIn(st.signIn)));
      parts.push(blurb, bar);
    } else {
      const { doc } = this.cb.currentDoc();
      const bar = document.createElement("div");
      bar.className = "files-bar files-online-bar";
      const saveBtn = mkBtn(t("files.online.saveOnline"), () => this.saveNew());
      // A full desk can still save over one of its own projects, just not add one.
      saveBtn.disabled = !doc || !listing || projects >= this.limit;
      const who = document.createElement("span");
      who.className = "files-online-who";
      who.textContent = t("files.online.signedInAs", { name: st.user?.name ?? "" });
      const ui = { boxes: new Map() };
      ui.selectBtn = mkBtn(t("files.select"), () => this.setSelecting(!this.selecting));
      ui.selectBtn.hidden = true; // until syncSelection: a listing that failed has nothing to tick
      ui.selectBtn.title = t("files.selectTitle");
      bar.append(saveBtn, ui.selectBtn, who, mkBtn(t("files.online.signOut"), () => this.signOut()));
      parts.push(bar);
      if (failure) {
        const warn = document.createElement("p");
        warn.className = "files-warn";
        warn.textContent = this.message(failure);
        parts.push(warn);
      } else {
        const ids = new Set(listing.projects.map((p) => p.id));
        for (const id of this.selected) if (!ids.has(id)) this.selected.delete(id);
        ui.wrap = document.createElement("div");
        ui.wrap.className = "files-selwrap";
        ui.wrap.append(this.selectionBar(listing.projects, ui), this.table(listing.projects, ui));
        parts.push(ui.wrap);
        this.selUi = ui;
      }
    }

    const note = document.createElement("p");
    note.className = "files-disclaimer";
    note.textContent = t("files.online.policy", { limit: this.limit, mb: Math.round(this.sizeLimit / MB) });
    parts.push(note);
    if (st.signedIn) {
      // Under everything else, away from the buttons of every day.
      const bar = document.createElement("div");
      bar.className = "files-bar";
      const goodbye = mkBtn(t("files.online.deleteAccount"), () => this.deleteAccount(listing?.projects ?? []));
      goodbye.dataset.act = "delete-account";
      bar.append(goodbye);
      parts.push(bar);
    }
    if (!(st.signedIn && !failure)) this.selUi = null;
    host.replaceChildren(...parts);
    host.hidden = false;
    this.syncSelection();
  }

  /** The status, then — when signed in — the listing; null once a newer
   *  refresh has started. */
  async ask(stillCurrent) {
    const st = await online.status();
    if (!stillCurrent()) return null;
    let listing = null;
    let failure = null;
    if (st.signedIn) {
      try {
        listing = await online.list();
        this.limit = listing.limit;
        this.sizeLimit = listing.sizeLimit;
        this.sketchLimit = listing.sketchLimit ?? this.sketchLimit;
      } catch (err) {
        failure = err;
      }
      if (!stillCurrent()) return null;
    }
    return { st, listing, failure };
  }

  /** Await `promise` with the section marked busy, which puts a spinner by
   *  its heading — after a moment, so a quick answer does not blink one. */
  async waiting(promise) {
    const host = this.host;
    if (this.waits++ === 0) {
      host?.classList.add("files-online-busy");
      host?.setAttribute("aria-busy", "true");
    }
    try {
      return await promise;
    } finally {
      if (--this.waits === 0) {
        host?.classList.remove("files-online-busy");
        host?.removeAttribute("aria-busy");
      }
    }
  }

  /** What to do with the ticked projects: bring them into this browser. */
  selectionBar(projects, ui) {
    const bar = document.createElement("div");
    bar.className = "files-bar files-selbar";
    ui.count = document.createElement("span");
    ui.count.className = "files-selcount";
    ui.count.setAttribute("aria-live", "polite");
    ui.move = mkBtn(t("files.online.moveLocal"), () => this.moveSelectedLocal(projects));
    ui.move.title = t("files.online.moveLocalTitle");
    ui.del = mkBtn("", () => this.deleteSelected(projects));
    setIconLabel(ui.del, "close", t("common.delete"));
    ui.del.title = t("files.online.deleteSelectedTitle");
    bar.append(ui.count, ui.move, ui.del);
    return bar;
  }

  /** The selection's controls, brought into line with `selected` in place —
   *  a tick is not worth asking the server again. */
  syncSelection() {
    const ui = this.selUi;
    if (!ui) return;
    ui.wrap.classList.toggle("files-selecting", this.selecting);
    ui.selectBtn.textContent = this.selecting ? t("files.selectDone") : t("files.select");
    ui.selectBtn.setAttribute("aria-pressed", String(this.selecting));
    ui.selectBtn.hidden = !this.selecting && ui.boxes.size === 0;
    const n = this.selected.size;
    ui.count.textContent = n ? t("files.selected", { n }) : t("files.selectHint");
    ui.move.disabled = n === 0;
    ui.del.disabled = n === 0;
    for (const [id, box] of ui.boxes) box.checked = this.selected.has(id);
    if (ui.all) {
      const ticked = [...ui.boxes.keys()].filter((id) => this.selected.has(id)).length;
      ui.all.checked = ticked > 0 && ticked === ui.boxes.size;
      ui.all.indeterminate = ticked > 0 && ticked < ui.boxes.size;
    }
  }

  /** Selection mode on or off; off forgets the ticks. */
  setSelecting(on) {
    this.selecting = on;
    if (!on) this.selected.clear();
    this.syncSelection();
  }

  table(projects, ui) {
    const table = document.createElement("table");
    table.className = "files-table";
    // Sketches stay out of the ticking: one is not a project until it is opened.
    const movable = projects.filter((p) => !online.isSketchName(p.name));
    const head = document.createElement("thead");
    const hr = document.createElement("tr");
    const allTh = document.createElement("th");
    allTh.className = "files-check";
    if (movable.length > 0) {
      const all = ui.all = checkbox(t("files.selectAll"));
      all.addEventListener("change", () => {
        for (const p of movable) all.checked ? this.selected.add(p.id) : this.selected.delete(p.id);
        this.syncSelection();
      });
      allTh.append(all);
    }
    hr.append(allTh);
    for (const key of ["files.colProject", "files.colSize", "files.colModified", null]) {
      const th = document.createElement("th");
      if (key) th.textContent = t(key);
      hr.append(th);
    }
    head.append(hr);
    table.append(head);
    const tbody = document.createElement("tbody");
    if (projects.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "dim";
      td.textContent = t("files.online.none");
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    const currentId = this.store.onlineProject?.id;
    const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name));
    for (const p of sorted) {
      const tr = document.createElement("tr");
      const checkTd = document.createElement("td");
      checkTd.className = "files-check";
      if (!online.isSketchName(p.name)) {
        const box = checkbox(t("files.selectOne", { name: p.name }));
        ui.boxes.set(p.id, box);
        box.addEventListener("change", () => {
          box.checked ? this.selected.add(p.id) : this.selected.delete(p.id);
          this.syncSelection();
        });
        checkTd.append(box);
      }
      const nameTd = document.createElement("td");
      const nameBtn = mkBtn("", () => this.open(p));
      setIconLabel(nameBtn, "file", p.name);
      nameBtn.className = "files-name" + (p.id === currentId ? " files-current" : "");
      nameBtn.title = t("files.openTitle", { name: p.name });
      nameTd.appendChild(nameBtn);
      const sizeTd = document.createElement("td");
      sizeTd.textContent = `${(p.size / 1024).toFixed(1)} K`;
      const timeTd = document.createElement("td");
      timeTd.textContent = new Date(p.modified).toLocaleString();
      const actions = document.createElement("td");
      const renameBtn = iconBtn("rename", () => this.rename(p));
      renameBtn.title = t("common.rename");
      const downloadBtn = iconBtn("download", () => this.download(p));
      downloadBtn.title = t("files.online.downloadTitle", { name: p.name });
      const deleteBtn = iconBtn("close", () => this.remove(p));
      deleteBtn.title = t("common.delete");
      actions.append(mkBtn(t("files.open"), () => this.open(p)), renameBtn, downloadBtn, deleteBtn);
      tr.append(checkTd, nameTd, sizeTd, timeTd, actions);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }

  // ── the actions ──

  async signIn(mode) {
    if (DESKTOP_SIGN_IN) return this.signInDesktop();
    let name = "";
    if (mode === "dev") {
      const result = await showModal({
        title: t("files.online.signInDev"),
        fields: [{ name: "name", label: t("files.online.devName"), value: "tester" }],
        okLabel: t("common.ok"),
      });
      if (!result) return;
      name = result.name;
    }
    // The window reports back by broadcast (online.onAuthChange), which
    // refreshes this view; nothing to wait for here.
    if (!online.signIn(mode, { name })) {
      await showNotice({ title: t("files.online.popupBlocked"), okLabel: t("common.ok") });
    }
  }

  /** In the system's browser (the test sign-in asks its name there): a banner
   *  says so until the shell hears how it ended. */
  async signInDesktop() {
    this.stopSignInWait?.();
    let res = null;
    try { res = await fetch(DESKTOP_SIGN_IN, { method: "POST" }); } catch { /* said below */ }
    if (!res?.ok) {
      await showNotice({ title: t("files.online.signInFailed"), okLabel: t("common.ok") });
      return;
    }
    const banner = showBanner({ text: t("files.online.signInBrowser"), actions: [{ label: t("sf.dismiss") }] });
    const unlisten = online.onAuthChange((type) => {
      if (type !== "signed-in" && type !== "sign-in-failed") return;
      this.stopSignInWait?.();
      if (type === "sign-in-failed") showNotice({ title: t("files.online.signInFailed"), okLabel: t("common.ok") });
    });
    this.stopSignInWait = () => {
      unlisten();
      banner.close();
      this.stopSignInWait = null;
    };
  }

  async signOut() {
    try {
      await this.waiting(online.signOut());
    } catch (err) {
      await this.report(err);
    }
    this.cb.refresh();
  }

  /** Delete the account itself, after one question that names what goes with
   *  it. Nothing is focused but Cancel, so Enter alone never answers yes. */
  async deleteAccount(projects) {
    const names = nameList(projects.map((p) => p.name).sort((a, b) => a.localeCompare(b)));
    const yes = await showModal({
      title: t("files.online.deleteAccountAsk"),
      body: [t("files.online.deleteAccountBody"), names, t("files.online.deleteAccountStays")].filter(Boolean).join("\n\n"),
      okLabel: t("files.online.deleteAccountOk"),
    });
    if (!yes) return;
    try {
      await this.waiting(online.deleteAccount());
    } catch (err) {
      await this.report(err);
      this.cb.refresh();
      return;
    }
    if (this.store.onlineProject) this.leaveOnline();
    this.cb.refresh();
    await showNotice({ title: t("files.online.accountDeleted"), okLabel: t("common.ok") });
  }

  /** The open project's online copy is gone: it is unsaved work now, and the
   *  next Save keeps it in this browser under the same name. */
  leaveOnline() {
    this.store.online = null;
    this.store.doc.dirty = true;
    this.store.emit("status");
  }

  async open(p) {
    const got = await this.fetchProject(p, "files.online.opening");
    if (!got) {
      this.cb.refresh();
      return;
    }
    const before = this.store.doc;
    await this.cb.openBytes(p.name, got.bytes);
    // Unchanged means the load was declined at the unsaved-work prompt. A
    // sketch opens as a new project, belonging to no slot (see the top).
    if (this.store.doc !== before && !online.isSketchName(p.name)) {
      this.store.online = { doc: this.store.doc, id: p.id, etag: got.etag };
      this.store.emit("status");
    }
    this.cb.refresh();
  }

  /** Save the open document over the online project it belongs to — what
   *  Save and Ctrl+S do for one. */
  async saveOver() {
    const origin = this.store.onlineProject;
    const { doc, fileName } = this.cb.currentDoc();
    if (!origin || !doc) return;
    const name = fileName ?? "untitled.taud";
    let outcome = await this.upload(doc, (bytes) => online.save(origin.id, bytes, origin.etag), name);
    if (outcome === "conflict") {
      const yes = await showModal({
        title: t("files.online.conflictTitle", { name }),
        body: t("files.online.conflictBody"),
        okLabel: t("files.online.replace"),
      });
      if (!yes) return;
      outcome = await this.upload(doc, (bytes) => online.save(origin.id, bytes, null), name);
    }
    if (outcome === "not-found") {
      // Deleted from somewhere else while it was open here: offer it a slot again.
      const yes = await showModal({
        title: t("files.online.goneTitle", { name }),
        body: t("files.online.goneBody"),
        okLabel: t("files.online.saveOnline"),
      });
      if (yes) await this.createAs(doc, name);
    }
  }

  /** "Save online…": the open document as a new online project, which it
   *  then belongs to. */
  async saveNew() {
    const { doc, fileName } = this.cb.currentDoc();
    if (!doc) return;
    const result = await showModal({
      title: t("files.online.saveOnlineTitle"),
      fields: [{ name: "name", label: t("files.name"), value: fileName ?? "untitled.taud" }],
      okLabel: t("common.save"),
    });
    const name = taudName(result?.name);
    if (name) await this.createAs(doc, name);
  }

  async createAs(doc, name) {
    if (await this.upload(doc, (bytes) => online.create(name, bytes), name) !== "exists") return;
    const yes = await showModal({ title: t("files.online.replaceAsk", { name }), okLabel: t("files.online.replace") });
    if (!yes) return;
    let existing;
    try {
      existing = (await this.waiting(online.list())).projects.find((p) => p.name === name);
    } catch (err) {
      await this.report(err, name, { saving: true });
      return;
    }
    // Not listed: deleted in the meantime, or an upload of the same name
    // still in flight from another tab. One more plain try settles which.
    const outcome = existing
      ? await this.upload(doc, (bytes) => online.save(existing.id, bytes, null), name)
      : await this.upload(doc, (bytes) => online.create(name, bytes), name);
    if (outcome === "exists" || outcome === "not-found") {
      await this.report(new online.OnlineError(outcome), name, { saving: true });
    }
  }

  /**
   * Serialise `doc`, hand the bytes to `send`, and on success make the online
   * project the document's home. Returns "ok", or the error code of a
   * conflict / taken name / vanished project, which the caller has a question
   * to ask about; every other failure has already been reported.
   */
  async upload(doc, send, name) {
    // Compressing and uploading both take a while; an edit made during either
    // is not in these bytes, and must not be marked saved when they land.
    const serial = doc.editSerial;
    // The status bar shows the save until the server has answered — and no
    // longer: a failure's question or report comes after it is gone.
    let failure = null;
    const project = await withSaveProgress(this.store, async (progress) => {
      const bytes = await this.waiting(doc.toSaveBytes(ZSTD_LEVEL_SAVE, progress));
      if (bytes.length > this.sizeLimit) {
        failure = new online.OnlineError("too-large");
        return null;
      }
      try {
        return await this.waiting(send(bytes));
      } catch (err) {
        failure = err;
        return null;
      }
    });
    if (failure) {
      if (failure instanceof online.OnlineError && ["conflict", "exists", "not-found"].includes(failure.code)) {
        return failure.code;
      }
      await this.report(failure, name, { saving: true });
      return failure.code ?? "error";
    }
    if (doc.editSerial === serial) doc.dirty = false;
    this.store.online = { doc, id: project.id, etag: project.etag };
    this.store.fileName = project.name;
    this.store.emit("saved", project.name);
    this.cb.refresh();
    return "ok";
  }

  async rename(p) {
    const result = await showModal({
      title: t("files.renameTitle", { name: p.name }),
      fields: [{ name: "name", label: t("files.name"), value: p.name }],
      okLabel: t("common.rename"),
    });
    // A rename keeps the slot's kind, which its extension is.
    const name = online.isSketchName(p.name)
      ? withExt(result?.name, online.SKETCH_EXT)
      : taudName(result?.name);
    if (!name || name === p.name) return;
    let renamed;
    try {
      renamed = await this.waiting(online.rename(p.id, name));
    } catch (err) {
      await this.report(err, name);
      return;
    }
    if (this.store.onlineProject?.id === p.id) {
      this.store.fileName = renamed.name;
      this.store.emit("status"); // the status bar follows, as it does for a local rename
    }
    this.cb.refresh();
  }

  async download(p) {
    const got = await this.fetchProject(p, "files.online.downloading");
    if (got) download(got.bytes, p.name);
  }

  /** An online project's bytes and ETag, with a progress bar while they
   *  arrive — up to 20 MB, where a silent pause would read as a hang. Null
   *  if they could not be had, the popup then saying why. (The popup is the
   *  busy sign here, so the heading's spinner stays out of it.) */
  async fetchProject(p, titleKey) {
    const progress = showProgress(t(titleKey, { name: p.name }), { holdBack: true });
    try {
      const got = await online.read(p.id, { size: p.size, onProgress: (f) => progress.set(f) });
      progress.done();
      return got;
    } catch (err) {
      progress.fail(this.message(err, p.name));
      return null;
    }
  }

  async remove(p) {
    const yes = await showModal({ title: t("files.online.deleteAsk", { name: p.name }), okLabel: t("common.delete") });
    if (!yes) return;
    await this.deleteOne(p);
    this.cb.refresh();
  }

  /** Delete the ticked online projects, after one question that names them.
   *  Stops at the first failure (it would most likely fail the rest too). */
  async deleteSelected(projects) {
    const chosen = projects.filter((p) => this.selected.has(p.id));
    if (chosen.length === 0) return;
    const yes = await showModal({
      title: t("files.online.deleteManyAsk", { n: chosen.length }),
      body: nameList(chosen.map((p) => p.name)),
      okLabel: t("common.delete"),
    });
    if (!yes) return;
    for (const p of chosen) {
      if (!(await this.deleteOne(p))) break;
      this.selected.delete(p.id);
    }
    this.cb.refresh();
  }

  /** Delete one online project (gone already counts as deleted). → false if
   *  it could not be, the person having been told why. */
  async deleteOne(p) {
    try {
      await this.waiting(online.remove(p.id));
    } catch (err) {
      if (err.code !== "not-found") {
        await this.report(err, p.name);
        return false;
      }
    }
    if (this.store.onlineProject?.id === p.id) this.leaveOnline();
    return true;
  }

  // ── moving between here and the browser ──

  /**
   * Move the ticked online projects into the local folder on show: each is
   * fetched, written there, and only then deleted online. One whose name the
   * folder already has stays online, and is named afterwards.
   */
  async moveSelectedLocal(projects) {
    const chosen = projects.filter((p) => this.selected.has(p.id));
    if (chosen.length === 0) return;
    if (!(await opfs.available())) {
      await showNotice({ title: t("files.opfsWarn"), okLabel: t("common.ok") });
      return;
    }
    const folder = this.cb.localFolder?.() ?? "";
    const yes = await showModal({
      title: t("files.online.moveLocalAsk", { n: chosen.length }),
      body: t("files.online.moveLocalBody", { folder: folderLabel(folder) }),
      okLabel: t("files.move"),
    });
    if (!yes) return;
    const skipped = [];
    for (const p of chosen) {
      const path = opfs.joinPath(folder, p.name);
      if (await opfs.exists(path)) { skipped.push(t("files.skipExists", { name: p.name })); continue; }
      const got = await this.fetchProject(p, "files.online.moving");
      if (!got) break; // the popup said why; the rest stay where they are
      await opfs.write(path, got.bytes);
      try {
        await this.waiting(online.remove(p.id));
      } catch (err) {
        // Not deleted online: the local copy stays, and the person hears why.
        if (err.code !== "not-found") {
          await this.report(err, p.name);
          break;
        }
      }
      this.selected.delete(p.id);
      if (this.store.onlineProject?.id === p.id) {
        // Still open: it belongs to the local file now, and Save goes there.
        this.store.online = null;
        this.store.fileName = p.name;
        this.store.folder = folder;
        this.store.emit("status");
      }
    }
    this.cb.refresh();
    if (skipped.length) await this.reportSkipped(skipped);
  }

  /**
   * Move local projects (paths) here: each is uploaded as a new online
   * project, and deleted from the browser once the server has it. Stops at
   * the first failure that would fail the rest too (no room, no connection).
   * → the paths that moved.
   */
  async adoptLocal(paths) {
    const moved = [];
    if (!this.signedIn) return moved;
    const yes = await showModal({
      title: t("files.online.moveOnlineAsk", { n: paths.length }),
      body: t("files.online.moveOnlineBody", { free: this.freeSlots, limit: this.limit }),
      okLabel: t("files.move"),
    });
    if (!yes) return moved;
    const skipped = [];
    for (const path of paths) {
      const { name } = opfs.splitPath(path);
      if (!name.endsWith(".taud")) { skipped.push(t("files.skipNotTaud", { name })); continue; }
      let bytes;
      try {
        bytes = await opfs.read(path);
      } catch {
        skipped.push(t("files.skipUnreadable", { name }));
        continue;
      }
      if (bytes.length > this.sizeLimit) {
        skipped.push(t("files.skipTooLarge", { name, mb: Math.round(this.sizeLimit / MB) }));
        continue;
      }
      let project;
      try {
        project = await this.waiting(online.create(name, bytes));
      } catch (err) {
        if (err instanceof online.OnlineError && err.code === "exists") {
          skipped.push(t("files.skipExists", { name }));
          continue;
        }
        await this.report(err, name);
        break;
      }
      await opfs.remove(path);
      moved.push(path);
      if (!this.store.onlineProject && this.store.localPath === path) {
        // Still open: it belongs to the online project now, and Save goes there.
        this.store.online = { doc: this.store.doc, id: project.id, etag: project.etag };
        this.store.fileName = project.name;
        this.store.folder = "";
        this.store.emit("status");
      }
    }
    if (skipped.length) await this.reportSkipped(skipped);
    return moved;
  }

  /** Say which projects stayed where they were, and why (one line each). */
  async reportSkipped(lines) {
    await showNotice({ title: t("files.moveSkipped", { n: lines.length }), body: lines.join("\n"), okLabel: t("common.ok") });
  }

  // ── failures ──

  message(err, name = "") {
    const code = err instanceof online.OnlineError ? err.code : "server-error";
    if (!(err instanceof online.OnlineError)) console.error("Online projects:", err);
    return EXPLAINED.has(code)
      ? t(`files.online.err.${code}`, { name, limit: this.limit, mb: Math.round(this.sizeLimit / MB) })
      : t("files.online.err.generic", { code });
  }

  /** Tell the person. A failed SAVE also says where the work can go instead:
   *  the document is still open and still unsaved, so nothing is lost yet. */
  async report(err, name = "", { saving = false } = {}) {
    await showNotice({
      title: this.message(err, name),
      body: saving ? t("files.online.keepLocal") : null,
      okLabel: t("common.ok"),
    });
  }
}

/** A typed name as a project name: trimmed, `.taud` added as the local Save
 *  As adds it. Empty → null. */
const taudName = (raw) => withExt(raw, ".taud");

function withExt(raw, ext) {
  const name = (raw ?? "").trim();
  if (!name) return null;
  return name.endsWith(ext) ? name : name + ext;
}

/** The section's heading, with a `note` after it (the slots in use, say),
 *  and last the spinner a busy section shows. */
function heading(note) {
  const head = document.createElement("h3");
  head.className = "files-online-head";
  head.append(t("files.online.head"));
  if (note) {
    const span = document.createElement("span");
    span.className = "files-online-count";
    span.textContent = note;
    head.append(" ", span);
  }
  const spinner = document.createElement("span");
  spinner.className = "spinner files-online-spinner";
  spinner.setAttribute("aria-hidden", "true");
  head.append(spinner);
  return head;
}

/** Name-column widths (em) of the placeholder's rows, so they read as names. */
const SKELETON_NAMES = [11, 7.5, 13];

/**
 * What stands in for the section while its first answer is on the way: the
 * heading, saying so, and the shape of a button and a project table drawn in
 * shimmering bars.
 */
function placeholder() {
  const head = heading(t("files.online.loading"));
  const bar = document.createElement("div");
  bar.className = "files-bar";
  bar.appendChild(skeleton("files-skel-btn"));
  const table = document.createElement("table");
  table.className = "files-table files-skel-table";
  table.setAttribute("aria-hidden", "true");
  table.innerHTML =
    `<thead><tr><th>${t("files.colProject")}</th><th>${t("files.colSize")}</th>` +
    `<th>${t("files.colModified")}</th><th></th></tr></thead>`;
  const tbody = document.createElement("tbody");
  for (const nameWidth of SKELETON_NAMES) {
    const tr = document.createElement("tr");
    for (const width of [nameWidth, 3, 10, 8]) {
      const td = document.createElement("td");
      const bone = skeleton();
      bone.style.width = `${width}em`;
      td.appendChild(bone);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  return [head, bar, table];
}

function skeleton(extra = "") {
  const bone = document.createElement("span");
  bone.className = ("files-skel " + extra).trim();
  bone.setAttribute("aria-hidden", "true");
  return bone;
}

function mkBtn(label, onClick) {
  const b = document.createElement("button");
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

/**
 * The sign-in button, faced with SceneID's artwork — the mark someone who has
 * signed in with SceneID elsewhere will recognise. SceneID only draws it in
 * English, so the label in the app's own language is its accessible name and
 * its tooltip.
 */
function sceneIdButton(onClick) {
  const b = document.createElement("button");
  b.className = "files-sceneid";
  b.title = t("files.online.signIn");
  const img = document.createElement("img");
  img.src = SCENEID_SIGN_IN;
  img.alt = t("files.online.signIn");
  img.width = 200;
  img.height = 32;
  b.appendChild(img);
  b.addEventListener("click", onClick);
  return b;
}

/** Names for a question's body, one a line — the first few, then how many
 *  more, so a big selection does not make a dialog taller than the window. */
export function nameList(names, max = 10) {
  const shown = names.slice(0, max);
  if (names.length > max) shown.push(t("files.andMore", { n: names.length - max }));
  return shown.join("\n");
}

/** A row's tick box, named for the screen reader by `label`. */
function checkbox(label) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.setAttribute("aria-label", label);
  return box;
}

/** A local folder path as the dialogs say it. */
function folderLabel(folder) {
  return folder ? folder.split("/").join(" › ") : t("files.folderTop");
}

function iconBtn(name, onClick) {
  const b = mkBtn("", onClick);
  setIconLabel(b, name);
  return b;
}
