"""Motif Mono's terminal signs: the arrows, shapes, dingbats, keyboard and
mathematical signs that command-line programs write between words, code page
437's own pictures and Greek letters, and the names of the control codes.

They are drawn as Motif's musical symbols are (symbols.py): centre lines
stroked with an elliptical nib whose axes are the letters' stem and bar at
that weight, times [terminal] weight. Shapes that are filled are the same at
every weight; what is hollow keeps its outer edge and thickens inwards.

Arrows and shapes are centred on MID, the middle of the terminal's cell, where
the box lines run: an arrow head after a line of ─ continues it. The signs of
mathematics stand on the baseline and reach the x-height, as Chivo's own + and
< do, and slant in the italic with the letters; arrows and shapes do not.
"""

import math

from fontTools.cu2qu import curve_to_quadratic

from .cells import W, C, glyph_name
from .geometry import superellipse, superellipse_arc, unit, sub, add, mul, line_x_line
from .stroke import Nib, stroke, polygon, orient, sample, cubic
from .varglyph import VarGlyph, MASTERS, translate, transform

MID = 345          # the middle of the cell (cells.py Cell.mid): the box lines' height
AXIS = 255         # the middle of Chivo's + and < and =
XH, CAP = 511, 686
TAU = 2 * math.pi


class Sign:
    """One weight master's nibs. The letters grow heavier than a sign can on
    the same cell (Chivo's own + stops at three quarters of a Black stem), so
    a sign's nib has a most, and what is drawn small has a lower one."""

    def __init__(self, t, stems, weight):
        full = Nib(stems.v(t) / 2, stems.h(t) / 2)
        self._full = full.scaled(weight)
        self.nib = self.thin(150)
        self.arrow = self.thin(122)
        self.letter = full

    def thin(self, most):
        """The nib, no thicker than `most` units."""
        return self._full.scaled(min(1.0, most / (2 * self._full.a)))

    def bold(self, scale, most=200):
        return self._full.scaled(min(scale, most / (2 * self._full.a)))

    def greek(self, stem=400, bar=400):
        """The letters' nib, for a letter with room for no more than this."""
        return Nib(min(self.letter.a, stem / 2), min(self.letter.b, bar / 2))


# ── strokes and shapes ──────────────────────────────────────────────────────

def line(nib, *points, start="butt", end="butt"):
    return stroke(list(points), nib, start, end)


def level(nib, x0, x1, y):
    return line(nib, (x0, y), (x1, y))


def upright(nib, x, y0, y1):
    return line(nib, (x, y0), (x, y1))


def solid(*points):
    return [polygon(points)]


def disc(x, y, rx, ry=None, hole=False):
    ry = ry or rx
    return [superellipse(x - rx, y - ry, x + rx, y + ry, 2.0, clockwise=not hole)]


def ring(nib, x, y, rx, ry=None, n=2.0):
    """An ellipse (or superellipse) thickened inwards from its outer edge."""
    ry = ry or rx
    return [superellipse(x - rx, y - ry, x + rx, y + ry, n),
            superellipse(x - rx + 2 * nib.a, y - ry + 2 * nib.b, x + rx - 2 * nib.a, y + ry - 2 * nib.b, n,
                         clockwise=False)]


def hollow(nib, *points):
    """A polygon thickened inwards from its outer edge."""
    outer = polygon(points)
    pts = [(x, y) for x, y, _ in outer]
    n = len(pts)
    sides = []
    for i in range(n):
        d = unit(sub(pts[(i + 1) % n], pts[i]))
        sides.append((sub(pts[i], mul(nib.off(d), 2)), d))
    inner = [line_x_line(*sides[i - 1], *sides[i]) for i in range(n)]
    return [outer, polygon(inner, clockwise=False)]


def box(x, y, half, high=None):
    high = high or half
    return [(x - half, y - high), (x - half, y + high), (x + half, y + high), (x + half, y - high)]


def curve(x, y, rx, ry, a, b, steps=16):
    """Nodes along an ellipse from angle a to b, in degrees."""
    def fn(t):
        r = math.radians(t)
        return x + rx * math.cos(r), y + ry * math.sin(r)
    return sample(fn, a, b, steps)


def path(d):
    """A filled contour from an SVG-like path of absolute M, L and C commands."""
    out, at = [], None
    tokens = d.replace(",", " ").split()
    i = 0
    while i < len(tokens):
        cmd = tokens[i]
        n = {"M": 2, "L": 2, "C": 6}[cmd]
        v = [float(x) for x in tokens[i + 1:i + 1 + n]]
        i += 1 + n
        p = (v[-2], v[-1])
        if cmd == "C":
            quad = curve_to_quadratic([at, (v[0], v[1]), (v[2], v[3]), p], 1.0)
            out += [(x, y, False) for x, y in quad[1:-1]]
        out.append((p[0], p[1], True))
        at = p
    if out[0][:2] == out[-1][:2]:
        out.pop()
    return [orient(out, True)]


def holes(outline):
    return [orient(c, False) for c in outline]


def mirrored(outline, x=C):
    return [orient([(2 * x - px, y, on) for px, y, on in c], _clockwise(c)) for c in outline]


def flipped(outline, y=MID):
    return [orient([(x, 2 * y - py, on) for x, py, on in c], _clockwise(c)) for c in outline]


def _clockwise(contour):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(contour, contour[1:] + contour[:1])) < 0


def star(points, outer, inner, x=C, y=MID, turn=90.0):
    pts = []
    for i in range(2 * points):
        r, a = (outer, inner)[i % 2], math.radians(turn - 180.0 * i / points)
        pts.append((x + r * math.cos(a), y + r * math.sin(a)))
    return pts


def spokes(count, tip, root, reach, x=C, y=MID, hub=0.0, turn=90.0):
    """`count` arms from the middle, `root` wide there and `tip` at the end."""
    out = []
    for i in range(count):
        a = math.radians(turn - 360.0 * i / count)
        d, n = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        at = lambda along, w: (x + d[0] * along + n[0] * w, y + d[1] * along + n[1] * w)  # noqa: E731
        out.append(polygon([at(hub, -root / 2), at(hub, root / 2), at(reach, tip / 2), at(reach, -tip / 2)]))
    return out


# ── arrows ──────────────────────────────────────────────────────────────────

L, R = 40, 560             # where an arrow's ink ends, left and right
LOW, HIGH = MID - 345, MID + 345


def head(nib, tip, d, leg, spread=1.0):
    """A chevron whose ink ends at `tip`, pointing along d; and its apex."""
    p = sub(tip, mul(d, nib.reach(d)))
    n = (-d[1], d[0])
    back = sub(p, mul(d, leg))
    a, b = add(back, mul(n, leg * spread)), sub(back, mul(n, leg * spread))
    return stroke([a, (*p, "flat"), b], nib), p


def arrow(nib, tail, tip, leg=185, tail_head=False, both=0, spread=1.0):
    """A shaft with a head at `tip`, and one at `tail` if asked. `both` puts a
    second chevron that far behind the first."""
    d = unit(sub(tip, tail))
    out, p = head(nib, tip, d, leg, spread)
    q = tail
    if tail_head:
        more, q = head(nib, tail, mul(d, -1), leg, spread)
        out += more
    if both:
        out += head(nib, sub(tip, mul(d, both)), d, leg, spread)[0]
    return out + stroke([q, p], nib)


EAST, NORTH, WEST, SOUTH = ((L, MID), (R, MID)), ((C, LOW), (C, HIGH)), ((R, MID), (L, MID)), ((C, HIGH), (C, LOW))


def _simple(ends, **kw):
    return lambda c: arrow(c.arrow, *ends, **kw)


def _diagonal(sx, sy):
    def draw(c):
        a = (C - sx * 225, MID - sy * 225)
        tip = (C + sx * 235, MID + sy * 235)
        p = (tip[0] - sx * c.arrow.a, tip[1] - sy * c.arrow.b)
        return stroke([(p[0] - sx * 300, p[1]), p, (p[0], p[1] - sy * 300)], c.arrow) + stroke([a, p], c.arrow)
    return draw


