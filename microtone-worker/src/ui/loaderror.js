// What a Taud file that would not load is reported as. A file says which
// version of Microtone saved it (TAUD_FILE_FORMAT.md §9.24), so an error on one
// from a newer version can name the likely cause and the way out.

import { readFileVersion, compareVersions } from "../../core/format/version-section.js";
import { appVersion } from "./popups/about.js";
import { t } from "./i18n.js";

/** The name this app saves its files under (document.js setSavedBy). */
export const FILE_APP = "Microtone";

/** That a newer Microtone than this saved `bytes` (a whole .taud, .tsii or
 *  .tpif), in words; null when none did, or the file does not say. */
export async function newerVersionNote(bytes) {
  const by = readFileVersion(bytes);
  const own = by?.app === FILE_APP ? await appVersion() : null;
  if (!own || compareVersions(by.version, own) <= 0) return null;
  return t("status.newerVersion", { made: by.version, own });
}

/** The words for `err`, met while reading `bytes`: its own, and the note above
 *  where there is one. For the {err} of any message with room for it. */
export async function loadErrorText(err, bytes) {
  const reason = err?.message ?? String(err);
  const note = await newerVersionNote(bytes);
  return note === null ? reason : `${reason}. ${note}`;
}
