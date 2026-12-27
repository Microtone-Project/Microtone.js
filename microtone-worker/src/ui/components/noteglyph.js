// Note glyphs for the DOM editors — a note spelled exactly as the grids spell
// it, as ordinary text in the grids' font.
//
// The pattern and timeline grids spell every note through cellpaint.js, so a
// note reads in the SONG's notation: 24-TET's demisharps, Kite's tick marks,
// Shi'er lü's ideographs, and the off-grid yellow when a pitch sits between
// two degrees. The DOM editors had no way to say that and spelled their notes
// with notenames.js's noteToStr, which is 12-EDO by construction — so a
// metainstrument's layers read "C-4" in a song that has never heard of C.
//
// Every mark of a note cell is a character of Motif Grid, or of Motif Notes in
// a note's name (cellpaint.js noteCellText), so a note here is a span of text
// in --cv-font with its name in --note-font: it sits on the line's baseline, takes the line's size and the theme's colours, and is read
// by a screen reader as what it is. Styling: .note-glyph in css/microtone.css.

import { noteCellText } from "../cellpaint.js";
import { rangeBoundsOpen } from "../notenames.js";

/**
 * A span holding `items` left to right: a NUMBER is a note word, spelled as a
 * note cell in `preset`'s notation; a STRING is a literal separator, dim.
 * `wide`: spell each note as a format-3 grid cell does — a ¾-cell prefix
 * (`.ng-prefix`, blank but for a Kite note's tick or a raw pitch's octave
 * digit) before the four cells, so
 * Kite's accidental takes two cells as every other notation's does.
 */
export function noteRun(items, preset, { wide = false } = {}) {
  const run = document.createElement("span");
  run.className = "note-glyph";
  for (const item of items) {
    const part = document.createElement("span");
    if (typeof item === "number") {
      const { text, ink, faint, name, glyphs, tick, octave, spelled } = noteCellText(item, preset, false, wide);
      part.className = "ng-note" + (wide ? " ng-wide" : "") + (spelled ? " ng-spelled" : "") +
        (ink === "note" ? "" : ` ng-${ink}`) + (faint ? " ng-faint" : "");
      let body = text;
      if (name || glyphs) {
        // Motif Notes, or a four-cell Kite note's marks: at --weight-note.
        body = document.createElement("span");
        body.className = name ? "ng-name" : "ng-mark";
        body.textContent = text;
      }
      // A spelled note is its name across the whole cell, prefix and all.
      if (spelled) part.textContent = text;
      else if (wide) {
        const pre = document.createElement("span");
        // A raw pitch's octave digit is in Motif Transport, as the grids paint it.
        pre.className = "ng-prefix" + (octave !== undefined ? " ng-octave" : tick ? " ng-mark" : "");
        pre.textContent = tick ?? octave ?? "";
        part.append(pre, body);
      } else part.append(body);
    } else {
      part.className = "ng-sep";
      part.textContent = item;
    }
    run.appendChild(part);
  }
  return run;
}

/** One note, in the song's notation (`opts` as noteRun's). */
export function noteGlyph(note, preset, opts) {
  return noteRun([note], preset, opts);
}

/**
 * A note RANGE, in the song's notation — the glyph counterpart of
 * notenames.js rangeToStr, and it collapses open bounds exactly as that does:
 * a range open at both ends is the translated "whole range" and spells no
 * notes at all, so `wholeText` is passed in rather than looked up here.
 */
export function rangeGlyph(lo, hi, preset, wholeText) {
  const { openLo, openHi } = rangeBoundsOpen(lo, hi);
  if (openLo && openHi) return noteRun([wholeText], preset);
  if (openLo) return noteRun(["~", hi], preset);
  if (openHi) return noteRun([lo, "~"], preset);
  return noteRun([lo, "‥", hi], preset);
}
