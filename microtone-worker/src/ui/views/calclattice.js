// The picture in the Temper tool (item 530): the ratios of two primes on a
// plane, one across and one up, octaves left out (src/calc/plane.js).
//
// A cell carries the NAME OF ITS NOTE, the simplest ratio that is the same note:
// solid where the cell is that ratio itself, pale where it is the note again by
// another name. An arrow is a comma, from 1/1 to where 1/1 comes again. The
// note that is being looked at is lit wherever it stands.
//
// A cell is picked with a press, or with the arrow keys from the one picked
// last. The picture is built once for a temperament and only lit after that.

import { t } from "../i18n.js";
import { rowText } from "../../calc/temper.js";
import { noteOf, placeOf, plane, sizesOf } from "../../calc/plane.js";
import { el, cents, svg } from "./calcparts.js";

/** A cell, in the picture's own units, and the room between two. */
const W = 46, H = 34, GAP = 2;
/** The longest name there is room for: past it only the tooltip has it. */
const MOST_LETTERS = 7;
const ONE = "1/1";
const named = (text) => (text === "1" ? ONE : text);

export class LatticePicture {
  /** @param onPick (row) → a cell was picked: the interval it is */
  constructor(onPick) {
    this.onPick = onPick;
    this.svg = svg("svg", { class: "calc-lattice", role: "img", tabindex: "0" });
    this.el = el("div", "calc-scroll-x", this.svg);
    this.plane = null;
    this._for = "";
    this.svg.addEventListener("click", (e) => {
      const i = e.target.closest?.("[data-cell]")?.dataset.cell;
      if (i !== undefined) this._pick(this.plane.cells[Number(i)]);
    });
    this.svg.addEventListener("keydown", (e) => {
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [];
      if (dx === undefined || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation(); // they are the song cursor's elsewhere
      const { x, y } = this.at ?? { x: 0, y: 0 }, cell = this._cell(x + dx, y + dy);
      if (cell) this._pick(cell);
    });
  }

  _cell(x, y) { return this.plane.cells.find((c) => c.x === x && c.y === y); }
  _pick(cell) {
    this.at = cell; // of the places its note has, this one
    this.onPick(cell.row);
  }

  /** Show `temperament`, its number `across` across and `up` up. */
  show(temperament, across, up) {
    this.temperament = temperament;
    this.across = across;
    this.up = up;
    const { basis, normal } = temperament, key = [basis.map((b) => b.text).join("."), normal.join(";"), across, up, t("calc.temper.picture")].join("|");
    if (this._for === key) return;
    this._for = key;
    this.at = null;
    this._draw(plane(temperament, across, up));
  }

  _draw(p) {
    this.plane = p;
    const { basis } = this.temperament, columns = 2 * p.x + 1, over = p.y === 0 ? BOW.across : 0; // a lone row has none above to bow into
    this.svg.setAttribute("viewBox", `${-(p.x + 0.5) * W} ${-(p.y + 0.5) * H - over} ${columns * W} ${(2 * p.y + 1) * H + over}`);
    this.svg.style.setProperty("--n", columns);
    this.svg.setAttribute("aria-label", t("calc.temper.picture", { across: basis[this.across].text, up: this.up === null ? "" : basis[this.up].text }));
    const boxes = svg("g"), names = svg("g", { class: "names" });
    this.marks = p.cells.map((c, i) => {
      const cx = c.x * W, cy = -c.y * H, kind = `${c.own ? "own" : "again"}${c.x === 0 && c.y === 0 ? " first" : ""}`;
      const ratio = named(rowText(c.row, basis, "⟩")), name = named(c.name), size = cents(sizesOf(this.temperament, c.row).cents);
      const box = svg("rect", { x: cx - W / 2 + GAP, y: cy - H / 2 + GAP, width: W - 2 * GAP, height: H - 2 * GAP, class: kind, "data-cell": i },
        c.own ? `${ratio} · ${size}` : t("calc.temper.again", { ratio, name, size }));
      const text = svg("text", { x: cx, y: cy, class: `${kind}${name.length > 5 ? " long" : ""}` });
      text.textContent = name.length <= MOST_LETTERS ? name : "…";
      boxes.append(box);
      names.append(text);
      return [box, text];
    });
    this.svg.replaceChildren(boxes, ...p.commas.filter((c) => c.inside).map(arrow), names);
    this._scroll();
  }

  /** Where the picture is wider than the panel: what lies between the commas'
   *  ends in the middle, and 1/1 in sight whatever they are. */
  _scroll() {
    const room = this.el.clientWidth, all = this.el.scrollWidth, cell = all / (2 * this.plane.x + 1);
    if (all <= room) return;
    const ends = [0, ...this.plane.commas.filter((c) => c.inside).map((c) => c.x)], middle = (Math.min(...ends) + Math.max(...ends)) / 2;
    const far = Math.max(0, room / 2 - cell);
    this.el.scrollLeft = (all - room) / 2 + Math.max(-far, Math.min(far, middle * cell));
  }

  /** Light the note that the interval `row` is, or none (null). */
  light(row) {
    const note = row && noteOf(this.temperament, row), place = row && placeOf(row, this.across, this.up);
    if (place) this.at = this._cell(place.x, place.y) ?? this.at;
    this.plane.cells.forEach((c, i) => {
      const on = c.note === note, here = on && place !== null && c.x === place.x && c.y === place.y;
      for (const m of this.marks[i]) { m.classList.toggle("on", on); m.classList.toggle("here", here); }
    });
  }
}

/** How far an arrow bows out that would else run through every name on its way. */
const BOW = { across: 14, up: 9 };

/** From the edge of 1/1 to the edge of the cell a comma ends on: straight, or
 *  along a row or a column in a bow beside it. */
function arrow({ x, y, text }) {
  const dx = x * W, dy = -y * H, half = [W / 2 - GAP, H / 2 - GAP];
  // [from, out of it, into the end, end], each a point.
  let from, out, into, end;
  if (x === 0) {
    [from, end] = [[half[0], 0], [half[0], dy]];
    [out, into] = [from, end].map(([a, b]) => [a + BOW.up, b]);
  } else if (y === 0) {
    [from, end] = [[0, -half[1]], [dx, -half[1]]];
    [out, into] = [from, end].map(([a, b]) => [a, b - BOW.across]);
  } else {
    const part = Math.min(half[0] / Math.abs(dx), half[1] / Math.abs(dy));
    [from, end] = [[dx * part, dy * part], [dx * (1 - part), dy * (1 - part)]];
    [out, into] = [from, end];
  }
  const tail = into === end ? from : into, long = Math.hypot(end[0] - tail[0], end[1] - tail[1]), u = [(end[0] - tail[0]) / long, (end[1] - tail[1]) / long];
  const head = into === end ? 8 : 6, wide = into === end ? 4 : 3.5, at = ([a, b]) => `${a.toFixed(2)} ${b.toFixed(2)}`;
  const neck = [end[0] - u[0] * head, end[1] - u[1] * head], side = (k) => [neck[0] - u[1] * wide * k, neck[1] + u[0] * wide * k];
  const g = svg("g", { class: "comma" }, text);
  g.append(svg("path", { d: `M ${at(from)} C ${at(out)} ${at(into === end ? neck : into)} ${at(neck)}`, class: "shaft" }), svg("path", { d: `M ${at(end)} L ${at(side(1))} L ${at(side(-1))} Z`, class: "head" }));
  return g;
}
