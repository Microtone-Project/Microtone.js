// The licence agreement (core/docs/agreement.js, item 445): what counts as having
// accepted it, where that is remembered, and what the texts must hold — and the
// privacy policy, which they point to and which is set out the same way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  AGREEMENTS, AGREED_KEY, agreementHash, agreementTexts, checkAgreement, cookieRecord, fileRecord,
} from "../../core/docs/agreement.js";
import { DOCS } from "../../src/ui/doclist.js";
import { createPrefs, nativeBackend, parseToml, serialiseToml } from "../../src/ui/prefs.js";
import en from "../../src/ui/lang/en.js";
import ko from "../../src/ui/lang/ko.js";
import touchEn from "../../../microtone-touch-worker/src/lang/en.js";
import touchKo from "../../../microtone-touch-worker/src/lang/ko.js";

const APP = new URL("../../", import.meta.url);
const read = (edition) => readFileSync(new URL(AGREEMENTS[edition].file, APP), "utf8");
const policy = readFileSync(new URL("assets/PRIVACY_POLICY.md", APP), "utf8");

/** A record that remembers in a variable. */
const memory = (value = null) => ({ value, read() { return this.value; }, write(v) { this.value = v; } });

test("asked once; again when the text changes, and told that it did", async () => {
  const record = memory();
  const check = (text) => checkAgreement({ read: async () => text, record });
  const first = await check("one");
  assert.deepEqual([first.ask, first.changed, first.text], [true, false, "one"]);
  assert.equal(record.value, null, "being asked is not accepting");
  first.accept();
  assert.match(record.value, /^[0-9a-f]{64}$/);
  assert.deepEqual(await check("one"), { ask: false });
  const second = await check("one, but different");
  assert.deepEqual([second.ask, second.changed], [true, true]);
  second.accept();
  assert.deepEqual(await check("one, but different"), { ask: false });
});

test("the hash is salted, and does not see line endings", async () => {
  const text = "a\nb\n";
  assert.equal(await agreementHash("a\r\nb\r\n"), await agreementHash(text));
  assert.notEqual(await agreementHash(text), createHash("sha256").update(text).digest("hex"));
});

test("a text that cannot be read locks nobody out, and is not taken as accepted", async (t) => {
  t.mock.method(console, "warn", () => {});
  const record = memory();
  assert.deepEqual(await checkAgreement({ read: async () => { throw new Error("HTTP 503"); }, record }), { ask: false });
  assert.equal(record.value, null);
});

test("website: a cookie for 400 days, started over at every visit", async () => {
  const set = [];
  const doc = { jar: "other=1", get cookie() { return this.jar; }, set cookie(c) { set.push(c); this.jar = `other=1; ${c.split(";")[0]}`; } };
  const record = cookieRecord(doc, true);
  assert.equal(record.read(), null);
  const read = async () => "text";
  (await checkAgreement({ read, record })).accept();
  assert.equal(set.length, 1);
  assert.equal(set[0], `${AGREED_KEY}=${await agreementHash("text")}; Path=/; Max-Age=34560000; SameSite=Lax; Secure`);
  assert.deepEqual(await checkAgreement({ read, record }), { ask: false });
  assert.equal(set.length, 2, "renewed");
  cookieRecord(doc).write("x");
  assert.doesNotMatch(set.at(-1), /Secure/, "a plain http server would lose it");
});

test("desktop: noted at the top of config.toml at once, and kept by every later change", async () => {
  const puts = [];
  let file = "[interface]\ntheme = \"light\"\n\n[elsewhere]\nkept = 1\n";
  const start = () => createPrefs(nativeBackend({ base: "/api/files" }, {
    fetchFn: async (_, { body }) => { puts.push(body); file = body; return { ok: true }; },
    XHR: class { open() {} send() { this.status = 200; this.responseText = file; } },
  }));
  const recordOf = (prefs) => fileRecord({ note: prefs.note.bind(prefs), setNote: prefs.setNote.bind(prefs) });
  const read = async () => "text";

  const prefs = start();
  (await checkAgreement({ read, record: recordOf(prefs) })).accept();
  assert.equal(puts.length, 1, "without waiting for the settings' delay");
  const hash = await agreementHash("text");
  assert.ok(file.indexOf(`${AGREED_KEY} = "${hash}"`) < file.indexOf("["), "above the first table, or TOML puts it in one");
  assert.deepEqual(parseToml(file), { "": { [AGREED_KEY]: hash }, interface: { theme: "light" }, elsewhere: { kept: 1 } });

  const next = start();
  assert.deepEqual(await checkAgreement({ read, record: recordOf(next) }), { ask: false });
  next.set("interface.second_effect", true);
  next.flush();
  assert.equal(parseToml(file)[""][AGREED_KEY], hash);
  assert.equal(parseToml(file).elsewhere.kept, 1);
});

test("a key of no table goes above the tables, whatever order it came in", () => {
  const data = { interface: { theme: "dim" }, "": { top: "yes" } };
  assert.deepEqual(parseToml(serialiseToml(data)), data);
});

/** Every number and letter of a text's clauses, in order: "3", "3.1", "3.1(a)".
 *  Fails on a line of the clauses that has none, or one out of turn: a clause
 *  that cannot be cited is the fault this looks for. */