def _barred(ends, at_tip):
    """An arrow against a bar, at its tip or at its tail."""
    def draw(c):
        a, b = ends
        d = unit(sub(b, a))
        n = (-d[1], d[0])
        half = c.arrow.reach(d)
        bar = sub(b, mul(d, half)) if at_tip else add(a, mul(d, half))
        out = stroke([sub(bar, mul(n, 200)), add(bar, mul(n, 200))], c.arrow)
        if at_tip:
            return out + arrow(c.arrow, a, sub(b, mul(d, 2 * half + 25)), 170)
        return out + arrow(c.arrow, bar, b, 170)
    return draw


def _double(ends, tail_head=False):
    """⇒ and its family: two shafts, which end inside the head."""
    def draw(c):
        a, b = ends
        d = unit(sub(b, a))
        n = (-d[1], d[0])
        level_both = tail_head and d[0]  # two heads leave the shafts little of the cell's width
        if level_both:
            a, b = (10, MID), (590, MID)
        nib = c.thin(95 if level_both else 120)
        leg, off = (165, 80) if level_both else (235, 90)
        spread = 1.3 if level_both else 1.0
        out, p = head(nib, b, d, leg, spread)
        q = a
        if tail_head:
            more, q = head(nib, a, mul(d, -1), leg, spread)
            out += more
            q = add(q, mul(d, off))
        for s in (-off, off):
            out += stroke([add(q, mul(n, s)), add(sub(p, mul(d, off)), mul(n, s))], nib)
        return out
    return draw


def _dashed(ends):
    def draw(c):
        a, b = ends
        d = unit(sub(b, a))
        out, p = head(c.arrow, b, d, 185)
        span = math.dist(a, p)
        for s, e in ((0.0, 0.20), (0.36, 0.56), (0.72, 1.0)):
            out += stroke([add(a, mul(d, span * s)), add(a, mul(d, span * e))], c.arrow)
        return out
    return draw


def _pair(first, second):
    """Two small arrows side by side; each is True when it points up or right."""
    def draw(c, vertical):
        nib, out = c.thin(95), []
        for off, forward in ((150, first), (-150, second)):
            if vertical:
                ends = ((C - off, LOW + 40), (C - off, HIGH - 40))
            else:
                ends = ((L, MID + off), (R, MID + off))
            out += arrow(nib, *(ends if forward else ends[::-1]), leg=125)
        return out
    return draw


def _hooked(c):
    """↩"""
    x, r = 400, 130
    nodes = [(80, 235), (x, 235)] + [(*p[:2], "smooth") for p in curve(x, 235 + r, r, r, -90, 90)[1:-1]] + [(250, 235 + 2 * r)]
    out, p = head(c.arrow, (L, 235), (-1, 0), 165)
    nodes[0] = p
    return stroke(nodes, c.arrow) + out


def _cornered(c):
    """↵: down from the top right, then to the left."""
    out, p = head(c.arrow, (L, 200), (-1, 0), 180)
    x = R - 20 - c.arrow.a
    return stroke([(x, 600), (x, 200), p], c.arrow) + out


def _over_and_down(c):
    """↴: to the right from the left, then down."""
    out, p = head(c.arrow, (430, 60), (0, -1), 160)
    return stroke([(30, 560), (430, 560), p], c.arrow) + out


def _elbow(c):
    """↱: up from the bottom left, then to the right."""
    out, p = head(c.arrow, (R, 500), (1, 0), 175)
    x = 110 + c.arrow.a
    return stroke([(x, 20), (x, 500), p], c.arrow) + out


def _around(c):
    """↻: an open circle, clockwise from the right, its head at the upper right."""
    nib, r, y, end = c.thin(105), 225, MID - 5, math.radians(48)
    nodes = curve(C, y, r, r, -8, 48 - 360, 40)
    p, d = (C + r * math.cos(end), y + r * math.sin(end)), (math.sin(end), -math.cos(end))
    return stroke(nodes, nib) + head(nib, add(p, mul(d, nib.reach(d))), d, 150)[0]


def _over(c):
    """↷: over the top, clockwise, down to a head at the right."""
    out, p = head(c.arrow, (R - 95, 130), (0, -1), 160)
    r = (p[0] - 95) / 2
    nodes = curve(p[0] - r, 330, r, 210, 180, 0)
    return stroke(nodes + [p], c.arrow) + out


def block_arrow(d, long=520, wide=520, shaft=230, neck=260):
    """An arrow with a body, as a polygon pointing along d."""
    n = (-d[1], d[0])
    at = lambda along, across: (C + d[0] * along + n[0] * across, MID + d[1] * along + n[1] * across)  # noqa: E731
    tail, tip = -long / 2, long / 2
    return [at(tail, -shaft / 2), at(tail, shaft / 2), at(tip - neck, shaft / 2), at(tip - neck, wide / 2),
            at(tip, 0), at(tip - neck, -wide / 2), at(tip - neck, -shaft / 2)]


RIGHT, UP, LEFT, DOWN = (1, 0), (0, 1), (-1, 0), (0, -1)


def _hollow_arrow(d, bar=False):
    def draw(c):
        nib = c.thin(80)
        if not bar:
            return hollow(nib, *block_arrow(d, 560, 540, 240, 280))
        arrow_ = translate(hollow(nib, *block_arrow(d, 430, 540, 240, 270)), 0, 85)
        return arrow_ + hollow(nib, (C - 120, 30), (C - 120, 170), (C + 120, 170), (C + 120, 30))
    return draw


ARROWS = {
    0x2190: _simple(WEST), 0x2191: _simple(NORTH), 0x2192: _simple(EAST), 0x2193: _simple(SOUTH),
    0x2194: lambda c: arrow(c.thin(100), (15, MID), (585, MID), 130, tail_head=True), 0x2195: _simple(NORTH, tail_head=True),
    0x2196: _diagonal(-1, 1), 0x2197: _diagonal(1, 1), 0x2198: _diagonal(1, -1), 0x2199: _diagonal(-1, -1),
    0x219E: _simple(WEST, leg=165, both=165), 0x219F: _simple(NORTH, both=190),
    0x21A0: _simple(EAST, leg=165, both=165), 0x21A1: _simple(SOUTH, both=190),
    0x21A4: _barred(WEST, False), 0x21A5: _barred(NORTH, False),
    0x21A6: _barred(EAST, False), 0x21A7: _barred(SOUTH, False),
    0x21A8: lambda c: arrow(c.arrow, (C, LOW + 150), (C, HIGH), 160, tail_head=True) + level(c.arrow, 110, 490, LOW + c.arrow.b),
    0x21A9: _hooked, 0x21AA: lambda c: mirrored(_hooked(c)),
    0x21B0: lambda c: mirrored(_elbow(c)), 0x21B1: _elbow,
    0x21B2: lambda c: mirrored(flipped(_elbow(c))), 0x21B3: lambda c: flipped(_elbow(c)),
    0x21B4: _over_and_down, 0x21B5: _cornered,
    0x21B6: lambda c: mirrored(_over(c)), 0x21B7: _over,
    0x21BA: lambda c: mirrored(_around(c)), 0x21BB: _around,
    0x21C4: lambda c: _pair(True, False)(c, False), 0x21C5: lambda c: _pair(True, False)(c, True),
    0x21C6: lambda c: _pair(False, True)(c, False), 0x21C7: lambda c: _pair(False, False)(c, False),
    0x21C8: lambda c: _pair(True, True)(c, True), 0x21C9: lambda c: _pair(True, True)(c, False),
    0x21CA: lambda c: _pair(False, False)(c, True),
    0x21D0: _double(WEST), 0x21D1: _double(NORTH), 0x21D2: _double(EAST), 0x21D3: _double(SOUTH),
    0x21D4: _double(EAST, True), 0x21D5: _double(NORTH, True),
    0x21E0: _dashed(WEST), 0x21E1: _dashed(NORTH), 0x21E2: _dashed(EAST), 0x21E3: _dashed(SOUTH),
    0x21E4: _barred(WEST, True), 0x21E5: _barred(EAST, True),
    0x21E6: _hollow_arrow(LEFT), 0x21E7: _hollow_arrow(UP), 0x21E8: _hollow_arrow(RIGHT), 0x21E9: _hollow_arrow(DOWN),
    0x21EA: _hollow_arrow(UP, bar=True),
    0x2B05: lambda c: solid(*block_arrow(LEFT)), 0x2B06: lambda c: solid(*block_arrow(UP)),
    0x2B07: lambda c: solid(*block_arrow(DOWN)), 0x27A1: lambda c: solid(*block_arrow(RIGHT)),
    0x2794: lambda c: solid(*block_arrow(RIGHT, 530, 420, 90, 210)),
    0x279C: lambda c: solid(*block_arrow(RIGHT, 530, 460, 150, 230)),
    0x27A4: lambda c: solid((L + 10, MID - 235), (L + 130, MID), (L + 10, MID + 235), (R, MID)),
    0x27A6: lambda c: solid(*[(x, y) for x, y in
                              ((60, 560), (60, 330), (110, 220), (210, 180), (330, 180), (330, 80), (560, 285),
                               (330, 490), (330, 390), (240, 390), (190, 430), (190, 560))]),
}


