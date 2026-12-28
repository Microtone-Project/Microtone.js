// Pitch-table presets — data port of taut.js pitchTablePresets (taut.js:219-281).
// `table` entries are 4096-TET offsets within one `interval` (0x1000 = octave;
// Bohlen-Pierce uses a tritave). The preset index doubles as the sMet
// `notation` field, so a song's active tuning comes from its metadata.
//
// `interval: 0` is the spec's second mode (terranmon.txt §nota): "If you are
// not using an interval system (which means you are responsible for defining
// every note expressible), this must be 0". Such a preset is ABSOLUTE — the
// table is a finite ascending list of every note the notation can express,
// offset from `base` (default ANCHOR_NOTE), with no repeating lattice. It
// exists for grids that are not octave-periodic at all; ProTracker pitch is
// the built-in example.
//
// `sym` carries one 3-char token per degree, transcribed from taut's custom-
// font sym strings into a compact DSL rendered by src/ui/cellpaint.js in the
// Motif Grid font:
//   [0] tick:   ' ' none · '.' Kite big-dot · 'u'/'d' up/down tick ·
//               'U'/'D' double up/down tick
//   [1] letter: A-J note letter (H/J are Bohlen-Pierce)
//   [2] accidental: '-' natural · '#' sharp · 'b' flat · 't' demisharp ·
//               'p' demiflat · 'x' double sharp · 'B' double flat ·
//               '3' triple sharp · 'T' triple flat · '4' quadruple sharp
// Shi'er lü uses single CJK tokens (the font carries those twelve too).
//
// A notation made in the Notation Maker becomes a built-in here through its
// saved .taudnot: `node tools/taudnot2preset.js FILE --write` (from
// microtone-worker/) prints or inserts its entry in this table's style. One
// stated at 65536-TET keeps its fraction as `exactInterval` (and `exact` when
// its degrees are not that period's equal division), read by finePreset().
//
// A notation that is not an equal division of the octave takes an index by
// hand: a Carlos scale's is a 2 followed by its step in tenths of a cent
// (20780 alpha, 20638 beta, 20351 gamma).

import { MIDDLE_C, AMIGA_BASE_PERIOD } from "../engine/constants.js";

export const ANCHOR_NOTE = 0x5000; // C4 — fixed reference for all periods

const SYM_12 = [" C-", " C#", " D-", " D#", " E-", " F-", " F#", " G-", " G#", " A-", " A#", " B-"];
const SYM_24 = [" C-", " Ct", " C#", " Dp", " D-", " Dt", " D#", " Ep", " E-", " Et", " F-", " Ft",
                " F#", " Gp", " G-", " Gt", " G#", " Ap", " A-", " At", " A#", " Bp", " B-", " Bt"];
// 96-TET (Kite): per 24-TET degree emit [big-dot, up, double-up, down-of-next].
const SYM_96 = (() => {
  const out = [];
  for (let i = 0; i < 24; i++) {
    const cur = SYM_24[i].slice(1);
    const nxt = SYM_24[(i + 1) % 24].slice(1);
    out.push("." + cur, "u" + cur, "U" + cur, "d" + nxt);
  }
  return out;
})();

// ── ProTracker pitch (notation index 1) ──
// The Amiga's grid is hardware-first: Paula divides a reference clock by an
// integer period counter, so ProTracker ships a fixed TABLE of periods rather
// than a tuning formula — period = round(3579545 / (32 × freq)), which
// reproduces PT's middle octave exactly. Integer rounding then makes that
// table only APPROXIMATELY octave-periodic: E-3 is 170, not 339/2 = 169.5, so
// it sounds 5.3 cents flat against its own octave (likewise D-3, G-3, G#3 and
// B-1). No single period of a repeating lattice can express that — hence
// `interval: 0`, the table below listing every PT note outright.
//
// Octaves 1-3 are ProTracker's own table verbatim. Octaves 0 and 4 are the
// de-facto extension used by FT2/OpenMPT and PT clones — NOT in ProTracker's
// source (PT itself clamps periods to 113..856), included so .mods written in
// modern trackers stay on-grid.
export const PT_PERIODS = [
  1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907, // oct 0 (ext)
   856,  808,  762,  720,  678,  640,  604,  570,  538,  508, 480, 453, // oct 1
   428,  404,  381,  360,  339,  320,  302,  285,  269,  254, 240, 226, // oct 2
   214,  202,  190,  180,  170,  160,  151,  143,  135,  127, 120, 113, // oct 3
   107,  101,   95,   90,   85,   80,   75,   71,   67,   63,  60,  56, // oct 4 (ext)
];
// mod2taud anchors PT period 428 (PT's own "C-2") to Taud C4, so a period's
// pitch is 4096·log2(428/period) from C4. The base is the lowest note: period
// 1712 = 4×428, i.e. EXACTLY two octaves below C4, which keeps every offset
// unsigned with table[0] = 0 — the shape the nota spec's Uint16 table wants.
const PT_REFERENCE_PERIOD = 428;
const PT_BASE = ANCHOR_NOTE - 2 * 0x1000; // 0x3000 ≡ period 1712
const ptNoteFor = (period) =>
  Math.round(ANCHOR_NOTE + 4096 * Math.log2(PT_REFERENCE_PERIOD / period));

// ── General MIDI drum names (notation index 10128, item 374) ──
// A drum kit plays a different sound on every key, so its notes read best as
// the sounds' names. This is 12-TET, absolute (one degree per MIDI key, C0 =
// key 12 to G9 = key 127, MIDI key 60 = C4 as the converters write it), and
// SPELLED: a degree with a `spell` entry is shown as those five characters
// across the whole note column, no octave digit; one without (a key General
// MIDI leaves unnamed) is spelled as 12-TET spells it. Keys 35…81 are General
// MIDI's, 27…34 and 82…87 Roland GS's additions, which General MIDI 2 adopted.
const GM_DRUM_FIRST_KEY = 12;
const GM_DRUM_LAST_KEY = 127;
const GM_DRUM_NAMES = {
  27: "HighQ", 28: "Slap", 29: "ScrPs", 30: "ScrPl", 31: "Stcks", 32: "SqClk", 33: "MtClk", 34: "MtBel",
  35: "Kick2", 36: "Kick1", 37: "SdStk", 38: "Snar1", 39: "Clap", 40: "Snar2", 41: "LFTom", 42: "HHCls",
  43: "HFTom", 44: "HHPed", 45: "LoTom", 46: "HHOpn", 47: "LMTom", 48: "HMTom", 49: "Crsh1", 50: "HiTom",
  51: "Ride1", 52: "China", 53: "RBell", 54: "Tamb", 55: "Splsh", 56: "CowBl", 57: "Crsh2", 58: "VSlap",
  59: "Ride2", 60: "HBngo", 61: "LBngo", 62: "MHCng", 63: "OHCng", 64: "LCnga", 65: "HTimb", 66: "LTimb",
  67: "HAgog", 68: "LAgog", 69: "Cabsa", 70: "Mrcas", 71: "SWhis", 72: "LWhis", 73: "SGuir", 74: "LGuir",
  75: "Clavs", 76: "HWBlk", 77: "LWBlk", 78: "MCuic", 79: "OCuic", 80: "MTri", 81: "OTri", 82: "Shakr",
  83: "JBell", 84: "BTree", 85: "Cstnt", 86: "MSurd", 87: "OSurd",
};
/** The notation index of the General MIDI drum names. */
export const GM_DRUM_NOTATION = 10128;
/** General MIDI's (and GS's) name for the drum on MIDI key `key`, or null. */
export function gmDrumName(key) { return GM_DRUM_NAMES[key] ?? null; }
const GM_DRUM_KEYS = GM_DRUM_LAST_KEY - GM_DRUM_FIRST_KEY + 1;
const GM_DRUM_BASE = ANCHOR_NOTE + (GM_DRUM_FIRST_KEY - 60) * 0x1000 / 12; // C0, 0x1000

/** The most characters a spelled degree shows: the wide note column holds five
 *  in Motif Transport (its pitch prefix and four cells). */
export const SPELL_CHARS = 5;

