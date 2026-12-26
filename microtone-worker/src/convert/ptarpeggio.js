// ProTracker's arpeggio, for Export .MOD: which digit of 0xy sounds a given
// interval. The way back from mod2taud.py's PTChannel._arpeggio.
//
// The replayer (mt_Arpeggio) adds no semitones. It looks for the channel's
// place in its period table and takes the period x or y places on, so
//
// - from a channel that has slid the arpeggio's notes are the table's;
// - a digit that leads past the top of the table's row lands on a 0, at which
//   Paula all but stands still, and then in the next finetune's row: low notes.
//   A digit can so go DOWN, and one that should go up from a high note does not.

/** mod2taud.py's PT_WALK (a test compares them): 37 words to a finetune, 0…7
 *  and then -8…-1, and the editor's own data that lies behind the last. */
export const PT_WALK = [
  // finetune 0
  856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
  428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
  214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113, 0,
  // finetune +1
  850, 802, 757, 715, 674, 637, 601, 567, 535, 505, 477, 450,
  425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 239, 225,
  213, 201, 189, 179, 169, 159, 150, 142, 134, 126, 119, 113, 0,
  // finetune +2
  844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474, 447,
  422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237, 224,
  211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118, 112, 0,
  // finetune +3
  838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470, 444,
  419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235, 222,
  209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118, 111, 0,
  // finetune +4
  832, 785, 741, 699, 660, 623, 588, 555, 524, 495, 467, 441,
  416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233, 220,
  208, 196, 185, 175, 165, 156, 147, 139, 131, 124, 117, 110, 0,
  // finetune +5
  826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463, 437,
  413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232, 219,
  206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116, 109, 0,
  // finetune +6
  820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460, 434,
  410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230, 217,
  205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115, 109, 0,
  // finetune +7
  814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457, 431,
  407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228, 216,
  204, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114, 108, 0,
  // finetune -8
  907, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480,
  453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240,
  226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 0,
  // finetune -7
  900, 850, 802, 757, 715, 675, 636, 601, 567, 535, 505, 477,
  450, 425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 238,
  225, 212, 200, 189, 179, 169, 159, 150, 142, 134, 126, 119, 0,
  // finetune -6
  894, 844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474,
  447, 422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237,
  223, 211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118, 0,
  // finetune -5
  887, 838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470,
  444, 419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235,
  222, 209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118, 0,
  // finetune -4
  881, 832, 785, 741, 699, 660, 623, 588, 555, 524, 494, 467,
  441, 416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233,
  220, 208, 196, 185, 175, 165, 156, 147, 139, 131, 123, 117, 0,
  // finetune -3
  875, 826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463,
  437, 413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232,
  219, 206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116, 0,
  // finetune -2
  868, 820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460,
  434, 410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230,
  217, 205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115, 0,
  // finetune -1
  862, 814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457,
  431, 407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228,
  216, 203, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114, 0,
  // …and what follows
  774, 1800, 2314, 3087, 4113, 4627, 5400, 6426, 6940, 7713, 8739, 9253, 24625, 12851, 13365,
];
const ROW = 37;                     // 36 notes and the 0
const SEMITONE = 4096 / 12;
/** ProTracker's own notes stray up to nine cents from each other's 12-TET distance. */
const TRUE = 32;
/** J's lowest offset: what mod2taud writes for the 0, a sample that stands still. */
export const STANDSTILL = -0x8000;

const pitchOf = (period) => -4096 * Math.log2(period);

/** ProTracker's period for a note Taud sounds at `period` on a sample of
 *  `finetune` (-8…7), or 0 where that is no note of its table: the finetune is
 *  exact in Taud, and by hand there. */
export function tablePeriod(period, finetune) {
  const note = pitchOf(period) - (finetune * 4096) / 96;
  for (let i = 0; i < ROW - 1; i++) {
    if (Math.abs(pitchOf(PT_WALK[i]) - note) <= TRUE) return PT_WALK[(finetune & 15) * ROW + i];
  }
  return 0;
}

/**
 * The digit that sounds `units` (note-word units, below 0 down) from a channel
 * at `period`: {digit, exact}. Where none does, the note of the same name an
 * octave or more away that the table still has, else none (0).
 */
export function arpeggioDigit(units, period, finetune) {
  const row = (finetune & 15) * ROW;
  let at = 0;
  while (PT_WALK[row + at] > period) at++;
  let digit = 0, miss = Infinity, named = 0, far = Infinity;
  for (let d = 0; d < 16; d++) {
    const p = PT_WALK[row + at + d];
    if (p === 0) {
      if (units === STANDSTILL) return { digit: d, exact: true };
      continue;
    }
    const up = pitchOf(p) - pitchOf(period), off = Math.abs(up - units);
    if (off < miss) { miss = off; digit = d; }
    const octaves = Math.round((up - units) / 4096);
    if (at + d < ROW - 1 && Math.abs(up - units - octaves * 4096) < SEMITONE / 2 && off < far) { far = off; named = d; }
  }
  return miss < SEMITONE / 2 ? { digit, exact: miss <= TRUE } : { digit: named, exact: false };
}