# ── geometric shapes ────────────────────────────────────────────────────────

SQ = 245                   # half the side of ■
_TRI = {"up": UP, "right": RIGHT, "down": DOWN, "left": LEFT}


def triangle(d, high, base, x=C, y=MID):
    """Pointing along d, `high` from base to tip, centred on (x, y)."""
    n = (-d[1], d[0])
    b = (x - d[0] * high / 2, y - d[1] * high / 2)
    return [add(b, mul(n, base / 2)), sub(b, mul(n, base / 2)), (x + d[0] * high / 2, y + d[1] * high / 2)]


def _triangles():
    """▲ △ ▴ ▵, and so round the compass; ► ▻ ◄ ◅ are flatter."""
    out = {}
    for first, way in ((0x25B2, "up"), (0x25B6, "right"), (0x25BC, "down"), (0x25C0, "left")):
        d = _TRI[way]
        large, small = triangle(d, 480, 530), triangle(d, 280, 310)
        out[first] = lambda c, p=large: solid(*p)
        out[first + 1] = lambda c, p=large: hollow(c.thin(95), *p)
        out[first + 2] = lambda c, p=small: solid(*p)
        out[first + 3] = lambda c, p=small: hollow(c.thin(48), *p)
    for first, way in ((0x25BA, "right"), (0x25C4, "left")):
        flat = triangle(_TRI[way], 520, 380)
        out[first] = lambda c, p=flat: solid(*p)
        out[first + 1] = lambda c, p=flat: hollow(c.thin(72), *p)
    for cp, way in ((0x23F4, "left"), (0x23F5, "right"), (0x23F6, "up"), (0x23F7, "down")):
        out[cp] = lambda c, p=triangle(_TRI[way], 400, 440): solid(*p)
    return out


def frame(c, x=C, y=MID, half=SQ, high=None):
    return hollow(c.thin(110), *box(x, y, half, high))


def _hatched(rows=0, columns=0):
    def draw(c):
        nib = c.thin(48)
        out = hollow(nib, *box(C, MID, SQ))
        for n, across in ((rows, True), (columns, False)):
            for i in range(1, n + 1):
                at = -SQ + 2 * SQ * i / (n + 1)
                out += level(nib, C - SQ, C + SQ, MID + at) if across else upright(nib, C + at, MID - SQ, MID + SQ)
        return out
    return draw


def _hatched_across(falling, rising):
    def draw(c):
        nib = c.thin(48)
        out = hollow(nib, *box(C, MID, SQ))
        q = SQ - nib.a
        for on, sign in ((falling, -1), (rising, 1)):
            if on:
                for k in (-1, 0, 1):
                    s = k * q
                    a = (-q, -q + s) if s >= 0 else (-q - s, -q)
                    b = (q - s, q) if s >= 0 else (q, q + s)
                    out += line(nib, (C + sign * a[0], MID + a[1]), (C + sign * b[0], MID + b[1]))
        return out
    return draw


def half_disc(x, y, r, side, hole=False):
    """The half of a disc on `side`."""
    a = {"right": 90.0, "up": 180.0, "left": 270.0, "down": 360.0}[side]
    return [orient(superellipse_arc(x, y, r, r, 2.0, a, a - 180.0), not hole)]


def pie(x, y, r, start, sweep):
    """A slice of a disc, clockwise from `start` degrees."""
    return [orient([(x, y, True)] + superellipse_arc(x, y, r, r, 2.0, start, start - sweep), True)]


def _arc(start, end):
    """Part of the edge of ○, as heavy as ○ is."""
    def draw(c):
        nib = c.thin(115)
        return stroke(curve(C, MID, DISC - nib.a, DISC - nib.b, start, end, 24), nib)
    return draw


DISC = 255
_circle = lambda c, r=DISC: ring(c.thin(115), C, MID, r)  # noqa: E731


def _dotted_circle(c):
    out = []
    for i in range(12):
        a = TAU * i / 12
        out += disc(C + 235 * math.cos(a), MID + 235 * math.sin(a), 18 + c.nib.a * 0.35)
    return out


def _striped_circle(c):
    nib, out = c.thin(70), _circle(c)
    for dx in (-110, 0, 110):
        h = math.sqrt(230 ** 2 - dx ** 2)
        out += upright(nib, C + dx, MID - h, MID + h)
    return out


def _inverse(top, bottom, inner):
    """◘ ◙: the whole cell inked but for a disc or a ring; ◚ ◛ are its halves."""
    def draw(c):
        out = solid((0, bottom), (0, top), (W, top), (W, bottom))
        return out + inner(c)
    return draw


def _quartered(square, corner):
    """◰…◳ ◴…◷: a square or a circle with one quarter marked off."""
    sx, sy = corner

    def draw(c):
        nib = c.thin(80)
        out = hollow(nib, *box(C, MID, SQ)) if square else ring(nib, C, MID, DISC)
        reach = SQ if square else DISC
        end = reach - nib.a
        return out + stroke([(C + sx * end, MID), (C, MID), (C, MID + sy * end)], nib)
    return draw


def _corner_triangle(sx, sy):
    return [(C + sx * SQ, MID + sy * SQ), (C - sx * SQ, MID + sy * SQ), (C + sx * SQ, MID - sy * SQ)]


