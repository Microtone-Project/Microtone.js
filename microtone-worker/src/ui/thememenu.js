// The list of themes that drops from a page's ◐ button: the ordinary three, a
// rule, the fancy ones, with a tick at the one in force. The documentation
// pages (docs.js) and the translation workbench (src/cat/app.js) have it; the
// tracker's own choice is in its Settings.
//
// It wears the context menu's classes (.ctxmenu, .ctx-cell), so each theme draws
// it as it draws that one, and is a <dialog>.showModal() for the same reasons:
// Escape, the focus kept inside, a backdrop to click away on. It is not that
// component because those pages load no language table: the names here are the
// themes' own, in English like the documents.

import { themeGroups } from "./warmth.js";
import { setIconLabel } from "./icons.js";

const GAP = 4, MARGIN = 6; // px: under the button, and from the window's edge

/** "ember" → "Ember". */
export const themeLabel = (name) => name[0].toUpperCase() + name.slice(1);

/** Let `button` open the list. `current()` names the theme in force, `choose(name)`
 *  takes the one picked. */
export function themeMenu(button, { current, choose }) {
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => open(button, current(), choose));
}

function open(button, now, choose) {
  const dlg = document.createElement("dialog");
  dlg.className = "ctxmenu theme-menu";
  const list = document.createElement("div");
  list.className = "ctx-grid";
  list.setAttribute("role", "menu");
  list.setAttribute("aria-label", "Theme");

  // One highlight, moved by the pointer and the keys alike, as in contextmenu.js.
  const highlight = (cell) => {
    for (const lit of list.querySelectorAll(".here")) lit.classList.remove("here");
    cell.classList.add("here");
    cell.focus();
  };
  const close = () => {
    dlg.close(); // gives the focus back to the button
    dlg.remove();
    removeEventListener("resize", close);
    button.setAttribute("aria-expanded", "false");
  };

  for (const names of themeGroups()) {
    const group = document.createElement("div");
    group.className = "ctx-row";
    group.setAttribute("role", "group");
    for (const name of names) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "ctx-cell";
      cell.dataset.value = name; // not data-theme: the stylesheet would dress the cell in it
      cell.setAttribute("role", "menuitemradio");
      cell.setAttribute("aria-checked", String(name === now));
      setIconLabel(cell, "check", themeLabel(name));
      cell.addEventListener("click", () => { close(); choose(name); });
      cell.addEventListener("pointerenter", () => highlight(cell));
      group.append(cell);
    }
    list.append(group);
  }
  dlg.append(list);

  // On the click, not the press: the press alone would take the list away from
  // under the pointer, and the click would then open it again at the button.
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("keydown", (e) => {
    e.stopPropagation(); // Escape here is the list's, not the page's
    const cells = [...list.querySelectorAll(".ctx-cell")];
    const here = cells.findIndex((c) => c.classList.contains("here"));
    const to = { ArrowDown: here + 1, ArrowUp: here - 1, Tab: here + (e.shiftKey ? -1 : 1), Home: 0, End: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    highlight(cells.at(to % cells.length));
  });
  addEventListener("resize", close);

  document.body.append(dlg);
  dlg.showModal();
  button.setAttribute("aria-expanded", "true");
  const at = button.getBoundingClientRect(), box = dlg.getBoundingClientRect();
  dlg.style.top = `${at.bottom + GAP}px`;
  dlg.style.left = `${Math.max(MARGIN, Math.min(at.right - box.width, innerWidth - box.width - MARGIN))}px`;
  highlight(list.querySelector('[aria-checked="true"]') ?? list.querySelector(".ctx-cell"));
}
