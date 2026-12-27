// A small SoundFont with every kind of stereo pair the bank build knows, for
// sf2taudify and the preset list:
//   preset 0  "split"    a LINKED L/R pair at 44.1 kHz, 100000 frames, both
//                        zones starting 70000 in (sf2taudify splits the slice
//                        onto a sample of its own, and must keep it linked)
//   preset 1  "oneshot"  a LINKED pair at 32 kHz, 80000 frames, unlooped (over
//                        the cap: a synthesized loop and a baked decay)
//   preset 2  "panned"   two MONO samples hard-panned apart, whose tails end
//                        at different frames
//   preset 3  "mono"     one plain mono sample, for contrast, with a 15 ms
//                        volume attack (attackVolEnv −7271 timecents): shorter
//                        than a tick at 125 BPM (20 ms), longer at 300 (8.3 ms)
// and, with { vibrato: true }, after them:
//   preset 4  "vibrato"  three mono zones on one sample, each with its own LFO
//                        on the pitch: keys 0–42 the vibrato LFO (20 cents,
//                        5 Hz, 0.5 s delay), 43–85 the modulation LFO (40
//                        cents, 3 Hz, no delay), 86–127 the vibrato LFO 300
//                        cents deep (a sound effect, not a vibrato)
// or, with { spacing: true }, keys that are not a semitone apart (scaleTuning):
//   preset 4  "spread"   two zones on one sample, rooted at key 60 and tuned
//                        three semitones down: keys 36–60 50 cents a key, 61–84 all
//                        at one pitch
//   preset 5  "narrowed" that instrument, 40 cents a key less (generator 56 at
//                        the preset's level, which adds; never below 0)
// or, with { releases: true }, sounds let go in both ways, on a steady looped tone:
//   preset 4  "letgo"    keys 0–59 hold: 6 dB down in 0.015 s and there, a release of
//                        1 s; 60–127 fall 100 dB in 4 s, a release of 2 s
//   preset 5  "falling"  that second zone alone, over every key
//   preset 6  "keyed"    it held 0.1 s and falling 100 dB in 1 s at key 60, both an
//                        octave longer or shorter every octave (generators 39, 40)
// or, with { kit: true }, a kit whose zones are told apart by ear, steady tones let go at once:
//   preset 4  "kit"      keys 0–47 300 Hz at key 47, hard left; 48–59 500 Hz at key 48, in
//                        the middle; 60–127 700 Hz at key 60, hard right
// Deterministic: the noise is an LCG, not Math.random. `level` scales every
// sample (20000: about −2 dBFS at its loudest; 30000 clips it at full scale).

const FULL_RANGE = 0x7f00;

function tone(n, freq, rate, envEnd, seed, level = 20000) {
  const out = new Int16Array(n);
  let s = seed >>> 0;
  const noise = level === 20000 ? 60 : (60 * level) / 20000;   // the noise follows the level
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const env = Math.max(0, 1 - i / envEnd) ** 2;
    const x = level * env * (Math.sin((2 * Math.PI * freq * i) / rate) +
      0.3 * Math.sin((2 * Math.PI * freq * 2.01 * i) / rate)) + ((s >>> 16) / 65536 - 0.5) * noise;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(x)));
  }
  return out;
}

