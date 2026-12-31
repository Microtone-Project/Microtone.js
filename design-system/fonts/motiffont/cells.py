"""Motif Mono's cell graphics: what a terminal lays edge to edge — box drawing,
block elements, shades, the legacy-computing mosaics, braille and Powerline.

Everything here is measured on the terminal's own cell, 600 units wide and
from the font's descent to its ascent, and stands upright in the italic too:
a box has to close whatever style its characters are in. For the same reason
the lines of a double stay where they are at every weight and only grow
thicker, so that a bold corner meets a regular side.

Most of these characters say in their Unicode name what they look like
("BOX DRAWINGS DOWN LIGHT AND RIGHT HEAVY", "BLOCK SEXTANT-135", "LOWER LEFT
BLOCK DIAGONAL UPPER LEFT TO LOWER CENTRE"), and names never change, so the
name is what is drawn from: there is no table to mistype.

A shape made of rectangles is put together on a grid of named coordinates
(union()): the outline is traced once, and each master only says where the
named coordinates lie. So a junction is one clean contour, without overlaps,
and the masters agree point for point.

Ink that meets the edge of the cell goes `overlap` units past it, so that no
seam shows where a renderer rounds the cell up to whole pixels. An upright line
goes further, `overlap_down`, since some terminals set their rows apart; a block
does not, since its colour would show in the next row.
"""

import math
import unicodedata

from .geometry import superellipse, superellipse_arc, unit, sub
from .stroke import Nib, stroke, polygon, orient, cubic
from .varglyph import VarGlyph, MASTERS

W = 600
C = W / 2


def glyph_name(cp):
    return f"uni{cp:04X}" if cp <= 0xFFFF else f"u{cp:X}"


class Cell:
    """The terminal's cell and the lines drawn in it, at one weight master."""

    def __init__(self, t, stems, cfg, ascent, descent):
        self.t = t
        self.top, self.bottom = ascent, descent
        self.height = ascent - descent
        self.mid = (ascent + descent) / 2
        self.o, self.oy = cfg["overlap"], cfg["overlap_down"]
        self.light = stems.h(t) * cfg["line"]
        self.heavy = self.light * cfg["heavy"]
        self.double = cfg["double"]
        self.dot = cfg["braille"][MASTERS.index(t)] / 2

    def y(self, f):
        """The height `f` of the way up the cell."""
        return self.bottom + self.height * f


# ── unions of rectangles, traced once for every master ──────────────────────

def union(rects, xs, ys):
    """The outline of the union of `rects`, each (x0, y0, x1, y1) in the names
    that `xs` and `ys` (left to right, bottom to top) give the coordinates:
    contours of (x name, y name), clockwise around ink, corners alone."""
    xi, yi = {n: i for i, n in enumerate(xs)}, {n: i for i, n in enumerate(ys)}
    ink = {(i, j) for x0, y0, x1, y1 in rects
           for i in range(xi[x0], xi[x1]) for j in range(yi[y0], yi[y1])}
    out = {}
    for i, j in sorted(ink):
        for near, a, b in (((i - 1, j), (i, j), (i, j + 1)), ((i, j + 1), (i, j + 1), (i + 1, j + 1)),
                           ((i + 1, j), (i + 1, j + 1), (i + 1, j)), ((i, j - 1), (i + 1, j), (i, j))):
            if near not in ink:
                out.setdefault(a, []).append(b)
    contours = []
    while out:
        start = min(out)
        path, at, came = [start], start, None
        while True:
            ways = out[at]
            # Where two cells touch at a corner alone, turn right: each keeps
            # a contour of its own.
            way = ways[0] if came is None or len(ways) == 1 else min(ways, key=lambda b: _turn(came, at, b))
            ways.remove(way)
            if not ways:
                del out[at]
            came, at = at, way
            if at == start:
                break
            path.append(at)
        n = len(path)
        corners = [p for k, p in enumerate(path) if _turn(path[k - 1], p, path[(k + 1) % n]) != 0]
        contours.append([(xs[i], ys[j]) for i, j in corners])
    return contours


def _turn(a, b, c):
    """-1 for a right turn at b, 1 for a left one, 0 for straight on."""
    z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    return (z > 0) - (z < 0)


def placed(contours, x, y):
    return [[(x[a], y[b], True) for a, b in c] for c in contours]


def rects_at(rects):
    """A union of rectangles whose coordinates are the same at every weight."""
    xs = sorted({v for r in rects for v in (r[0], r[2])})
    ys = sorted({v for r in rects for v in (r[1], r[3])})
    return placed(union(rects, xs, ys), {v: v for v in xs}, {v: v for v in ys})


# ── box drawing ─────────────────────────────────────────────────────────────

