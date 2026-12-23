// Where the Microtone Player says a song is: in cues and rows, or in bars and
// beats, as the tracker's top bar says it (item 447) — the same words, the
// same counting (src/ui/barsbeats.js), each cue in its own metre where it has
// one. Pure: takes the editor's Document, touches no DOM.

import { barsBeats, beatText, barsBefore } from "../ui/barsbeats.js";

export class SongPosition {
  /** `facts` is songfacts.js's of the same song: its row highlights. */
  constructor(doc, songIndex, facts) {
    this.doc = doc;
    this.songIndex = songIndex;
    this.pri = facts.rowsPerBeat || 4;
    this.sec = facts.rowsPerBar || 16;
    this.entries = doc.songs[songIndex].songMap().entries;
    this.before = new Map(); // cue → whole bars before it
  }

  /** The song's own choice, saved with it by the tracker (item 388). */
  get countsBeats() { return this.doc.transportBeats(this.songIndex); }

  /** Cue `cue`'s row highlights: its own where it has them, the song's
   *  elsewhere — each division on its own (the tracker's store.beatsAt). */
  beatsAt(cue) {
    const own = this.doc.cueBeats(this.songIndex, cue);
    return { pri: own?.pri || this.pri, sec: own?.sec || this.sec };
  }

  /** The reading at row `row` of cue `cue`: two labels and their values. */
  read(cue, row, beats) {
    if (!beats) {
      return ["Cue", "$" + cue.toString(16).toUpperCase(),
        "Row", "$" + row.toString(16).toUpperCase().padStart(2, "0")];
    }
    let n = this.before.get(cue);
    if (n === undefined) {
      n = barsBefore(this.entries, cue, (c) => this.beatsAt(c).sec);
      this.before.set(cue, n);
    }
    const { pri, sec } = this.beatsAt(cue);
    const bb = barsBeats({ row, pri, sec, barsBefore: n });
    return ["Bar", String(bb.bar), "Beat", beatText(bb, pri)];
  }
}