export const pitchTablePresets = {
  0: { index: 0, name: "Raw format", table: [], interval: 0x1000, t: "" },
  1: {
    index: 1, name: "ProTracker Temperament", interval: 0, base: PT_BASE, t: "d",
    table: PT_PERIODS.map((p) => ptNoteFor(p) - PT_BASE),
    sym: PT_PERIODS.map((_, i) => SYM_12[i % 12]),
  },
  // Raw Amiga periods (item 359): every note as the period that sounds it,
  // %HHH — no table, so every grid rule treats it as Raw; `periods` says how
  // the note column shows and takes it (amigaPeriodOf / noteOfAmigaPeriod).
  2: { index: 2, name: "Amiga periods", table: [], interval: 0x1000, t: "", periods: true },
  10: { index: 10, name: "Octave only", table: [0x0], interval: 0x1000, t: "M", sym: [" C-"] },
  20: { index: 20, name: "2-TET", table: [0x0, 0x800], interval: 0x1000, t: "M", sym: [" C-", " F#"] },
  30: { index: 30, name: "3-TET", table: [0x0, 0x555, 0xaab], interval: 0x1000, t: "M", sym: [" C-", " E-", " G#"] },
  40: { index: 40, name: "4-TET", table: [0x0, 0x400, 0x800, 0xc00], interval: 0x1000, t: "M", sym: [" C-", " D#", " F#", " A-"] },
  50: { index: 50, name: "5-TET", table: [0x0, 0x333, 0x666, 0x99a, 0xccd], interval: 0x1000, t: "M", sym: [" C-", " D-", " E-", " G-", " A-"] },
  60: { index: 60, name: "6-TET", table: [0x0, 0x2ab, 0x555, 0x800, 0xaab, 0xd55], interval: 0x1000, t: "M", sym: [" C-", " D-", " E-", " F#", " G#", " A#"] },
  70: { index: 70, name: "7-TET", table: [0x0, 0x249, 0x492, 0x6db, 0x925, 0xb6e, 0xdb7], interval: 0x1000, t: "M", sym: [" C-", " D-", " E-", " F-", " G-", " A-", " B-"] },
  80: { index: 80, name: "8-TET", table: [0x0, 0x200, 0x400, 0x600, 0x800, 0xa00, 0xc00, 0xe00], interval: 0x1000, t: "M", sym: [" C-", " D-", " E-", " F-", " F#", " G#", " A-", " B-"] },
  90: { index: 90, name: "9-TET", table: [0x0, 0x1c7, 0x38e, 0x555, 0x71c, 0x8e4, 0xaab, 0xc72, 0xe39], interval: 0x1000, t: "M", sym: [" C-", " D-", " E-", " E#", " F-", " G-", " A-", " B-", " B#"] },
  100: { index: 100, name: "10-TET", table: [0x0, 0x19a, 0x333, 0x4cd, 0x666, 0x800, 0x99a, 0xb33, 0xccd, 0xe66], interval: 0x1000, t: "M", sym: [" C-", " Db", " D-", " Eb", " E-", " E#", " G-", " G#", " A-", " A#"] },
  110: { index: 110, name: "11-TET", table: [0x0, 0x174, 0x2e9, 0x45d, 0x5d1, 0x746, 0x8ba, 0xa2f, 0xba3, 0xd17, 0xe8c], interval: 0x1000, t: "M", sym: [" C-", " C#", " D-", " Eb", " E-", " F-", " F#", " G-", " G#", " Bb", " B-"] },
  120: { index: 120, name: "12-TET", table: [0x0, 0x155, 0x2ab, 0x400, 0x555, 0x6ab, 0x800, 0x955, 0xaab, 0xc00, 0xd55, 0xeab], interval: 0x1000, t: "d", sym: SYM_12 },
  130: { index: 130, name: "13-TET", table: [0x0, 0x13b, 0x276, 0x3b1, 0x4ec, 0x627, 0x762, 0x89e, 0x9d9, 0xb14, 0xc4f, 0xd8a, 0xec5], interval: 0x1000, t: "m", sym: [" C-", " C#", " D-", " Eb", " E-", " Fb", " F#", " Gb", " G#", " Ab", " A#", " Bb", " B#"] },
  140: { index: 140, name: "14-TET", table: [0x0, 0x125, 0x249, 0x36e, 0x492, 0x5b7, 0x6db, 0x800, 0x925, 0xa49, 0xb6e, 0xc92, 0xdb7, 0xedb], interval: 0x1000, t: "m", sym: [" C-", " C#", " D-", " D#", " E-", " E#", " F-", " F#", " G-", " G#", " A-", " A#", " B-", " B#"] },
  150: { index: 150, name: "15-TET", table: [0x0, 0x111, 0x222, 0x333, 0x444, 0x555, 0x666, 0x777, 0x889, 0x99a, 0xaab, 0xbbc, 0xccd, 0xdde, 0xeef], interval: 0x1000, t: "m", sym: [" C-", " C#", " Db", " D-", " Eb", " E-", " F", " F#", " Gb", " G-", " Ab", " A-", " Bb", " Bp", " B-"] },
  160: { index: 160, name: "16-TET", table: [0x0, 0x100, 0x200, 0x300, 0x400, 0x500, 0x600, 0x700, 0x800, 0x900, 0xa00, 0xb00, 0xc00, 0xd00, 0xe00, 0xf00], interval: 0x1000, t: "m", sym: [" C-", " C#", " Db", " D-", " Eb", " E-", " Fb", " F-", " F#", " G-", " G#", " Ab", " A-", " Bb", " Bp", " B-"] },
  170: { index: 170, name: "17-TET", table: [0x0, 0xf1, 0x1e2, 0x2d3, 0x3c4, 0x4b5, 0x5a6, 0x697, 0x788, 0x878, 0x969, 0xa5a, 0xb4b, 0xc3c, 0xd2d, 0xe1e, 0xf0f], interval: 0x1000, t: "m", sym: [" C-", " Db", " C#", " D-", " Eb", " D#", " E-", " F-", " Gb", " F#", " G-", " Ab", " G#", " A-", " Bb", " A#", " B-"] },
  180: { index: 180, name: "18-TET", table: [0x0, 0xe4, 0x1c7, 0x2ab, 0x38e, 0x472, 0x555, 0x639, 0x71c, 0x800, 0x8e4, 0x9c7, 0xaab, 0xb8e, 0xc72, 0xd55, 0xe39, 0xf1c], interval: 0x1000, t: "m", sym: [" C-", " Ct", " Dp", " D-", " Dt", " Ep", " E-", " Et", " Ft", " F#", " Gp", " Gt", " G#", " Ap", " At", " A#", " Bp", " Bt"] },
  190: { index: 190, name: "19-TET", table: [0x0, 0xd8, 0x1af, 0x287, 0x35e, 0x436, 0x50d, 0x5e5, 0x6bd, 0x794, 0x86c, 0x943, 0xa1b, 0xaf3, 0xbca, 0xca2, 0xd79, 0xe51, 0xf28], interval: 0x1000, t: "m", sym: [" C-", " C#", " Db", " D-", " D#", " Eb", " E-", " E#", " F-", " F#", " Gb", " G-", " G#", " Ab", " A-", " A#", " Bb", " B-", " B#"] },
  220: { index: 220, name: "22-TET", table: [0x0, 0xba, 0x174, 0x22f, 0x2e9, 0x3a3, 0x45d, 0x517, 0x5d1, 0x68c, 0x746, 0x800, 0x8ba, 0x974, 0xa2f, 0xae9, 0xba3, 0xc5d, 0xd17, 0xdd1, 0xe8c, 0xf46], interval: 0x1000, t: "m", sym: [" C-", " Ct", " C#", " Dp", " D-", " Dt", " D#", " Ep", " E-", " F-", " Ft", " F#", " Gp", " G-", " Gt", " G#", " Ap", " A-", " At", " A#", " Bp", " B-"] },
  230: { index: 230, name: "23-TET", table: [0x0, 0xb2, 0x164, 0x216, 0x2c8, 0x37a, 0x42d, 0x4df, 0x591, 0x643, 0x6f5, 0x7a7, 0x859, 0x90b, 0x9bd, 0xa6f, 0xb21, 0xbd3, 0xc86, 0xd38, 0xdea, 0xe9c, 0xf4e], interval: 0x1000, t: "m", sym: [" C-", " Ct", " C#", " Dp", " D-", " Dt", " D#", " Ep", " E-", " Et", " F-", " Ft", " Gp", " G-", " Gt", " G#", " Ap", " A-", " At", " A#", " Bp", " B-", " Bt"] },
  240: { index: 240, name: "24-TET", table: [0x0, 0xab, 0x155, 0x200, 0x2ab, 0x355, 0x400, 0x4ab, 0x555, 0x600, 0x6ab, 0x755, 0x800, 0x8ab, 0x955, 0xa00, 0xaab, 0xb55, 0xc00, 0xcab, 0xd55, 0xe00, 0xeab, 0xf55], interval: 0x1000, t: "m", sym: SYM_24 },
  260: { index: 260, name: "26-TET", table: [0x0, 0x9e, 0x13b, 0x1d9, 0x276, 0x314, 0x3b1, 0x44f, 0x4ec, 0x58a, 0x627, 0x6c5, 0x762, 0x800, 0x89e, 0x93b, 0x9d9, 0xa76, 0xb14, 0xbb1, 0xc4f, 0xcec, 0xd8a, 0xe27, 0xec5, 0xf62], interval: 0x1000, t: "m", sym: [" C-", " C#", " Cx", " Db", " D-", " D#", " EB", " Eb", " E-", " E#", " Fb", " F-", " F#", " Fx", " Gb", " G-", " G#", " Gx", " Ab", " A-", " A#", " BB", " Bb", " B-", " B#", " Cb"] },
  310: { index: 310, name: "31-TET", table: [0x0, 0x84, 0x108, 0x18c, 0x211, 0x295, 0x319, 0x39d, 0x421, 0x4a5, 0x529, 0x5ad, 0x632, 0x6b6, 0x73a, 0x7be, 0x842, 0x8c6, 0x94a, 0x9ce, 0xa53, 0xad7, 0xb5b, 0xbdf, 0xc63, 0xce7, 0xd6b, 0xdef, 0xe74, 0xef8, 0xf7c], interval: 0x1000, t: "m", sym: [" C-", " Ct", " C#", " Db", " Dp", " D-", " Dt", " D#", " Eb", " Ep", " E-", " Et", " Fp", " F-", " Ft", " F#", " Gb", " Gp", " G-", " Gt", " G#", " Ab", " Ap", " A-", " At", " A#", " Bb", " Bp", " B-", " Bt", " Cp"] },
  360: { index: 360, name: "36-TET (Kite)", table: [0x0, 0x72, 0xe4, 0x155, 0x1c7, 0x239, 0x2ab, 0x31c, 0x38e, 0x400, 0x472, 0x4e4, 0x555, 0x5c7, 0x639, 0x6ab, 0x71c, 0x78e, 0x800, 0x872, 0x8e4, 0x955, 0x9c7, 0xa39, 0xaab, 0xb1c, 0xb8e, 0xc00, 0xc72, 0xce4, 0xd55, 0xdc7, 0xe39, 0xeab, 0xf1c, 0xf8e], interval: 0x1000, t: "m", sym: [".C-", "uC-", "dC#", ".C#", "uC#", "dD-", ".D-", "uD-", "dEb", ".Eb", "uEb", "dE-", ".E-", "uE-", "dF-", ".F-", "uF-", "dF#", ".F#", "uF#", "dG-", ".G-", "uG-", "dG#", ".Ab", "uAb", "dA-", ".A-", "uA-", "dBb", ".Bb", "uBb", "dB-", ".B-", "uB-", "dC-"] },
  410: { index: 410, name: "41-TET (Kite)", table: [0x0, 0x64, 0xc8, 0x12c, 0x190, 0x1f4, 0x257, 0x2bb, 0x31f, 0x383, 0x3e7, 0x44b, 0x4af, 0x513, 0x577, 0x5db, 0x63e, 0x6a2, 0x706, 0x76a, 0x7ce, 0x832, 0x896, 0x8fa, 0x95e, 0x9c2, 0xa25, 0xa89, 0xaed, 0xb51, 0xbb5, 0xc19, 0xc7d, 0xce1, 0xd45, 0xda9, 0xe0c, 0xe70, 0xed4, 0xf38, 0xf9c], interval: 0x1000, t: "m", sym: [".C-", "uC-", "DC#", "dC#", ".C#", "uC#", "dD-", ".D-", "uD-", "DD#", "dD#", ".D#", "uD#", "dE-", ".E-", "uE-", "UE-", ".F-", "uF-", "DF#", "dF#", ".F#", "uF#", "dG-", ".G-", "uG-", "DG#", "dG#", ".G#", "uG#", "dA-", ".A-", "uA-", "DA#", "dA#", ".A#", "uA#", "dB-", ".B-", "uB-", "UB-"] },
  430: { index: 430, name: "43-TET (Kite)", table: [0x0, 0x5f, 0xbf, 0x11e, 0x17d, 0x1dc, 0x23c, 0x29b, 0x2fa, 0x359, 0x3b9, 0x418, 0x477, 0x4d6, 0x536, 0x595, 0x5f4, 0x653, 0x6b3, 0x712, 0x771, 0x7d0, 0x830, 0x88f, 0x8ee, 0x94d, 0x9ad, 0xa0c, 0xa6b, 0xaca, 0xb2a, 0xb89, 0xbe8, 0xc47, 0xca7, 0xd06, 0xd65, 0xdc4, 0xe24, 0xe83, 0xee2, 0xf41, 0xfa1], interval: 0x1000, t: "m", sym: [".C-", "uC-", "DC#", "dC#", ".C#", "uC#", "dD-", ".D-", "uD-", "DD#", "dD#", ".D#", "uD#", "dE-", ".E-", "uE-", "dE#", " E#", ".F-", "uF-", "DF#", "dF#", ".F#", "uF#", "dG-", ".G-", "uG-", "DG#", "dG#", ".G#", "uG#", "dA-", ".A-", "uA-", "DA#", "dA#", ".A#", "uA#", "dB-", ".B-", "uB-", "dB#", " B#"] },
  530: { index: 530, name: "53-TET (Kite)", table: [0x0, 0x4d, 0x9b, 0xe8, 0x135, 0x182, 0x1d0, 0x21d, 0x26a, 0x2b8, 0x305, 0x352, 0x39f, 0x3ed, 0x43a, 0x487, 0x4d5, 0x522, 0x56f, 0x5bc, 0x60a, 0x657, 0x6a4, 0x6f2, 0x73f, 0x78c, 0x7d9, 0x827, 0x874, 0x8c1, 0x90e, 0x95c, 0x9a9, 0x9f6, 0xa44, 0xa91, 0xade, 0xb2b, 0xb79, 0xbc6, 0xc13, 0xc61, 0xcae, 0xcfb, 0xd48, 0xd96, 0xde3, 0xe30, 0xe7e, 0xecb, 0xf18, 0xf65, 0xfb3], interval: 0x1000, t: "m", sym: [".C-", "uC-", "UC-", "DC#", "dC#", ".C#", "uC#", "DD-", "dD-", ".D-", "uD-", "UD-", "DD#", "dD#", ".D#", "uD#", "DE-", "dE-", ".E-", "uE-", "UE-", "dF-", ".F-", "uF-", "UF-", "DF#", "dF#", ".F#", "uF#", "DG-", "dG-", ".G-", "uG-", "UG-", "DG#", "dG#", ".G#", "uG#", "DA-", "dA-", ".A-", "uA-", "UA-", "DA#", "dA#", ".A#", "uA#", "DB-", "dB-", ".B-", "uB-", "UB-", "dC-"] },
  531: { index: 531, name: "53-TET (Pythagorean)", table: [0x0, 0x4d, 0x9b, 0xe8, 0x135, 0x182, 0x1d0, 0x21d, 0x26a, 0x2b8, 0x305, 0x352, 0x39f, 0x3ed, 0x43a, 0x487, 0x4d5, 0x522, 0x56f, 0x5bc, 0x60a, 0x657, 0x6a4, 0x6f2, 0x73f, 0x78c, 0x7d9, 0x827, 0x874, 0x8c1, 0x90e, 0x95c, 0x9a9, 0x9f6, 0xa44, 0xa91, 0xade, 0xb2b, 0xb79, 0xbc6, 0xc13, 0xc61, 0xcae, 0xcfb, 0xd48, 0xd96, 0xde3, 0xe30, 0xe7e, 0xecb, 0xf18, 0xf65, 0xfb3], interval: 0x1000, t: "m", sym: [" C-", " B#", " A3", " ET", " Db", " C#", " Bx", " FT", " EB", " D-", " Cx", " B3", " FB", " Eb", " D#", " C3", " GT", " Fb", " E-", " Dx", " C4", " GB", " F-", " E#", " D3", " AT", " Gb", " F#", " Ex", " D4", " AB", " G-", " Fx", " E3", " BT", " Ab", " G#", " F3", " CT", " BB", " A-", " Gx", " F4", " CB", " Bb", " A#", " G3", " DT", " Cb", " B-", " Ax", " G4", " DB"] },
  720: { index: 720, name: "72-TET (Kite)", table: [0x0, 0x39, 0x72, 0xab, 0xe4, 0x11c, 0x155, 0x18e, 0x1c7, 0x200, 0x239, 0x272, 0x2ab, 0x2e4, 0x31c, 0x355, 0x38e, 0x3c7, 0x400, 0x439, 0x472, 0x4ab, 0x4e4, 0x51c, 0x555, 0x58e, 0x5c7, 0x600, 0x639, 0x672, 0x6ab, 0x6e4, 0x71c, 0x755, 0x78e, 0x7c7, 0x800, 0x839, 0x872, 0x8ab, 0x8e4, 0x91c, 0x955, 0x98e, 0x9c7, 0xa00, 0xa39, 0xa72, 0xaab, 0xae4, 0xb1c, 0xb55, 0xb8e, 0xbc7, 0xc00, 0xc39, 0xc72, 0xcab, 0xce4, 0xd1c, 0xd55, 0xd8e, 0xdc7, 0xe00, 0xe39, 0xe72, 0xeab, 0xee4, 0xf1c, 0xf55, 0xf8e, 0xfc7], interval: 0x1000, t: "m", sym: [".C-", "uC-", "dCt", ".Ct", "uCt", "dC#", ".C#", "uC#", "dDp", ".Dp", "uDp", "dD-", ".D-", "uD-", "dDt", ".Dt", "uDt", "dD#", ".D#", "uD#", "dEp", ".Ep", "uEp", "dE-", ".E-", "uE-", "dEt", ".Et", "uEt", "dF-", ".F-", "uF-", "dFt", ".Ft", "uFt", "dF#", ".F#", "uF#", "dGp", ".Gp", "uGp", "dG-", ".G-", "uG-", "dGt", ".Gt", "uGt", "dG#", ".G#", "uG#", "dAp", ".Ap", "uAp", "dA-", ".A-", "uA-", "dAt", ".At", "uAt", "dA#", ".A#", "uA#", "dBp", ".Bp", "uBp", "dB-", ".B-", "uB-", "dBt", ".Bt", "uBt", "dC-"] },
  960: { index: 960, name: "96-TET (Kite)", table: (() => { const t = []; for (let i = 0; i < 96; i++) t.push(Math.round((i * 0x1000) / 96)); return t; })(), interval: 0x1000, t: "m", sym: SYM_96 },
  10121: { index: 10121, name: "Pythagorean dim. 5th", table: [0x0, 0x134, 0x2b8, 0x3ec, 0x570, 0x6a4, 0x7d8, 0x95c, 0xa90, 0xc14, 0xd48, 0xecc], interval: 0x1000, t: "d", sym: SYM_12 },
  10122: { index: 10122, name: "Pythagorean aug. 4th", table: [0x0, 0x134, 0x2b8, 0x3ec, 0x570, 0x6a4, 0x828, 0x95c, 0xa90, 0xc14, 0xd48, 0xecc], interval: 0x1000, t: "d", sym: SYM_12 },
  [GM_DRUM_NOTATION]: {
    index: GM_DRUM_NOTATION, name: "General MIDI drums", interval: 0, base: GM_DRUM_BASE, t: "d",
    table: Array.from({ length: GM_DRUM_KEYS }, (_, i) => Math.round((i * 0x1000) / 12)),
    sym: Array.from({ length: GM_DRUM_KEYS }, (_, i) => SYM_12[(GM_DRUM_FIRST_KEY + i) % 12]),
    spell: Array.from({ length: GM_DRUM_KEYS }, (_, i) => GM_DRUM_NAMES[GM_DRUM_FIRST_KEY + i] ?? null),
  },
  10123: { index: 10123, name: "Shi'er lü", table: [0x0, 0x184, 0x2b8, 0x43c, 0x570, 0x6f4, 0x828, 0x95c, 0xae0, 0xc14, 0xd98, 0xecc], interval: 0x1000, t: "d", sym: ["\u9EC3", "\u5927", "\u592A", "\u593E", "\u59D1", "\u4EF2", "\u8564", "\u6797", "\u5937", "\u5357", "\u7121", "\u61C9"] },
  20351: { index: 20351, name: "Carlos Gamma", table: [0x0, 0x78, 0xf0, 0x167, 0x1df, 0x257, 0x2cf, 0x347, 0x3be, 0x436, 0x4ae, 0x526, 0x59e, 0x616, 0x68d, 0x705, 0x77d, 0x7f5, 0x86d, 0x8e4, 0x95c, 0x9d4, 0xa4c, 0xac4, 0xb3b, 0xbb3, 0xc2b, 0xca3, 0xd1b, 0xd92, 0xe0a, 0xe82, 0xefa, 0xf72, 0xfe9], interval: 0x1061, exactInterval: 0x10614 / 16, t: "m", sym: [".C-", "uC-", "dC#", ".C#", "uC#", "dD-", ".D-", "uD-", "dD#", ".D#", "dE-", ".E-", "uE-", "dF-", ".F-", "uF-", "dF#", ".F#", "uF#", "dG-", ".G-", "uG-", "dG#", ".G#", "uG#", "dA-", ".A-", "dA#", ".A#", "uA#", "dB-", ".B-", "uB-", "DC-", "dC-"] },
  20638: { index: 20638, name: "Carlos Beta", table: [0x0, 0xda, 0x1b4, 0x28d, 0x367, 0x441, 0x51b, 0x5f4, 0x6ce, 0x7a8, 0x882, 0x95b, 0xa35, 0xb0f, 0xbe9, 0xcc3, 0xd9c, 0xe76, 0xf50], interval: 0x102a, exactInterval: 0x1029a / 16, t: "m", sym: [" C-", " Ct", " Dp", " D-", " Dt", " D#", " E-", " Et", " F-", " Ft", " Gp", " G-", " Gt", " Ap", " A-", " At", " A#", " B-", " Bt"] },
  20780: { index: 20780, name: "Carlos Alpha", table: [0x0, 0x10a, 0x215, 0x31f, 0x429, 0x533, 0x63d, 0x748, 0x852, 0x95c, 0xa66, 0xb71, 0xc7b, 0xd85, 0xe8f, 0xf9a], interval: 0x10a4, exactInterval: 0x10a3d / 16, t: "m", sym: [" C-", " C#", " Dp", " Dt", " D#", " E-", " Et", " Ft", " F#", " G-", " G#", " Ap", " At", " A#", " B-", " Bt"] },
  35130: { index: 35130, name: "Bohlen-Pierce", table: [0x0, 0x1f3, 0x3e7, 0x5da, 0x7ce, 0x9c1, 0xbb4, 0xda8, 0xf9b, 0x118e, 0x1382, 0x1575, 0x1769], interval: 0x195c, t: "M", sym: [" C-", " C#", " D-", " E-", " F-", " F#", " G-", " H-", " H#", " J-", " A-", " A#", " B-"] },
};