SIDES = {"LEFT": "l", "RIGHT": "r", "UP": "u", "DOWN": "d", "HORIZONTAL": "lr", "VERTICAL": "ud"}
STYLES = {"LIGHT": "light", "SINGLE": "light", "HEAVY": "heavy", "DOUBLE": "double"}


def box_arms(name):
    """"BOX DRAWINGS UP HEAVY AND RIGHT DOWN LIGHT" → {"u": "heavy", …}. A
    part that names no style has the style of the part before it."""
    arms, style = {}, None
    for part in name.removeprefix("BOX DRAWINGS ").split(" AND "):
        words = part.split()
        style = next((STYLES[w] for w in words if w in STYLES), style)
        for w in words:
            for side in SIDES.get(w, ""):
                arms[side] = style
    return arms


# Along each axis: the edges of the cell, the middle, the edges of a light and
# of a heavy line, and those of a double's two (- and + are below and above,
# or left and right). An axis has light and heavy lines, or doubles, never both.
SINGLE = ["edge-", "heavy-", "light-", "mid", "light+", "heavy+", "edge+"]
DOUBLE = ["edge-", "outer-", "inner-", "inner+", "outer+", "edge+"]


def _swap(rects):
    return [(y0, x0, y1, x1) for x0, y0, x1, y1 in rects]


def _single_arms(a, b, across):
    """The two arms along one axis (`a` towards -, `b` towards +), as rects
    lying along x: each reaches past the middle to the far edge of the
    heaviest line that crosses it."""
    past = "heavy" if "heavy" in across else "light" if "light" in across else None
    out = []
    if a:
        out.append(("edge-", f"{a}-", f"{past}+" if past else "mid", f"{a}+"))
    if b:
        out.append((f"{past}-" if past else "mid", f"{b}-", "edge+", f"{b}+"))
    return out


def _single_and_double(lo, hi, left, right):
    """A single line down the middle with arms `lo` and `hi`, and double ones
    across it, `left` and `right`."""
    out = []
    if lo and hi:
        out.append(("light-", "edge-", "light+", "edge+"))
    elif lo:  # from the near line of a double that passes, or the far one of a corner
        out.append(("light-", "edge-", "light+", "inner-" if left and right else "outer+"))
    elif hi:
        out.append(("light-", "inner+" if left and right else "outer-", "light+", "edge+"))
    x0, x1 = "edge-" if left else "light-", "edge+" if right else "light+"
    return out + [(x0, "outer-", x1, "inner-"), (x0, "inner+", x1, "outer+")]


def _double_lines(lo, hi, minus, plus):
    """The two lines of a double along y, crossed by doubles on the `minus`
    and `plus` sides: together the edges of a corridor."""
    out = []
    for side, x0, x1 in ((minus, "outer-", "inner-"), (plus, "inner+", "outer+")):
        if side:  # broken where the other corridor opens
            if hi:
                out.append((x0, "inner+", x1, "edge+"))
            if lo:
                out.append((x0, "edge-", x1, "inner-"))
        else:  # passes, or turns the outer corner
            out.append((x0, "edge-" if lo else "outer-", x1, "edge+" if hi else "outer+"))
    return out


def box_rects(arms):
    """The rectangles of a box-drawing character, and its two axes."""
    l, r, u, d = (arms.get(k) for k in "lrud")
    vertical = "double" in (u, d)
    horizontal = "double" in (l, r)
    if vertical and horizontal:
        rects = _double_lines(d, u, l, r) + _swap(_double_lines(l, r, d, u))
    elif horizontal:
        rects = _single_and_double(d, u, l, r)
    elif vertical:
        rects = _swap(_single_and_double(l, r, d, u))
    else:
        rects = _single_arms(l, r, (u, d)) + _swap(_single_arms(d, u, (l, r)))
    return rects, DOUBLE if vertical else SINGLE, DOUBLE if horizontal else SINGLE


def box(name):
    rects, xs, ys = box_rects(box_arms(name))
    contours = union(rects, xs, ys)

    def draw(c):
        def axis(lo, hi, mid, o):
            a, b, g = c.light / 2, c.heavy / 2, c.double / 2
            return {"edge-": lo - o, "edge+": hi + o, "mid": mid,
                    "light-": mid - a, "light+": mid + a, "heavy-": mid - b, "heavy+": mid + b,
                    "outer-": mid - g - a, "inner-": mid - g + a, "inner+": mid + g - a, "outer+": mid + g + a}
        return placed(contours, axis(0, W, C, c.o), axis(c.bottom, c.top, c.mid, c.oy))
    return draw


DASHES = {"DOUBLE": 2, "TRIPLE": 3, "QUADRUPLE": 4}


