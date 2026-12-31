// A tone portamento in Taud goes on by itself until it arrives; a module's
// moves only on the rows that carry its command. So an exporter has to write
// the command on every row a glide is still under way, and this says which:
// the bend simulation (src/doc/bendghosts.js, the engine's own arithmetic) run
// down the cue list once per lane.

import { createBendSim, createRowClock, bendContext } from "../doc/bendghosts.js";
import { dittoGhosts } from "../doc/ditto.js";
import { CUE_EMPTY } from "../../core/format/taud-const.js";
import { EffectOp as OP } from "../../core/engine/tables.js";

/**
 * For `lanes` over the cues of `infos` ({rowLimit}): `moves[cue][lane index][row]`,
 * how far a tone portamento gets on the row, in note-word units (0: none is under
 * way); `pitches`, likewise, the pitch the row starts at (null where nothing
 * sounds); `steps[cue][row]`, the ticks a slide moves on; and `ticks[cue][row]`,
 * the ticks the row lasts, 0 where a break leaves it out. A cue where the
 * lane plays no pattern counts: the glide goes on there too. A B or C ends the
 * cue on its row, and a glide goes over into the next one only where the song
 * does. `infos` also say where a cue leads (`flow`). `doc` is the
 * project itself, not its narrowed view, since a `G` in the second effect slot
 * changes the speed.
 */
export function laneGlides(doc, songIndex, lanes, infos) {
  const song = doc.songs[songIndex], context = bendContext(doc, song);
  const clock = createRowClock(context), sims = lanes.map(() => createBendSim(context));
  const out = { moves: [], pitches: [], steps: [], ticks: [] };
  let from = 0;
  infos.forEach(({ rowLimit, flow }, c) => {
    const played = new Map();
    for (let ch = 0; ch < doc.channelCount; ch++) {
      const word = song.cues[c][ch] & 0x7fff;
      const pattern = word === CUE_EMPTY ? null : doc.patternAt(songIndex, word);
      if (pattern) played.set(ch, { pattern, ditto: dittoGhosts(pattern, rowLimit, context.wide) });
    }
    const ticks = clock.run([...played.values()], rowLimit);
    let end = rowLimit, next = 0, leaves = flow !== null && flow !== undefined;
    for (let r = from; r < end; r++) {
      for (const { pattern } of played.values()) {
        const cell = pattern[r];
        for (const [op, arg] of cell ? [[cell.effect, cell.effectArg], [cell.effect2, cell.effectArg2]] : []) {
          if (op !== OP.OP_B && op !== OP.OP_C) continue;
          end = r + 1;
          if (op === OP.OP_B) leaves = arg !== c + 1; else next = Math.min(arg, 63);
        }
      }
    }
    out.steps.push(ticks.map((t) => (t.ticks - 1) * (t.repeats + 1)));
    out.ticks.push(ticks.map((t, r) => (r >= from && r < end ? t.ticks * (t.repeats + 1) : 0)));
    out.moves.push([]); out.pitches.push([]);
    lanes.forEach((ch, i) => {
      const glides = new Array(rowLimit).fill(0), pitches = new Array(rowLimit).fill(null);
      const { pattern = null, ditto = null } = played.get(ch) ?? {};
      sims[i].run(pattern, { from, rowLimit: end, ditto, clock: ticks, glides, pitches });
      if (leaves) sims[i].dropGlide();
      out.moves[c].push(glides); out.pitches[c].push(pitches);
    });
    from = next;
  });
  return out;
}

/**
 * G's speed for a period tracker's tone portamento that arrives: `way` is how far
 * from its start it is after each slide tick, the last its note. The twin of
 * taud_common.py's glide_speed, which says why: change both.
 */
export function glideSpeed(way) {
  const n = way.length, dist = way[n - 1], least = Math.max(1, Math.ceil(dist / n - 1e-9));
  if (n === 1) return Math.min(0xffff, least);
  const most = Math.ceil(dist / (n - 1) - 1e-9) - 1;
  let sum = 0, squares = 0;
  for (let t = 1; t < n; t++) { sum += t * way[t - 1]; squares += t * t; }
  return Math.min(0xffff, Math.max(least, Math.min(most, Math.floor(sum / squares + 0.5))));
}

/**
 * What a module still owes of a glide: rows that had no room for the command,
 * made good on later ones, since the module's glide stands still meanwhile.
 */
export class GlideDebt {
  constructor() { this.units = 0; this.unpaid = 0; }

  /** The row had no room. */
  owe(moves) { this.units += moves; }

  /** The row glides for `reach` units, where Taud's moves by `moves`. */
  pay(reach, moves) { this.units = Math.max(0, this.units - Math.max(0, reach - moves)); }

  /** A struck note, or a new target: what is owed is not made good. */
  drop(struck) {
    if (struck && this.units > 0) this.unpaid++;
    this.units = 0;
  }
}
