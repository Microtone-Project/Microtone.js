// A song at a speed and a tempo a tracker module can say, for the exports
// (modexport.js, itexport.js). Taud's tempi run from 26 to 1048 BPM and its
// speeds to 255 ticks a row; a module's tempo ends at 255 BPM, and a ProTracker
// module's speed at 31.

import { EffectOp } from "../../core/engine/tables.js";
import { SHORTEN_TEMPO_TOLERANCE, planShortenSong } from "../doc/songrows.js";
import { songTime, tempoOfArg } from "../doc/songflow.js";

const OP = EffectOp;
const NOTE_KEYOFF = 1;

const effectsOf = (c) => [[c.effect, c.effectArg], [c.effect2, c.effectArg2]];

/** Every speed and every tempo a song plays at: its own, and each `A` and `T`
 *  in the patterns its cues play. */
function pacesOf(song) {
  const speeds = new Set([song.tickRate]), tempi = new Set([song.bpm]);
  const played = new Set(song.songMap().entries.flatMap((e) => Array.from(song.cues[e.cue], (w) => w & 0x7fff)));
  for (const p of played) for (const cell of song.patterns[p] ?? []) for (const [op, arg] of effectsOf(cell)) {
    if (op === OP.OP_A && arg >>> 8) speeds.add(arg >>> 8);
    if (op === OP.OP_T && tempoOfArg(arg & 0xff, arg >>> 8)) tempi.add(tempoOfArg(arg & 0xff, arg >>> 8));
  }
  return { speeds: [...speeds], tempi: [...tempi] };
}

/** How many notes a song strikes: not a glide's, nor one delayed past its row. */
function soundingNotes(song) {
  let speed = song.tickRate, n = 0;
  for (const e of song.songMap().entries) for (let r = 0; r < e.rowLimit; r++) {
    const row = [...song.cues[e.cue]].map((w) => song.patterns[w & 0x7fff]?.[r]).filter(Boolean);
    for (const c of row) for (const [op, arg] of effectsOf(c)) if (op === OP.OP_A && arg >>> 8) speed = arg >>> 8;
    for (const c of row) if (c.note >= 0x20 && !effectsOf(c).some(([op, arg]) => op === OP.OP_G || op === OP.OP_L ||
      (op === OP.OP_S && arg >>> 12 === 0xd && ((arg >>> 8) & 0xf) >= speed))) n++;
  }
  return n;
}

/** How many commands stand beside another in one cell: a volume SET is one
 *  where the module keeps volumes in the effect column, and an instrument's own
 *  volume needs none. */
function crowding(song, instruments) {
  let n = 0;
  for (const e of song.songMap().entries) for (let r = 0; r < e.rowLimit; r++) for (const w of song.cues[e.cue]) {
    const c = song.patterns[w & 0x7fff]?.[r];
    if (!c) continue;
    const own = c.instrment ? instruments[c.instrment]?.defaultNoteVolume || 0x3f : -1;
    const says = effectsOf(c).filter(([op]) => op !== 0).length + (c.volumeEff === 0 && c.volume !== own ? 1 : 0);
    n += Math.max(0, says - 1);
  }
  return n;
}

/** How many commands need a row to have more than one tick: the slides and the
 *  oscillators, which rest on its first, a delay (a key-off's too) and a cut. */
function tickCommands(song) {
  const runs = new Set([OP.OP_D, OP.OP_E, OP.OP_F, OP.OP_G, OP.OP_H, OP.OP_J, OP.OP_K, OP.OP_L, OP.OP_Q, OP.OP_R]);
  let n = 0;
  for (const e of song.songMap().entries) for (let r = 0; r < e.rowLimit; r++) for (const w of song.cues[e.cue]) {
    const c = song.patterns[w & 0x7fff]?.[r];
    if (c) n += effectsOf(c).filter(([op, arg]) => runs.has(op) || (op === OP.OP_S && [0xc, 0xd].includes(arg >>> 12) && arg & 0xf00) ||
      (op === OP.OP_CARET && c.note === NOTE_KEYOFF && arg >= 0x100 && arg <= 0x7fff)).length;
  }
  return n;
}