SHAPES = {
    0x25A0: lambda c: solid(*box(C, MID, SQ)), 0x25A1: frame,
    0x25A2: lambda c: ring(c.thin(110), C, MID, SQ, SQ, 5.0),
    0x25A3: lambda c: hollow(c.thin(70), *box(C, MID, SQ)) + solid(*box(C, MID, 110)),
    0x25A4: _hatched(rows=4), 0x25A5: _hatched(columns=4), 0x25A6: _hatched(rows=3, columns=3),
    0x25A7: _hatched_across(True, False), 0x25A8: _hatched_across(False, True), 0x25A9: _hatched_across(True, True),
    0x25AA: lambda c: solid(*box(C, MID, 130)), 0x25AB: lambda c: hollow(c.thin(75), *box(C, MID, 130)),
    0x25AC: lambda c: solid(*box(C, MID, 260, 105)), 0x25AD: lambda c: hollow(c.thin(75), *box(C, MID, 260, 125)),
    0x25AE: lambda c: solid(*box(C, MID, 130, 300)), 0x25AF: lambda c: hollow(c.thin(80), *box(C, MID, 150, 300)),
    0x25B0: lambda c: solid((30, MID - 110), (150, MID + 110), (570, MID + 110), (450, MID - 110)),
    0x25B1: lambda c: hollow(c.thin(70), (30, MID - 120), (150, MID + 120), (570, MID + 120), (450, MID - 120)),
    **_triangles(),
    0x25C6: lambda c: solid(*star(2, 330, 265)), 0x25C7: lambda c: hollow(c.thin(100), *star(2, 330, 265)),
    0x25C8: lambda c: hollow(c.thin(60), *star(2, 330, 265)) + solid(*star(2, 170, 137)),
    0x25C9: lambda c: ring(c.thin(70), C, MID, DISC) + disc(C, MID, 130),
    0x25CB: _circle, 0x25CC: _dotted_circle, 0x25CD: _striped_circle,
    0x25CE: lambda c: ring(c.thin(66), C, MID, DISC) + ring(c.thin(60), C, MID, 140),
    0x25CF: lambda c: disc(C, MID, DISC),
    0x25D0: lambda c: _circle(c) + half_disc(C, MID, DISC, "left"),
    0x25D1: lambda c: _circle(c) + half_disc(C, MID, DISC, "right"),
    0x25D2: lambda c: _circle(c) + half_disc(C, MID, DISC, "down"),
    0x25D3: lambda c: _circle(c) + half_disc(C, MID, DISC, "up"),
    0x25D4: lambda c: _circle(c) + pie(C, MID, DISC, 90, 90), 0x25D5: lambda c: _circle(c) + pie(C, MID, DISC, 90, 270),
    0x25D6: lambda c: half_disc(C + 120, MID, DISC, "left"), 0x25D7: lambda c: half_disc(C - 120, MID, DISC, "right"),
    0x25D8: _inverse(940, -250, lambda c: disc(C, MID, 150, hole=True)),
    0x25D9: _inverse(940, -250, lambda c: disc(C, MID, 230, hole=True) + disc(C, MID, 230 - 2 * c.thin(70).a)),
    0x25DA: _inverse(940, MID, lambda c: half_disc(C, MID, 230, "up", hole=True)
                     + half_disc(C, MID, 230 - 2 * c.thin(70).a, "up")),
    0x25DB: _inverse(MID, -250, lambda c: half_disc(C, MID, 230, "down", hole=True)
                     + half_disc(C, MID, 230 - 2 * c.thin(70).a, "down")),
    0x25DC: _arc(90, 180), 0x25DD: _arc(0, 90), 0x25DE: _arc(270, 360), 0x25DF: _arc(180, 270),
    0x25E0: _arc(180, 0), 0x25E1: _arc(180, 360),
    0x25E2: lambda c: solid(*_corner_triangle(1, -1)), 0x25E3: lambda c: solid(*_corner_triangle(-1, -1)),
    0x25E4: lambda c: solid(*_corner_triangle(-1, 1)), 0x25E5: lambda c: solid(*_corner_triangle(1, 1)),
    0x25E6: lambda c: ring(c.thin(80), C, MID, 135),
    0x25E7: lambda c: frame(c) + solid(*box(C - SQ / 2, MID, SQ / 2, SQ)),
    0x25E8: lambda c: frame(c) + solid(*box(C + SQ / 2, MID, SQ / 2, SQ)),
    0x25E9: lambda c: frame(c) + solid(*_corner_triangle(-1, 1)),
    0x25EA: lambda c: frame(c) + solid(*_corner_triangle(1, -1)),
    0x25EB: lambda c: hollow(c.thin(85), *box(C, MID, SQ)) + upright(c.thin(85), C, MID - SQ, MID + SQ),
    0x25EC: lambda c: hollow(c.thin(60), *triangle(UP, 480, 530)) + disc(C, MID - 85, 50),
    0x25ED: lambda c: hollow(c.thin(80), *triangle(UP, 480, 530)) + solid((C, 105), (C - 265, 105), (C, 585)),
    0x25EE: lambda c: hollow(c.thin(80), *triangle(UP, 480, 530)) + solid((C, 105), (C + 265, 105), (C, 585)),
    0x25EF: lambda c: ring(c.thin(115), C, MID, 295),
    0x25F0: _quartered(True, (-1, 1)), 0x25F1: _quartered(True, (-1, -1)),
    0x25F2: _quartered(True, (1, -1)), 0x25F3: _quartered(True, (1, 1)),
    0x25F4: _quartered(False, (-1, 1)), 0x25F5: _quartered(False, (-1, -1)),
    0x25F6: _quartered(False, (1, -1)), 0x25F7: _quartered(False, (1, 1)),
    0x25F8: lambda c: hollow(c.thin(80), *_corner_triangle(-1, 1)),
    0x25F9: lambda c: hollow(c.thin(80), *_corner_triangle(1, 1)),
    0x25FA: lambda c: hollow(c.thin(80), *_corner_triangle(-1, -1)),
    0x25FB: lambda c: hollow(c.thin(100), *box(C, MID, 195)), 0x25FC: lambda c: solid(*box(C, MID, 195)),
    0x25FF: lambda c: hollow(c.thin(80), *_corner_triangle(1, -1)),
    0x2B22: lambda c: solid(*star(3, 290, 290)),
    0x2B21: lambda c: hollow(c.thin(100), *star(3, 290, 290)),
}


# ── code page 437's pictures, music, ticks and stars ────────────────────────

HEART = ("M 300 85 C 210 175 40 290 40 440 C 40 540 110 595 180 595 C 235 595 280 565 300 515 "
         "C 320 565 365 595 420 595 C 490 595 560 540 560 440 C 560 290 390 175 300 85")
SPADE = ("M 300 640 C 230 530 45 420 45 270 C 45 185 105 135 170 135 C 215 135 255 155 280 190 "
         "C 275 130 250 85 205 50 L 395 50 C 350 85 325 130 320 190 C 345 155 385 135 430 135 "
         "C 495 135 555 185 555 270 C 555 420 370 530 300 640")


def _club(c):
    return (disc(C, 480, 135) + disc(165, 275, 135) + disc(435, 275, 135) + disc(C, 330, 80)
            + path("M 280 330 C 280 170 255 95 205 50 L 395 50 C 345 95 320 170 320 330 L 280 330"))


def _open_club(c):
    nib = c.thin(80)
    return (stroke(curve(C, 480, 120, 120, -50, 230, 28), nib) + stroke(curve(165, 275, 120, 120, 50, 330, 28), nib)
            + stroke(curve(435, 275, 120, 120, 130, -150, 28), nib) + upright(nib, C, 60, 360) + level(nib, 200, 400, 60 + nib.b))


def _open_heart(c):
    nib = c.thin(85)
    left = (cubic((300, 145), (225, 220), (85, 320), (85, 440)) + cubic((85, 440), (85, 515), (135, 552), (185, 552))[1:]
            + cubic((185, 552), (240, 552), (285, 520), (300, 440))[1:])
    nodes = [(x, y, "smooth" if 0 < i < len(left) - 1 else "flat") for i, (x, y, *_) in enumerate(left)]
    return stroke(nodes, nib) + mirrored(stroke(nodes, nib))


def _open_spade(c):
    nib = c.thin(80)
    left = (cubic((300, 570), (235, 470), (90, 390), (90, 275)) + cubic((90, 275), (90, 210), (130, 180), (180, 180))[1:]
            + cubic((180, 180), (235, 180), (285, 215), (300, 280))[1:])
    nodes = [(x, y, "smooth" if 0 < i < len(left) - 1 else "flat") for i, (x, y, *_) in enumerate(left)]
    return (stroke(nodes, nib) + mirrored(stroke(nodes, nib)) + upright(nib, C, 60, 290)
            + level(nib, 200, 400, 60 + nib.b))


def _face(filled):
    def draw(c):
        nib = c.thin(70)
        smile = stroke(curve(C, MID + 5, 135, 135, 205, 335), nib)
        eyes = disc(C - 95, MID + 85, 22 + nib.a * 0.5) + disc(C + 95, MID + 85, 22 + nib.a * 0.5)
        if filled:
            return disc(C, MID, 280) + holes(smile + eyes)
        return ring(nib, C, MID, 280) + smile + eyes
    return draw


def _sun(c):
    nib = c.thin(75)
    out = ring(nib, C, MID, 150)
    for i in range(8):
        a = TAU * i / 8
        d = (math.cos(a), math.sin(a))
        out += line(nib, (C + d[0] * 195, MID + d[1] * 195), (C + d[0] * 290, MID + d[1] * 290))
    return out


