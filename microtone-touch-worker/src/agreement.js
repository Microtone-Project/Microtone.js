// Touch's licence agreement (core/docs/EULA_TOUCH.md), asked for by the tap
// that starts it — not over a page that has just opened, where it would cover
// the way to the tracker that a phone sent here by microtone.cc is offered.
// What counts as accepted, and the cookie that remembers it, are
// core/docs/agreement.js's, shared with the tracker.
//
// The dialog is a sheet of its own, not the page's (app.js showSheet): its
// text scrolls while its buttons stay. Cancel and Esc lead back to the veil,
// and Touch stays unstarted: a phone's app has no Quit.

import { t, tHtml, currentLang } from "./i18n.js";
import { renderMarkdown } from "../core/docs/markdown.js";
import { AGREEMENTS, agreementTexts, checkAgreement, cookieRecord } from "../core/docs/agreement.js";

/** {ask: false}, or {ask: true, changed, text, accept()} (checkAgreement). */
export const checkTouchAgreement = () => checkAgreement({
  read: async () => {
    const res = await fetch(new URL(`../${AGREEMENTS.touch.file}`, import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },
  record: cookieRecord(document, location.protocol === "https:"),
});

/** Show it. `then()` runs inside the tap on "I agree", which is what lets a
 *  browser start the sound there. */
export function askAgreement({ text, changed, accept }, then) {
  const texts = agreementTexts(text);
  const dlg = document.createElement("dialog");
  dlg.className = "sheet agreement";
  dlg.innerHTML = `
    <h2></h2>
    <p>${tHtml(changed ? "agreement.changed" : "agreement.first")}</p>
    <div class="agreement-text" tabindex="0"></div>
    <div class="row actions">
      <button type="button" class="tbtn cancel">${tHtml("sheet.cancel")}</button>
      <button type="button" class="tbtn primary">${tHtml("agreement.agree")}</button>
    </div>`;
  const head = dlg.querySelector("h2"), box = dlg.querySelector(".agreement-text");
  const show = (part) => {
    head.textContent = part.title;
    head.lang = box.lang = part.lang;
    box.innerHTML = renderMarkdown(part.body);
    box.scrollTop = 0;
  };
  show(texts.find((p) => p.lang === currentLang()) ?? texts[0]);
  // The one link inside the text's own page leads to the other language.
  box.addEventListener("click", (e) => {
    if (!e.target.closest?.("a[href^='#']")) return;
    e.preventDefault();
    show(texts.find((p) => p.lang !== box.lang) ?? texts[0]);
  });
  dlg.querySelector(".cancel").addEventListener("click", () => dlg.close());
  dlg.querySelector(".primary").addEventListener("click", () => { accept(); dlg.close(); then(); });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  box.focus(); // the text, so that a stray Enter accepts nothing
}
