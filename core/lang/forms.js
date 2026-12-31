// Words whose form depends on the word beside them: Korean's particles
// (베이스를, 드럼을), Finnish's endings (talossa, kylässä). The word beside
// them is often a value filled in at run time, a file's name or a number, so
// no translator can know which form is right.
//
// In a language table the forms are written where the word goes, in braces,
// with a slash between them:
//
//     "“{name}”{을/를} 삭제할까요?"          "{name}{ssa/ssä}"
//
// and the right one is kept when the string is shown. That is all a
// translator has to know: the order of the forms does not matter, and what
// they are chosen by is the language's RULE below, which reads the text around
// the set as it will be on the screen. So nothing ties a set to a parameter,
// and a quotation mark, a "()" or an aside in brackets may stand between.
//
// (OpenTTD's tables do this by giving every noun a gender. There the nouns are
// in the tables too; here they are mostly names that people typed, which
// nobody can mark, so the rule goes by how the word is read.)
//
// To add a language, add its rule to RULES:
//   common    the sets its translators need most: the translation workbench offers them
//   samples   words that go each way, for the workbench's preview
//   knows(forms)                 whether it can choose between these
//   pick(forms, before, after)   the form to show. `before` and `after` are the
//             text on each side; UNREAD stands in them for a value with nothing
//             to read. Never null: a rule that cannot tell says so in its
//             language's own way
//   byHand(text)   optional: forms written out where a set belongs, as
//             [{ found, write }], for the workbench to point at
// A language without a rule has its strings left as they are.

/** Stands for a value that is missing, or is only signs. */
export const UNREAD = "\uFFFC";

const SET = /\{([^{}/]*(?:\/[^{}/]*)+)\}/;
const VALUE = /\{([A-Za-z_][\w.]*)\}/g;

/** The rule for a language code ("ko", "fi-FI"), or null. */
export function ruleFor(lang) {
  const primary = String(lang ?? "").toLowerCase().split("-")[0];
  return Object.hasOwn(RULES, primary) ? RULES[primary] : null;
}

/** Every set of forms in a string, each as the list of its forms. */
export const formSets = (text) => text.split(SET).filter((_, i) => i % 2).map((s) => s.split("/"));

/**
 * `template` with each set of forms replaced by the one that fits. The values
 * are only read here: their placeholders stay, for the caller to fill.
 * `plain(value)` is a value as the reader sees it, where that is not String().
 */
export function chooseForms(template, params, lang, plain = String) {
  const rule = ruleFor(lang);
  if (!rule || !SET.test(template)) return template;
  const read = (s) => s.replace(VALUE, (_, name) => {
    if (!params || !Object.hasOwn(params, name)) return UNREAD;
    const v = plain(params[name]);
    return v === "" || /[\p{L}\p{N}]/u.test(v) ? v : v + UNREAD; // "" is a part left out: what is before it counts
  });
  const parts = template.split(SET); // text, set, text, set, … text
  let out = parts[0];
  let before = read(parts[0]);
  for (let i = 1; i < parts.length; i += 2) {
    const after = read(parts[i + 1]);
    const form = rule.pick(parts[i].split("/"), before, after);
    out += form + parts[i + 1];
    before += form + after;
  }
  return out;
}

// ── Korean ──
//
// A particle goes by the sound its word ends in: a consonant (받침) takes 은, 이,
// 을, 과, a vowel 는, 가, 를, 와; and 으로 is 로 after ㄹ as well as after a vowel.
// Hangul says so by itself. A number is read out in Sino-Korean (3 삼, 2 이), a
// fraction as 분모분의 분자, so by the number above the line. Latin letters are
// read as an abbreviation's letters (TET 티이티) or as a loanword, by the rule
// for those (외래어 표기법: a voiceless stop is a 받침 after a short vowel, 킥, 맵,
// and has a vowel after it anywhere else, 비트, 루프). An aside in brackets is
// not read: 국립국어원 has the particle go by the word before it.

const VOWEL = "", RIEUL = "ㄹ", CONSONANT = "ㄱ";

const NUMERALS = [CONSONANT, RIEUL, VOWEL, CONSONANT, VOWEL, VOWEL, CONSONANT, RIEUL, RIEUL, VOWEL]; // 영일이삼사오육칠팔구
// Loanwords that go against the rule, and a unit.
const LOANWORDS = { it: VOWEL, bit: VOWEL, hit: VOWEL, kit: VOWEL, sub: VOWEL, db: RIEUL };

function latinEnding(word) {
  const w = word.toLowerCase();
  if (Object.hasOwn(LOANWORDS, w)) return LOANWORDS[w];
  if (!/[aeiouy]/.test(w) || word.length === 1 || (word.length <= 3 && word === word.toUpperCase())) {
    return /[lr]$/.test(w) ? RIEUL : /[mn]$/.test(w) ? CONSONANT : VOWEL; // 엘 알, 엠 엔
  }
  // A silent e: tone 톤, scale 스케일, but note 노트, range 레인지.
  const silent = /[aeiouy].*[^aeiouy]e$/.test(w);
  const s = silent ? w.slice(0, -1) : w;
  if (/l$/.test(s)) return RIEUL;
  if (/[mn]$/.test(s)) return CONSONANT;
  return !silent && /(?:ng|mb|ck|ook|(?:^|[^aeiou])[aeiouy][bckpt])$/.test(s) ? CONSONANT : VOWEL;
}