def _female(c):
    nib = c.thin(105)
    return ring(nib, C, 480, 205) + upright(nib, C, -20, 275 + nib.b) + level(nib, 140, 460, 120)


def _male(c):
    nib = c.thin(105)
    p = (560 - nib.a, 645 - nib.b)
    return (ring(nib, 235, 230, 200) + line(nib, (375, 385), p)
            + stroke([(p[0] - 220, p[1]), p, (p[0], p[1] - 220)], nib))


def _note_head(x, y, rx=112, ry=84):
    """A tilted oval, the same at every weight."""
    tilt = math.radians(20)
    return [[(x + px * math.cos(tilt) - py * math.sin(tilt), y + px * math.sin(tilt) + py * math.cos(tilt), on)
             for px, py, on in contour] for contour in disc(0, 0, rx, ry)]


def _stem(c, x, y0, y1):
    return upright(c.thin(70), x - c.thin(70).a, y0, y1)


def _crotchet(c):
    return _note_head(240, 90) + _stem(c, 350, 110, 690)


def _quaver(c):
    return _note_head(200, 90) + _stem(c, 310, 110, 690) + \
        path("M 300 690 C 310 560 470 520 455 300 C 420 400 370 430 300 450 L 300 690")


def _beamed(second):
    def draw(c):
        slope = lambda y: [(130, y - 40), (130, y + 65), (560, y + 125), (560, y + 20)]  # noqa: E731
        out = _note_head(115, 60, 100, 76) + _note_head(455, 120, 100, 76) + _stem(c, 212, 80, 580) + _stem(c, 552, 140, 640)
        bar = [(212 - 2 * c.thin(70).a, y) if x == 130 else (552, y) for x, y in slope(560)]
        out += solid(*bar)
        if second:
            out += solid(*[(x, y - 160) for x, y in bar])
        return out
    return draw


def _house(c):
    return hollow(c.thin(105), (70, 40), (70, 330), (300, 560), (530, 330), (530, 40))


def _tick(scale=1.0):
    def draw(c):
        nib = c.bold(scale) if scale > 1 else c.nib
        return stroke([(70, 300), (225, 130, "flat"), (530, 590)], nib)
    return draw


def _cross(reach, scale=1.0):
    def draw(c):
        nib = c.bold(scale) if scale > 1 else c.nib
        return line(nib, (C - reach, MID - reach), (C + reach, MID + reach)) + \
            line(nib, (C - reach, MID + reach), (C + reach, MID - reach))
    return draw


def _ballot(mark=None):
    def draw(c):
        out = hollow(c.thin(80), *box(C, MID, SQ))
        nib = c.thin(80)
        if mark == "tick":
            out += stroke([(165, 340), (270, 225, "flat"), (440, 480)], nib)
        elif mark == "cross":
            out += line(nib, (175, 220), (425, 470)) + line(nib, (175, 470), (425, 220))
        return out
    return draw


def _quote(flip, scale):
    """❮ ❯: the prompt's heavy chevron."""
    def draw(c):
        nib = c.bold(scale, 140 * scale)
        out = stroke([(170, MID + 300), (C + 130, MID, "flat"), (170, MID - 300)], nib, "hcut", "hcut")
        return mirrored(out) if flip else out
    return draw


def _warning(c):
    nib = c.thin(75)
    return (hollow(nib, (15, 60), (C, 640), (585, 60)) + solid((C - 14 - nib.a, 430), (C + 14 + nib.a, 430),
            (C + 4 + nib.a * 0.7, 250), (C - 4 - nib.a * 0.7, 250)) + disc(C, 178, 20 + nib.a * 0.7))


def _gear(c):
    teeth, out = 8, []
    for i in range(teeth):
        a = 90 - 360 * i / teeth
        for r, off in ((225, -15), (285, -9), (285, 9), (225, 15)):
            b = math.radians(a - off)
            out.append((C + r * math.cos(b), MID + r * math.sin(b)))
    return solid(*out) + disc(C, MID, 105, hole=True)


def _helm(c):
    nib = c.thin(65)
    out = ring(nib, C, MID, 200) + ring(nib, C, MID, 75)
    for i in range(8):
        a = TAU * i / 8
        d = (math.cos(a), math.sin(a))
        out += line(nib, (C + d[0] * 60, MID + d[1] * 60), (C + d[0] * 290, MID + d[1] * 290))
    return out


def _flag(filled):
    def draw(c):
        nib = c.thin(85)
        cloth = ((120, 330), (120, 650), (540, 490))
        return upright(nib, 120, 0, 686) + (solid(*cloth) if filled else hollow(nib, *cloth))
    return draw


def _trigram(c):
    nib = c.thin(120)
    return [r for y in (145, 345, 545) for r in level(nib, 50, 550, y)]


def _info(c):
    """ℹ: a letter i with feet, for messages that inform."""
    nib = c.greek(165, 140)
    return (disc(C - 5, 640, 40 + nib.a * 0.55) + stroke([(170, XH - nib.b), (C, XH - nib.b), (C, nib.b)], nib)
            + level(nib, 130, 470, nib.b))


def _replacement(c, tiny):
    return solid((C, 760), (R + 25, MID), (C, -70), (L - 25, MID)) + holes(tiny)


def _teardrops(count):
    """✢ ✻: arms that swell outwards."""
    return lambda c: spokes(count, 60 + c.nib.a * 0.9, 16, 280)


def _asterisk(count, width, reach, most):
    return lambda c: spokes(count, c.bold(width, most).a * 2, c.bold(width, most).a * 2, reach)


PICTURES = {
    0x263A: _face(False), 0x263B: _face(True), 0x263C: _sun, 0x2640: _female, 0x2642: _male,
    0x2660: lambda c: path(SPADE), 0x2663: _club, 0x2665: lambda c: path(HEART),
    0x2666: lambda c: solid(*star(2, 330, 240)), 0x2764: lambda c: path(HEART),
    0x2661: _open_heart, 0x2662: lambda c: hollow(c.thin(85), *star(2, 330, 250)),
    0x2664: _open_spade, 0x2667: _open_club,
    0x2669: _crotchet, 0x266A: _quaver, 0x266B: _beamed(False), 0x266C: _beamed(True),
    0x2302: _house,
    0x2610: _ballot(), 0x2611: _ballot("tick"), 0x2612: _ballot("cross"),
    0x2713: _tick(), 0x2714: _tick(1.6), 0x2715: _cross(215), 0x2716: _cross(205, 1.6),
    0x2717: _cross(235, 1.0), 0x2718: _cross(225, 1.6),
    0x276E: _quote(True, 1.35), 0x276F: _quote(False, 1.35), 0x2770: _quote(True, 1.8), 0x2771: _quote(False, 1.8),
    0x26A0: _warning, 0x2699: _gear, 0x2388: _helm, 0x2691: _flag(True), 0x2690: _flag(False), 0x2630: _trigram,
    0x2139: _info,
    0x2605: lambda c: solid(*star(5, 300, 118, y=MID - 25)), 0x2606: lambda c: hollow(c.thin(56), *star(5, 300, 125)),
    0x2726: lambda c: solid(*star(4, 310, 95)), 0x2727: lambda c: hollow(c.thin(56), *star(4, 310, 110)),
    0x271A: lambda c: spokes(4, 150, 150, 255), 0x272D: lambda c: solid(*star(5, 300, 118, y=MID - 25)),
    0x2722: _teardrops(4), 0x2731: _asterisk(6, 1.5, 270, 150), 0x2732: _asterisk(6, 0.7, 285, 90), 0x2733: _asterisk(8, 0.8, 285, 95),
    0x2734: lambda c: solid(*star(8, 295, 175)), 0x2736: lambda c: solid(*star(6, 300, 130)),
    0x2737: lambda c: solid(*star(8, 300, 125)), 0x2738: lambda c: solid(*star(8, 300, 175)),
    0x2739: lambda c: solid(*star(12, 300, 175)),
    0x273B: _teardrops(6), 0x273D: lambda c: spokes(6, 100 + c.nib.a, 24, 270),
}


