// The licence agreement a person accepts before using the app (item 445).
//
// There is a text for each app — Microtone Desktop, Microtone in a browser and
// Microtone Touch — and the documentation shows all three (the tracker's
// doclist.js). Touch's is kept here, since both sites need it; the tracker's
// two are in its assets/. Each file holds the English text and then the Korean
// one, each under a `# ` heading of its own; both are the agreement, so they
// are accepted, and change, together. What each of them says about personal
// data is only a pointer: the facts are in assets/PRIVACY_POLICY.md, which can
// be corrected without asking anybody again.
//
// What was accepted is remembered as `eulaAgreed`, the SHA-256 of the file and
// SALT after it, in hexadecimal:
//
//   desktop   ~/Microtone/config.toml, at its top (prefs.js, note())
//   websites  a cookie of that name, each site its own
//
// So any change to a file asks everybody again: do not edit one in passing.
// Line endings do not count — a Windows checkout may give the file others, and
// the same text must not ask twice. The salt keeps nobody out who reads this;
// it only means that a hash of the published file alone will not do.
//
// Nothing here may lock a person out of their own songs: where the text cannot
// be read or hashed (offline; no crypto.subtle, which plain http has only on
// localhost) the app opens, notes nothing, and asks the next time.
//
// Pure — no DOM at load, nothing imported — so the drivers that open the app
// headless (microtone-worker/tools/agreed.js) accept it by the same hash.

/** Each app's document: `doc` its id in the tracker's doclist.js, `file` its
 *  path from the root of the app that asks for it. */
export const AGREEMENTS = Object.freeze({
  desktop: Object.freeze({ doc: "eula-desktop", file: "assets/EULA_DESKTOP.md" }),
  web: Object.freeze({ doc: "eula-web", file: "assets/EULA_WEB.md" }),
  touch: Object.freeze({ doc: "eula-touch", file: "core/docs/EULA_TOUCH.md" }),
});

/** The name it is remembered by, in the settings file and as a cookie. */
export const AGREED_KEY = "eulaAgreed";

const SALT = "Microtone, 65536 steps to the octave; read before agreeing: 7c1f0e5ab94d";

/** A year and a bit: 400 days, the longest a browser keeps a cookie. Every
 *  visit starts it over. */
const COOKIE_SECONDS = 400 * 24 * 60 * 60;

/** The hash that says `text` was accepted. */
export async function agreementHash(text) {
  const bytes = new TextEncoder().encode(text.replace(/\r\n?/g, "\n") + SALT);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The file's texts: [{lang, title, body}], one per `# ` heading, in order —
 *  English, then Korean. `body` is the Markdown under the heading. */
export function agreementTexts(text) {
  const parts = text.replace(/\r\n?/g, "\n").split(/^# +(.*)$/m).slice(1);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    out.push({ lang: /[가-힣]/.test(parts[i]) ? "ko" : "en", title: parts[i].trim(), body: parts[i + 1].trim() });
  }
  return out;
}

/** A website's memory: a cookie of `doc` (a document). */
export function cookieRecord(doc, secure = false) {
  return {
    read() {
      const hit = doc.cookie.split("; ").find((c) => c.startsWith(`${AGREED_KEY}=`));
      return hit ? hit.slice(AGREED_KEY.length + 1) : null;
    },
    write(hash) {
      doc.cookie = `${AGREED_KEY}=${hash}; Path=/; Max-Age=${COOKIE_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
    },
    renew(hash) { this.write(hash); },
  };
}

/** The desktop app's: a note in the settings file (prefs.js). */
export function fileRecord({ note, setNote }) {
  return {
    read: () => note(AGREED_KEY) ?? null,
    write: (hash) => setNote(AGREED_KEY, hash),
  };
}

/**
 * Does this person have to be asked? `read()` resolves to the edition's text;
 * `record` is one of the two above. Returns {ask: false}, or {ask: true,
 * changed, text, accept()}: `changed` when another text was accepted before.
 */
export async function checkAgreement({ read, record }) {
  let text, hash;
  try {
    text = await read();
    hash = await agreementHash(text);
  } catch (err) {
    console.warn("the licence agreement could not be read; asking another time", err);
    return { ask: false };
  }
  const had = record.read();
  if (had === hash) {
    record.renew?.(hash);
    return { ask: false };
  }
  return { ask: true, changed: !!had, text, accept: () => record.write(hash) };
}