/**
 * Song `songIndex` with every speed and tempo in the module's range: each speed
 * and each tempo scaled alike, so that a row lasts as long as it did (280 BPM at
 * speed 14 is 240 at 12), and where the speed has no ticks to give for that,
 * with rows folded together too, what the dropped ones held a note delay in (404
 * at speed 3 is 202 at 3, two rows in one). Both are Shorten song…'s "speed,
 * then BPM" (songrows.js planShortenSong); of the ways there are, the one that
 * loses the least, and folds the fewest rows. Cut off at the range's end instead,
 * the song would play slow or fast; but 256 BPM is 255 as near as anyone hears.
 *
 * The range: `bpmMin`, `bpmMax`, `speedMax`, and `orders`, the cues a module
 * plays at most. `laneCount`: the lanes the song may
 * spread to, `onlyLanes` just which. `oneCommand`: a cell holds a single command,
 * its volume included, so one that has to give up another counts as a loss; and
 * its few channels being full as a rule, a row of a single tick, on which nothing
 * slides, may lose less than folding rows does.
 *
 * Returns {doc, fold: {n, bpm, to, was, speed, lost}}, `fold` null where nothing
 * had to be done or could.
 */
export function inTempo(doc, songIndex, { bpmMin = 0, bpmMax = Infinity, speedMax = 255, orders = Infinity, laneCount, onlyLanes, oneCommand = false }) {
  const song = doc.songs[songIndex];
  const fits = (s, slack = 0) => {
    const { speeds, tempi } = pacesOf(s);
    return speeds.every((v) => v <= speedMax) && tempi.every((v) => v >= bpmMin && v * (1 - slack) <= bpmMax);
  };
  // (A format whose tempo is clamped on writing takes 256 as 255 by itself.)
  if (fits(song, oneCommand ? 0 : SHORTEN_TEMPO_TOLERANCE) || song.songMap().totalRows === 0) return { doc, fold: null };
  const notes = soundingNotes(song), time = songTime(song);
  let best = null;
  for (let n = 1, tried = 0; n <= 16 && tried < 4; n++) {
    const plan = planShortenSong(song, n, { wide: doc.wideCells, tempo: "bpm", retime: true, instruments: doc.instruments,
      laneCount, onlyLanes, maxSpeed: speedMax, oneCommand: true });
    if (!plan) continue;
    const s = Object.assign(Object.create(song), { patterns: plan.patterns, cues: plan.cues,
      tickRate: plan.tickRate ?? song.tickRate, bpm: plan.bpm ?? song.bpm, numVoices: plan.numVoices ?? song.numVoices });
    if (!fits(s) || s.lastUsedCue() >= orders) continue;
    tried++;
    // (Rows a speed cannot say the length of, or a pattern loop with no lane to
    // say it, would throw the song out of time; and a tick a row leaves nothing
    // to slide or delay by. Long ticks round a note off its beat.)
    const lost = Math.max(0, notes - soundingNotes(s));
    const bad = lost + plan.coarse + (oneCommand ? crowding(s, doc.instruments) : 0) +
      (Math.abs(songTime(s) / time - 1) > 2 * SHORTEN_TEMPO_TOLERANCE || plan.loopsOff > 0 ? notes : 0) +
      (s.tickRate < 2 && song.tickRate >= 2 ? (oneCommand ? tickCommands(song) : notes) : 0);
    if (best === null || bad < best.bad) best = { n, s, bad, lost };
    if (bad === 0) break;
  }
  if (best === null) return { doc, fold: null };
  const view = Object.create(doc);
  view.songs = doc.songs.map((s, i) => (i === songIndex ? best.s : s));
  if (laneCount > doc.channelCount) view.is64Channel = true; // the notes that found no room in their lane may stand past the 32nd
  return { doc: view, fold: { n: best.n, bpm: song.bpm, to: best.s.bpm, was: song.tickRate, speed: best.s.tickRate, lost: best.lost } };
}
