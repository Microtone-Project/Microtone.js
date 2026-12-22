// The `xVer` Project-Data section (TAUD_FILE_FORMAT.md §9.24): the application
// that last saved the file, and its version — "Microtone 5.4.3". Nothing is
// decided by it. It is there so that a reader that FAILS on a file can say the
// file comes from a newer version of itself, instead of only what broke.

import { TAUD_MAGIC } from "./taud-const.js";
import { projectDataSections } from "./taud-parse.js";

export const XVER_FOURCC = "xVer";

/** {app, version} as the section's payload. */
export function encodeFileVersion({ app, version }) {
  return new TextEncoder().encode(`${app} ${version}`);
}

/** The payload as {app, version}; null for anything that is not the two. */
export function decodeFileVersion(payload) {
  if (!payload) return null;
  const nul = payload.indexOf(0);
  const text = new TextDecoder().decode(nul < 0 ? payload : payload.subarray(0, nul));
  const m = /^(.*\S) +(\d\S*)$/.exec(text.trim());
  return m ? { app: m[1], version: m[2] } : null;
}

/** <0, 0 or >0 as version `a` is before, the same as or after `b`. */
export function compareVersions(a, b) {
  const x = String(a).split("."), y = String(b).split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * What saved a .taud / .tsii / .tpif, as {app, version}, or null when the file
 * does not say (or is no such file). Only the header and the section list are
 * read, neither of them compressed, and it never throws: it is asked about
 * files that have just failed to load.
 */
export function readFileVersion(file) {
  try {
    if (!TAUD_MAGIC.every((m, i) => file[i] === m)) return null;
    return decodeFileVersion(projectDataSections(file).find((s) => s.fourcc === XVER_FOURCC)?.payload);
  } catch {
    return null;
  }
}

/**
 * `sections` as `own` ({app, version}) saves them: its stamp first, where
 * damage further on cannot hide it, in place of the one they had. A NEWER
 * version of the same application stays named: a section it wrote and this one
 * does not know is carried through a save as it is, so the file still holds
 * what only that version understands.
 */
export function stampFileVersion(sections, own) {
  const had = decodeFileVersion(sections.find((s) => s.fourcc === XVER_FOURCC)?.payload);
  const newer = had !== null && had.app === own.app && compareVersions(had.version, own.version) > 0;
  return [
    { fourcc: XVER_FOURCC, payload: encodeFileVersion(newer ? had : own) },
    ...sections.filter((s) => s.fourcc !== XVER_FOURCC),
  ];
}