/** The SoundFont's bytes. */
export function makeStereoSf2({ vibrato = false, spacing = false, releases = false, kit = false, level = 20000 } = {}) {
  const samples = [ // name, data, rate, link, type (1 mono, 2 right, 4 left)
    ["A(L)", tone(100000, 440, 44100, 110000, 1, level), 44100, 1, 4],
    ["A(R)", tone(100000, 443, 44100, 90000, 2, level), 44100, 0, 2],
    ["B(L)", tone(80000, 220, 32000, 100000, 3, level), 32000, 3, 4],
    ["B(R)", tone(80000, 331, 32000, 90000, 4, level), 32000, 2, 2],
    ["C(L)", tone(20000, 500, 32000, 18000, 5, level), 32000, 0, 1],
    ["C(R)", tone(20000, 505, 32000, 12000, 6, level), 32000, 0, 1],
    ["D", tone(12000, 600, 32000, 12000, 7, level), 32000, 0, 1],
  ];
  if (releases) samples.push(["E", tone(16016, 500, 32000, 1e12, 8, level), 32000, 0, 1]);
  if (kit) [300, 500, 700].forEach((hz, i) => samples.push(["KIT" + i, tone(16016, hz, 32000, 1e12, 9 + i, level), 32000, 0, 1]));
  const smplParts = [];
  const shdr = [];
  let pos = 0;
  for (const [name, data, rate, link, type] of samples) {
    const n = data.length;
    shdr.push(sampleHeader(name, pos, pos + n, pos + 8, pos + n - 8, rate, link, type));
    smplParts.push(new Uint8Array(data.buffer), new Uint8Array(92)); // 46 zero frames between
    pos += n + 46;
  }
  shdr.push(sampleHeader("EOS", 0, 0, 0, 0, 0, 0, 0));

  // instruments: [name, [zone: [[gen, amount], ...] ending in sampleID (53)]]
  const z = (si, ...gens) => [[43, FULL_RANGE], ...gens, [53, si]];
  const startAt = (off) => [[4, Math.floor(off / 32768)], [0, off % 32768]];
  const insts = [
    ["split", [z(0, ...startAt(70000)), z(1, ...startAt(70000))]],
    ["oneshot", [z(2), z(3)]],
    ["panned", [z(4, [17, -500]), z(5, [17, 500])]],
    ["mono", [z(6, [34, -7271])]],
  ];
  const keys = (lo, hi) => [43, lo | (hi << 8)];
  if (vibrato) {
    const cents = (hz) => Math.round(1200 * Math.log2(hz / 8.176));
    insts.push(["vibrato", [
      [keys(0, 42), [6, 20], [24, cents(5)], [23, -1200], [53, 6]],
      [keys(43, 85), [5, 40], [22, cents(3)], [53, 6]],
      [keys(86, 127), [6, 300], [24, cents(5)], [53, 6]],
    ]]);
  }
  // presets: [name, instrument, its zone's own generators]
  const presets = insts.map(([name], i) => [name, i, []]);
  if (spacing) {
    const i = insts.push(["spread", [
      [keys(36, 60), [51, -3], [56, 50], [58, 60], [53, 6]],
      [keys(61, 84), [51, -3], [56, 0], [58, 60], [53, 6]],
    ]]) - 1;
    presets.push(["spread", i, []], ["narrowed", i, [[56, -40]]]);
  }
  if (releases) {
    const falls = [[54, 1], [36, 2400], [37, 1000], [38, 1200], [53, 7]];
    const keyed = [[54, 1], [35, -3986], [36, 0], [39, 100], [40, 100], [37, 1000], [38, 0], [53, 7]];
    insts.push(["letgo", [[keys(0, 59), [54, 1], [36, -2400], [37, 60], [38, 0], [53, 7]], [keys(60, 127), ...falls]]],
      ["falling", [[keys(0, 127), ...falls]]], ["keyed", [[keys(0, 127), ...keyed]]]);
    presets.push(["letgo", insts.length - 3, []], ["falling", insts.length - 2, []], ["keyed", insts.length - 1, []]);
  }
  if (kit) {
    const s = samples.length - 3;
    presets.push(["kit", insts.push(["kit", [
      [keys(0, 47), [17, -500], [54, 1], [58, 47], [53, s]],
      [keys(48, 59), [54, 1], [58, 48], [53, s + 1]],
      [keys(60, 127), [17, 500], [54, 1], [58, 60], [53, s + 2]],
    ]]) - 1, []]);
  }
  const inst = [], ibag = [], igen = [];
  let gi = 0, bi = 0;
  for (const [name, zones] of insts) {
    inst.push(concat(str(name, 20), u16(bi)));
    for (const zone of zones) {
      ibag.push(concat(u16(gi), u16(0)));
      bi++;
      for (const [op, amt] of zone) { igen.push(concat(u16(op), u16(amt & 0xffff))); gi++; }
    }
  }
  inst.push(concat(str("EOI", 20), u16(bi)));
  ibag.push(concat(u16(gi), u16(0)));
  igen.push(new Uint8Array(4));

  const phdr = [], pbag = [], pgen = [];
  let pg = 0;
  presets.forEach(([name, i, gens], p) => {
    phdr.push(concat(str(name, 20), u16(p), u16(0), u16(p), u32(0), u32(0), u32(0)));
    pbag.push(concat(u16(pg), u16(0)));
    for (const [op, amt] of [[43, FULL_RANGE], ...gens, [41, i]]) { pgen.push(concat(u16(op), u16(amt & 0xffff))); pg++; }
  });
  phdr.push(concat(str("EOP", 20), u16(0), u16(0), u16(presets.length), u32(0), u32(0), u32(0)));
  pbag.push(concat(u16(pg), u16(0)));
  pgen.push(new Uint8Array(4));

  const info = list("INFO", [["ifil", concat(u16(2), u16(1))], ["isng", str("EMU8000", 8)], ["INAM", str("stereo test", 12)]]);
  const sdta = list("sdta", [["smpl", concat(...smplParts)]]);
  const pdta = list("pdta", [
    ["phdr", concat(...phdr)], ["pbag", concat(...pbag)], ["pmod", new Uint8Array(10)], ["pgen", concat(...pgen)],
    ["inst", concat(...inst)], ["ibag", concat(...ibag)], ["imod", new Uint8Array(10)], ["igen", concat(...igen)],
    ["shdr", concat(...shdr)],
  ]);
  const body = concat(ascii("sfbk"), info, sdta, pdta);
  return concat(ascii("RIFF"), u32(body.length), body);
}

function sampleHeader(name, start, end, ls, le, rate, link, type) {
  return concat(str(name, 20), u32(start), u32(end), u32(ls), u32(le), u32(rate),
    Uint8Array.of(60, 0), u16(link), u16(type));
}

function list(type, chunks) {
  const body = concat(ascii(type), ...chunks.map(([id, b]) => concat(ascii(id), u32(b.length), b,
    new Uint8Array(b.length & 1))));
  return concat(ascii("LIST"), u32(body.length), body);
}

const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const str = (s, n) => { const b = new Uint8Array(n); b.set(ascii(s).subarray(0, n)); return b; };
const u16 = (v) => Uint8Array.of(v & 0xff, (v >> 8) & 0xff);
const u32 = (v) => Uint8Array.of(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