// ── 65536-TET: the precise twin of every table ──
//
// A format-3 cell carries four more bits of pitch than a note word (file
// format §5.5: 65536-TET), so a notation can be stated at that resolution
// rather than rounded to 4096-TET — 31-TET's degree 1 is 132.129 units, not
// 132. Each preset therefore has two forms:
//
//   preset            `table` in whole 4096-TET units, exactly as it has
//                     always been: what a narrow (format 1/2) cell can hold,
//                     and what Microtone Touch, a TML 1 build and every
//                     other 4096-TET writer go on producing byte for byte
//   finePreset(p)     the SAME preset with `table` (and `interval`) at
//                     65536-TET — sixteenths of a unit — for the format-3
//                     tracker, whose notes may carry the fraction
//
// The precise values come from each tuning's definition — an equal division,
// ProTracker's periods, the Pythagorean ratios — never from the rounded table.
// Rounding a precise value is NOT always the old word (17-, 19-, 23-, 31-, 41-,
// 43- and 53-TET each have a degree within 1/32 of a half unit, where rounding
// twice lands on the other side), which is why the two forms are both kept
// rather than one derived from the other: `legacyToFine` maps a word the 4096
// table holds onto its precise twin by DEGREE, not by nearness.

/** Round a pitch in 4096-TET units to the nearest sixteenth (65536-TET). */
export function quantiseNote(v) {
  return Math.round(v * 16) / 16;
}

