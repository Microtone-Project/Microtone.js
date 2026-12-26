// A small MIDI file that loses something in every way one can without a
// special soundfont: a damaged track, a chord of more than 64 notes, a tempo no
// song has, and (where the soundfont has no program 99) an instrument. A note
// with no length is in it too: that one is not lost.
export function makeLossyMidi() {
  const track = (bytes) => [0x4d, 0x54, 0x72, 0x6b, ...[24, 16, 8, 0].map((s) => (bytes.length >> s) & 0xff), ...bytes];
  const tempo = (bpm) => { const us = Math.round(60000000 / bpm); return [0xff, 0x51, 3, us >> 16, (us >> 8) & 0xff, us & 0xff]; };
  const end = [0, 0xff, 0x2f, 0];
  const keys = Array.from({ length: 70 }, (_, i) => 24 + i);
  const music = track([
    0, ...tempo(120),
    0, 0xc0, 3, 0, 0xc1, 99,
    0, 0x90, 60, 100, 96, 0x80, 60, 0,               // a beat's note
    0, 0x90, 64, 100, 0, 0x80, 64, 0,                // one with no length
    0, 0x91, 60, 100, 96, 0x81, 60, 0,               // program 99
    ...keys.flatMap((k) => [0, 0x90, k, 100]),       // seventy at once
    96, 0x80, keys[0], 0, ...keys.slice(1).flatMap((k) => [0, 0x80, k, 0]),
    0, ...tempo(9000), 96, 0x90, 60, 100, 96, 0x80, 60, 0,
    ...end,
  ]);
  const damaged = track([0, 0x92, 60, 100, 96, 0x82, 60, 0, 0, 0xf0, 1, 0xf7, 0, 0x33, 0x44, ...end]);   // data with no status before it
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96, ...music, ...damaged]);
}
