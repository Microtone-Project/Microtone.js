// Named commas (item 513): the small intervals a tuning may temper out, with
// the names of the Huygens-Fokker Foundation's list of intervals
// (huygens-fokker.org/docs/intervals.html), the one Scala ships. The names are
// proper names, and stay as they are in every language; where that list gives
// several, the best known one or two.
//
// By prime limit, and within one from the largest interval to the smallest.
//
// Pure.

import { centsOf, exponentsOf, frac } from "./number.js";
import { monzoValue } from "./monzo.js";

const TABLE = [
  // 3-limit
  ["2187/2048", "apotome"],
  ["256/243", "limma"],
  ["531441/524288", "Pythagorean comma"],
  ["-84 53", "Mercator's comma"],
  // 5-limit
  ["27/25", "large limma"],
  ["16/15", "minor diatonic semitone"],
  ["135/128", "major chroma, major limma"],
  ["25/24", "classic chromatic semitone, minor chroma"],
  ["648/625", "major diesis"],
  ["250/243", "maximal diesis, porcupine comma"],
  ["128/125", "minor diesis"],
  ["1990656/1953125", "valentine comma"],
  ["3125/3072", "small diesis, magic comma"],
  ["20000/19683", "minimal diesis"],
  ["81/80", "syntonic comma"],
  ["2048/2025", "diaschisma"],
  ["129140163/128000000", "gravity comma"],
  ["78732/78125", "medium semicomma, sensi comma"],
  ["393216/390625", "Würschmidt's comma"],
  ["2109375/2097152", "semicomma, Fokker's comma"],
  ["15625/15552", "kleisma"],
  ["1600000/1594323", "amity comma"],
  ["6115295232/6103515625", "Vishnu comma"],
  ["32805/32768", "schisma"],
  ["38 -2 -15", "semithirds comma"],
  ["1 -27 18", "ennealimmal comma"],
  // 7-limit
  ["28/27", "Archytas' 1/3-tone"],
  ["36/35", "septimal diesis"],
  ["525/512", "Avicenna enharmonic diesis"],
  ["49/48", "slendro diesis"],
  ["50/49", "tritonic diesis, Erlich's decatonic comma"],
  ["64/63", "septimal comma, Archytas' comma"],
  ["875/864", "keema"],
  ["3125/3087", "gariboh comma"],
  ["245/243", "sensamagic comma"],
  ["126/125", "septimal semicomma, starling comma"],
  ["1728/1715", "orwell comma"],
  ["1029/1024", "gamelan residue"],
  ["225/224", "septimal kleisma, marvel comma"],
  ["16875/16807", "mirkwai comma"],
  ["10976/10935", "hemimage"],
  ["3136/3125", "middle second comma"],
  ["5120/5103", "Garibaldi comma"],
  ["6144/6125", "porwell comma"],
  ["65625/65536", "horwell comma"],
  ["2401/2400", "breedsma"],
  ["4375/4374", "ragisma"],
  ["250047/250000", "landscape comma"],
  // 11-limit
  ["33/32", "undecimal comma"],
  ["45/44", "1/5-tone"],
  ["55/54", "telepathma"],
  ["56/55", "undecimal diesis, konbini comma"],
  ["99/98", "small undecimal comma"],
  ["100/99", "Ptolemy's comma"],
  ["121/120", "biyatisma"],
  ["176/175", "valinorsma"],
  ["896/891", "undecimal semicomma, pentacircle"],
  ["243/242", "neutral third comma, rastma"],
  ["385/384", "undecimal kleisma"],
  ["441/440", "Werckmeister's undecimal septenarian schisma"],
  ["540/539", "Swets' comma"],
  ["4000/3993", "undecimal schisma"],
  ["3025/3024", "lehmerisma"],
  ["9801/9800", "kalisma, Gauss' comma"],
  // 13-limit
  ["27/26", "tridecimal comma"],
  ["40/39", "tridecimal minor diesis"],
  ["65/64", "13th-partial chroma"],
  ["66/65", "winmeanma"],
  ["78/77", "tridecimal minor third comma"],
  ["91/90", "medium tridecimal comma, superleap"],
  ["105/104", "small tridecimal comma"],
  ["144/143", "grossma"],
  ["169/168", "Schulter's comma"],
  ["196/195", "mynucuma"],
  ["325/324", "marveltwin"],
  ["351/350", "ratwolf comma"],
  ["352/351", "minthma"],
  ["364/363", "gentle comma"],
  ["676/675", "island comma"],
  ["729/728", "squbema"],
  ["1001/1000", "fairytale comma"],
  ["1716/1715", "lummic comma"],
  ["2080/2079", "ibnsinma"],
  ["4096/4095", "tridecimal schisma"],
  ["4225/4224", "leprechaun comma"],
  ["6656/6655", "jacobin comma"],
  ["10648/10647", "harmonisma"],
  ["123201/123200", "chalmersia"],
  // 17-limit
  ["51/50", "17th-partial chroma"],
  ["85/84", "monk comma"],
  ["120/119", "lynchisma"],
  ["154/153", "augustma"],
  ["2187/2176", "septendecimal schisma"],
  ["256/255", "septendecimal kleisma"],
  ["273/272", "tannisma"],
  ["289/288", "septendecimal minor second comma"],
  ["715/714", "septendecimal bridge comma"],
  ["936/935", "ainos comma"],
  ["1225/1224", "noema"],
  // 19-limit
  ["57/56", "Hendrix comma"],
  ["96/95", "19th-partial chroma"],
  ["153/152", "Ganassi's comma"],
  ["209/208", "yama comma"],
  ["210/209", "spleen comma"],
  ["361/360", "Dudon comma"],
  ["513/512", "undevicesimal comma, Boethius' comma"],
  ["1216/1215", "Eratosthenes' comma"],
  ["1445/1444", "quasi-meantone comma"],
  ["1729/1728", "Ramanujanisma"],
  // 23-limit
  ["92/91", "undinisma"],
  ["736/729", "vicesimotertial comma"],
];

/** [{text, name, value, cents, limit}] — `text` as it is typed: a fraction, or
 *  a monzo where the fraction is too long to read. */
export const COMMAS = Object.freeze(TABLE.map(([text, name]) => {
  const m = /^(\d+)\/(\d+)$/.exec(text);
  const value = m ? frac(BigInt(m[1]), BigInt(m[2])) : monzoValue(text.split(" ").map((x) => [BigInt(x), 1n]));
  return Object.freeze({
    text: m ? text : `[${text}>`, name, value, cents: centsOf(value), limit: Number(exponentsOf(value).at(-1)[0]),
  });
}));

const byRatio = new Map(COMMAS.map((c) => [`${c.value.n}/${c.value.d}`, c]));

/** The comma `v` is, up or down, or null. */
export function commaOf(v) {
  if (v.k !== "q" || v.n <= 0n) return null;
  return byRatio.get(`${v.n}/${v.d}`) ?? byRatio.get(`${v.d}/${v.n}`) ?? null;
}
