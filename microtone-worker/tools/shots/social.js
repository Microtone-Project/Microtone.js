// The pictures a link to Microtone is shown with, in the shapes the sites ask
// for: GitHub's social preview (2:1; the repository's Settings → General),
// Ko-fi's page cover (3:1) and itch.io's cover (630×500, at twice that). Run by
// make-screenshots.js. They are uploaded by hand and nothing in the tree shows
// them, so they go to /social/, which git ignores.
//
// itch.io's is a page of its own, itch.html, which says why. The other two are
// one moment of the tracker's Timeline, in windows of those shapes rather than
// cut from a larger shot: a crop would lose the top bar or the master strip.
// Neither is as small as its site allows. Under about 1366 px the top bar takes
// a second line, and at 3:1 a window under 600 px tall is mostly bars, with no
// room for the strip's scope. GitHub refuses a file of 1 MB or more; these come
// to under half of that, most of it the grain.

import { fileURLToPath } from "node:url";
import tracker from "./tracker.js";

const OUT = "../../../social/";

/** town.taud mid-song: every lane in view is busy and every column in use, and
 *  the second lane slides through quarter-tones. The wait stops short of the
 *  row wanted, $31, as the tracker's do. */
const scene = {
  url: "index.html?load=test/corpus/town.taud&theme=ember",
  async stage() {
    await __shot.play(6, 0x10);
    await __shot.until(() => __shot.reached(6, 0x2c), 10000, "0006:2C");
  },
};

const shot = (name, width, height, deviceScaleFactor = 1) => ({
  ...scene,
  out: [fileURLToPath(new URL(`${OUT}${name}.png`, import.meta.url))],
  viewport: { width, height, deviceScaleFactor },
});

/** IN THE PAGE: itch.html has painted its cells. */
async function drawn({ timeout }) {
  const end = Date.now() + timeout;
  while (document.documentElement.dataset.ready !== "1") {
    if (Date.now() > end) throw new Error("timed out waiting for the cover to be drawn");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export default {
  ...tracker,
  name: "social",
  shots: [
    shot("github", 1440, 720), // 1
    shot("kofi", 1800, 600),   // 2
    {                          // 3
      ...shot("itch", 630, 500, 2),
      url: "tools/shots/itch.html",
      ready: drawn,
      stage() {},
    },
  ],
};