const SPOKEN_SIGNS = { "%": VOWEL, "¢": VOWEL, "♯": VOWEL, "#": VOWEL, "°": VOWEL, "♭": CONSONANT };
const SILENT = /(?:(?![%¢♯#°♭)\uFFFC])[\p{P}\p{S}\p{Z}\p{C}])+$/u;

/** What stands before the bracket that the text's last ")" closes; "" where there is none. */
function beforeAside(s) {
  for (let i = s.length - 1, depth = 0; i >= 0; i--) {
    if (s[i] === ")") depth++;
    else if (s[i] === "(" && --depth === 0) return s.slice(0, i);
  }
  return "";
}

/** How the text ends when it is read out: VOWEL, RIEUL, CONSONANT, or null where that cannot be told. */
function koreanEnding(text) {
  let s = text.slice(-200).normalize("NFKD").replace(SILENT, "");
  while (s.endsWith(")")) {
    const said = beforeAside(s);
    s = (/[\p{L}\p{N}]/u.test(said) ? said : s.slice(0, -1)).replace(SILENT, "");
  }
  if (/[aeiouy]\p{M}+$/iu.test(s)) return VOWEL; // café: no silent e
  s = s.replace(/\p{M}/gu, "");
  const last = s.slice(-1);
  if (Object.hasOwn(SPOKEN_SIGNS, last)) return SPOKEN_SIGNS[last];
  // NFKD took the syllables apart: a final consonant, a vowel, or a lone ㄱ (기역).
  if (/[\u1100-\u11FF]/.test(last)) return /[\u1105\u11AF]/.test(last) ? RIEUL : /[\u1160-\u11A7]/.test(last) ? VOWEL : CONSONANT;
  if (/mp3$/i.test(s)) return VOWEL; // 엠피쓰리
  if (/[0-9]/.test(last)) return NUMERALS[/([0-9])[/\u2044][0-9]+$/.exec(s)?.[1] ?? last];
  if (/[a-z]/i.test(last)) return latinEnding(/[a-z]+$/i.exec(s)[0]);
  if (/[\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(last)) return /[んン]/.test(last) ? CONSONANT : VOWEL;
  return null;
}

// The pairs that share no letters; the others are one form and the same with
// 으 or 이 before it (으로/로, 이라는/라는).
const PAIRS = { 은: "는", 이: "가", 을: "를", 과: "와" };

/** A pair as [after a consonant, after a vowel], or null for what is no pair. */
function particle(forms) {
  if (forms.length !== 2) return null;
  for (const [a, b] of [forms, [...forms].reverse()]) {
    if (b && (a === `으${b}` || a === `이${b}`)) return [a, b];
    if (a && PAIRS[a[0]] === b[0] && a.slice(1) === b.slice(1)) return [a, b];
  }
  return null;
}

/** Both forms, for a word that cannot be read: 은(는), (으)로. */
const bothForms = (a, b) => (a.endsWith(b) ? `(${a.slice(0, -b.length)})${b}` : `${a}(${b})`);

// A particle that follows a value directly (quotes and an aside may stand
// between) or after a stray space, and a pair spelled out anywhere. No
// lookbehind: Safari before 16.4 would refuse the whole module.
const BY_HAND = [
  /\{\w+\}(?:\((?![가-힣]\))[^()]*\))?["'”’]*(으로|로|이라는|라는|[은는이가을를과와])(?![가-힣(])/g,
  /\{\w+\}["'”’]*( [은는을를과와])(?![가-힣(])/g,
  /( ?(?:은\(는\)|는\(은\)|이\(가\)|가\(이\)|을\(를\)|를\(을\)|과\(와\)|와\(과\)|\(으\)로|\(이\)라는))/g,
];
const PARTICLES = ["은/는", "이/가", "을/를", "과/와", "으로/로", "이라는/라는"];

const ko = {
  common: PARTICLES,
  samples: ["드럼", "베이스", "보컬"],
  knows: (forms) => particle(forms) !== null,
  pick(forms, before) {
    const [a, b] = particle(forms) ?? forms;
    const end = koreanEnding(before);
    if (end === null) return bothForms(a, b);
    return end === VOWEL || (end === RIEUL && a === `으${b}` && b[0] === "로") ? b : a;
  },
  byHand(text) {
    const out = [];
    for (const re of BY_HAND) {
      for (const [, found] of text.matchAll(re)) {
        const bare = found.trim().replace(/^\((.)\)/, "$1").replace(/\(.\)$/, "");
        out.push({ found, write: `{${PARTICLES.find((p) => p.split("/").includes(bare))}}` });
      }
    }
    return out;
  },
};

// ── Finnish ──
//
// Vowel harmony: a word with a, o or u takes the ending with a, o, u; one with
// ä, ö, y, or with neither, the ending with ä, ö, y. The last of them decides,
// as it does in a compound (työpaja, työpajassa). A number is read out.

const FINNISH_DIGIT_BACK = /[02368]$/; // nolla, kaksi, kolme, kuusi, kahdeksan
const isBack = (s) => /[aouå]/i.test(s);

const fi = {
  common: ["ssa/ssä", "sta/stä", "lla/llä", "lta/ltä", "a/ä", "ko/kö"],
  samples: ["talo", "kylä"],
  knows: (forms) => forms.length === 2 && isBack(forms[0]) !== isBack(forms[1]),
  pick(forms, before) {
    const word = before.normalize("NFC").match(/[\p{L}\p{N}]+/gu)?.pop() ?? "";
    const vowel = word.match(/[aouåäöy]/gi)?.pop() ?? "";
    const back = /[0-9]$/.test(word)
      ? (/[1-9]0$/.test(word) ? false : FINNISH_DIGIT_BACK.test(word)) // 10 kymmenen, 100 sata
      : isBack(vowel);
    return forms.find((f) => isBack(f) === back) ?? forms[0];
  },
};

const RULES = { ko, fi };
