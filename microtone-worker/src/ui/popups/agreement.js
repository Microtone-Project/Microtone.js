// The licence agreement, asked for as the app starts (core/docs/agreement.js says when).
// The one dialog that cannot be put aside: Esc does nothing, and the only ways
// on are to agree or to leave — the desktop app then closes, the website goes
// to the product page.
//
// The caret starts in the text, not on "I agree": the arrow and page keys
// scroll it, and an Enter meant for something else accepts nothing.

import { t, currentLang } from "../i18n.js";
import { actionRow } from "../components/actions.js";
import { renderMarkdown } from "../../../core/docs/markdown.js";
import { docTarget } from "../doclist.js";
import { agreementTexts } from "../../../core/docs/agreement.js";

/**
 * Show `text` (an agreement's file) and resolve true once it is accepted,
 * false when the person would rather leave. `changed`: they accepted an
 * earlier text. `desktop` names the way out.
 */
export function showAgreement({ text, changed = false, desktop = false }) {
  return new Promise((resolve) => {
    const texts = agreementTexts(text);
    const dlg = document.createElement("dialog");
    dlg.className = "modal agreement-modal";
    const h = document.createElement("h3");
    const intro = document.createElement("p");
    intro.className = "dim";
    intro.textContent = t(changed ? "agreement.changed" : "agreement.first");
    const box = document.createElement("div");
    box.className = "agreement-text";
    box.tabIndex = 0;
    const show = (part) => {
      h.textContent = part.title;
      h.lang = box.lang = part.lang;
      box.innerHTML = renderMarkdown(part.body, {
        // Another document opens beside the app; the link to the other
        // language's heading is answered below.
        link(url) {
          const to = docTarget(url);
          return to ? { href: `docs.html#${to.id}${to.slug ? `/${to.slug}` : ""}`, newTab: true } : null;
        },
      });
      box.scrollTop = 0;
    };
    show(texts.find((p) => p.lang === currentLang()) ?? texts[0]);
    box.addEventListener("click", (e) => {
      if (!e.target.closest?.("a[href^='#']")) return;
      e.preventDefault();
      show(texts.find((p) => p.lang !== box.lang) ?? texts[0]);
      box.focus();
    });
    const { row, cancel, proceed } = actionRow({
      cancel: t(desktop ? "agreement.quit" : "agreement.leave"),
      proceed: t("agreement.agree"),
    });
    dlg.append(h, intro, box, row);
    document.body.appendChild(dlg);

    let answered = false;
    const finish = (yes) => { answered = true; dlg.close(); dlg.remove(); resolve(yes); };
    proceed.addEventListener("click", () => finish(true));
    cancel.addEventListener("click", () => finish(false));
    dlg.addEventListener("cancel", (e) => e.preventDefault());
    // Chromium closes a dialog on a second Esc whatever `cancel` said.
    dlg.addEventListener("close", () => { if (!answered) { dlg.showModal(); box.focus(); } });
    dlg.addEventListener("keydown", (e) => e.stopPropagation()); // no piano/transport keys underneath
    dlg.showModal();
    box.focus();
  });
}
