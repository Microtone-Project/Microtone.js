// Help popup (?) — keyboard reference. Key names stay literal (universal); the
// descriptions come from i18n.

import { t } from "../i18n.js";
import { actionRow } from "../components/actions.js";

export function showHelp() {
  const dlg = document.createElement("dialog");
  dlg.className = "modal help-modal";
  const col1 = [
    ["Space", t("help.record")],
    ["Enter", t("help.play")],
    ["Shift+Enter", t("help.playStart")],
    ["Ctrl+Enter", t("help.playCue")],
    ["F1…F7", t("help.views")],
    ["F8 · Shift+F8", t("help.split")],
    ["F9", t("help.filesTab")],
    ["Shift+F7", t("help.motifTab")],
    ["Shift+F5", t("help.effectorsTab")],
    ["Shift+F6", t("help.calculatorTab")],
    ["Shift+A…Z", t("help.typeEffector")],
    ["[ ]", t("help.editStep")],
    ["Alt+← →", t("help.kbInst")],
    ["Alt+↑ ↓", t("help.octave")],
    ["Shift+Alt+← →", t("help.kbTranspose")],
    ["Shift+Alt+↑ ↓", t("help.kbLayout")],
    ["Ctrl+← →", t("help.nudgeCoarse")],
    ["Ctrl+↑ ↓", t("help.nudgeFine")],
    ["Shift+Ctrl+← →", t("help.navLane")],
    ["Shift+Ctrl+↑ ↓", t("help.navBeat")],
    ["Shift+M / N", t("help.muteSolo")],
    ["Ctrl+Z / Ctrl+Y", t("help.undoRedo")],
    ["Ctrl+S", t("help.save")],
    ["Ctrl+G", t("help.goto")],
    ["Ctrl+B · Ctrl+J", t("help.marker") + " · " + t("help.toMarker")],
    ["Ctrl+A", t("help.selectCol")],
    ["Shift+" + t("help.arrowsDrag"), t("help.selExtend")],
    ["`", t("help.selMode")],
    ["Ctrl+`", t("help.scrub")],
    ["Ctrl+C / X / V", t("help.clipboard")],
    ["Shift+Ctrl+V", t("help.pastePorous")],
    ["Esc · Delete", t("help.selClear")],
    ["\\", t("help.ctxMenu")],
  ];
  const col2 = [
    // The note keys as the DEFAULT layout (Double-Deck Piano 12) has them; the
    // Shift+F9 line says what moves on a layout that leaves the bottom row free.
    ["z x c v b n m , . /", t("help.whiteKeys")],
    ["s d · g h j · l ;", t("help.blackKeys")],
    ["q…p · 2 3 · 5 6 7 · 9 0", t("help.upperKeys")],
    ["Shift+z x c v", t("help.sentinels")],
    ["Shift+b", t("help.interrupt")],
    ["Shift+F9", t("help.keymapTab")],
    ["0-9 A-F", t("help.hexEntry")],
    ["0-Z", t("help.fxOpcode")],
    ["^ v < > u d l r", t("help.slideSel")],
    ["+ / - / =", t("help.fineSel")],
    ["Delete / Backspace / .", t("help.clearField")],
    ["← → / Tab", t("help.subCol")],
    ["wheel · Shift+wheel", t("help.scroll")],
    [t("help.wheelCell"), t("help.wheelEdit")],
  ];
  const dl = (rows) => "<dl>" +
    rows.map(([k, d]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(d)}</dd>`).join("") + "</dl>";
  dlg.innerHTML = `
    <h3>${escapeHtml(t("help.title"))}</h3>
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
