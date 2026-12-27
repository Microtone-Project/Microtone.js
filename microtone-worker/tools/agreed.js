// The licence agreement, accepted for a headless run: without this the app
// opens under a dialog nobody is there to answer (core/docs/agreement.js).
//
//   agreeInBrowser(cdp, origin, app)  the website's cookie, before the page
//                                     loads; `app` is "web" (the tracker, the
//                                     default) or "touch"
//   agreeInFolder(folder)             the desktop app's note, in the config.toml
//                                     of the Microtone folder the run gives it
//                                     (MICROTONE_FILES_ROOT; made if missing)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGREED_KEY, AGREEMENTS, agreementHash } from "../core/docs/agreement.js";

const hashOf = (app) => agreementHash(
  readFileSync(new URL(`../${AGREEMENTS[app].file}`, import.meta.url), "utf8"));

export async function agreeInBrowser(cdp, origin, app = "web") {
  await cdp.send("Network.setCookie", { name: AGREED_KEY, value: await hashOf(app), url: origin });
}

export async function agreeInFolder(folder) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "config.toml"), `${AGREED_KEY} = "${await hashOf("desktop")}"\n`);
}
