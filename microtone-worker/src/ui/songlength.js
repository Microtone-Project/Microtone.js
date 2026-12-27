// How long a song is, as the dialogs that render or send it say it: Bounce…,
// Export stems… and Send to Music Hub…. The length itself is read off the song's
// cells (src/convert/playorder.js songLength: {halts, seconds, openAt}). A song
// that halts is rendered to its end; of any other the dialog asks how much, and
// starts at the time in which all of it has played once, or at what the file
// holds where that is less.

import { t } from "./i18n.js";

/** Seconds as a clock shows them: 3:07, 1:02:03, 0:07.5 (`tenths`: for the
 *  field, which says how a time that is not whole seconds goes on). */
export function clockText(seconds, tenths = false) {
  const n = tenths ? Math.round(seconds * 10) : Math.round(seconds) * 10;
  const h = Math.floor(n / 36000), m = Math.floor(n / 600) % 60, s = Math.floor(n / 10) % 60;
  const two = (v) => String(v).padStart(2, "0");
  return `${h ? `${h}:${two(m)}` : m}:${two(s)}${n % 10 ? `.${n % 10}` : ""}`;
}

/** …and read back: 1:02:03, 3:07.5, or plain seconds. NaN for anything else. */
export function clockSeconds(text) {
  const m = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d*)?)$/.exec(String(text).trim());
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]) : NaN;
}

/** A length's field (components/spinner.js mapSpinner): a second a press, from
 *  1 to `limit()`, read again each time. */
export function clockMap(limit) {
  const within = (v) => Math.min(Math.max(v, 1), limit());
  return {
    toDisplay: (v) => clockText(v, true),
    fromDisplay: (text) => within(clockSeconds(text)),
    step: (v, dir) => within(dir > 0 ? Math.floor(v) + 1 : Math.ceil(v) - 1),
    inputMode: "text", // a phone's number pad has no colon
  };
}

/** How many seconds a file that holds `limit` is offered to be, `typed` (or
 *  null) being what was asked for. */
export const offeredSeconds = (length, limit, typed = null) =>
  Math.min(typed ?? (length.halts ? length.seconds : Math.max(length.seconds, 1)), limit);

/** …and how many to render: a song that halts ends the render itself, and the
 *  second over is for it to get there. */
export const renderSeconds = (length, limit, typed = null) =>
  (length.halts ? Math.min(length.seconds + 1, limit) : offeredSeconds(length, limit, typed));

/** When the song ends, and whether a WAV of `limit` seconds holds it. */
export function lengthHint(length, limit) {
  const fits = length.seconds <= limit;
  return t(length.halts ? (fits ? "export.ends" : "export.endsPastLimit") : fits ? "export.neverEnds" : "export.neverEndsLimit",
    { time: clockText(length.seconds, !length.halts), limit: clockText(limit) });
}

/** What to say of a song with neither a halt nor a loop, or "". */
export const noHaltWarning = (length) => (length.openAt === null ? ""
  : t("export.noHalt", { cue: "$" + length.openAt.toString(16).toUpperCase() }));
