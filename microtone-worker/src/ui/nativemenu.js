// The browser's own right-click menu, kept to where it is of use.
//
// A right click is an edit here (a grid's menu, the cells button, an articulation's
// graph), so one that lands a few pixels beside its target must not answer with
// Back, Reload and Save as… . The browser's menu stays where the app has none
// to give and it does something for the person: a field they type in (paste,
// spelling) and text they have selected (copy). That is the desktop app's rule
// too (desktop-qt/src/shell.cpp AppView::contextMenuEvent).
//
// A view's menu has called preventDefault by the time the event gets here, and
// Motif's editor leaves its own alone where no name is under the pointer: it is
// a field, so the browser's comes up there.

/** The input types that are not typed in. */
const NOT_TEXT = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/** Whether the browser's menu has something for a right click on `target`,
 *  `selection` being the page's. */
export function keepsNativeMenu(target, selection = null) {
  const field = target?.closest?.("input, textarea, [contenteditable]");
  if (field) {
    const tag = field.tagName.toLowerCase();
    if (tag === "input") return !field.disabled && !NOT_TEXT.has(field.type);
    return tag === "textarea" ? !field.disabled : field.isContentEditable;
  }
  return !!selection && !selection.isCollapsed && !!target && selection.containsNode(target, true);
}

/** Close the browser's menu everywhere else in `doc`. */
export function holdNativeMenu(doc = document) {
  doc.addEventListener("contextmenu", (e) => {
    if (!e.defaultPrevented && !keepsNativeMenu(e.target, doc.getSelection())) e.preventDefault();
  });
}