// ── Raw Amiga periods (notation index 2, item 359) ──
// A note shown as the Amiga period that sounds it, where the engine's Amiga
// mode and mod2taud put period 428 at C4: period = 428 × 2^((C4 − note)/4096).
// Three hex digits, %001…%FFF; every one of them is a note in range ($DBDD
// down to $1BDE), and a 65536-TET note holds each to within 0.022 of a period
// (a whole 4096-TET word to within 0.35), so a period typed in reads back as
// itself.

/** The largest period the notation writes (three hex digits). */
export const AMIGA_PERIOD_MAX = 0xfff;

/** Whether `preset` shows notes as raw Amiga periods. */
export function isPeriodPreset(preset) {
  return preset?.periods === true;
}

/** The exact (fractional) period of a note in 4096-TET units. */
export function amigaPeriodExact(note) {
  return AMIGA_BASE_PERIOD * 2 ** ((MIDDLE_C - note) / 4096);
}

/** The whole period nearest `note`, or null when it falls outside
 *  1…AMIGA_PERIOD_MAX (or the note is a sentinel). */
export function amigaPeriodOf(note) {
  if (!(note >= 0x20)) return null;
  const p = Math.round(amigaPeriodExact(note));
  return p >= 1 && p <= AMIGA_PERIOD_MAX ? p : null;
}

/** The 65536-TET note (4096-TET units carrying sixteenths) that sounds
 *  period `p`. */