# ── the keyboard and the machine ────────────────────────────────────────────

def _angle(up, y, half=190, high=190):
    """A chevron, for ⌃ and ⌄."""
    s = 1 if up else -1
    return lambda c: stroke([(C - half, y - s * high / 2), (C, y + s * high / 2, "flat"), (C + half, y - s * high / 2)], c.nib)


def _command(c):
    """⌘: a square whose sides run on into a loop at each corner."""
    nib = c.thin(78)
    q, r = 105, 82
    out = []
    for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
        x, y = C + sx * (q + r), MID + sy * (q + r)
        out += ring(nib, x, y, r + nib.a, r + nib.b)
    for s in (-1, 1):
        out += level(nib, C - q - r, C + q + r, MID + s * q) + upright(nib, C + s * q, MID - q - r, MID + q + r)
    return out


def _option(c):
    top, low = 560, 130
    return stroke([(30, top), (205, top), (400, low), (570, low)], c.nib) + level(c.nib, 375, 570, top)


def _alternative(c):
    """⎇: the PC's Alt."""
    return stroke([(30, 130), (205, 130), (400, 560), (570, 560)], c.nib) + level(c.nib, 375, 570, 130)


def _erase(flip, mark=True):
    def draw(c):
        nib = c.thin(75)
        out = hollow(nib, (15, MID), (175, MID + 200), (585, MID + 200), (585, MID - 200), (175, MID - 200))
        x, r = 365, 80
        out += line(nib, (x - r, MID - r), (x + r, MID + r)) + line(nib, (x - r, MID + r), (x + r, MID - r))
        return mirrored(out) if flip else out
    return draw


def _escape(c):
    """⎋: a broken circle with an arrow out of its upper left."""
    nib = c.thin(80)
    r = 235
    p = (75 + nib.a, 620 - nib.b)
    return (stroke(curve(330, 300, r, r, 100, -190, 32), nib) + line(nib, (330, 300 + 65), p)
            + stroke([(p[0] + 210, p[1]), p, (p[0], p[1] - 210)], nib))


def _return(c):
    """⏎: the hollow arrow of a return key."""
    nib = c.thin(66)
    pts = [(20, 235), (235, 60), (235, 150), (575, 150), (575, 620), (400, 620), (400, 320), (235, 320), (235, 410)]
    return hollow(nib, *pts)


def _eject(c):
    return solid((40, 270), (560, 270), (C, 620)) + solid((40, 80), (560, 80), (560, 190), (40, 190))


def _enter(c):
    """⌤: a chevron between two bars."""
    return level(c.thin(110), 60, 540, 590) + stroke([(130, 200), (C, 440, "flat"), (470, 200)], c.thin(110))


def _bracket(ceiling, left):
    """⌈ ⌉ ⌊ ⌋: Chivo's square bracket with one foot."""
    def draw(c):
        x, far = 215 + c.nib.a, 450
        y0, y1 = -161, CAP
        nodes = [(x, y0), (x, y1 - c.nib.b), (far, y1 - c.nib.b)] if ceiling else \
                [(x, y1), (x, y0 + c.nib.b), (far, y0 + c.nib.b)]
        out = stroke(nodes, c.nib)
        return out if left else mirrored(out)
    return draw


def _crop(right, top):
    def draw(c):
        x, y = (200, 480) if top else (200, 210)
        out = stroke([(x, y - 260 if top else y + 260), (x, y), (x + 240, y)], c.nib)
        return mirrored(out) if right else out
    return draw


def _reversed_not(c):
    return stroke([(556, 390), (44 + c.nib.a, 390), (44 + c.nib.a, 150)], c.nib)


def _power(c):
    nib = c.thin(105)
    return stroke(curve(C, 320, 225, 225, 125, 415, 32), nib) + upright(nib, C, 340, 660)


MACHINE = {
    0x2303: _angle(True, 480), 0x2304: _angle(False, 210), 0x2305: lambda c: _angle(True, 300)(c) + level(c.nib, 110, 490, 560),
    0x2318: _command, 0x2325: _option, 0x2387: _alternative, 0x232B: _erase(False), 0x2326: _erase(True),
    0x2324: _enter, 0x238B: _escape, 0x23CE: _return, 0x23CF: _eject, 0x23FB: _power,
    0x2308: _bracket(True, True), 0x2309: _bracket(True, False),
    0x230A: _bracket(False, True), 0x230B: _bracket(False, False),
    0x231C: _crop(False, True), 0x231D: _crop(True, True), 0x231E: _crop(False, False), 0x231F: _crop(True, False),
    0x2310: _reversed_not,
    0x23F8: lambda c: solid(*box(C - 115, MID, 65, 240)) + solid(*box(C + 115, MID, 65, 240)),
    0x23F9: lambda c: solid(*box(C, MID, 225)), 0x23FA: lambda c: disc(C, MID, 240),
    0x23ED: lambda c: solid(*triangle(RIGHT, 220, 420, 130)) + solid(*triangle(RIGHT, 220, 420, 350)) + solid(*box(515, MID, 40, 210)),
    0x23EE: lambda c: solid(*triangle(LEFT, 220, 420, 470)) + solid(*triangle(LEFT, 220, 420, 250)) + solid(*box(85, MID, 40, 210)),
    0x23EF: lambda c: solid(*triangle(RIGHT, 270, 420, 165)) + solid(*box(385, MID, 40, 210)) + solid(*box(515, MID, 40, 210)),
    0x2423: lambda c: stroke([(60 + c.nib.a, 80), (60 + c.nib.a, -120), (540 - c.nib.a, -120), (540 - c.nib.a, 80)], c.nib),
    }


def _branch(c):
    """Powerline's branch: two tips on one stem."""
    nib, r = c.thin(80), 78
    x0, x1 = 160, 440
    bend = [(x1, 470)] + [(x, y, "smooth") for x, y, *_ in cubic((x1, 420), (x1, 270), (x0, 330), (x0, 190), 14)] + [(x0, 170)]
    return (ring(nib, x0, 640, r + nib.a) + ring(nib, x0, 50, r + nib.a) + ring(nib, x1, 550, r + nib.a)
            + upright(nib, x0, 50 + r, 640 - r) + stroke(bend, nib))


def _padlock(c):
    nib = c.thin(95)
    return (solid((70, -20), (70, 380), (530, 380), (530, -20)) + disc(C, 190, 55, hole=True)
            + stroke([(165, 370), (165, 510)] + [(x, y, "smooth") for x, y, *_ in curve(C, 510, 135, 150, 180, 0)[1:-1]]
                     + [(435, 510), (435, 370)], nib))


MACHINE.update({0xE0A0: _branch, 0xE0A2: _padlock})


# ── mathematics: on Chivo's own axis ────────────────────────────────────────

M0, M1 = 44, 556           # as wide as Chivo's + and =


def _dots(*at):
    return lambda c: [d for x, y in at for d in disc(x, y, 26 + c.nib.a * 0.62)]


def _cup(nib, down, x0, x1, y0, y1):
    """∪, or ∩ with `down`: two uprights and half an ellipse."""
    a, b = x0 + nib.a, x1 - nib.a
    r = (b - a) / 2
    ry = min(r, (y1 - y0) * 0.6)
    nodes = [(a, y1)] + [(x, y, "smooth") for x, y, *_ in curve(a + r, y0 + nib.b + ry, r, ry, 180, 360, 20)] + [(b, y1)]
    out = stroke(nodes, nib)
    return flipped(out, (y0 + y1) / 2) if down else out


