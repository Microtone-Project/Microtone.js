// core/lang/forms.js: a translation's "{을/를}" or "{ssa/ssä}" keeps the form
// that fits the word beside it, the shipped tables leave no such form to
// chance, and t() shows it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { chooseForms, formSets, ruleFor } from "../../core/lang/forms.js";
import { CORPORA, LANGUAGES } from "../../src/cat/corpora.js";
import { langValues } from "../../src/cat/langfile.js";
import { t, changeLang } from "../../src/ui/i18n.js";

const ROOT = new URL("../../../", import.meta.url);
const fill = (s, params, lang) => Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, v), chooseForms(s, params, lang));
const ko = (name, set = "을/를") => fill(`{name}{${set}}`, { name }, "ko").slice(String(name).length);

/** Every word of `words` takes `form` of `set`. */
const all = (words, form, set) => {
  for (const w of words) assert.equal(ko(w, set), form, w);
};

test("Korean: Hangul goes by its last consonant, 으로 by ㄹ too", () => {
  all(["드럼", "녹턴", "보컬", "ㄱ"], "을");
  all(["베이스", "기타", "ㅏ"], "를");
  all(["드럼", "녹턴"], "으로", "으로/로");
  all(["보컬", "베이스"], "로", "으로/로");
  assert.deepEqual(["은/는", "이/가", "과/와", "이라는/라는", "으로는/로는"].map((s) => [ko("드럼", s), ko("베이스", s)]),
    [["은", "는"], ["이", "가"], ["과", "와"], ["이라는", "라는"], ["으로는", "로는"]]);
});

test("Korean: the order the forms are written in does not matter", () => {
  for (const s of ruleFor("ko").common) {
    const turned = s.split("/").reverse().join("/");
    for (const w of ["드럼", "베이스", "보컬", "漢字"]) assert.equal(ko(w, s), ko(w, turned), `${w} ${s}`);
  }
});

test("Korean: numbers are read out, a fraction by the number above the line", () => {
  all([0, 1, 3, 6, 7, 8, 10, 100, "81/80", "3/2", "½", "$00"], "을");
  all([2, 4, 5, 9, 12, "3.5", "5/4", "$1F", "81/80, 126/125, 5/4"], "를");
  all([1, 2, 7, 8, "81/80"], "로", "으로/로");
  all([3, 6, 10, "3/2"], "으로", "으로/로");
});

test("Korean: Latin letters as an abbreviation or as a loanword", () => {
  all(["Kick", "Hat", "Clap", "Drum", "Organ", "Song", "Bell", "Triangle", "Sine", "Vibraphone", "Trumpet", "Music", "Web", "Book",
    "Huygens_clock", "OPL", "FM", "song.xm", "song.s3m"], "을");
  all(["Snare", "Ride", "Bass", "Lead", "Pad", "Flute", "Beat", "Loop", "Bit", "Reverb", "Guitar", "Orange", "Zeta_valley", "Eighth",
    "café", "untitled", "TET", "EDO", "song.it", "song.mid", "song.taud", "a.mp3"], "를");
  all(["Bell", "Triangle", "OPL"], "로", "으로/로");
});

test("Korean: signs, quotes and asides are passed over, units are read", () => {
  all(["Song!", "Song :)", "Song (copy)", "Song (a (b))", "main()", "81/80 (syntonic comma)", "−3 dB", "B♭", "レモン"], "을");
  all(["7.5 ¢", "50%", "C♯", "12 KB", "(untitled)", "さくら"], "를");
  assert.equal(fill("“{name}”{을/를} “{to}”{으로/로}", { name: "베이스", to: "드럼" }, "ko"), "“베이스”를 “드럼”으로");
  assert.equal(fill("{what}({size}){은/는}", { what: "81/80", size: "21.506 ¢" }, "ko"), "81/80(21.506 ¢)은");
  assert.equal(fill("곡 {idx}{name}{을/를}", { idx: 3, name: "" }, "ko"), "곡 3을", "a part left out");
});

test("Korean: what cannot be read shows both forms", () => {
  assert.equal(ko("漢字"), "을(를)");
  assert.equal(ko("★"), "을(를)");
  assert.equal(ko("漢字", "으로/로"), "(으)로");
  assert.equal(ko("漢字", "이라는/라는"), "(이)라는");
  assert.equal(chooseForms("“{name}”{은/는}", null, "ko"), "“{name}”은(는)", "a value never given");
});

test("Finnish: vowel harmony, the last vowel of the word deciding", () => {
  const fi = (name) => fill("{name}{ssä/ssa}", { name }, "fi").slice(String(name).length);
  for (const w of ["talo", "työpaja", "Studio", 2, 3, 8, 100]) assert.equal(fi(w), "ssa", String(w));
  for (const w of ["kylä", "tie", "Jyväskylä", 1, 4, 10]) assert.equal(fi(w), "ssä", String(w));
});

test("what is not a set, and a language with no rule, are left alone", () => {
  assert.equal(chooseForms("{name} {a/b}", { name: "x" }, "en"), "{name} {a/b}");
  assert.equal(chooseForms("{name} 1/2", { name: "x" }, "ko"), "{name} 1/2");
  // A name that looks like a set is a name.
  assert.equal(fill("{name}{을/를}", { name: "{은/는}" }, "ko").startsWith("{은/는}"), true);
  assert.equal(ruleFor("ko-KR"), ruleFor("ko"));
  assert.equal(ruleFor("constructor"), null);
});

test("the tables: every set is one its language can choose from, and no form that depends on a value is written out", () => {
  let sets = 0;
  for (const c of CORPORA) {
    for (const lang of ["en", ...Object.keys(LANGUAGES)]) {
      const file = new URL(`${c.repo}${lang}.js`, ROOT);
      if (!existsSync(file)) continue;
      const rule = ruleFor(lang);
      for (const [key, value] of Object.entries(langValues(readFileSync(file, "utf8")))) {
        const at = `${c.id} ${lang} ${key}`;
        for (const forms of formSets(value)) {
          sets++;
          assert.ok(rule?.knows(forms), `${at}: {${forms.join("/")}}`);
          // index.html reads these straight from the table, before any t().
          assert.doesNotMatch(key, /^(?:splash|veil)\./, at);
        }
        assert.deepEqual(rule?.byHand?.(value) ?? [], [], at);
      }
    }
  }
  assert.ok(sets > 100, `${sets} sets`);
});

test("t() shows the form that fits", async () => {
  assert.equal(await changeLang("ko"), true);
  try {
    assert.equal(t("files.deleteAsk", { name: "드럼" }), "드럼을 삭제할까요?");
    assert.equal(t("files.deleteAsk", { name: "베이스" }), "베이스를 삭제할까요?");
    assert.equal(t("motif.rename.done", { from: "kick", to: "snare", n: 3 }).startsWith("“kick”을 “snare”로 3곳에서"), true);
    assert.equal(t("modexport.f.speed", { n: 2 }).startsWith("곡이 속도 2로 시작합니다"), true);
  } finally { await changeLang("en"); }
});
