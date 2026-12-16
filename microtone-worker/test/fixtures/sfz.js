// A small SFZ library for sfz.py and sfz2tsar.py, as the folder picker would hand it over
// ([{ path, bytes }] under "Lib/"), touching the corners of the format:
//
//   Lib/Keys/piano.sfz   <control> default_path and #define, an #include'd
//                        header, <global>/<group>/<region> inheritance, note
//                        names (c4 = 60), a backslash path whose file name
//                        differs in case, a 16-bit mono sample with a `smpl`
//                        loop, two crossfaded velocity layers (xfin/xfout), a
//                        release-trigger region and a round robin (both left
//                        out), a missing sample and a damaged FLAC one (reported)
//   Lib/Keys/inc/head.sfzh   the #include'd header (paths relative to piano.sfz)
//   Lib/Keys/switch.sfz  two keyswitched articulations (sw_last + sw_label),
//                        the second the default
//   Lib/Pads/pad.sfz     a 24-bit STEREO sample, width and pan, volume +6 dB
//                        (a boost: the preset is lowered as a whole), an
//                        amplifier envelope, one_shot
// Deterministic.

function sine(frames, freq, rate, amp = 16000) {
  const out = new Float64Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

/** A WAV file: `channels` arrays of sample values in 16-bit units, written at
 *  `bits` (16 or 24); `loop` [start, lastFrame] and `unity` go in a smpl chunk. */
export function wav(channels, { rate = 44100, bits = 16, loop = null, unity = null } = {}) {
  const n = channels[0].length, c = channels.length, b = bits / 8;
  const data = new Uint8Array(n * c * b);
  const dv = new DataView(data.buffer);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) {
      const o = (i * c + k) * b;
      if (bits === 16) dv.setInt16(o, Math.round(channels[k][i]), true);
      else {
        const v = Math.round(channels[k][i] * 256);
        dv.setUint8(o, v & 0xff); dv.setUint8(o + 1, (v >> 8) & 0xff); dv.setUint8(o + 2, (v >> 16) & 0xff);
      }
    }
  }
  const chunks = [];
  const fmt = new DataView(new ArrayBuffer(16));
  fmt.setUint16(0, 1, true); fmt.setUint16(2, c, true); fmt.setUint32(4, rate, true);
  fmt.setUint32(8, rate * c * b, true); fmt.setUint16(12, c * b, true); fmt.setUint16(14, bits, true);
  chunks.push(["fmt ", new Uint8Array(fmt.buffer)]);
  if (loop || unity != null) {
    const smpl = new DataView(new ArrayBuffer(36 + (loop ? 24 : 0)));
    smpl.setUint32(12, unity ?? 60, true);
    smpl.setUint32(28, loop ? 1 : 0, true);
    if (loop) { smpl.setUint32(40, 0, true); smpl.setUint32(44, loop[0], true); smpl.setUint32(48, loop[1], true); }
    chunks.push(["smpl", new Uint8Array(smpl.buffer)]);
  }
  chunks.push(["data", data]);
  const size = 4 + chunks.reduce((s, [, d]) => s + 8 + d.length + (d.length & 1), 0);
  const out = new Uint8Array(8 + size);
  const o = new DataView(out.buffer);
  const tag = (p, s) => { for (let i = 0; i < 4; i++) out[p + i] = s.charCodeAt(i); };
  tag(0, "RIFF"); o.setUint32(4, size, true); tag(8, "WAVE");
  let p = 12;
  for (const [id, d] of chunks) {
    tag(p, id); o.setUint32(p + 4, d.length, true); out.set(d, p + 8);
    p += 8 + d.length + (d.length & 1);
  }
  return out;
}

const text = (s) => new TextEncoder().encode(s);

export function makeSfzLibrary() {
  const rate = 44100;
  const files = {
    "Lib/Keys/inc/head.sfzh": text(`<global> ampeg_release=0.5 // shared release
`),
    "Lib/Keys/piano.sfz": text(`// a test piano
<control>
default_path=samples\\
#define $LOUD 6
#include "inc/head.sfzh"
<group> lokey=c4 hikey=b4 pitch_keycenter=a4 ampeg_decay=1 ampeg_sustain=50
<region> sample=Piano_SOFT.WAV hivel=$LOUD0 xfout_lovel=40 xfout_hivel=60
<region> sample=piano_loud.wav lovel=40 xfin_lovel=40 xfin_hivel=60 volume=-6
<region> sample=piano_loud.wav trigger=release
<region> sample=piano_loud.wav seq_length=2 seq_position=2
<group> key=c3
<region>sample=nowhere.wav
<region>sample=thing.flac
`),
    "Lib/Keys/switch.sfz": text(`<global> sw_lokey=24 sw_hikey=25 sw_default=25
<region> sw_last=24 sw_label=Soft sample=samples/piano_soft.wav key=60
<region> sw_last=25 sw_label=Loud sample=samples/piano_loud.wav key=60
`),
    "Lib/Keys/samples/piano_soft.wav": wav([sine(20000, 440, rate, 8000)], { rate, loop: [10000, 19099], unity: 69 }),
    "Lib/Keys/samples/piano_loud.wav": wav([sine(20000, 440, rate, 16000)], { rate }),
    "Lib/Keys/samples/thing.flac": text("fLaC not really"),
    "Lib/Pads/pad.sfz": text(`<region> sample=pad.wav lokey=0 hikey=127 pitch_keycenter=60 width=50 pan=20
volume=6 ampeg_attack=0.1 ampeg_decay=0.6949 ampeg_sustain=10 loop_mode=one_shot
`),
    "Lib/Pads/pad.wav": wav([sine(30000, 261.6, 48000), sine(30000, 262.6, 48000)], { rate: 48000, bits: 24 }),
  };
  return Object.entries(files).map(([path, bytes]) => ({ path, bytes }));
}