def _set(flip, under=False, bar=False, struck=False):
    """⊂ and its family; `bar` makes it ∈."""
    def draw(c):
        nib = c.thin(125) if not under else c.thin(105)
        y0, y1 = (120, XH) if under else (15, 495)
        a, b = y0 + nib.b, y1 - nib.b
        ry = (b - a) / 2
        rx = min(ry, 260)
        x = 60 + nib.a + rx
        nodes = [(530, b)] + [(px, py, "smooth") for px, py, *_ in curve(x, a + ry, rx, ry, 90, 270, 20)] + [(530, a)]
        out = stroke(nodes, nib)
        if bar:
            out += level(nib, 60 + nib.a, 530, a + ry)
        if under:
            out += level(nib, 70, 530, nib.b - 15)
        if flip:
            out = mirrored(out)
        if struck:
            out += line(c.thin(90), (170, -90), (430, 600))
        return out
    return draw


def _equals(count, gap, struck=False):
    def draw(c):
        nib = c.thin(100) if count > 2 else c.nib
        out = [r for i in range(count) for r in level(nib, M0, M1, AXIS + gap * (i - (count - 1) / 2))]
        return out + (line(c.thin(90), (180, -40), (420, 550)) if struck else [])
    return draw


def _wave(nib, y, amp=62):
    return stroke(sample(lambda t: (M0 + (M1 - M0) * t, y + amp * math.sin(TAU * t)), 0.0, 1.0, 32), nib)


def _operator(inside):
    """⊕ and its family: a sign in a circle."""
    def draw(c):
        nib = c.thin(80)
        return ring(nib, C, AXIS, 262) + inside(nib)
    return draw


def _much(flip):
    def draw(c):
        nib = c.thin(105)
        out = []
        for x in (30, 280):
            p = x + nib.a
            out += stroke([(p + 240, 480), (p, AXIS, "flat"), (p + 240, 30)], nib)
        return mirrored(out) if flip else out
    return draw


def _tack(d):
    """⊢ ⊣ ⊤ ⊥: a bar and a stem from its middle along d."""
    def draw(c):
        nib = c.nib
        if d[0]:
            x = 60 + nib.a
            out = upright(nib, x, 0, CAP) + level(nib, x, 540, CAP / 2)
            return out if d[0] > 0 else mirrored(out)
        out = level(nib, M0, M1, nib.b) + upright(nib, C, nib.b, CAP)
        return out if d[1] > 0 else flipped(out, CAP / 2)
    return draw


def _for_all(c):
    nib = c.thin(130)
    return (stroke([(45, CAP), (C, 0 + nib.b, "flat"), (555, CAP)], nib, "hcut", "hcut") + level(nib, 150, 450, 420))


def _exists(struck):
    def draw(c):
        x = 520 - c.nib.a
        out = upright(c.nib, x, 0, CAP)
        for y in (c.nib.b, CAP / 2, CAP - c.nib.b):
            out += level(c.nib, 90, x, y)
        return out + (line(c.thin(90), (190, -90), (410, 776)) if struck else [])
    return draw


def _nabla(c):
    return hollow(c.thin(120), (31, CAP), (569, CAP), (C, 0))


def _wedge(up):
    def draw(c):
        a, b = (0, XH) if up else (XH, 0)
        apex = b - c.nib.b if up else b + c.nib.b
        return stroke([(60, a), (C, apex, "flat"), (540, a)], c.nib, "hcut", "hcut")
    return draw


def _proportional(c):
    """∝: ∞ with its right end open."""
    nib = c.thin(120)
    left = curve(170, AXIS, 126, 130, 60, 300, 20)
    arm = lambda s: ([(x, y, "smooth") for x, y, *_ in cubic((233, AXIS + s * 112.6), (330, AXIS + s * 60),  # noqa: E731
                                                            (390, AXIS - s * 130), (550, AXIS - s * 130), 14)][1:-1]
                     + [(550, AXIS - s * 130)])
    return stroke([(550, AXIS - 130)] + arm(1)[:-1][::-1] + [(x, y, "smooth") for x, y, *_ in left]
                  + arm(-1)[:-1] + [(550, AXIS + 130)], nib)


def _angle_sign(right):
    def draw(c):
        y = 60 + c.nib.b
        if right:
            return stroke([(90 + c.nib.a, 560), (90 + c.nib.a, y), (540, y)], c.nib)
        return stroke([(450, 520), (60, y, "flat"), (550, y)], c.nib)
    return draw


MATHS = {
    0x2200: _for_all, 0x2203: _exists(False), 0x2204: _exists(True), 0x2207: _nabla,
    0x2208: _set(False, bar=True), 0x2209: _set(False, bar=True, struck=True),
    0x220B: _set(True, bar=True), 0x220C: _set(True, bar=True, struck=True),
    0x2213: lambda c: level(c.nib, M0, M1, XH - c.nib.b) + level(c.nib, M0, M1, 235) + upright(c.nib, C, 0, XH - 60),
    0x2217: lambda c: spokes(6, c.thin(85).a * 1.8, c.thin(85).a * 1.8, 190, y=AXIS), 0x2218: lambda c: ring(c.thin(75), C, AXIS, 130),
    0x221D: _proportional, 0x221F: _angle_sign(True), 0x2220: _angle_sign(False),
    0x2223: lambda c: upright(c.nib, C, -100, 620),
    0x2225: lambda c: upright(c.nib, C - 105, -100, 620) + upright(c.nib, C + 105, -100, 620),
    0x2227: _wedge(True), 0x2228: _wedge(False),
    0x2229: lambda c: _cup(c.nib, True, 60, 540, 0, XH), 0x222A: lambda c: _cup(c.nib, False, 60, 540, 0, XH),
    0x2234: _dots((C, 430), (150, 110), (450, 110)), 0x2235: _dots((C, 90), (150, 410), (450, 410)),
    0x2237: _dots((160, 90), (440, 90), (160, 420), (440, 420)),
    0x223C: lambda c: _wave(c.nib, AXIS, 75),
    0x2243: lambda c: _wave(c.thin(125), 365, 60) + level(c.thin(125), M0, M1, 120),
    0x2245: lambda c: _wave(c.thin(105), 430, 55) + level(c.thin(105), M0, M1, 225) + level(c.thin(105), M0, M1, 50),
    0x2254: lambda c: _dots((95, 375), (95, 135))(c) + level(c.thin(130), 220, M1, 350) + level(c.thin(130), 220, M1, 160),
    0x2261: _equals(3, 185), 0x2262: _equals(3, 185, struck=True),
    0x226A: _much(False), 0x226B: _much(True),
    0x2282: _set(False), 0x2283: _set(True), 0x2284: _set(False, struck=True), 0x2285: _set(True, struck=True),
    0x2286: _set(False, under=True), 0x2287: _set(True, under=True),
    0x2295: _operator(lambda n: level(n, 60, 540, AXIS) + upright(n, C, 15, 495)),
    0x2296: _operator(lambda n: level(n, 60, 540, AXIS)),
    0x2297: _operator(lambda n: line(n, (130, 85), (470, 425)) + line(n, (130, 425), (470, 85))),
    0x2298: _operator(lambda n: line(n, (130, 85), (470, 425))),
    0x2299: _operator(lambda n: disc(C, AXIS, 35 + n.a)),
    0x22A2: _tack(RIGHT), 0x22A3: _tack(LEFT), 0x22A4: _tack(DOWN), 0x22A5: _tack(UP),
    0x22C5: _dots((C, AXIS)), 0x22C6: lambda c: solid(*star(5, 190, 75, y=AXIS - 10)),
    0x22EE: _dots((C, 595), (C, 345), (C, 95)), 0x22EF: _dots((90, 345), (300, 345), (510, 345)),
    0x22F0: _dots((90, 135), (300, 345), (510, 555)), 0x22F1: _dots((90, 555), (300, 345), (510, 135)),
    0x220E: lambda c: solid(*box(C, 230, 170, 230)),
    0x2016: lambda c: upright(c.nib, C - 105, -200, 720) + upright(c.nib, C + 105, -200, 720),
    0x2017: lambda c: level(c.thin(80), 0, W, -70) + level(c.thin(80), 0, W, -200),
    0x203E: lambda c: level(c.nib, 0, W, 780),
    0x2023: lambda c: solid((150, 180), (150, 510), (450, MID)),
}


# ── code page 437's Greek, θ and λ ────────────────────────────────────────────

