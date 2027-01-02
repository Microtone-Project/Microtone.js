// Help popup (?) — keyboard reference: the shortcuts as the person has them
// (shortcuts.js), then what cannot be changed, the keys that type. Key names
// stay literal (universal); the descriptions come from i18n.

import { t } from "../i18n.js";
import { actionRow } from "../components/actions.js";
import { COMMANDS } from "../shortcuts.js";
import { shortcutStore } from "../shortcutstore.js";
import { commandName, keyText } from "../shortcutnames.js";

/** Commands said in one line, and how; every other is listed by its name. */
const LINES = [
  [["stop_or_record"], "help.record"],
  [["play_row"], "help.play"], [["play_start"], "help.playStart"], [["play_cue"], "help.playCue"],
  [["tab_timeline", "tab_cues", "tab_pattern", "tab_samples", "tab_instruments", "tab_mastering", "tab_project"], "help.views"],
  [["split", "split_next"], "help.split"],
  [["tab_files"], "help.filesTab"], [["tab_motif"], "help.motifTab"], [["tab_articulations"], "help.articulationsTab"],
  [["tab_calculator"], "help.calculatorTab"], [["tab_keymap"], "help.keymapTab"],
  [["step_down", "step_up"], "help.editStep"],
  [["inst_prev", "inst_next"], "help.kbInst"], [["octave_up", "octave_down"], "help.octave"],
  [["transpose_down", "transpose_up"], "help.kbTranspose"], [["layout_prev", "layout_next"], "help.kbLayout"],
  [["nudge_down", "nudge_up"], "help.nudgeCoarse"], [["nudge_right", "nudge_left"], "help.nudgeFine"],
  [["lane_left", "lane_right"], "help.navLane"], [["beat_up", "beat_down"], "help.navBeat"],
  [["mute", "solo"], "help.muteSolo"], [["undo", "redo"], "help.undoRedo"], [["save"], "help.save"],
  [["goto"], "help.goto"], [["set_marker"], "help.marker"], [["goto_marker"], "help.toMarker"],
  [["select_column"], "help.selectCol"], [["select_mode"], "help.selMode"], [["scrub"], "help.scrub"], [["play_line"], "help.playLine"],
  [["copy", "cut", "paste"], "help.clipboard"], [["paste_porous"], "help.pastePorous"],
  [["select_clear", "select_delete"], "help.selClear"], [["menu"], "help.ctxMenu"],
  [["key_off", "note_cut", "note_fade", "fast_fade"], "help.sentinels"], [["interrupt"], "help.interrupt"],
  [["cell_clear"], "help.clearField"], [["prev_lane", "next_lane"], "help.subCol"],
];
/** Not worth a line: the arrows, and the numbered ones, which are Settings' to list. */
const UNSAID = new Set(["up", "down", "left", "right", "help"]);

export function showHelp(keymap = null) {
  const dlg = document.createElement("dialog");
  dlg.className = "modal help-modal";
  const s = shortcutStore.current;
  const keys = (ids) => ids.map((id) => keyText(s, id, keymap)).filter(Boolean).join(" · ");
  const said = new Set(LINES.flatMap(([ids]) => ids));
  const commands = [
    ...LINES.map(([ids, text]) => [keys(ids), t(text)]),
    [`${s.select}+${t("help.arrowsDrag")}`, t("help.selExtend")],
    ...COMMANDS.filter((c) => !said.has(c.id) && !UNSAID.has(c.id) && c.n === undefined).map((c) => [keys([c.id]), commandName(c)]),
  ].filter(([k]) => k);
  const typing = [
    // The note keys as the DEFAULT layout (Double-Deck Piano 12) has them.
    ["z x c v b n m , . /", t("help.whiteKeys")],
    ["s d · g h j · l ;", t("help.blackKeys")],
    ["q…p · 2 3 · 5 6 7 · 9 0", t("help.upperKeys")],
    ["0-9 A-F", t("help.hexEntry")],
    ["0-Z", t("help.fxOpcode")],
    ["Shift+A…Z", t("help.typeArticulation")],
    ["^ v < > u d l r", t("help.slideSel")],
    ["+ / - / =", t("help.fineSel")],
    ["wheel · Shift+wheel", t("help.scroll")],
    [t("help.wheelCell"), t("help.wheelEdit")],
  ];
  // Two columns of one length, near enough: the shortcuts run on into the second.
  const half = Math.ceil((commands.length + typing.length) / 2);
  const col1 = commands.slice(0, half), col2 = [...commands.slice(half), ...typing];
  const dl = (rows) => "<dl>" +
    rows.map(([k, d]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(d)}</dd>`).join("") + "</dl>";
  dlg.innerHTML = `
    <h3>${escapeHtml(t("help.title"))}</h3>
    <p class="dim">${escapeHtml(t("help.change", { preset: s.preset.name }))}</p>
    <div class="help-cols">${dl(col1)}${dl(col2)}</div>`;
  const { row, dismiss } = actionRow({ dismiss: true });
  dlg.append(row);
  document.body.appendChild(dlg);
  dismiss.addEventListener("click", () => { dlg.close(); dlg.remove(); });
  dlg.addEventListener("cancel", () => dlg.remove());
  dlg.addEventListener("keydown", (e) => e.stopPropagation());
  dlg.showModal();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
