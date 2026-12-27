// About popup — opened by clicking the topbar brand. Carries the project
// blurb, source/support links, what the app costs and who pays for it, and the
// special-thanks section (donors and sponsors get listed here as they come in).
// Where it runs and what it costs are worded for each edition: the browser's,
// and the desktop's under a key ending in "Desktop".
//
// The blurb is three separate keys, not one: the text goes through esc(), so a
// single string cannot carry paragraph markup.
//
// The version under the wordmark is package.json's — the one the desktop app
// takes as its own and its updater compares against. It ships beside the
// pages (and in the desktop bundle) for exactly this, so a bump there is all
// a release needs; test/node/version.test.js keeps it shipped.

import { t } from "../i18n.js";
import { actionRow } from "../components/actions.js";
import { linkTouch } from "../touchlink.js";
import { AGREEMENTS } from "../../../core/docs/agreement.js";

// The product page (microtone.cc/about/), by its full address: the desktop
// shell sends an outside link to the system's browser, but would take a page
// of the app's own for its main window (desktop/src/links.rs), and the desktop
// bundle leaves the page out.
export const ABOUT_PAGE = "https://microtone.cc/about/";

const THANKS = [
  // ["Name", "note"], — donors/sponsors, newest first
];

let version = null;

/** package.json's version, read once; null when it cannot be read. */
export function appVersion() {
  version ??= fetch(new URL("../../../package.json", import.meta.url))
    .then((res) => (res.ok ? res.json() : null))
    .then((pkg) => (typeof pkg?.version === "string" ? pkg.version : null))
    .catch(() => null);
  return version;
}

export function showAbout() {
  const desktop = !!globalThis.__MICROTONE_NATIVE__;
  const dlg = document.createElement("dialog");
  dlg.className = "modal about-modal";
  const thanksList = THANKS.length
    ? `<ul class="about-thanks">${THANKS.map(([n, note]) =>
        `<li><b>${esc(n)}</b>${note ? ` — ${esc(note)}` : ""}</li>`).join("")}</ul>`
    : `<p class="dim">${esc(t("about.thanksEmpty"))}</p>`;
  dlg.innerHTML = `
    <h2 class="brand-container"><span class="brand brand-red">Micro</span><span class="brand brand-white">tone</span><span class="brand brand-tm"></span></h2>
    <p class="dim about-version" hidden></p>
    <p>${esc(t("about.blurb1"))}</p>
    <p>${esc(t(desktop ? "about.blurb2Desktop" : "about.blurb2"))}</p>
    <p>${esc(t("about.blurb3"))}</p>
    <p class="dim">${esc(t("about.license"))}
      <a href="docs.html#${AGREEMENTS[desktop ? "desktop" : "web"].doc}" target="_blank" rel="noopener">${esc(t("about.agreement"))}</a> ·
      <a href="docs.html#privacy" target="_blank" rel="noopener">${esc(t("about.privacy"))}</a></p>
    <p>
      <a href="docs.html" target="_blank" rel="noopener">${esc(t("about.docs"))}</a> ·
      <a href="docs.html#patchnotes" target="_blank" rel="noopener">${esc(t("about.patchNotes"))}</a> ·
      <a href="${ABOUT_PAGE}" target="_blank" rel="noopener">${esc(t("about.why"))}</a> ·
      <a data-touch>Microtone Touch</a> ·
      <a href="https://github.com/curioustorvald/Microtone.js" target="_blank" rel="noopener">GitHub</a> ·
      <a href="https://bsky.app/profile/did:plc:3enk4wk6acr23segkntcdzzc" target="_blank" rel="noopener">Bluesky</a>
    </p>
    <h4>${esc(t(desktop ? "about.supportHeadDesktop" : "about.supportHead"))}</h4>
    <p>${esc(t(desktop ? "about.supportDesktop" : "about.support"))}</p>
    <p>
      <a href="https://ko-fi.com/curioustorvald" target="_blank" rel="noopener">${esc(t("topbar.donate"))}</a> ·
      <a href="https://github.com/sponsors/curioustorvald" target="_blank" rel="noopener">${esc(t("topbar.sponsor"))}</a>
    </p>
    <h4>${esc(t("about.thanks"))}</h4>
    ${thanksList}`;
  const { row, dismiss } = actionRow({ dismiss: true });
  dlg.append(row);
  linkTouch(dlg.querySelector("[data-touch]"));
  document.body.appendChild(dlg);
  dismiss.addEventListener("click", () => { dlg.close(); dlg.remove(); });
  dlg.addEventListener("cancel", () => dlg.remove());
  dlg.addEventListener("keydown", (e) => e.stopPropagation());
  dlg.showModal();
  appVersion().then((v) => {
    if (!v) return;
    const line = dlg.querySelector(".about-version");
    line.textContent = t("about.version", { version: v });
    line.hidden = false;
  });
}

function esc(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
