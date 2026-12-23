// `data-inactive` on the root element while the person is in another window:
// the one thing about a window that CSS cannot ask. The `airy` theme draws the
// difference (css/microtone.css, "the light"), as the desktops it is after did;
// every page that can wear it calls this once.
//
// Imports nothing, like themenames.js: the documentation and the translation
// workbench use it too.

export function followWindowFocus() {
  const show = () => document.documentElement.toggleAttribute("data-inactive", !document.hasFocus());
  addEventListener("focus", show);
  // After the event: focus on its way into a frame of this page is not away.
  addEventListener("blur", () => setTimeout(show, 0));
  show();
}
