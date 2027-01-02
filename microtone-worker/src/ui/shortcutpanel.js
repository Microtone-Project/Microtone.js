// Settings → Shortcuts: the preset, the file in and out, and every command
// with its keys. A press of a key's button, or of Add, waits for the next
// chord; what had that chord loses it, and the line under the command says so.
// Every change applies at once (shortcutstore.js).

import { t } from "./i18n.js";
import { actionButton } from "./components/actions.js";
import { makeFoldable } from "./components/fold.js";
import { showNotice, showConfirm } from "./components/modal.js";
import { pickFile, download } from "../storage/import-export.js";
import {
  COMMANDS, GROUPS, SELECT_KEYS, Shortcuts, browserKeeps, chordOfEvent, chordTypes, parseShortcuts, showChord, tapKeyOf,
} from "./shortcuts.js";
import { PRESETS } from "./shortcutpresets.js";
import { commandName, groupName } from "./shortcutnames.js";

const FILE_NAME = "shortcuts.toml";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls, text, onClick, title = "") {
  const b = el("button", cls, text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/** A row of pushbuttons, one of them chosen. */
function segments(choices, now, onPick) {
  const seg = el("div", "mst-seg");
  for (const [value, text] of choices) {
    const b = button(value === now ? "active" : "", text, () => onPick(value));
    b.dataset.value = value;
    seg.append(b);
  }
  return seg;
}

/**
 * The panel over a shortcut store (shortcutstore.js). `row(label, control)`
 * is the Settings tab's own labelled row. Returns { root, dispose() };
 * dispose() when it is taken down, since a wait for a chord listens on the window.
 */
export function buildShortcutPanel(store, { row }) {
  const root = el("div", "sc-panel");
  let find = "";
  let waiting = null;   // {id, old, stop()}: the command a chord is waited for
  let said = null;      // {id, lines}: what the last change came to, under its command
  const now = () => store.current;

  // ── what is above the list ──
  const head = el("div", "set-section");
  // One dropdown as long as the panel lives: drawHead() would take it away from
  // under a press of its ◄ or ►, and from the keyboard.
  const presetSel = el("select", "set-select sc-preset");
  presetSel.setAttribute("aria-label", t("keys.preset"));
  const option = (p) => new Option(p.name, p.id);
  presetSel.append(option(PRESETS[0]));
  for (const daw of [false, true]) {
    const g = el("optgroup");
    g.label = t(daw ? "keys.presetsDaw" : "keys.presetsTracker");
    g.append(...PRESETS.slice(1).filter((p) => !!p.daw === daw).map(option));
    presetSel.append(g);
  }
  presetSel.addEventListener("change", () => pickPreset(presetSel.value));
  const presetRow = row(t("keys.preset"), presetSel), underPreset = el("div", "set-section");
  presetRow.classList.add("sc-preset-row");
  head.append(el("h3", "set-head", t("settings.cat.shortcuts")), presetRow, underPreset);
  const listSection = el("div", "set-section");
  const search = el("input", "sc-find");
  search.type = "search";
  search.placeholder = t("keys.find");
  search.setAttribute("aria-label", t("keys.find"));
  search.addEventListener("input", () => { find = search.value.trim().toLowerCase(); drawList(); });
  const list = el("div", "sc-list");
  listSection.append(el("h3", "set-head", t("keys.list")), search, list);
  const where = el("p", "set-note set-where", store.where.kind === "file"
    ? t("keys.whereFile", { path: store.where.path }) : t("keys.whereBrowser"));
  root.append(head, listSection, where);

  function drawHead() {
    const s = now();
    const files = el("div", "set-inline");
    files.append(button("sc-import", t("keys.import"), importFile), button("sc-export", t("keys.export"),
      () => download(new TextEncoder().encode(store.text()), FILE_NAME)));
    if (s.changed) {
      files.append(el("span", "set-unit", t("keys.changed", { n: s.changes.size + (s.ownSelect === null ? 0 : 1) })),
        button("sc-reset-all", t("keys.resetAll"), () => pickPreset(s.preset.id), t("keys.resetAllTitle", { name: s.preset.name })));
    }
    presetSel.value = s.preset.id;
    underPreset.replaceChildren(
      el("p", "set-note set-indent", s.preset === PRESETS[0] ? t("keys.presetNote.microtone") : t("keys.presetNote.tracker", { name: s.preset.name })),
      ...(s.preset.daw ? [el("p", "set-note set-indent", t("keys.presetNote.daw", { name: s.preset.name }))] : []),
      row("", files),
      row(t("keys.selectWith"), segments(SELECT_KEYS.map((k) => [k, k]), s.select, selectWith)),
      el("p", "set-note set-indent", t("keys.selectWithNote")),
      el("p", "set-note set-indent", t("keys.piano")));
  }

  /** The key held to select. Keys change with it, those the last change spoke of perhaps. */
  function selectWith(key) {
    const before = said?.id;
    said = null;
    if (before) redraw(before);
    store.set(now().withSelect(key));
  }

  /** A preset, whole. The one in force puts back what was changed of it. */
  let asking = false; // (a ► held down goes on stepping behind the question)
  async function pickPreset(id) {
    if (asking) return;
    const s = now();
    if (id === s.preset.id && !s.changed) return;
    if (s.changed) {
      asking = true;
      const yes = await showConfirm(t("keys.replaceConfirm"));
      asking = false;
      if (!yes) { presetSel.value = s.preset.id; return; }
    }
    said = null;
    store.set(new Shortcuts(PRESETS.find((p) => p.id === id), new Map(), null, s.unknown));
  }

  async function importFile() {
    const file = await pickFile(".toml,text/plain", t("keys.importTitle"));
    if (!file) return;
    const text = await file.text();
    let read = null;
    try { read = parseShortcuts(text, PRESETS); } catch { /* said below */ }
    if (!read) {
      const layout = /\.taudkey$/i.test(file.name);
      await showNotice({ title: t("keys.importFailed"), body: t(layout ? "keys.importLayout" : "keys.importFailedBody", { name: file.name }) });
      return;
    }
    if (now().changed && !(await showConfirm(t("keys.replaceConfirm")))) return;
    said = null;
    store.set(read.shortcuts);
    if (read.skipped.length) await showNotice({ title: t("keys.importTitle"), body: t("keys.importSkipped", { list: read.skipped.join(", ") }) });
  }

  // ── the list ──

  /** Is the command what was typed in the search field: a part of its name or its group's, or one of its keys? */
  function found(cmd) {
    const keys = now().keysOf(cmd.id);
    return commandName(cmd).toLowerCase().includes(find) || groupName({ id: cmd.group }).toLowerCase().includes(find) ||
      keys.some((k) => k.toLowerCase().includes(find) || showChord(k).toLowerCase() === find);
  }

  function drawList() {
    stopWaiting();
    const out = [];
    for (const group of GROUPS) {
      const cmds = COMMANDS.filter((c) => c.group === group.id && (!find || found(c)));
      if (!cmds.length) continue;
      const box = el("section", "sc-group"), title = el("div", "sc-group-head"), body = el("div", "sc-group-body");
      const name = el("span", "sc-group-name", groupName(group));
      title.append(name);
      body.append(...cmds.map(commandRow));
      box.append(title, body);
      // While searching, everything found is in sight, whatever is folded.
      if (!find) makeFoldable(box, { head: title, body, name, key: `shortcuts-${group.id}`, open: !group.folded, label: groupName(group) });
      out.push(box);
    }
    list.replaceChildren(...(out.length ? out : [el("p", "set-note", t("keys.nothing"))]));
  }

  function commandRow(cmd) {
    const s = now();
    const line = el("div", "sc-row");
    line.dataset.command = cmd.id;
    const name = commandName(cmd);
    line.append(el("span", "sc-name", name));
    const keys = el("div", "sc-keys");
    for (const chord of s.keysOf(cmd.id)) {
      const b = button("sc-key", showChord(chord), () => wait(cmd, chord), t("keys.changeTitle"));
      b.dataset.chord = chord;
      keys.append(b);
    }
    keys.append(button("sc-add", t("keys.add"), () => wait(cmd, null), t("keys.addTitle", { command: name })));
    if (s.changes.has(cmd.id)) {
      const was = s.presetKeysOf(cmd.id).map(showChord).join(" · ") || t("common.none");
      keys.append(button("sc-reset", t("keys.reset"), () => restore(cmd), t("keys.resetTitle", { keys: was })));
    }
    line.append(keys);
    if (said?.id === cmd.id) for (const text of said.lines) line.append(el("p", "set-note sc-said", text));
    return line;
  }

  /** Show one command's row again (and no other: the list keeps its scroll and its focus). */
  function redraw(...ids) {
    for (const id of ids) {
      const old = list.querySelector(`[data-command="${id}"]`);
      const cmd = COMMANDS.find((c) => c.id === id);
      if (old && cmd) old.replaceWith(commandRow(cmd));
    }
  }

  // ── a chord being waited for ──

  function stopWaiting() {
    if (!waiting) return;
    const { id, stop } = waiting;
    waiting = null;
    stop();
    redraw(id);
  }

  /** Wait for the chord that replaces `old`, or joins what there is. Every key
   *  counts, Esc included, so it is a click that gives up. */
  function wait(cmd, old) {
    const before = said?.id;
    stopWaiting();
    said = null;
    if (before) redraw(before);
    const line = list.querySelector(`[data-command="${cmd.id}"]`);
    const keys = el("div", "sc-keys sc-waiting");
    const prompt = el("span", "sc-prompt", t("keys.press"));
    keys.append(prompt);
    if (old !== null) keys.append(button("sc-remove", t("keys.remove"), () => { waiting = finish(); store.set(now().withoutChord(cmd.id, old)); }));
    const cancel = actionButton({ className: "sc-cancel" }, "cancel");
    cancel.addEventListener("click", stopWaiting);
    keys.append(cancel);
    line.querySelector(".sc-keys").replaceWith(keys);

    let tap = null;
    const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const down = (e) => {
      swallow(e);
      tap = tapKeyOf(e.code);
      const chord = chordOfEvent(e);
      if (chord !== null) take(chord);
    };
    const up = (e) => { swallow(e); if (tap !== null && tap === tapKeyOf(e.code)) take(tap); };
    const away = (e) => { if (!keys.contains(e.target)) stopWaiting(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", stopWaiting);
    const stop = () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", stopWaiting);
    };
    waiting = { id: cmd.id, stop };
    document.activeElement?.blur?.(); // so that Space and Enter press nothing
    function finish() { stop(); return null; }
    function take(chord) {
      waiting = finish();
      const s = now();
      const lines = [], key = showChord(chord);
      const lost = s.takenBy(chord, cmd.id);
      if (lost.length) lines.push(t("keys.took", { key, commands: lost.map(commandName).join(", ") }));
      if (chordTypes(chord) && cmd.scope !== "note") lines.push(t("keys.types", { key }));
      if (browserKeeps(chord) && store.where.kind === "browser") lines.push(t("keys.browser", { key }));
      said = lines.length ? { id: cmd.id, lines } : null;
      const next = s.withChord(cmd.id, chord, old);
      if (next.keysOf(cmd.id).join(" ") === s.keysOf(cmd.id).join(" ")) redraw(cmd.id);
      else store.set(next);
    }
  }

  function restore(cmd) {
    const s = now();
    // What the preset gives this command may be another's since: that one loses it.
    let next = s.withoutChange(cmd.id);
    const lost = new Set();
    for (const chord of s.presetKeysOf(cmd.id)) {
      for (const c of next.takenBy(chord, cmd.id)) { lost.add(c); next = next.withoutChord(c.id, chord); }
    }
    said = lost.size ? { id: cmd.id, lines: [t("keys.took", {
      key: s.presetKeysOf(cmd.id).map(showChord).join(" · "), commands: [...lost].map(commandName).join(", ") })] } : null;
    store.set(next);
  }

  // ── what changed is drawn again ──
  let drawn = now();
  const unlisten = store.onChange((s) => {
    const was = drawn;
    drawn = s;
    drawHead();
    if (s.preset !== was.preset || find) { drawList(); return; }
    redraw(...COMMANDS.filter((c) => c.id === said?.id || s.keysOf(c.id).join(" ") !== was.keysOf(c.id).join(" ") ||
      s.changes.has(c.id) !== was.changes.has(c.id)).map((c) => c.id));
  });

  drawHead();
  drawList();
  return {
    root,
    dispose() { unlisten(); if (waiting) { waiting.stop(); waiting = null; } },
  };
}