export function noteOfAmigaPeriod(p) {
  return quantiseNote(MIDDLE_C + 4096 * Math.log2(AMIGA_BASE_PERIOD / p));
}

/** Whether `note` sits on a whole period: what a period typed in writes, or
 *  that pitch rounded to a whole note word (a .mod's notes, an 8-byte cell). */
export function onAmigaPeriod(note) {
  const p = amigaPeriodOf(note);
  return p !== null && Math.abs(noteOfAmigaPeriod(p) - note) <= 0.5 + 1 / 32;
}

const LOG2_3 = Math.log2(3);
const ratioUnits = (r) => 4096 * Math.log2(r);
// Pythagorean twelve, C up: Db/Gb or C#/F# per the preset (dim. 5th = 1024/729,
// aug. 4th = 729/512), every other degree shared.
const PYTH_DIM5 = [1, 256 / 243, 9 / 8, 32 / 27, 81 / 64, 4 / 3, 1024 / 729, 3 / 2, 128 / 81, 27 / 16, 16 / 9, 243 / 128];
const PYTH_AUG4 = PYTH_DIM5.map((r, i) => (i === 6 ? 729 / 512 : r));
// Shi'er lü by sanfen sunyi: eleven fifths up from huangzhong, folded into the octave.
const LU_RATIOS = [1, 2187 / 2048, 9 / 8, 19683 / 16384, 81 / 64, 177147 / 131072,
  729 / 512, 3 / 2, 6561 / 4096, 27 / 16, 59049 / 32768, 243 / 128];

/** The exact (unrounded) offsets a built-in preset is defined by, or null when
 *  its table is the definition (Raw, a custom notation). */
function exactOffsets(preset) {
  const n = preset.table.length;
  if (n === 0) return null;
  switch (preset.index) {
    case 1: return PT_PERIODS.map((p) => ANCHOR_NOTE + ratioUnits(PT_REFERENCE_PERIOD / p) - PT_BASE);
    case 10121: return PYTH_DIM5.map(ratioUnits);
    case 10122: return PYTH_AUG4.map(ratioUnits);
    case 10123: return LU_RATIOS.map(ratioUnits);
    case GM_DRUM_NOTATION: return preset.table.map((_, i) => (i * 0x1000) / 12);
    default: break;
  }
  // Every other built-in is an equal division of its interval: the octave,
  // Bohlen-Pierce's tritave (stored as 0x195C, exactly 4096·log2 3 rounded),
  // or a period stated at 65536-TET (`exactInterval`: the Carlos scales'
  // stretched octaves, which no whole unit holds).
  const period = preset.exactInterval ?? (preset.interval === 0x195c ? 4096 * LOG2_3 : preset.interval);
  return Array.from({ length: n }, (_, i) => (i * period) / n);
}

const fineCache = new WeakMap();

/**
 * The 65536-TET view of a preset: a new object sharing every field but
 * `table` (each degree to the nearest sixteenth of a unit) and `interval`, with
 * `fine: true` and `legacy` pointing back. Idempotent — the view of a view is
 * itself — and cached per preset. A custom notation whose definition is
 * already 65536-TET (nota 'b', `exact` set by defToPreset) and one stated in
 * 4096-TET alike come back with a table the format-3 tracker can write.
 */
export function finePreset(preset) {
  if (!preset || preset.fine) return preset;
  let v = fineCache.get(preset);
  if (v) return v;
  const exact = preset.exact ?? (preset.custom ? null : exactOffsets(preset));
  const table = exact ? exact.map(quantiseNote) : preset.table.slice();
  // Most built-ins' period is a whole unit at both resolutions (the octave; the
  // tritave, 4096·log2 3 = 6491.99, quantises to 0x195C either way); one
  // stated at 65536-TET carries `exactInterval`, as a custom notation may.
  const interval = preset.exactInterval !== undefined ? quantiseNote(preset.exactInterval) : preset.interval;
  v = { ...preset, table, interval, fine: true, legacy: preset };
  fineCache.set(preset, v);
  return v;
}

/** The 4096-TET form of a preset (itself when it already is one). */
export function legacyPreset(preset) {
  return preset?.fine ? preset.legacy : preset;
}

/**
 * Where a note word of a format-1/2 song lands when its song is widened
 * (§5.5 upgrade): a word that sits EXACTLY on a degree of the notation's
 * 4096-TET table moves to that degree's 65536-TET pitch; anything else — a
 * deliberate detune, a pitch from a slide, a sentinel — keeps its word. Exact
 * equality, by degree, because the precise value does not always round back
 * to the old word (see above).
 */
export function legacyToFine(note, preset) {
  const legacy = legacyPreset(preset);
  if (!legacy || legacy.table.length === 0 || note < 0x20 || note !== Math.floor(note)) return note;
  const fine = finePreset(legacy);
  if (isAbsolute(legacy)) {
    const i = legacy.table.indexOf(note - presetBase(legacy));
    return i < 0 ? note : Math.min(presetBase(legacy) + fine.table[i], 0xffff + 15 / 16);
  }
  const rel = note - ANCHOR_NOTE;
  const k = Math.floor(rel / legacy.interval);
  const i = legacy.table.indexOf(rel - k * legacy.interval);
  if (i < 0) return note;
  const out = ANCHOR_NOTE + k * fine.interval + fine.table[i];
  return out < 0x20 || out > 0xffff + 15 / 16 ? note : out;
}

/** True for an `interval: 0` preset: `table` is the complete, absolute note
 *  list rather than one period of a lattice (terranmon.txt §nota). */
export function isAbsolute(preset) {
  return preset?.interval === 0 && preset.table.length > 0;
}

/** Snap a note word to the nearest degree an absolute (`interval: 0`) preset
 *  can express. The table IS the full expressible range, so this clamps to the
 *  ends rather than wrapping — the same semantics as stepNoteInTable. */
export function snapToAbsoluteDegree(note, preset) {
  const i = nearestAbsIndex(note, preset);
  return Math.min(Math.max(presetBase(preset) + preset.table[i], 0x20), 0xffff);
}

/** Note that an absolute preset's degree `i` names. Interval presets are
 *  implicitly based at ANCHOR_NOTE; an absolute one may sit lower (ProTracker
 *  starts two octaves below C4) so it can keep its offsets unsigned. */
function presetBase(preset) {
  return preset?.base ?? ANCHOR_NOTE;
}