def dashes(name):
    """The dashes repeat from cell to cell, so none touches the cell's edge."""
    words = name.split()
    count, across = DASHES[words[3]], words[-1] == "HORIZONTAL"
    style = STYLES[words[2]]

    def draw(c):
        half = getattr(c, style) / 2
        length = W if across else c.height
        pitch = length / count
        gap = pitch * 0.32
        out = []
        for i in range(count):
            a, b = i * pitch + gap / 2, (i + 1) * pitch - gap / 2
            out.append(_rect(a, c.mid - half, b, c.mid + half) if across
                       else _rect(C - half, c.bottom + a, C + half, c.bottom + b))
        return out
    return draw


def arc(name):
    """A rounded corner: a quarter circle between two straight ends."""
    arms = box_arms(name.replace(" ARC", ""))
    sx, sy = (1 if "r" in arms else -1), (1 if "u" in arms else -1)

    def draw(c):
        half, r = c.light / 2, C - 30
        cx, cy = C + sx * r, c.mid + sy * r
        # from the horizontal end to the vertical one, about the far corner
        side, level = (180.0 if sx > 0 else 0.0), (270.0 if sy > 0 else 90.0)
        if abs(side - level) > 180:
            side += 360.0
        def quarter(radius, a, b):
            return superellipse_arc(cx, cy, radius, radius, 2.0, a, b, per_quadrant=3)
        end_x = W + c.o if sx > 0 else -c.o
        end_y = c.top + c.oy if sy > 0 else c.bottom - c.oy
        far, near = quarter(r + half, level, side), quarter(r - half, side, level)
        pts = ([(end_x, c.mid - sy * half, True)] + far + [(C - sx * half, end_y, True),
               (C + sx * half, end_y, True)] + near + [(end_x, c.mid + sy * half, True)])
        return [orient(pts, True)]
    return draw


def _rect(x0, y0, x1, y1, clockwise=True):
    return polygon([(x0, y0), (x0, y1), (x1, y1), (x1, y0)], clockwise)


def _line(c, a, b, thick):
    """A straight line from a to b and `overlap` past both, square-ended."""
    d = unit(sub(b, a))
    n = (-d[1] * thick / 2, d[0] * thick / 2)
    a, b = (a[0] - d[0] * c.o, a[1] - d[1] * c.o), (b[0] + d[0] * c.o, b[1] + d[1] * c.o)
    return polygon([(a[0] + n[0], a[1] + n[1]), (b[0] + n[0], b[1] + n[1]),
                    (b[0] - n[0], b[1] - n[1]), (a[0] - n[0], a[1] - n[1])])


def _corner(c, words):
    """A named point of the cell: "UPPER LEFT", "LOWER MIDDLE LEFT", "UPPER
    CENTRE", "MIDDLE RIGHT". The mosaics' middles are thirds of the cell, a
    diagonal box line's is its middle."""
    x = {"LEFT": 0, "CENTRE": C, "RIGHT": W}[words[-1]]
    f = {("UPPER",): 1, ("LOWER",): 0, ("MIDDLE",): 1 / 2,
         ("UPPER", "MIDDLE"): 2 / 3, ("LOWER", "MIDDLE"): 1 / 3}[tuple(words[:-1])]
    return x, c.y(f)


def diagonals(name):
    """╱ ╲ ╳ and the diagonal lines between the middles of the cell's sides."""
    what = name.split("DIAGONAL ")[1]
    paths = {"CROSS": ["UPPER RIGHT TO LOWER LEFT", "UPPER LEFT TO LOWER RIGHT"],
             "DIAMOND": ["UPPER CENTRE TO MIDDLE RIGHT TO LOWER CENTRE TO MIDDLE LEFT TO UPPER CENTRE"],
             }.get(what, what.split(" AND "))
    legs = []
    for path in paths:
        stops = [s.split() for s in path.split(" TO ")]
        legs += list(zip(stops, stops[1:]))
    return lambda c: [_line(c, _corner(c, a), _corner(c, b), c.light) for a, b in legs]


def horizontal_with_stroke(c):
    a, h = c.light / 2, c.height * 0.14
    return placed(union([("l", "a", "r", "b"), ("x", "lo", "z", "hi")], ["l", "x", "z", "r"], ["lo", "a", "b", "hi"]),
                  {"l": -c.o, "x": C - a, "z": C + a, "r": W + c.o},
                  {"lo": c.mid - h, "a": c.mid - a, "b": c.mid + a, "hi": c.mid + h})


# ── blocks, shades and mosaics: the same at every weight ────────────────────