def _gamma(c):
    n = c.letter
    return stroke([(120 + n.a, 0), (120 + n.a, CAP - n.b), (530, CAP - n.b)], n)


def _sigma_capital(c):
    n = c.letter
    top, low = CAP - n.b, n.b
    return stroke([(520, top), (90 + n.a * 1.3, top), (330, 350, "flat"), (90 + n.a * 1.3, low), (530, low)], n)


def _theta_capital(c):
    n = c.letter
    return ring(n, C, CAP / 2, 262, CAP / 2 + 10, 2.35) + level(c.greek(bar=130), 190, 410, CAP / 2)


def _phi_capital(c):
    n = c.greek(150)
    return upright(n, C, 0, CAP) + ring(Nib(n.a, n.b * 0.9), C, CAP / 2, 285, 225, 2.2)


def _smooth(*curves):
    """Nodes along a run of cubics, a corner at each end alone."""
    out = []
    for i, k in enumerate(curves):
        out += cubic(*k, 12)[1 if i else 0:]
    return [(x, y, "corner" if i in (0, len(out) - 1) else "smooth") for i, (x, y, *_) in enumerate(out)]


def _alpha(c):
    n = c.greek(175)
    right = 462
    wide = (right + n.a - 45) / 2
    return ring(n, 45 + wide, XH / 2, wide, XH / 2 + 10, 2.3) + \
        stroke([(right, XH)] + _smooth(((right, 330), (right, 90), (right + 5, n.b), (575, n.b))), n)


def _delta(c):
    n = c.greek(190, 130)
    return ring(n, C, 230, 246, 240, 2.2) + stroke(_smooth(
        ((500, 640), (420, 700), (150, 690), (150, 570)), ((150, 570), (150, 480), (300, 470), (400, 400))), n)


def _epsilon(c):
    n = c.greek(165, 112)
    top, low = XH + 10 - n.b, n.b - 10
    return stroke(_smooth(((515, 440), (450, top + 5), (380, top), (300, top)), ((300, top), (180, top), (110, 450), (110, 385)),
                          ((110, 385), (110, 310), (190, 270), (300, 270))) + [(430, 270)], n) + \
        stroke(_smooth(((525, 75), (455, low - 5), (385, low), (300, low)), ((300, low), (170, low), (90, 60), (90, 135)),
                       ((90, 135), (90, 215), (180, 270), (300, 270))) + [(430, 270)], n)


def _theta(c):
    return ring(c.letter, C, CAP / 2, 225, CAP / 2 + 10, 2.3) + level(c.greek(bar=130), 110, 490, CAP / 2)


def _lambda(c):
    n = c.letter
    return stroke([(100, CAP - n.b), (190, CAP - n.b), (520, 0)], n, end="hcut") + \
        stroke([(80, 0), (318, 470)], n, start="hcut")


def _sigma(c):
    n = c.greek(185)
    return ring(n, 285, 250, 237, 260, 2.2) + level(n, 285, 575, XH - n.b)


def _tau(c):
    n = c.letter
    return level(n, 60, 540, XH - n.b) + stroke(
        [(290, XH - n.b)] + _smooth(((290, 300), (290, 60), (320, n.b), (470, n.b))), n)


def _phi(c):
    n = c.greek(145)
    return upright(n, C, -181, 690) + ring(Nib(n.a, n.b * 0.95), C, XH / 2, 288, XH / 2 + 10, 2.2)


GREEK = {
    0x0393: _gamma, 0x0398: _theta_capital, 0x03A3: _sigma_capital, 0x03A6: _phi_capital,
    0x03B1: _alpha, 0x03B4: _delta, 0x03B5: _epsilon, 0x03B8: _theta, 0x03BB: _lambda,
    0x03C3: _sigma, 0x03C4: _tau, 0x03C6: _phi,
}


# ── signs made of Motif's own letters, small ────────────────────────────────

CONTROL = dict(zip(range(0x2400, 0x2421), "NUL SOH STX ETX EOT ENQ ACK BEL BS HT LF VT FF CR SO SI DLE DC1 DC2 DC3 "
                   "DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US SP".split()))
CONTROL.update({0x2421: "DEL", 0x2424: "NL", 0xE0A1: "LN", 0xE0A3: "CN"})
RAISED = {0x207A: "+", 0x207B: "−", 0x207C: "=", 0x207D: "(", 0x207E: ")"}
LOWERED = {0x208A: "+", 0x208B: "−", 0x208C: "=", 0x208D: "(", 0x208E: ")"}
PAIRS = {0x203C: "!!", 0x2047: "??", 0x2048: "?!", 0x2049: "!?"}


class Letters:
    """Motif's letters made small without becoming thin: each is read at the
    weight whose stems, once scaled, are `ink` times the full letter's."""

    def __init__(self, src, cfg):
        self.src, self.cfg, self.cmap = src, cfg, src.font.getBestCmap()
        self.cache = {}

    def small(self, t, ch, kx, ky, ink, x, y):
        """`ch` scaled by kx and ky, the middle of its cell at x and the
        middle of the capitals at y."""
        if ch not in self.cache:
            self.cache[ch] = self.src.letter(self.cmap[ord(ch)], self.cfg)
        stems = self.src.stems
        at = self.cache[ch].at(stems.weight_for_stem(stems.v(t) * ink / kx))
        return transform(at, lambda px, py: (x + (px - W / 2) * kx, y + (py - CAP / 2) * ky))

    def code(self, t, name):
        """A control code's name, falling from the upper left."""
        n = len(name)
        k, step, drop = (0.52, 235, 330) if n == 2 else (0.40, 190, 235)
        out = []
        for i, ch in enumerate(name):
            off = i - (n - 1) / 2
            out += self.small(t, ch, k * 0.92, k, 0.52 if n == 2 else 0.44, C + off * step, MID - off * drop)
        return out


def _lettered(letters):
    out = {cp: (lambda t, n=name: letters.code(t, n)) for cp, name in CONTROL.items()}
    for table, y in ((RAISED, 560), (LOWERED, 45)):
        for cp, ch in table.items():
            dy = (CAP / 2 - AXIS) * 0.6 if ch in "+−=" else 0
            out[cp] = lambda t, ch=ch, y=y + dy: letters.small(t, ch, 0.62, 0.6, 0.72, C, y)
    for cp, (a, b) in PAIRS.items():
        narrow = 0.55 if "?" in (a, b) else 1.0
        dx = 138 if "?" in (a, b) else 115
        out[cp] = lambda t, a=a, b=b, k=narrow, dx=dx: (letters.small(t, a, k, 1.0, 0.85, C - dx, CAP / 2)
                                                       + letters.small(t, b, k, 1.0, 0.85, C + dx, CAP / 2))
    return out


# ── the lot ─────────────────────────────────────────────────────────────────

UPRIGHT = {**ARROWS, **SHAPES, **PICTURES, **MACHINE}
SLANTED = {**MATHS, **GREEK}


def build_signs(src, cfg):
    """Every sign as a VarGlyph. What follows the letters slants with them."""
    signs = {t: Sign(t, src.stems, cfg["terminal"]["weight"]) for t in MASTERS}
    letters = Letters(src, cfg)
    out = []
    for table, slant in ((UPRIGHT, 0.0), (SLANTED, src.slant)):
        for cp, draw in table.items():
            masters = {t: draw(signs[t]) for t in MASTERS}
            if slant:
                masters = {t: transform(ol, lambda x, y: (x + slant * (y - src.y0), y)) for t, ol in masters.items()}
            out.append(VarGlyph(glyph_name(cp), W, masters, cp))
    for cp, draw in _lettered(letters).items():
        out.append(VarGlyph(glyph_name(cp), W, {t: draw(t) for t in MASTERS}, cp))
    query = {t: letters.small(t, "?", 0.62, 0.62, 0.66, C, MID) for t in MASTERS}
    out.append(VarGlyph("uniFFFD", W, {t: _replacement(signs[t], query[t]) for t in MASTERS}, 0xFFFD))
    return out
