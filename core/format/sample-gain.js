// A sample brought to full scale before it is reduced to 8 bits, its players'
// initial attenuation lowered by as much (TAUD_SOUND_ARCHIVE.md §8.1): the
// instrument sounds at the level it did, its samples with every bit 8 bits
// have. A quiet recording's top byte alone is a few steps of noise.
//
// The rule is written twice — here (minifying an archive) and in
// src/convert/tsar_common.py (`normal_gain`, an archive's makers) — and must
// stay one rule: tsar.test.js ("the gain rule") runs both over the same cases.
//
// Gains count eighths of a decibel: the decibel octet table (TAUD_FILE_FORMAT.md
// §7.10) is an exact number of eighths everywhere, so a gain the players'
// octets can take back exactly is one that table holds.

export const OCTET_UNITY = 159;

/** An attenuation octet's level in eighths of a decibel (§7.10): octet 0, the
 *  unset sentinel of the initial-attenuation fields, is unity. */
export function octetEighths(o) {
  if (o === 0) return 0;
  if (o >= 232) return 192 - 4 * (255 - o);
  if (o >= 208) return 96 - 2 * (231 - o);
  if (o >= 112) return 48 - (207 - o);
  if (o >= 88) return -48 - 2 * (111 - o);
  if (o >= 64) return -96 - 4 * (87 - o);
  if (o >= 2) return -192 - 8 * (63 - o);
  return -688;
}

/** The octet (1…255) nearest a level in eighths of a decibel; a tie goes to the louder. */
export function nearestOctet(e) {
  let best = 1, bestD = Infinity;
  for (let o = 1; o <= 255; o++) {
    const d = Math.abs(octetEighths(o) - e);
    if (d <= bestD) { best = o; bestD = d; }
  }
  return best;
}

/** How far below a level an octet falls short of it, in eighths: 0 where it holds it. */
const miss = (o, g) => Math.abs(octetEighths(nearestOctet(octetEighths(o) - g)) - (octetEighths(o) - g));

/** The gain linear amplitude of `g` eighths of a decibel. */
export const gainOf = (g) => 10 ** (g / 160);

/**
 * The gain, in eighths of a decibel, that a sample whose largest 16-bit
 * magnitude is `peak` (0…32768) is raised by before its top byte is taken:
 * as near full scale as the players' attenuation `octets` can take back. Of
 * the eight largest that keep the peak within 32767, the one that leaves the
 * fewest eighths untaken back over all the octets (each counted once); a tie
 * goes to the larger. 0 for a silent sample or one already within an eighth.
 */
export function normalGain(peak, octets) {
  if (!(peak > 0)) return 0;
  let room = Math.floor(160 * Math.log10(32767 / peak));
  while (room > 0 && peak * gainOf(room) > 32767) room--;
  if (room < 1) return 0;
  const os = [...new Set(octets.map((o) => (o === 0 ? OCTET_UNITY : o)))];
  let best = room, bestMiss = Infinity;
  for (let g = room; g >= Math.max(1, room - 7); g--) {
    const m = os.reduce((n, o) => n + miss(o, g), 0);
    if (m < bestMiss) { best = g; bestMiss = m; }
  }
  return best;
}

/** A player's attenuation octet once its sample is raised by `g` eighths. */
export function lowered(octet, g) {
  return g === 0 ? octet : nearestOctet(octetEighths(octet === 0 ? OCTET_UNITY : octet) - g);
}

/** A 16-bit frame raised by `gain` (linear), rounded half away from zero, held to 16 bits. */
export function raise16(v, gain) {
  const x = v * gain;
  const r = x < 0 ? -Math.round(-x) : Math.round(x);
  return r > 32767 ? 32767 : r < -32768 ? -32768 : r;
}