def _region(c, x0, y0, x1, y1):
    """Fractions of the cell → units, `overlap` past the edges of the cell."""
    fx = lambda f: -c.o if f == 0 else W + c.o if f == 1 else round(W * f)  # noqa: E731
    fy = lambda f: c.bottom - c.o if f == 0 else c.top + c.o if f == 1 else round(c.y(f))  # noqa: E731
    return fx(x0), fy(y0), fx(x1), fy(y1)


FRACTIONS = {"ONE EIGHTH": 1, "ONE QUARTER": 2, "THREE EIGHTHS": 3, "HALF": 4,
             "FIVE EIGHTHS": 5, "THREE QUARTERS": 6, "SEVEN EIGHTHS": 7}


def _side(side, eighths):
    f = eighths / 8
    return {"LEFT": (0, 0, f, 1), "RIGHT": (1 - f, 0, 1, 1), "LOWER": (0, 0, 1, f), "UPPER": (0, 1 - f, 1, 1)}[side]


def block(name):
    """Halves, quarters, eighths, quadrants, sextants."""
    if name == "FULL BLOCK":
        regions = [(0, 0, 1, 1)]
    elif name.startswith("QUADRANT "):
        regions = [(0 if q.endswith("LEFT") else 1 / 2, 0 if q.startswith("LOWER") else 1 / 2,
                    1 / 2 if q.endswith("LEFT") else 1, 1 / 2 if q.startswith("LOWER") else 1)
                   for q in name.removeprefix("QUADRANT ").split(" AND ")]
    elif name.startswith("BLOCK SEXTANT-"):
        regions = [((n - 1) % 2 / 2, (2 - (n - 1) // 2) / 3, ((n - 1) % 2 + 1) / 2, (3 - (n - 1) // 2) / 3)
                   for n in map(int, name.split("-")[1])]
    elif "ONE EIGHTH BLOCK-" in name:
        regions = [(((n - 1) / 8, 0, n / 8, 1) if name.startswith("VERTICAL") else (0, 1 - n / 8, 1, 1 - (n - 1) / 8))
                   for n in map(int, name.split("-")[1])]
    else:
        fraction = next(f for f in FRACTIONS if f" {f} BLOCK" in name)
        regions = [_side(s, FRACTIONS[fraction]) for s in name.split(f" {fraction}")[0].split(" AND ")]
    return lambda c: rects_at([_region(c, *r) for r in regions])


# The shades are the VGA font's own: an 8 by 16 cell of which a quarter, a
# half or three quarters of the pixels are lit — each here two by two, so
# that they blend sooner.
PX, PY = 16, 32


def _light(i, j):
    return i % 4 == (0 if j % 2 else 2)


def _medium(i, j):
    return (i + j) % 2 == 0


PATTERNS = {"LIGHT SHADE": _light, "MEDIUM SHADE": _medium, "DARK SHADE": lambda i, j: not _light(i, j),
            "INVERSE MEDIUM SHADE": lambda i, j: not _medium(i, j)}


def _in_half(side):
    return {"LEFT": lambda i, j: i < PX / 2, "RIGHT": lambda i, j: i >= PX / 2,
            "LOWER": lambda i, j: j < PY / 2, "UPPER": lambda i, j: j >= PY / 2}[side]


def shade(name):
    """The three shades, halves of them, and halves beside a solid half."""
    if name in PATTERNS:
        lit = PATTERNS[name]
    else:
        parts = []
        for part in name.split(" AND "):
            side, what = part.split(" HALF ")
            parts.append((_in_half(side), PATTERNS.get(what, lambda i, j: True)))
        lit = lambda i, j: any(where(i, j) and p(i, j) for where, p in parts)  # noqa: E731
    return lambda c: _pixels(c, lit, PX, PY)


def _pixels(c, lit, nx, ny):
    xs, ys = [round(W * i / nx, 3) for i in range(nx + 1)], [round(c.y(j / ny), 3) for j in range(ny + 1)]
    rects = [(i, j, i + 1, j + 1) for i in range(nx) for j in range(ny) if lit(i, j)]
    return placed(union(rects, list(range(nx + 1)), list(range(ny + 1))), xs, ys)


def triangular_shade(name):
    """The medium shade within one of the cell's four corner triangles."""
    up, left = name.startswith("UPPER"), " LEFT " in name

    def lit(i, j):
        x, y = (i + 0.5) / PX, (j + 0.5) / PY
        return _medium(i, j) and (x if left else 1 - x) + (1 - y if up else y) <= 1
    return lambda c: _pixels(c, lit, PX, PY)


def _clip(points, a, b, keep):
    """The part of a convex polygon on the side of the line a–b where `keep` lies."""
    f = lambda p: (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])  # noqa: E731
    sign = 1 if f(keep) > 0 else -1
    out = []
    for p, q in zip(points, points[1:] + points[:1]):
        fp, fq = f(p) * sign, f(q) * sign
        if fp >= 0:
            out.append(p)
        if fp * fq < 0:
            s = fp / (fp - fq)
            out.append((p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s))
    return out


def _whole(c):
    return [(-c.o, c.bottom - c.o), (-c.o, c.top + c.o), (W + c.o, c.top + c.o), (W + c.o, c.bottom - c.o)]


def mosaic(name):
    """A corner of the cell cut off by a line, or all but that corner."""
    corner, line = name.split(" BLOCK DIAGONAL ")
    a, b = (s.split() for s in line.split(" TO "))
    return lambda c: [polygon(_clip(_whole(c), _corner(c, a), _corner(c, b), _corner(c, corner.split())))]


def triangles(name):
    """Quarters of the cell, cut by its two diagonals: the ones named."""
    sides = [s for s in ("LEFT", "UPPER", "RIGHT", "LOWER") if s in name.split()]

    def draw(c):
        x0, y0, x1, y1 = -c.o, c.bottom - c.o, W + c.o, c.top + c.o
        ring = {"LEFT": ((x0, y0), (x0, y1)), "UPPER": ((x0, y1), (x1, y1)),
                "RIGHT": ((x1, y1), (x1, y0)), "LOWER": ((x1, y0), (x0, y0))}
        m = (C, c.mid)
        if "QUARTERS" not in name:
            return [polygon([m, *ring[s]]) for s in sides]
        # three in a row round the cell: one outline with a notch
        order = ["LEFT", "UPPER", "RIGHT", "LOWER"]
        first = next(i for i in range(4) if all(order[(i + k) % 4] in sides for k in range(3)))
        run = [ring[order[(first + k) % 4]] for k in range(3)]
        return [polygon([m, run[0][0], run[0][1], run[1][1], run[2][1]])]
    return draw


def checker(inverse):
    return lambda c: _pixels(c, lambda i, j: ((i + j) % 2 == 1) != inverse, 4, 4)


def heavy_fill(c):
    return rects_at([_region(c, 0, 1 / 8, 1, 3 / 8), _region(c, 0, 5 / 8, 1, 7 / 8)])


def diagonal_fill(falling):
    """Parallel stripes that carry on into the next cell on every side."""
    def draw(c):
        step = c.height / 4
        out = []
        for k in range(-3, 6):
            # a stripe a quarter of the cell apart, half as wide, from one side to the other
            lo = c.bottom + k * step
            pts = [(0, lo), (0, lo + step / 2), (W, lo + step / 2 + W * step / 300), (W, lo + W * step / 300)]
            for a, b, keep in (((0, c.bottom), (W, c.bottom), (C, c.mid)), ((0, c.top), (W, c.top), (C, c.mid))):
                pts = _clip(pts, a, b, keep) if pts else pts
            if len(pts) > 2 and max(p[1] for p in pts) - min(p[1] for p in pts) > 1:
                out.append(polygon([(W - x, y) for x, y in pts] if falling else pts))
        return out
    return draw


# ── braille ─────────────────────────────────────────────────────────────────

BRAILLE = 0x2800
_DOT = [(0, 3), (0, 2), (0, 1), (1, 3), (1, 2), (1, 1), (0, 0), (1, 0)]  # dots 1…8: column, row from below


def braille_dot(c):
    """Dot 1; the other patterns are composites of it. The dots stand evenly
    across cells in both directions, so a graph drawn in them has no seams."""
    x, y = _dot_at(c, 0)
    return [superellipse(x - c.dot, y - c.dot, x + c.dot, y + c.dot, 2.0, per_quadrant=2)]


def _dot_at(c, n):
    col, row = _DOT[n]
    return W * (col + 0.5) / 2, c.y((row + 0.5) / 4)


def braille_parts(c):
    """{code point: [(dx, dy) of each dot from dot 1]} for the other 255."""
    x, y = _dot_at(c, 0)
    out = {}
    for bits in range(256):
        if bits != 1:
            at = [_dot_at(c, n) for n in range(8) if bits >> n & 1]
            out[BRAILLE + bits] = [(round(a - x), round(b - y)) for a, b in at]
    return out


# ── Powerline ───────────────────────────────────────────────────────────────

def _chevron(c, flip, solid):
    x = (lambda v: W - v) if flip else (lambda v: v)
    if solid:
        return [polygon([(x(-c.o), c.top + c.o), (x(W), c.mid), (x(-c.o), c.bottom - c.o)])]
    nib = Nib(c.light / 2, c.light / 2)
    tip = W - nib.a * math.hypot(1, W / (c.height / 2))
    d = unit((tip, c.mid - c.top))
    return stroke([(x(-d[0] * c.o), c.top - d[1] * c.o), (x(tip), c.mid), (x(-d[0] * c.o), c.bottom + d[1] * c.o)], nib)


def _round_end(c, flip, solid):
    ry = c.height / 2 + c.o
    def side(a, rx, b):
        run = superellipse_arc(0, c.mid, rx, b, 2.0, 90.0, -90.0, per_quadrant=4)
        run = [(-c.o, run[0][1], True)] + run + [(-c.o, run[-1][1], True)]
        return run if a else run[::-1]
    pts = side(True, W, ry) if solid else side(True, W, ry) + side(False, W - c.light, ry - c.light)
    return [orient([(W - x, y, on) for x, y, on in pts] if flip else pts, True)]


def _wedge(c, corner):
    a, b = {"LL": ("UPPER LEFT", "LOWER RIGHT"), "UR": ("UPPER LEFT", "LOWER RIGHT"),
            "LR": ("LOWER LEFT", "UPPER RIGHT"), "UL": ("LOWER LEFT", "UPPER RIGHT")}[corner]
    keep = {"LL": "LOWER LEFT", "LR": "LOWER RIGHT", "UL": "UPPER LEFT", "UR": "UPPER RIGHT"}[corner]
    return [polygon(_clip(_whole(c), _corner(c, a.split()), _corner(c, b.split()), _corner(c, keep.split())))]


def _slash(c, falling):
    a, b = ("UPPER LEFT", "LOWER RIGHT") if falling else ("LOWER LEFT", "UPPER RIGHT")
    return [_line(c, _corner(c, a.split()), _corner(c, b.split()), c.light)]


POWERLINE = {
    0xE0B0: lambda c: _chevron(c, False, True), 0xE0B1: lambda c: _chevron(c, False, False),
    0xE0B2: lambda c: _chevron(c, True, True), 0xE0B3: lambda c: _chevron(c, True, False),
    0xE0B4: lambda c: _round_end(c, False, True), 0xE0B5: lambda c: _round_end(c, False, False),
    0xE0B6: lambda c: _round_end(c, True, True), 0xE0B7: lambda c: _round_end(c, True, False),
    0xE0B8: lambda c: _wedge(c, "LL"), 0xE0B9: lambda c: _slash(c, True),
    0xE0BA: lambda c: _wedge(c, "LR"), 0xE0BB: lambda c: _slash(c, False),
    0xE0BC: lambda c: _wedge(c, "UL"), 0xE0BD: lambda c: _slash(c, False),
    0xE0BE: lambda c: _wedge(c, "UR"), 0xE0BF: lambda c: _slash(c, True),
}


# ── bracket pieces, scan lines and other parts of taller things ─────────────

def _bars(rects):
    """Bars whose edges are functions of the Cell, as one union per master."""
    def draw(c):
        return [_rect(*r) for r in rects(c)]
    return draw


def _scan(n):
    """DEC's horizontal scan lines 1, 3, 7 and 9 of a cell of nine."""
    def rects(c):
        y = c.y(1 - (n - 0.5) / 9)
        return [(-c.o, y - c.light / 2, W + c.o, y + c.light / 2)]
    return _bars(rects)


def _square_bracket(left, foot):
    """A piece of a tall square bracket; foot: "top", "bottom" or None."""
    def draw(c):
        x = 190 if left else W - 190 - c.light
        far = W - 150 if left else 150
        rects = [("s0", "b", "s1", "t")]
        if foot:
            rects.append((*(("s0",) if left else ("f",)), "f0", *(("f",) if left else ("s1",)), "f1"))
        names = ["s0", "s1", "f"] if left else ["f", "s0", "s1"]
        at = {"s0": x, "s1": x + c.light, "f": far}
        if foot == "top":
            ys, y = ["b", "f0", "t"], {"b": c.bottom - c.oy, "f0": c.top - 60 - c.light, "t": c.top - 60}
            rects[0], rects[-1] = ("s0", "b", "s1", "t"), (rects[-1][0], "f0", rects[-1][2], "t")
        elif foot == "bottom":
            ys, y = ["b", "f1", "t"], {"b": c.bottom + 60, "f1": c.bottom + 60 + c.light, "t": c.top + c.oy}
            rects[0], rects[-1] = ("s0", "b", "s1", "t"), (rects[-1][0], "b", rects[-1][2], "f1")
        else:
            ys, y = ["b", "t"], {"b": c.bottom - c.oy, "t": c.top + c.oy}
        return placed(union(rects, names, ys), at, y)
    return draw


def _hook(c, points):
    """A line of light weight through `points`, its corners rounded, from one
    edge of the cell or a free end to another."""
    nib = Nib(c.light / 2, c.light / 2)
    nodes = []
    for i, p in enumerate(points):
        if i in (0, len(points) - 1):
            nodes.append(p)
            continue
        a, b = points[i - 1], points[i + 1]
        r = min(150, math.dist(a, p) * (1 if i == 1 else 0.5), math.dist(p, b) * (1 if i == len(points) - 2 else 0.5))
        s, e = unit(sub(a, p)), unit(sub(b, p))
        for k in range(9):
            t = k / 8
            nodes.append((p[0] + s[0] * r * (1 - t) ** 2 + e[0] * r * t * t,
                          p[1] + s[1] * r * (1 - t) ** 2 + e[1] * r * t * t, "smooth"))
    return stroke(nodes, nib)


def _paren(left, end):
    """A piece of a tall round bracket: its upper or its lower end."""
    x = (lambda v: v) if left else (lambda v: W - v)
    f = (lambda v: v) if end == "top" else (lambda v: 1 - v)
    def draw(c):
        bend = cubic((x(210), c.y(f(0.42))), (x(210), c.y(f(0.70))), (x(300), c.y(f(0.86))), (x(430), c.y(f(0.96))), 14)
        run = c.bottom - c.oy if end == "top" else c.top + c.oy
        nodes = [(px, py, "smooth") for px, py, *_ in bend[:-1]] + [bend[-1][:2]]
        return stroke([(x(210), run)] + nodes, Nib(c.light / 2, c.light / 2))
    return draw


def _curly(left, end):
    x = (lambda v: v) if left else (lambda v: W - v)
    def draw(c):
        if end == "middle":
            up = _hook(c, [(C, c.top + c.oy), (C, c.mid), (x(130), c.mid)])
            return up + _hook(c, [(C, c.bottom - c.oy), (C, c.mid), (x(130), c.mid)])
        y, run = (c.y(0.95), c.bottom - c.oy) if end == "top" else (c.y(0.05), c.top + c.oy)
        return _hook(c, [(C, run), (C, y), (x(470), y)])
    return draw


def _shaft(x):
    """A line down the whole cell, its middle at x (a function of the Cell)."""
    return _bars(lambda c: [(x(c) - c.light / 2, c.bottom - c.oy, x(c) + c.light / 2, c.top + c.oy)])


def _integral(top):
    """⌠ and ⌡: a hook, and a shaft in the middle that meets │ and ⎮."""
    def draw(c):
        s = 1 if top else -1
        edge, turn = c.mid + s * c.height * 0.45, c.bottom - c.oy if top else c.top + c.oy
        return _hook(c, [(C, turn), (C, edge), (C + s * 190, edge), (C + s * 190, edge - s * 170)])
    return draw


def _tooth(left, top):
    """⎾ ⎿ ⏋ ⏌: a corner whose arm runs along the top or the foot of a line."""
    def draw(c):
        x0 = 150 if left else W - 150 - c.light
        rects = [("x0", "y0", "x1", "y1"), ("x0" if left else "e", "a", "e" if left else "x1", "b")]
        xs = ["x0", "x1", "e"] if left else ["e", "x0", "x1"]
        x = {"x0": x0, "x1": x0 + c.light, "e": W + c.o if left else -c.o}
        if top:
            ys, y = ["y0", "a", "b"], {"y0": c.bottom - c.oy, "a": 686 - c.light, "b": 686}
            rects[0] = ("x0", "y0", "x1", "b")
        else:
            ys, y = ["a", "b", "y1"], {"a": 0, "b": c.light, "y1": c.top + c.oy}
            rects[0] = ("x0", "a", "x1", "y1")
        return placed(union(rects, xs, ys), x, y)
    return draw


def _sum(top):
    """⎲ ⎳: the two halves of a tall sigma."""
    def draw(c):
        nib = Nib(c.light / 2, c.light / 2)
        y = c.y(0.93 if top else 0.07)
        far = c.bottom - c.o if top else c.top + c.o
        return stroke([(W - 60, y), (90, y), (W - 130, far)], nib)
    return draw


def _radical_bottom(c):
    nib = Nib(c.light / 2, c.light / 2)
    return stroke([(60, c.y(0.40)), (170, c.y(0.46)), (400, c.y(0.06), "flat"), (W - 40, c.top + c.o)], nib)


def _over_bracket(top):
    def draw(c):
        y = c.y(0.95) - c.light if top else c.y(0.05)
        foot = 170
        rects = [("x0", "a", "x3", "b"), ("x0", "f", "x1", "b"), ("x2", "f", "x3", "b")] if top else \
                [("x0", "a", "x3", "b"), ("x0", "a", "x1", "f"), ("x2", "a", "x3", "f")]
        ys = ["f", "a", "b"] if top else ["a", "b", "f"]
        return placed(union(rects, ["x0", "x1", "x2", "x3"], ys),
                      {"x0": 50, "x1": 50 + c.light, "x2": 550 - c.light, "x3": 550},
                      {"a": y, "b": y + c.light, "f": y - foot + c.light if top else y + foot})
    return draw


PIECES = {
    0x2320: _integral(True), 0x2321: _integral(False),
    0x239B: _paren(True, "top"), 0x239C: _shaft(lambda c: 210), 0x239D: _paren(True, "bottom"),
    0x239E: _paren(False, "top"), 0x239F: _shaft(lambda c: W - 210), 0x23A0: _paren(False, "bottom"),
    0x23A1: _square_bracket(True, "top"), 0x23A2: _square_bracket(True, None), 0x23A3: _square_bracket(True, "bottom"),
    0x23A4: _square_bracket(False, "top"), 0x23A5: _square_bracket(False, None),
    0x23A6: _square_bracket(False, "bottom"),
    0x23A7: _curly(True, "top"), 0x23A8: _curly(True, "middle"), 0x23A9: _curly(True, "bottom"),
    0x23AA: _shaft(lambda c: C),
    0x23AB: _curly(False, "top"), 0x23AC: _curly(False, "middle"), 0x23AD: _curly(False, "bottom"),
    0x23AE: _shaft(lambda c: C),
    0x23AF: _bars(lambda c: [(-c.o, c.mid - c.light / 2, W + c.o, c.mid + c.light / 2)]),
    0x23B0: lambda c: _hook(c, [(470, c.y(0.95)), (C, c.y(0.95)), (C, c.y(0.05)), (130, c.y(0.05))]),
    0x23B1: lambda c: _hook(c, [(130, c.y(0.95)), (C, c.y(0.95)), (C, c.y(0.05)), (470, c.y(0.05))]),
    0x23B2: _sum(True), 0x23B3: _sum(False),
    0x23B4: _over_bracket(True), 0x23B5: _over_bracket(False), 0x23B7: _radical_bottom,
    0x23B8: _shaft(lambda c: c.light / 2), 0x23B9: _shaft(lambda c: W - c.light / 2),
    0x23BA: _scan(1), 0x23BB: _scan(3), 0x23BC: _scan(7), 0x23BD: _scan(9),
    0x23BE: _tooth(True, True), 0x23BF: _tooth(True, False),
    0x23CB: _tooth(False, True), 0x23CC: _tooth(False, False),
}


# ── the lot ─────────────────────────────────────────────────────────────────

def drawing_of(cp):
    """What draws a box-drawing, block or legacy-computing character."""
    name = unicodedata.name(chr(cp))
    if name.startswith("BOX DRAWINGS "):
        if "DASH" in name:
            return dashes(name)
        if " ARC " in name:
            return arc(name)
        if "DIAGONAL" in name:
            return diagonals(name)
        return horizontal_with_stroke if name.endswith("WITH VERTICAL STROKE") else box(name)
    if " BLOCK DIAGONAL " in name:
        return mosaic(name)
    if "TRIANGULAR MEDIUM SHADE" in name:
        return triangular_shade(name)
    if "TRIANGULAR" in name:
        return triangles(name)
    if "SHADE" in name:
        return shade(name)
    if "CHECKER BOARD" in name:
        return checker(name.startswith("INVERSE"))
    if name == "HEAVY HORIZONTAL FILL":
        return heavy_fill
    if name.endswith(" FILL"):
        return diagonal_fill(name.startswith("UPPER LEFT"))
    return block(name)


# U+1FB93 is not a character.
FROM_NAMES = [*range(0x2500, 0x25A0), *(cp for cp in range(0x1FB00, 0x1FBB0) if cp != 0x1FB93)]


def build_cells(stems, cfg, ascent, descent):
    """Every cell graphic as a VarGlyph, and the braille patterns as
    composites: {code point: (name of the part, [(dx, dy), …])}."""
    cells = [Cell(t, stems, cfg, ascent, descent) for t in MASTERS]
    draw = {cp: drawing_of(cp) for cp in FROM_NAMES}
    draw.update(PIECES)
    draw.update(POWERLINE)
    draw[BRAILLE + 1] = braille_dot
    glyphs = [VarGlyph(glyph_name(cp), W, {c.t: fn(c) for c in cells}, cp) for cp, fn in draw.items()]
    dot = glyph_name(BRAILLE + 1)
    return glyphs, {cp: (dot, at) for cp, at in braille_parts(cells[1]).items()}
