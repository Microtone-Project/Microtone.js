// A small ProTracker module that loses two things on its way into Taud: its
// second pattern is missing from the file, and its first one ends in a jump to
// an order the song does not have.
export function makeLossyMod() {
  const head = 20 + 31 * 30 + 2 + 128 + 4;
  const buf = new Uint8Array(head + 1024 + 16);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i); };
  put(0, "lossy");
  put(20, "blip");
  buf[20 + 23] = 8;                              // sample 1: 8 words, full volume
  buf[20 + 25] = 64;
  for (let i = 0; i < 31; i++) buf[20 + i * 30 + 29] = 1;
  const o = 20 + 31 * 30;
  buf[o] = 2;                                    // orders 0 and 1, patterns 0 and 1
  buf[o + 1] = 127;
  buf[o + 3] = 1;
  put(o + 130, "M.K.");
  buf.set([428 >> 8, 428 & 0xff, 0x10, 0], head);          // C-2 of sample 1
  buf.set([0, 0, 0x0b, 60], head + 63 * 16);                // B60 on the last row
  return buf;
}