function clauses(text, where) {
  const out = [];
  let section = 0, clause = 0, letter = 0;
  for (const line of text.body.split(/^## .*$/m)[2].split("\n").filter((l) => l.trim())) {
    const m = /^(?:### (\d+)\. |\*\*(\d+)\.(\d+)\.(?:\*\*| [^*]+\*\*) |- \*\*\(([a-z])\)\*\* )\S/.exec(line);
    assert.ok(m, `${where}: no number on “${line.slice(0, 70)}”`);
    if (m[1]) {
      assert.equal(+m[1], ++section, `${where}: ${line}`);
      clause = letter = 0;
      out.push(`${section}`);
    } else if (m[2]) {
      assert.deepEqual([+m[2], +m[3]], [section, ++clause], `${where}: ${line.slice(0, 70)}`);
      letter = 0;
      out.push(`${section}.${clause}`);
    } else {
      assert.ok(clause > 0, `${where}: a list before any clause`);
      assert.equal(m[4], String.fromCharCode(97 + letter++), `${where}: ${line.slice(0, 70)}`);
      out.push(`${section}.${clause}(${m[4]})`);
    }
  }
  return out;
}

test("every line of the agreements and the policy is numbered, alike in English and Korean", () => {
  for (const [name, md] of [...Object.keys(AGREEMENTS).map((e) => [e, read(e)]), ["privacy", policy]]) {
    const texts = agreementTexts(md);
    assert.deepEqual(texts.map((p) => p.lang), ["en", "ko"], name);
    const [en, ko] = texts.map((p) => clauses(p, `${name} ${p.lang}`));
    assert.ok(en.length > 40, `${name}: ${en.length} clauses`);
    assert.deepEqual(ko, en, `${name}: the two texts number the same clauses`);
    // A section, clause or letter the text refers to is one it has.
    const has = new Set(en);
    const cited = [
      ...[...texts[0].body.matchAll(/\bsections? ((?:\d[\d.]*\d|\d)(?:(?:, | and | to )(?:\d[\d.]*\d|\d))*)(?! of the GPL)/gi)]
        .flatMap((m) => m[1].split(/, | and | to /)),
      ...[...texts[1].body.matchAll(/(?<!GPL )제(\d+(?:\.\d+)?)[조항](?!의)/g)].map((m) => m[1]),
    ];
    assert.ok(cited.length > 4, `${name}: ${cited}`);
    for (const n of cited) assert.ok(has.has(n), `${name}: refers to ${n}, which it does not have`);
    const dates = texts.map((p) => /^(?:Version|버전) (\d+\.\d+, \d{4}-\d\d-\d\d) · /.exec(p.body)?.[1]);
    assert.ok(dates[0], `${name}: a version and a date`);
    assert.equal(dates[1], dates[0], `${name}: the same in both`);
  }
});

test("each agreement is a document that points to the privacy policy and names its button", () => {
  for (const [edition, { doc, file }] of Object.entries(AGREEMENTS)) {
    const entry = DOCS.find((d) => d.id === doc);
    assert.equal(new URL(entry.file, new URL("assets/", APP)).href, new URL(file, APP).href, edition);
    const texts = agreementTexts(read(edition));
    for (const p of texts) assert.match(p.body, /\]\((?:PRIVACY_POLICY\.md|https:\/\/microtone\.cc\/privacy)[#)]/, `${edition} ${p.lang}`);
    // The text names the button that accepts it.
    assert.ok(texts[0].body.includes(`**${en["agreement.agree"]}**`), edition);
    assert.ok(texts[1].body.includes(`**${ko["agreement.agree"]}**`), edition);
    // The GPL's rights are never narrowed: the desktop app stands on parts
    // that are the GPL's (Qt HTTP Server, the ASIO SDK), so this is a
    // condition of shipping it, not a courtesy.
    assert.match(texts[0].body, /Nothing in this agreement takes away or narrows a right the GPL gives you/, edition);
  }
});

test("the agreements and the policy name the button that deletes an account, and SceneID's own policy", () => {
  const button = { en: en["files.online.deleteAccount"], ko: ko["files.online.deleteAccount"] };
  assert.deepEqual([touchEn, touchKo].map((l) => l["account.delete"]), [button.en, button.ko], "Touch calls it the same");
  for (const [name, md] of [...Object.keys(AGREEMENTS).map((e) => [e, read(e)]), ["privacy", policy]]) {
    for (const { lang, body } of agreementTexts(md)) {
      assert.ok(body.includes(`**${button[lang]}**`), `${name} ${lang}`);
      assert.ok(body.includes("](https://id.scene.org/privacy-policy/)"), `${name} ${lang}`);
    }
  }
});

test("the policy names every cookie the code sets", () => {
  const server = ["auth.js", "sceneid.js", "desktop.js"].map((f) => readFileSync(new URL(`server/online/${f}`, APP), "utf8")).join("\n");
  const names = [AGREED_KEY, ...[...server.matchAll(/COOKIE = "([^"]+)"/g)].map((m) => m[1])];
  assert.ok(names.length >= 4, names.join());
  for (const text of agreementTexts(policy)) {
    for (const name of names) assert.ok(text.body.includes(`\`${name}\``), `${text.lang}: ${name}`);
  }
});
