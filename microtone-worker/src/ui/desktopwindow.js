// A drawing of the desktop app for the welcome screen's offer of it: a window
// with a titlebar, two lanes of a pattern in it and the row that plays. It is
// text in the grids' own faces and inks, so it follows the theme as they do and
// needs no picture per theme. It is only a drawing: nothing in it can be
// pressed, and a screen reader passes over it.
//
// Styling: .wc-win in css/microtone.css. The playing row walks down once as the
// drawing appears, and again while the pointer is on the offer.

import { presetForNotation } from "../../core/tuning/pitchtables.js";
import { noteGlyph } from "./components/noteglyph.js";

const FAVICON = new URL("../../favicon.svg", import.meta.url);

// One lane's cells by row: [note word, instrument, pan, effect, argument].
const LEAD = {
  0: [0x7000, "1A"], 2: [0x72ab, "1A"], 4: [0x7555, "1A", "82"], 6: [0x6c00, "1A"],
  8: [0x7000, "1A"],
};
const ECHO = {
  1: [0x6c00, "07", "", "E", "F001"], 3: [0x6eab, "07", "", "F", "F001"],
  5: [0x7000, "07", "", "E", "F001"], 7: [0x7555, "07", "7E"],
  9: [0x7000, "07", "", "F", "F001"],
};
const ROWS = 10; // the stylesheet's playing row walks as many
const FIRST_ROW = 0x34;

function span(cls, text = "") {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = text;
  return s;
}

function cell(row, [note, inst, pan = "", op = "", arg = ""] = []) {
  if (note === undefined) row.append(span("wc-win-none", "···· ··"));
  else row.append(noteGlyph(note, presetForNotation(120)), " ", span("wc-win-inst", inst));
  row.append(" ", pan ? span("wc-win-pan", pan) : span("wc-win-none", "··"), " ");
  if (op) row.append(span("wc-win-op", op), span("wc-win-a1", arg[0]), span("wc-win-a2", arg.slice(1)));
  else row.append(span("wc-win-none", "·····"));
}

export function desktopWindow() {
  const win = document.createElement("div");
  win.className = "wc-win";
  win.setAttribute("aria-hidden", "true");

  const bar = span("wc-win-bar");
  const mark = document.createElement("img");
  mark.src = FAVICON.href;
  mark.alt = "";
  bar.append(mark, span("wc-win-title", "Microtone"),
    span("wc-win-min"), span("wc-win-max"), span("wc-win-close"));

  const grid = document.createElement("div");
  grid.className = "wc-win-grid";
  grid.append(span("wc-win-play"));
  for (let r = 0; r < ROWS; r++) {
    const row = document.createElement("div");
    row.append(span("wc-win-row", (FIRST_ROW + r).toString(16).toUpperCase()), "  ");
    cell(row, LEAD[r]);
    row.append("  ");
    cell(row, ECHO[r]);
    grid.append(row);
  }
  win.append(bar, grid);
  return win;
}
