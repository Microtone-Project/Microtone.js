// EXS24 instruments (.exs) written byte by byte, for exs24.py and
// sfz2sf2.py --exs. The block layout is the one exs24.py reads (tsvm
// reference_materials/exs24/README.md): an 84-byte header — byte order,
// version 1.0, type; the content's size; an index; flags; the magic "TBOS"
// (big-endian "SOBT"); a 64-byte name — then the content.

const enc = new TextEncoder();

/** One block: `type` 0 instrument, 1 zone, 2 group, 3 sample, 4 parameters. */
function block(type, name, content, be) {
  const out = new Uint8Array(84 + content.length);
  const dv = new DataView(out.buffer);
  out[0] = be ? 0 : 1;
  out[1] = 1;
  out[2] = 0;
  out[3] = type;
  dv.setUint32(4, content.length, !be);
  out.set(enc.encode(be ? "SOBT" : "TBOS"), 16);
  out.set(enc.encode(name).subarray(0, 63), 20);
  out.set(content, 84);
  return out;
}

/** Content writer: little- or big-endian fields at byte offsets. */
function fields(n, be) {
  const b = new Uint8Array(n);
  const dv = new DataView(b.buffer);
  return {
    b,
    u8: (o, v) => { b[o] = v & 0xff; },
    i8: (o, v) => { b[o] = v & 0xff; },
    u32: (o, v) => dv.setUint32(o, v >>> 0, !be),
    i32: (o, v) => dv.setInt32(o, v, !be),
    i16: (o, v) => dv.setInt16(o, v, !be),
    u16: (o, v) => dv.setUint16(o, v & 0xffff, !be),
    str: (o, s, len) => b.set(enc.encode(s).subarray(0, len - 1), o),
  };
}

/**
 * An .exs file's bytes. `zones`, `groups` and `samples` are plain objects
 * (defaults below); `params` {id: value}, ids past $FF in the second table.
 */
export function exs({ name = "Inst", zones = [], groups = [], samples = [], params = {}, be = false } = {}) {
  const parts = [];
  const inst = fields(40, be);
  inst.u32(4, zones.length);
  inst.u32(8, groups.length);
  inst.u32(12, samples.length);
  inst.u32(16, 1);
  parts.push(block(0, name, inst.b, be));
  for (const z of zones) {
    const f = fields(136, be);
    f.u8(0, (z.oneshot ? 1 : 0) | (z.pitch === false ? 2 : 0) | (z.reverse ? 4 : 0)
      | (z.lovel !== undefined || z.hivel !== undefined ? 8 : 0) | 0x40);
    f.u8(1, z.key ?? 60);
    f.i8(2, z.fine ?? 0);
    f.i8(3, z.pan ?? 0);
    f.i8(4, z.volume ?? 0);
    f.u8(6, z.lokey ?? 0);
    f.u8(7, z.hikey ?? 127);
    f.u8(9, z.lovel ?? 0);
    f.u8(10, z.hivel ?? 127);
    f.u32(12, z.start ?? 0);
    f.u32(16, z.end ?? 0);
    f.u32(20, z.loopStart ?? 0);
    f.u32(24, z.loopEnd ?? 0);
    f.u32(28, z.loopXfade ?? 0);
    f.u8(33, (z.loop ? 1 : 0) | (z.loopPower ? 2 : 0) | (z.loopToEnd ? 4 : 0));
    f.u8(34, z.loopDir ?? 0);
    f.i8(80, z.coarse ?? 0);
    f.i32(88, z.group ?? -1);
    f.i32(92, z.sample ?? 0);
    parts.push(block(1, z.name ?? "zone", f.b, be));
  }
  for (const g of groups) {
    const f = fields(92, be);
    f.i8(0, g.volume ?? 0);
    f.i8(1, g.pan ?? 0);
    f.u8(3, (g.mute ? 16 : 0) | (g.releaseDecay ? 64 : 0) | (g.xfadeOff ? 128 : 0));
    f.u16(16, g.releaseTime ?? 0);
    f.u8(4, g.exclusive ?? 0);
    f.u8(5, g.minvel ?? 0);
    f.u8(6, g.maxvel ?? 127);
    f.u8(32, 128 + (g.velXfade ?? 0));
    f.u8(33, g.xfadeCurve ?? 0);            // 0 linear dB, 1 linear gain, 2 equal power
    for (let k = 0; k < 4; k++) f.i32(56 + 4 * k, (g.env1 ?? [0, 0, 0, 0])[k]);
    f.u8(73, g.release ? 1 : 0);
    f.u8(75, g.enableNote ?? 0);
    f.i32(80, g.rr ?? -1);
    f.u8(84, g.enableBy ?? 0);
    f.u8(85, g.cc ?? 0);
    f.u8(86, g.ccLo ?? 0);
    f.u8(87, g.ccHi ?? 127);
    f.u8(88, g.startNote ?? 0);
    f.u8(89, g.endNote ?? 127);
    parts.push(block(2, g.name ?? "group", f.b, be));
  }
  for (const s of samples) {
    const f = fields(592, be);
    f.u32(0, 4096);
    f.u32(4, s.frames ?? 0);
    f.u32(8, s.rate ?? 44100);
    f.u32(12, 16);
    f.u32(16, 1);
    f.str(80, s.folder ?? "/Users/someone/Music/Samples", 256);
    if (s.file) f.str(336, s.file, 256);
    // the header name cut short as the Mac does, the full one in the content
    parts.push(block(3, s.short ?? (s.file ?? "sample").slice(0, 24), f.b, be));
  }
  const low = Object.entries(params).filter(([k]) => +k < 256);
  const high = Object.entries(params).filter(([k]) => +k >= 256);
  const p = fields(4 + 300 + 4 + 4 * high.length, be);
  p.u32(0, 100);
  low.forEach(([k, v], i) => { p.u8(4 + i, +k); p.i16(4 + 100 + 2 * i, v); });
  p.u32(304, high.length);
  high.forEach(([k, v], i) => { p.u16(308 + 4 * i, +k); p.u16(310 + 4 * i, v); });
  parts.push(block(4, "params", p.b, be));
  const total = parts.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}
