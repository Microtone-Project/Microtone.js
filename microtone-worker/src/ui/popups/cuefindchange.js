// Find & Change on the cue sheet (item 386) — the Cues view's editor
// operation, over doc/cuefind.js. The Patterns' Find & Change edits notes and
// commands in cells; this one edits the PATTERN NUMBERS a cue sheet places:
// every slot holding pattern $0012 to $0034, a run of patterns moved up by
// $10 (after a renumber, or to point a section at its copies), the slots of
// a lane range cleared.
//
//   Find      a pattern number, a range of them, every empty or filled slot
//   Where     every cue or the cues of the Cues view's block, every lane or
//             the block's lanes
//   Change    set to a number, move by an offset (− goes down), clear
//
// The readout under the form counts LIVE, as the pattern dialog's does: how
// many slots it finds, how many would change, and how many an offset would
// take past $0000…$7FFE (those are left alone, and said so). Change is one
// setCuesOp: one undo step.

import {
  CUE_PATTERN_OPS, CUE_CHANGE_OPS, cueOpArgs, compileCueQuery, planCueChange, parsePatternNumber,
} from "../../doc/cuefind.js";
import { setCuesOp } from "../../doc/ops.js";
import { actionRow } from "../components/actions.js";
import { t } from "../i18n.js";

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

/** The last query and change, so the dialog opens where it was left. */
let last = null;

/**
 * Open it. `query` seeds what to find (the find bar's, when it opens it);
 * `block` is the Cues view's selection {cue0, cue1, lane0, lane1} or null.
 * Resolves true when the cue sheet changed.
 */
export function showCueFindChange(store, { query = null, block = null } = {}) {
  const state = {
    op: "eq", a: "", b: "",
    where: block ? "block" : "all",
    change: "set", value: "",
    ...(last ?? {}),
  };
  if (query?.field === "pattern") Object.assign(state, { op: query.op, a: query.a ?? "", b: query.b ?? "" });
  if (state.where === "block" && !block) state.where = "all";

  return new Promise((resolve) => {
    const dlg = el("dialog", "modal modal-text cue-find-change");
    dlg.append(el("h3", null, t("cuefind.title")));
    dlg.append(el("p", "dim", t("cuefind.body")));
    const form = el("div", "modal-form");
    dlg.append(form);

    const field = (label, ...controls) => {
      const l = el("label", "modal-field");
      l.append(el("span", "modal-label", label), ...controls);
      form.append(l);
      return l;
    };
    const select = (values, current, label, onChange) => {
      const s = el("select");
      for (const v of values) {
        const o = el("option", null, label(v));
        o.value = v;
        o.selected = v === current;
        s.append(o);
      }
      s.addEventListener("change", () => { onChange(s.value); sync(); });
      return s;
    };
    const text = (key, title) => {
      const i = el("input");
      i.type = "text";
      i.value = state[key];
      i.placeholder = "$0000";
      i.title = title;
      i.addEventListener("input", () => { state[key] = i.value; sync(); });
      return i;
    };

    const opSel = select(CUE_PATTERN_OPS, state.op, (v) => t(`cuefind.op.${v}`), (v) => { state.op = v; });
    const aBox = text("a", t("cuefind.valTitle"));
    const toLabel = el("span", "dim", t("find.to"));
    const bBox = text("b", t("cuefind.valTitle"));
    field(t("cuefind.findPattern"), opSel, aBox, toLabel, bBox);
    const wheres = block ? ["all", "block"] : ["all"];
    const whereSel = select(wheres, state.where, (v) => t(`cuefind.where.${v}`), (v) => { state.where = v; });
    field(t("cuefind.where"), whereSel);
    const changeSel = select(CUE_CHANGE_OPS, state.change, (v) => t(`cuefind.change.${v}`), (v) => { state.change = v; });
    const valueBox = text("value", t("cuefind.changeTitle"));
    field(t("cuefind.changeTo"), changeSel, valueBox);
    const readout = el("p", "dim cue-find-readout");
    dlg.append(readout);

    const { row, proceed, cancel } = actionRow({ cancel: true, proceed: t("cuefind.apply") });
    dlg.append(row);

    const query = () => ({ field: "pattern", op: state.op, a: state.a, b: state.b });
    const scope = () => (state.where === "block" && block
      ? { cue0: block.cue0, cue1: block.cue1, lane0: block.lane0, lane1: block.lane1 } : {});
    const action = () => {
      if (state.change === "clear") return { op: "clear" };
      const v = parsePatternNumber(state.value, state.change === "add");
      return v === null ? null : { op: state.change, value: v };
    };
    function plan() {
      if (!compileCueQuery(query())) return null;
      const a = action();
      if (!a) return null;
      return planCueChange(store.song, store.doc.channelCount, query(), scope(), a);
    }
    function sync() {
      const n = cueOpArgs(state.op);
      aBox.hidden = n < 1;
      toLabel.hidden = bBox.hidden = n < 2;
      valueBox.hidden = state.change === "clear";
      valueBox.placeholder = state.change === "add" ? "+$0010" : "$0000";
      const p = plan();
      if (!compileCueQuery(query())) readout.textContent = t("cuefind.noQuery");
      else if (!action()) readout.textContent = t("cuefind.noValue");
      else {
        readout.textContent = t("cuefind.readout", { found: p.found, change: p.writes.length })
          + (p.skipped ? " " + t("cuefind.skipped", { n: p.skipped }) : "");
      }
      proceed.disabled = !p || p.writes.length === 0;
    }

    const finish = (changed) => {
      last = { ...state };
      dlg.close();
      dlg.remove();
      resolve(changed);
    };
    proceed.addEventListener("click", (e) => {
      e.preventDefault();
      const p = plan();
      if (!p || p.writes.length === 0) return;
      store.undo.apply(setCuesOp(store.songIndex, p.writes));
      finish(true);
    });
    cancel.addEventListener("click", (e) => { e.preventDefault(); finish(false); });
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); finish(false); });
    dlg.addEventListener("keydown", (e) => {
      e.stopPropagation(); // no piano or transport keys under the dialog
      if (e.key === "Enter" && !proceed.disabled && e.target.tagName !== "SELECT" && e.target.tagName !== "BUTTON") {
        e.preventDefault();
        proceed.click();
      }
    });
    document.body.append(dlg);
    sync();
    dlg.showModal();
    (state.op === "empty" || state.op === "filled" ? valueBox : aBox).focus();
  });
}