/** Index of the degree nearest `note` in an absolute preset. */
function nearestAbsIndex(note, preset) {
  const base = presetBase(preset), table = preset.table;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < table.length; i++) {
    const d = Math.abs(base + table[i] - note);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Octave digit for an absolute preset. There is no period index to count, so
 *  the digit follows the 12-TET octave the pitch actually falls in — for
 *  ProTracker that maps each PT octave onto exactly one digit (oct0..4 → 2..6). */
function absOctave(note) {
  return 4 + Math.floor((note - ANCHOR_NOTE) / 0x1000);
}

/** Preset for an sMet notation value; unknown/absent → 12-TET. Values in the
 *  custom range (65520..65535) resolve against `doc`'s "nota" section when a
 *  document is given (item 61 Notation Maker). */
export function presetForNotation(notation, doc = null) {
  let p = null;
  if (doc && notation >= 0xfff0) p = doc.customPreset?.(notation) ?? null;
  p ??= pitchTablePresets[notation] ?? pitchTablePresets[120];
  // A format-3 document writes and reads its notes at 65536-TET.
  return doc?.wideCells ? finePreset(p) : p;
}

/**
 * Degree label for a non-12 preset: base-36 degree + octave (period) digit,
 * or null when the note is off-grid (> ±2 units) — caller falls back to the
 * 12-EDO name with a cents marker.
 */
export function noteDegreeLabel(note, preset) {
  if (!preset || preset.index === 120 || preset.table.length === 0) return null;
  if (isAbsolute(preset)) {
    const octave = absOctave(note);
    if (octave < 0 || octave > 9) return null;
    return nearestAbsIndex(note, preset).toString(36).toUpperCase().padStart(2, "0") + octave;
  }
  const rel = note - ANCHOR_NOTE;
  const k = Math.floor(rel / preset.interval);
  const inPeriod = rel - k * preset.interval;
  let best = -1, bestD = 3;
  for (let i = 0; i < preset.table.length; i++) {
    const d = Math.abs(preset.table[i] - inPeriod);
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  const octave = 4 + k;
  if (octave < 0 || octave > 9) return null;
  return best.toString(36).toUpperCase().padStart(2, "0") + octave;
}

/**
 * Which degree of `preset` a note sits on, wrap-aware and with no tolerance
 * gate: `{index, period}` where index is 0..table.length-1 and period counts
 * whole intervals from C4 (so the note is period·interval + table[index], give
 * or take the rounding that put it off the grid). Unlike noteDegreeLabel this
 * never returns null for an off-grid note — it answers "nearest", which is what
 * a keymap needs to colour a key by its degree and to count coverage.
 * Absolute tables report period 0, since they have no lattice to count.
 */
export function nearestDegreeIndex(note, preset) {
  if (!preset || preset.table.length === 0) return { index: 0, period: 0 };
  if (isAbsolute(preset)) return { index: nearestAbsIndex(note, preset), period: 0 };
  const table = preset.table;
  const rel = note - ANCHOR_NOTE;
  let period = Math.floor(rel / preset.interval);
  const inPeriod = rel - period * preset.interval;
  let index = 0, bestD = Infinity;
  for (let i = 0; i < table.length; i++) {
    const d = Math.abs(table[i] - inPeriod);
    if (d < bestD) { bestD = d; index = i; }
  }
  // The next period's root can be nearer than the top entry of this one.
  if (preset.interval - inPeriod < bestD) { index = 0; period += 1; }
  return { index, period };
}

/** How far off a degree (in 4096-TET units) a note may sit and still read as in
 *  tune. Beyond this it paints yellow, and surveyTuning counts it out of tune —
 *  one constant so the warning can never disagree with what the user sees. */
export const OFF_GRID_TOL = 2;

/**
 * Resolve a playable note against a preset's symbol table. Always snaps to
 * the NEAREST degree (wrap-aware); notes farther than ±OFF_GRID_TOL units off
 * the grid carry offGrid: true — "out of tune", painted yellow by the painter.
 * Returns null only when the preset has no syms (Raw) or the period is out
 * of display range; else
 *   {spelled, offGrid}                  for a spelled degree (`preset.spell`,
 *                                       up to SPELL_CHARS characters, no octave),
 *   {cjk, octave, offGrid}              for Shi'er lü tokens, or
 *   {tick, letter, acc, octave, offGrid} decoded from the 3-char token DSL.
 */
export function resolveNoteSymbol(note, preset) {
  if (!preset || !preset.sym || preset.table.length === 0) return null;
  let best, bestD, octave;
  if (isAbsolute(preset)) {
    best = nearestAbsIndex(note, preset);
    bestD = Math.abs(presetBase(preset) + preset.table[best] - note);
    octave = absOctave(note);
  } else {
    const rel = note - ANCHOR_NOTE;
    let k = Math.floor(rel / preset.interval);
    const inPeriod = rel - k * preset.interval;
    best = 0; bestD = Infinity;
    for (let i = 0; i < preset.table.length; i++) {
      const d = Math.abs(preset.table[i] - inPeriod);
      if (d < bestD) { bestD = d; best = i; }
    }
    // The next period's root may be closer than the top table entry.
    if (preset.interval - inPeriod < bestD) {
      bestD = preset.interval - inPeriod;
      best = 0;
      k += 1;
    }
    octave = 4 + k;
  }
  const offGrid = bestD > OFF_GRID_TOL;
  // A spelled degree (item 374) is its own name, octave and all.
  const spelled = preset.spell?.[best];
  if (spelled) return { spelled, offGrid };
  if (octave < 0 || octave > 9) return null;
  const token = preset.sym[best];
  if (token.length === 1) return { cjk: token, octave, offGrid };
  return { tick: token[0], letter: token[1], acc: token[2], octave, offGrid };
}

/** 12-EDO note word for semitone offset from C at `octave` (C4 = MIDDLE_C),
 *  to the 4096-TET unit — or, `fine`, to the sixteenth (a wide cell's
 *  65536-TET grid, where every whole semitone is 12-TET's own fine degree). */
export function semiToNote(octave, semi, fine = false) {
  const steps = (semi * 4096) / 12;
  const val = MIDDLE_C + (octave - 4) * 4096 + (fine ? quantiseNote(steps) : Math.round(steps));
  return Math.min(Math.max(val, 0x20), 0xffff);
}

/**
 * Notation-aware jam note: map a 12-EDO semitone (-0.5..16 across the two jam
 * rows) to a note word in the active pitch table by snapping the semitone's
 * fractional period position to the NEAREST table degree — the port of taut.js
 * semitoneToNote. So a non-12-TET song's keyboard plays that tuning's degrees
 * (CDEFGAB… mapped into its grid) instead of fixed 12-EDO. The Raw preset
 * (empty table) and 12-TET fall back to the exact 12-EDO note.
 *
 * This is what a `semi`-unit keymap resolves through (keymap.js); a `deg`-unit
 * one goes to noteForDegree below instead, which is the difference between a
 * keyboard that APPROXIMATES a tuning and one that plays its actual degrees.
 */
export function semiToNoteInTable(octave, semi, preset) {
  // 12-TET's tables ARE semiToNote's rounding — the 4096-TET one to the unit,
  // the 65536-TET view to the sixteenth — so a fractional semitone (Double-Deck
  // Piano 24's quarter tones, a MOS layout's 17-TET steps) sounds exactly
  // there instead of snapping back onto 12-TET (item 437).
  if (!preset || preset.table.length === 0 || preset.index === 120) {
    return semiToNote(octave, semi, !!preset?.fine);
  }
  // An absolute (`interval: 0`) table — e.g. ProTracker pitch — has no period
  // lattice, so the period-wrap loop below would spin forever (pos -= 0). Map
  // the jam key to its 12-EDO pitch and snap to the nearest expressible degree.
  if (isAbsolute(preset)) {
    return snapToAbsoluteDegree(semiToNote(octave, semi), preset);
  }
  const interval = preset.interval;
  const table = preset.table;
  let pos = Math.round((semi / 12) * interval);
  let carry = 0;
  while (pos >= interval) { pos -= interval; carry++; } // semitone 12 wraps to next period root
  while (pos < 0) { pos += interval; carry--; }         // q (semitone -0.5) borrows from the period below
  let bestIdx = 0, bestDist = Infinity;
  for (let i = 0; i < table.length; i++) {
    const d = Math.abs(table[i] - pos);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  // The next period's root (one interval up) can be the true nearest degree.
  let off = table[bestIdx], periodAdj = carry;
  if (interval - pos < bestDist) { off = table[0]; periodAdj = carry + 1; }
  const val = MIDDLE_C + (octave - 4) * interval + periodAdj * interval + off;
  return Math.min(Math.max(val, 0x20), 0xffff);
}

/**
 * Note word for degree `d` of `preset` at `octave` — the resolution an
 * isomorphic keymap needs, and the reason one integer per key is enough.
 *
 * `d` is unbounded in both directions: it wraps through periods by floor
 * division, so degree 41 of 41-TET is the period root an octave up and degree
 * -1 is the top degree of the period below. That is what lets a single spec
 * ("one degree per key, six per row") work on 5-TET and 96-TET alike, with no
 * per-tuning special-casing — the tuning's own cardinality does the wrapping.
 *
 * An absolute table (`interval: 0`, e.g. ProTracker pitch) has no lattice to
 * wrap through: it is a finite list of every note the notation can express, so
 * the degree indexes it directly and CLAMPS at both ends, exactly as
 * stepNoteInTable does. `octave` shifts it by whole octaves of pitch first,
 * then the result re-snaps onto the nearest expressible note.
 */
export function noteForDegree(octave, d, preset) {
  if (!preset || preset.table.length === 0) {
    // Raw (no table): a degree is one 4096-TET unit, anchored at the octave.
    return Math.min(Math.max(MIDDLE_C + (octave - 4) * 0x1000 + d, 0x20), 0xffff);
  }
  const table = preset.table;
  if (isAbsolute(preset)) {
    const i = Math.min(Math.max(d, 0), table.length - 1);
    const val = presetBase(preset) + table[i] + (octave - 4) * 0x1000;
    return snapToAbsoluteDegree(Math.min(Math.max(val, 0x20), 0xffff), preset);
  }
  const n = table.length;
  const period = Math.floor(d / n);
  const idx = d - period * n; // floored modulo: always 0..n-1
  const val = MIDDLE_C + (octave - 4) * preset.interval + period * preset.interval + table[idx];
  return Math.min(Math.max(val, 0x20), 0xffff);
}

/**
 * Step a note by `dir` (±1) degrees of the active pitch table: snap to the
 * nearest degree, then move one table entry, wrapping across periods.
 * 12-TET steps a semitone, 24-TET a quarter-tone, etc. The Raw preset
 * (empty table) steps one raw 4096-TET unit.
 */
export function stepNoteInTable(note, preset, dir) {
  // Amiga periods step one period: up in pitch is one period SHORTER.
  if (isPeriodPreset(preset)) {
    const p = amigaPeriodOf(note);
    if (p === null) return Math.min(Math.max(note + dir, 0x20), 0xffff);
    return noteOfAmigaPeriod(Math.min(Math.max(p - dir, 1), AMIGA_PERIOD_MAX));
  }
  if (!preset || preset.table.length === 0) {
    return Math.min(Math.max(note + dir, 0x20), 0xffff);
  }
  if (isAbsolute(preset)) {
    // An absolute table is finite: its ends ARE the highest and lowest notes
    // the notation can express, so stepping clamps rather than wrapping.
    const i = Math.min(Math.max(nearestAbsIndex(note, preset) + dir, 0),
                       preset.table.length - 1);
    return Math.min(Math.max(presetBase(preset) + preset.table[i], 0x20), 0xffff);
  }
  const table = preset.table;
  const rel = note - ANCHOR_NOTE;
  let k = Math.floor(rel / preset.interval);
  const inPeriod = rel - k * preset.interval;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < table.length; i++) {
    const d = Math.abs(table[i] - inPeriod);
    if (d < bestD) { bestD = d; best = i; }
  }
  let i = best + dir;
  if (i < 0) { k--; i = table.length - 1; }
  else if (i >= table.length) { k++; i = 0; }
  const out = ANCHOR_NOTE + k * preset.interval + table[i];
  return Math.min(Math.max(out, 0x20), 0xffff);
}

/**
 * Every note of `preset` that could plausibly be the nearest to `absRef`: the
 * table over the surrounding three periods, plus each period's root. Shared by
 * the retune snap and the tuning survey so they can't disagree about what
 * "nearest" means.
 */
function eachCandidate(preset, absRef, fn) {
  const { table, interval } = preset;
  if (isAbsolute(preset)) {
    // No lattice to walk: the whole table is the candidate set.
    const base = presetBase(preset);
    for (let i = 0; i < table.length; i++) {
      const cand = base + table[i];
      if (cand >= 0 && cand <= 0xffff) fn(cand);
    }
    return;
  }
  const baseK = Math.floor((absRef - ANCHOR_NOTE) / interval);
  for (let dK = -1; dK <= 1; dK++) {
    const root = ANCHOR_NOTE + (baseK + dK) * interval;
    for (let i = 0; i < table.length; i++) {
      const cand = root + table[i];
      if (cand >= 0 && cand <= 0xffff) fn(cand);
    }
    const nextRoot = root + interval;
    if (nextRoot >= 0 && nextRoot <= 0xffff) fn(nextRoot);
  }
}

/** Distance from `note` to the nearest degree of `preset`; 0 = exactly on it. */
function gridDistance(note, preset) {
  let best = Infinity;
  eachCandidate(preset, note, (cand) => {
    const d = Math.abs(cand - note);
    if (d < best) best = d;
  });
  return best;
}

/**
 * SIGNED distance from `note` to the nearest degree of `preset`, in 4096-TET
 * units — positive means the note sits sharp of the degree the glyph painter
 * names it by. Raw (no table) has no grid to be off, so it reads 0. Used by
 * the chord maker (item 89) to say how far a just interval lands from the
 * notation's own nearest degree.
 */
export function gridDelta(note, preset) {
  if (!preset || preset.table.length === 0) return 0;
  let best = 0, bestAbs = Infinity;
  eachCandidate(preset, note, (cand) => {
    const d = note - cand;
    if (Math.abs(d) < bestAbs) { bestAbs = Math.abs(d); best = d; }
  });
  return best;
}

/**
 * Survey how a song's notes sit on `preset`'s grid (item 73). Uses exactly the
 * skip rules of retuneAllPatterns (sentinels < 0x20, percussion by running
 * instrument), so the counts describe the same notes a retune would touch:
 *   total       notes a retune would consider;
 *   offGrid     notes the Timeline paints yellow as out of tune (> OFF_GRID_TOL
 *               from any degree) — the ones a .mod's period table produces;
 *   wouldChange notes a nearest-pitch retune onto this same table would rewrite.
 * A song with wouldChange > 0 has a real snap-to-grid cleanup available; the
 * two differ because a note ≤ OFF_GRID_TOL off still reads as in tune but is
 * not exactly on a degree.
 */
export function surveyTuning(song, preset, percSlots, skipPattern = null) {
  const out = { total: 0, offGrid: 0, wouldChange: 0 };
  if (!preset || preset.table.length === 0) return out; // Raw: no grid to be off
  for (let p = 0; p < song.patterns.length; p++) {
    const ptn = song.patterns[p];
    if (!ptn) continue; // null gap (item 48)
    if (skipPattern !== null && skipPattern(p)) continue; // retuneAllPatterns's own skip
    let runningInst = 0;
    for (const cell of ptn) {
      if (cell.instrment !== 0) runningInst = cell.instrment;
      const note = cell.note;
      if (note >= 0x0000 && note <= 0x001f) continue; // sentinels/interrupts
      const eInst = cell.instrment !== 0 ? cell.instrment : runningInst;
      if (percSlots && eInst >= 1 && percSlots[eInst]) continue;
      out.total++;
      const d = gridDistance(note, preset);
      if (d > OFF_GRID_TOL) out.offGrid++;
      if (d !== 0) out.wouldChange++;
    }
  }
  return out;
}

// ── retune tension / harmonic fields (taut.js:340-489) ──
const FIFTH_PC = 0x95a;   // abstract 3:2 fifth in 0x1000-per-octave units
const TONIC_TOL = 0x40;   // narrow tonic neighbourhood for the k=0 tension gate

/** Fifth-circle tonal tension of pitch `p` relative to `tonic` ('cadence'). */
function cadTension(p, tonic, interval) {
  const half = interval >>> 1;
  const d = (((p - tonic) % interval) + interval) % interval;
  const cyclic = d <= half ? d : interval - d;
  let bestT = cyclic <= TONIC_TOL ? cyclic : Infinity;
  for (let k = -6; k <= 6; k++) {
    if (k === 0) continue;
    const target = (((k * FIFTH_PC) % interval) + interval) % interval;
    let dist = Math.abs(d - target);
    if (dist > half) dist = interval - dist;
    const candT = Math.abs(k) * 0x100 + dist;
    if (candT < bestT) bestT = candT;
  }
  return bestT;
}

// Just-intonation attractor field A(P) for the 'harmonic' method: [offset, weight].
const HARM_REFS = [
  [0x0, 1.0], [0x1d2, 4.0], [0x435, 3.0], [0x527, 3.0], [0x6a4, 2.0],
  [0x95b, 2.0], [0xab7, 3.0], [0xbcb, 3.0], [0xd3d, 4.0],
];
function harmonicCost(p, tonic, interval) {
  const half = interval >>> 1;
  const d = (((p - tonic) % interval) + interval) % interval;
  let best = Infinity;
  for (const [off, w] of HARM_REFS) {
    let dist = Math.abs(d - off);
    if (dist > half) dist = interval - dist;
    const cost = w * dist;
    if (cost < best) best = cost;
  }
  return best;
}

/**
 * Retune every pattern note in `song` from `srcPreset` to `newPreset` — the
 * four methods of taut.js retuneAllPatterns (taut.js:522+), ported verbatim:
 *   'pitch'    nearest-note: snap each pitch to the closest new-table entry.
 *   'delta'    nearest-delta: first note nearest-pitch; each later note keeps
 *              the interval from the previous mapped note closest to the
 *              original interval ("preserve the melody's shape").
 *   'cadence'  nearest-cadence: like delta, but scored by how well the mapped
 *              step reproduces the tonal-tension change of the source step.
 *   'harmonic' cadence-aware nearest-harmonic: delta + a duration-weighted
 *              pull toward JI attractors (long notes pull harder).
 * Percussion notes are skipped via percSlots (inst byte14 bit4 / meta byte0
 * bit1). Mutates cells; returns [{pat, row, prev}] for the inverse.
 * `skipPattern(p)`, when given, leaves pattern p untouched (a pattern only
 * lanes with a notation of their own play, item 374).
 */
export function retuneAllPatterns(song, newPreset, srcPreset, percSlots, method = "pitch", skipPattern = null) {
  if (method !== "delta" && method !== "cadence" && method !== "harmonic") method = "pitch";
  const newTable = newPreset.table;
  if (newTable.length === 0) return [];
  // Tension/harmonic shapes are read from the SOURCE tuning's modular space —
  // they describe the composition the user wrote, not the snap grid.
  const srcInterval = srcPreset?.interval || 0x1000;

  const forEachCandidate = (absRef, fn) => eachCandidate(newPreset, absRef, fn);

  const changes = [];
  for (let p = 0; p < song.patterns.length; p++) {
    const ptn = song.patterns[p];
    if (!ptn) continue; // null gap: an arbitrary-numbered pattern (item 48)
    // A pattern only lanes with a notation of their own play (item 374) is
    // not in the song's notation, so moving the song leaves it be.
    if (skipPattern !== null && skipPattern(p)) continue;
    let prevOrigAbs = -1, prevMappedAbs = 0, tonic = 0;

    // Tonic = the first non-percussion, non-sentinel note in the pattern.
    if (method === "cadence" || method === "harmonic") {
      let runningInst = 0;
      for (let row = 0; row < ptn.length; row++) {
        const cell = ptn[row];
        if (cell.instrment !== 0) runningInst = cell.instrment;
        const note = cell.note;
        if (note >= 0x0000 && note <= 0x001f) continue;
        const eInst = cell.instrment !== 0 ? cell.instrment : runningInst;
        if (percSlots && eInst >= 1 && percSlots[eInst]) continue;
        tonic = note;
        break;
      }
    }

    let runningInst = 0;
    for (let row = 0; row < ptn.length; row++) {
      const cell = ptn[row];
      if (cell.instrment !== 0) runningInst = cell.instrment;
      const note = cell.note;
      if (note >= 0x0000 && note <= 0x001f) continue; // sentinels/interrupts
      const eInst = cell.instrment !== 0 ? cell.instrment : runningInst;
      if (percSlots && eInst >= 1 && percSlots[eInst]) continue;
      const origAbs = note;
      let newAbs;

      if ((method === "delta" || method === "cadence" || method === "harmonic") && prevOrigAbs >= 0) {
        const targetAbs = prevMappedAbs + (origAbs - prevOrigAbs);
        let targetDeltaT = 0, tMappedPrev = 0, lambda = 0;
        if (method === "cadence") {
          targetDeltaT = cadTension(origAbs, tonic, srcInterval) - cadTension(prevOrigAbs, tonic, srcInterval);
          tMappedPrev = cadTension(prevMappedAbs, tonic, srcInterval);
        } else if (method === "harmonic") {
          let duration = 1; // held length = trailing key-off (0x0001) run
          for (let r = row + 1; r < ptn.length; r++) {
            if (ptn[r].note !== 0x0001) break;
            duration++;
          }
          lambda = 1 - Math.exp(-(duration - 1) / 4);
        }
        let bestAbs = 0, bestScore = Infinity;
        forEachCandidate(targetAbs, (cand) => {
          const pitchErr = Math.abs(cand - targetAbs);
          let score = pitchErr;
          if (method === "cadence") {
            const candDeltaT = cadTension(cand, tonic, srcInterval) - tMappedPrev;
            score = Math.abs(candDeltaT - targetDeltaT) * 2 + pitchErr;
          } else if (method === "harmonic") {
            score = pitchErr + lambda * harmonicCost(cand, tonic, srcInterval);
          }
          if (score < bestScore) { bestScore = score; bestAbs = cand; }
        });
        newAbs = bestAbs;
      } else {
        let bestAbs = 0, bestDist = Infinity;
        forEachCandidate(origAbs, (cand) => {
          const d = Math.abs(cand - origAbs);
          if (d < bestDist) { bestDist = d; bestAbs = cand; }
        });
        newAbs = bestAbs;
      }

      newAbs = quantiseNote(Math.min(Math.max(newAbs, 0), 0xffff));
      if (newAbs !== note) {
        changes.push({ pat: p, row, prev: note });
        cell.note = newAbs;
      }
      prevOrigAbs = origAbs;
      prevMappedAbs = newAbs;
    }
  }
  return changes;
}

/** Nearest-pitch retune (back-compat wrapper). */
export function retuneNearest(song, newPreset, percSlots) {
  return retuneAllPatterns(song, newPreset, null, percSlots, "pitch");
}

/**
 * Transpose every note of ONE pattern, notation-aware:
 *   - table presets: snap to the nearest degree, move `fine` table steps
 *     (wrapping across periods) plus `coarse` whole periods;
 *   - Raw (empty table): `fine` raw 4096-TET note units plus `coarse` periods.
 * Sentinels/interrupts (< 0x20) and percussion instruments are skipped, with
 * the same running-instrument inheritance as retuneAllPatterns. `songPreset`
 * is the pattern's notation; `presetFor(inst)`, when given, may answer an
 * instrument's own (null: the pattern's), and that instrument's notes step in
 * it. Mutates the cells; returns [{pat, row, prev}] for restoreNotesOp (via
 * bulkNotesOp).
 */
export function transposePatternNotes(song, patIdx, songPreset, percSlots, fine, coarse,
                                      rowLo = 0, rowHi = Infinity, rowFilter = null, presetFor = null) {
  const ptn = song.patterns[patIdx];
  const changes = [];
  let runningInst = 0;
  for (let row = 0; row < ptn.length; row++) {
    const cell = ptn[row];
    if (cell.instrment !== 0) runningInst = cell.instrment;
    const note = cell.note;
    if (note >= 0x0000 && note <= 0x001f) continue; // sentinels/interrupts
    const eInst = cell.instrment !== 0 ? cell.instrment : runningInst;
    if (percSlots && eInst >= 1 && percSlots[eInst]) continue;
    // Row window (a block selection): rows outside it still feed running-inst
    // above, but are not transposed (item 58). `rowFilter` is the same idea for
    // a set of rows rather than a span — a Timeline block can reach one pattern
    // through several cues, so its rows need not be contiguous.
    if (row < rowLo || row > rowHi) continue;
    if (rowFilter !== null && !rowFilter(row)) continue;
    // An instrument with a notation of its own moves by ITS degrees (item 374).
    const preset = (presetFor !== null && eInst >= 1 ? presetFor(eInst) : null) ?? songPreset;
    const useTable = preset && preset.table.length > 0;
    const interval = preset?.interval || 0x1000;

    let out;
    if (!useTable) {
      out = note + fine + coarse * interval;
    } else if (isAbsolute(preset)) {
      const table = preset.table;
      const base = presetBase(preset);
      // Fine steps degrees and clamps: an absolute table's ends are the limit
      // of what the notation can say.
      const idx = Math.min(Math.max(nearestAbsIndex(note, preset) + fine, 0),
                           table.length - 1);
      out = base + table[idx];
      // There is no period to count, so coarse moves a whole octave in PITCH
      // and re-snaps — exact for ProTracker, which is 12 degrees per octave.
      if (coarse !== 0) out = base + table[nearestAbsIndex(out + coarse * 0x1000, preset)];
    } else {
      const table = preset.table;
      const rel = note - ANCHOR_NOTE;
      let k = Math.floor(rel / interval);
      const inPeriod = rel - k * interval;
      let best = 0, bestD = Infinity;
      for (let i = 0; i < table.length; i++) {
        const d = Math.abs(table[i] - inPeriod);
        if (d < bestD) { bestD = d; best = i; }
      }
      // the next period's root may be nearer than the top table entry
      if (interval - inPeriod < bestD) { k += 1; best = 0; }
      let idx = best + fine;
      k += Math.floor(idx / table.length) + coarse;
      idx = ((idx % table.length) + table.length) % table.length;
      out = ANCHOR_NOTE + k * interval + table[idx];
    }
    out = Math.min(Math.max(quantiseNote(out), 0x20), 0xffff);
    if (out !== note) {
      changes.push({ pat: patIdx, row, prev: note });
      cell.note = out;
    }
  }
  return changes;
}

/**
 * The same transpose over EVERY materialised pattern of one song (item 85 —
 * the Project view's global operation). Unmaterialised pattern numbers (item
 * 48 gaps) hold nothing to shift, so they stay unmaterialised. Other songs in
 * the project are never touched: `song` is the only thing this reads.
 * Returns the concatenated [{pat, row, prev}] list for restoreNotesOp.
 */
export function transposeAllPatterns(song, preset, percSlots, fine, coarse, notationsOf = null) {
  const changes = [];
  for (let p = 0; p < song.patterns.length; p++) {
    if (!song.patterns[p]) continue;
    // `notationsOf(p)`: the pattern's own {preset, presetFor} (item 374).
    const own = notationsOf?.(p) ?? { preset, presetFor: null };
    for (const c of transposePatternNotes(song, p, own.preset, percSlots, fine, coarse, 0, Infinity, null, own.presetFor)) {
      changes.push(c);
    }
  }
  return changes;
}

/**
 * i18n keys naming the two transpose units for a preset, so the pattern-scoped
 * and global dialogs always agree. The fine unit follows the song's tuning
 * (semitones in the 12-notes-per-octave family, table steps elsewhere, raw
 * note units with no table) and the coarse unit is octaves — or periods when
 * the tuning isn't octave-based, e.g. Bohlen-Pierce tritaves. Interval 0 is an
 * absolute table (ProTracker): coarse moves an octave in pitch and re-snaps.
 */
export function transposeUnitKeys(preset) {
  const raw = !preset || preset.table.length === 0;
  const iv = preset?.interval ?? 0x1000;
  return {
    fine: raw ? "pat.unitNoteUnits"
      : preset.t === "d" ? "pat.unitSemitones" : "pat.unitSteps",
    coarse: (iv === 0x1000 || iv === 0) ? "pat.unitOctaves" : "pat.unitPeriods",
  };
}
