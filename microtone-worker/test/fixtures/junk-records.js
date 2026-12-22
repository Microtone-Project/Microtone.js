// Junk instrument records, as projects of the 256-instrument era can hold them:
// the player's decoder used to leave its workspace past the end of their short
// image (compress.js), and a save kept what it left. Nothing plays them; the
// editor has to say what they are and be able to drop them.

import { SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";

/** A parsed file with a junk record in each of `slots`: foreign bytes, a sample
 *  pointer hundreds of megabytes past any pool and a length of `length`. */
export function withJunkRecords(parsed, slots, length = 0x4844) {
  for (const slot of slots) {
    const at = SAMPLEBIN_SIZE + slot * 256;
    const rec = parsed.sampleInstImage.subarray(at, at + 256);
    if (rec.some((b) => b !== 0)) throw new Error(`slot ${slot} is not empty`);
    for (let i = 150; i < 256; i++) rec[i] = (slot * 31 + i * 73) & 0xff;
    // byte 255 names a mixing chain; the pointer's top half $FFFF would make
    // the record a metainstrument
    rec[255] = 0;
    rec.set([(slot * 7) & 0xff, 0x9b, 0x24, 0x3f, length & 0xff, length >> 8]);
  }
  return parsed;
}
