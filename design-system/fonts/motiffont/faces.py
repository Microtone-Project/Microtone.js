"""The Motif faces, each built from Chivo Mono into a finished TTFont.

build.py writes them where Microtone serves them; the Motif Code release
(a separate repository, which carries this package verbatim) instances and
packages the code face. Every function here takes the directory holding
`sources/`'s files, so neither needs to know where the other keeps them.
"""

import math
import unicodedata

from fontTools.ttLib import TTFont

from . import assemble, cells, cjk, signs, symbols
from .apertures import open_aperture
from .varglyph import VarGlyph, master_glyphsets, source_glyph, bounds, translate
from .widths import Stems, rescale, fitted_rescale, hp_capital_o, matched_weights, round_capital_d

ROMAN, ITALIC = "ChivoMono-VF.ttf", "ChivoMono-Italic-VF.ttf"
CHIRON_SUBSET = "ChironHeiHK-lu.otf"
ZERO_WIDTH = (0x200B, 0x200C, 0x200D, 0x2060, 0xFEFF)

META = {
    "copyright": "Copyright 2018 The Chivo Project Authors (https://github.com/Omnibus-Type/Chivo). "
                 "Lü ideographs: Copyright 2023-2026 Tamcy (https://github.com/chiron-fonts/chiron-hei-hk), "
                 "based on Source Han Sans, Copyright 2014-2025 Adobe (http://www.adobe.com/). "
                 "Motif modifications and symbols: Copyright 2026 The Microtone Project Authors.",
    "manufacturer": "The Microtone Project",
    "designer": "Omnibus-Type (Chivo Mono); Tamcy and Adobe (Chiron Hei HK); the Microtone Project (Motif)",
    "description": "Motif is Microtone's interface face, derived from Chivo Mono. "
                   "Chivo is a trademark of Omnibus-Type.",
    "url": "https://microtone.cc",
    "license": "This Font Software is licensed under the SIL Open Font License, Version 1.1. "
               "This license is available with a FAQ at: https://openfontlicense.org",
    "license_url": "https://openfontlicense.org",
}


class Source:
    """One Chivo Mono master set (roman or italic) and what is measured off it."""

    def __init__(self, path, cfg):
        self.path = path
        self.dir = path.parent
        self.font = TTFont(path)
        self.sets = master_glyphsets(self.font)
        self.stems = Stems(self.font, self.sets, cfg["stems"]["extrapolate"])
        angle = self.font["post"].italicAngle
        self.slant = math.tan(math.radians(-angle)) if angle else 0.0
        self.y0 = self.font["OS/2"].sxHeight / 2
        cmap = self.font.getBestCmap()
        self.apertures = {cmap[ord(ch)]: units for ch, units in cfg["apertures"].items() if units}
        self.widened = {cmap[ord(ch)]: pct for ch, pct in cfg["in_cell"].items() if pct}
        # D, and Ð and Đ, which Chivo draws as D plus a bar (Ď is a composite
        # over D and follows it).
        self.d_forms = {cmap[cp] for cp in (0x44, 0xD0, 0x110)}
        self.comp = cfg["stems"]["compensate"]

    def glyph(self, name, unicode=None):
        return source_glyph(self.font, self.sets, name, unicode)

    def redrawn(self, name):
        """Whether Motif draws `name` itself (see letter())."""
        return name == "O" or name in self.d_forms or name in self.apertures or name in self.widened

    def round_d(self, vg, cfg, x_max=None):
        d = cfg["capital_D"]
        return round_capital_d(vg, d["exponent"], d["exponent_inner"], d["bowl"], self.slant, self.y0,
                               x_max)

    def letter(self, name, cfg):
        """Chivo's glyph, or Motif's own drawing of it: the square O, the
        round D, the opened C G c e 5 6 9, the wider z."""
        if name == "O":
            return capital_o(self, cfg)
        if name in self.d_forms:
            return self.round_d(self.glyph(name), cfg)
        vg = self.glyph(name)
        if name in self.apertures:
            vg = open_aperture(vg, self.apertures[name])
        if name in self.widened:
            # Wider in its own cell: the advance stays, the stems keep their
            # thickness.
            k = 1 + self.widened[name] / 100
            vg = rescale(vg, lambda t: k, vg.advance, self.stems, self.comp, self.slant, self.y0)
        return vg


def capital_o(src, cfg):
    o = cfg["capital_O"]
    return hp_capital_o(src.glyph("O", 0x4F), o["exponent"], o["exponent_inner"], o["widen"],
                        o["margin"], src.slant, src.y0)


def lu(src, cfg, cell):
    c = cfg["cjk"]
    return cjk.lu_glyphs(src.dir / CHIRON_SUBSET, c["weights"], cell, c["scale"])


def drawn(cfg, src, table, cell=600):
    s = cfg["symbols"]
    return symbols.build_symbols(table, src.stems, s["weight"], s["beam"], cell, src.slant, src.y0)


def build_monospaced(cfg, sources, family, unicodes, scale, fit_margin, extra, centred="",
                     natural2=False):
    """Grid and Transport: every Chivo glyph rescaled by the same factor.
    The characters in `centred` are moved up or down to sit on the middle of
    the capitals, where the Kite marks and the tracker's digits sit."""
    src = Source(sources / ROMAN, cfg)
    comp = cfg["stems"]["compensate"]
    font = TTFont(src.path)
    assemble.subset_font(font, unicodes, [])
    del font["HVAR"]  # rebuilt from gvar once every advance is final
    cell = round(600 * scale) if scale < 1 else 600
    zero = 1 - cfg["zero"]["narrow"] / 100
    cmap = font.getBestCmap()
    centred_names = {cmap[ord(ch)] for ch in centred if ord(ch) in cmap}
    derived = []
    minus = cmap.get(0x2212)
    for name in font.getGlyphOrder():
        vg = src.letter(name, cfg)
        k = scale * zero if name == "zero" else scale
        # Widening keeps the cell; narrowing narrows it with the glyph.
        advance = vg.advance if scale >= 1 else round(vg.advance * scale)
        if k > 1:
            vg = fitted_rescale(vg, k, advance, src.stems, comp, fit_margin)
        else:
            vg = rescale(vg, lambda t: k, advance, src.stems, comp)
        if name in centred_names:
            vg = vg.map(lambda t, ol: translate(ol, 0, symbols.MID - (bounds(ol)[1] + bounds(ol)[3]) / 2))
        assemble.put_glyph(font, vg)
        if name == minus and natural2:
            # The grid's natural: this minus centred on two cells, so a note
            # cell is one string of characters, in a canvas or in the DOM.
            derived.append(VarGlyph("uniF01B", 2 * vg.advance,
                                    {t: translate(ol, vg.advance / 2, 0) for t, ol in vg.masters.items()},
                                    0xF01B))
    _add(font, extra(src, cell) + derived)
    return _finish(font, cfg, family, italic=False, fixed_pitch=True)

def grid_glyph(src, cfg, name, k, advance, fit_margin):
    """Chivo's `name` (or Motif's own drawing of it) `k` times as wide on a
    cell `advance` wide, as Motif Grid and Motif Notes have it."""
    comp = cfg["stems"]["compensate"]
    if name == "zero":
        k *= 1 - cfg["grid"]["narrow-zero"] / 100
    if name in src.d_forms and k > 1:
        # Chivo's D sits right of the cell's middle — its stem on the H's,
        # its bowl almost at the edge — so fitting it whole stops at the
        # bowl and leaves the D hardly wider than Chivo's while the H
        # beside it grows by `widen`; and a round bowl already reads
        # narrower than a square one. So the D is fitted by its stem
        # alone, landing where the H's does, and the bowl is redrawn to
        # end at the margin.
        return src.round_d(fitted_rescale(src.glyph(name), k, advance, src.stems, comp, fit_margin,
                                          right=False), cfg, advance - fit_margin)
    vg = src.letter(name, cfg)
    if k > 1:
        return fitted_rescale(vg, k, advance, src.stems, comp, fit_margin)
    return rescale(vg, lambda t: k, advance, src.stems, comp)


def note_widths(cfg):
    """Motif Notes' advances: a letter's or an octave digit's, and the
    accidental's, which is what two of those leave of the four grid cells."""
    cell = round(600 * (1 + cfg["notes"]["widen"] / 100))
    return cell, 4 * 600 - 2 * cell


def build_notes(cfg, sources, family, unicodes):
    """Motif Notes: a note's name — letter, accidental, octave digit — on four
    of Motif Grid's cells. Everything is `[notes] widen` wider than in Motif
    Grid, the letter's and the digit's cells with it; the accidental's slot is
    what they leave of the four. Its natural is a short thin dash."""
    n = cfg["notes"]
    src = Source(sources / ROMAN, cfg)
    font = TTFont(src.path)
    assemble.subset_font(font, unicodes, [])
    del font["HVAR"]  # rebuilt from gvar once every advance is final
    widen = 1 + n["widen"] / 100
    cell, slot = note_widths(cfg)
    for name in font.getGlyphOrder():
        assemble.put_glyph(font, grid_glyph(src, cfg, name, widen * (1 + cfg["grid"]["widen"] / 100),
                                            cell, n["margin"]))
    s = cfg["symbols"]
    signs = symbols.build_symbols(symbols.NOTE_ACCIDENTALS, src.stems, s["weight"], s["beam"],
                                  slot=slot, widen=widen)
    comp = cfg["stems"]["compensate"]
    names = [rescale(vg, lambda t: widen, 2 * cell, src.stems, comp) for vg in lu(src, cfg, 600)]
    _add(font, signs + [symbols.short_natural(src.stems, slot, n["natural"], n["natural_weight"])] + names)
    return _finish(font, cfg, family, italic=False, fixed_pitch=False)


def build_grid(cfg, sources, family, unicodes, scale, fit_margin, extra, centred="",
               natural2=False):
    """Motif Grid: every Chivo glyph rescaled by the same factor in its own
    cell. The characters in `centred` are moved up or down to sit on the
    middle of the capitals, where the Kite marks and the tracker's digits
    sit."""
    src = Source(sources / ROMAN, cfg)
    font = TTFont(src.path)
    assemble.subset_font(font, unicodes, [])
    del font["HVAR"]  # rebuilt from gvar once every advance is final
    cmap = font.getBestCmap()
    centred_names = {cmap[ord(ch)] for ch in centred if ord(ch) in cmap}
    derived = []
    minus = cmap.get(0x2212)
    for name in font.getGlyphOrder():
        vg = grid_glyph(src, cfg, name, scale, src.glyph(name).advance, fit_margin)
        if name in centred_names:
            vg = vg.map(lambda t, ol: translate(ol, 0, symbols.MID - (bounds(ol)[1] + bounds(ol)[3]) / 2))
        assemble.put_glyph(font, vg)
        if name == minus and natural2:
            # The grid's natural: this minus centred on two cells, so a note
            # cell is one string of characters, in a canvas or in the DOM.
            derived.append(VarGlyph("uniF01B", 2 * vg.advance,
                                    {t: translate(ol, vg.advance / 2, 0) for t, ol in vg.masters.items()},
                                    0xF01B))
    _add(font, extra(src, 600) + derived)
    return _finish(font, cfg, family, italic=False, fixed_pitch=True)


def build_code(cfg, sources, italic, mono=False, terminal=False):
    """Motif Code: Chivo Mono with i I l narrow and M m W w wide, digits and
    punctuation on the cell. With `mono`, Motif Mono: the same face with every
    letter left on the cell — Chivo Mono's own widths, Motif's O and zero.

    `terminal` is Motif Mono as it is released: with all a terminal draws
    (cells.py, signs.py), and without the lü. Those are two cells wide, and
    one such glyph is enough for Qt, and so for Konsole, to call the font
    proportional and leave it out of the list. Microtone serves the face
    without the terminal's thousand glyphs."""
    src = Source(sources / (ITALIC if italic else ROMAN), cfg)
    c, comp = cfg["code"], cfg["stems"]["compensate"]
    font = TTFont(src.path)
    features = ["ccmp", "locl", "mark", "mkmk"]
    assemble.subset_font(font, list(font.getBestCmap()), features)
    del font["HVAR"]
    factor, base = ({}, {}) if mono else code_factors(font, c)
    # Chivo's hyphen is less than half the + and =, so "-=" reads as ".=";
    # the code face lengthens it, and the en and em dashes after it so the
    # three stay apart (the em dash on a wider cell). Their raised .cap forms
    # follow.
    cmap = font.getBestCmap()
    bars = {} if mono else {cmap[cp]: (c[key], c.get(key + "_advance", 600))
                            for cp, key in ((0x2D, "hyphen"), (0x2013, "endash"), (0x2014, "emdash"))}
    bars.update({g: bars[g.split(".")[0]] for g in font.getGlyphOrder() if g.split(".")[0] in bars})
    glyf = font["glyf"]
    moved = {}
    # Each narrowed or widened letter takes its stems from where they match
    # the n's (lowercase) or the H's (capitals); its accented forms follow it.
    xh, cap = src.font["OS/2"].sxHeight, src.font["OS/2"].sCapHeight
    weights = {}
    for letter in set(base.values()):
        low = letter.islower()
        weights[letter] = matched_weights(src.glyph(letter), src.glyph("n" if low else "H"),
                                          c["narrow_factor"] if letter in c["narrow_letters"] else c["wide_factor"],
                                          xh if low else cap, xh * 0.5 if low else cap * 0.3, c["extrapolate"])
    for name in font.getGlyphOrder():
        if name in factor:
            s = factor[name]
            g = src.letter(name, cfg)
            vg = rescale(g, lambda t: s, round(600 * s), src.stems, comp, src.slant, src.y0,
                         tx_of_t=weights[base[name]],
                         keep=_lone_mark(g, xh if base[name].islower() else cap))
            moved[name] = _anchor_mover(s, 600, round(600 * s), src.slant, src.y0)
        elif src.redrawn(name):
            vg = src.letter(name, cfg)
        elif name == "zero":
            k = 1 - cfg["zero"]["narrow"] / 100
            vg = rescale(src.glyph(name), lambda t: k, 600, src.stems, comp, src.slant, src.y0)
        elif name in bars:
            vg = _lengthen(src.glyph(name), *bars[name], src.slant, src.y0)
        elif glyf[name].isComposite() and _reaches(glyf, name, factor):
            vg = src.glyph(name)  # decomposed: its parts are about to change shape
        else:
            continue
        assemble.put_glyph(font, vg)
    assemble.patch_anchors(font, moved)
    # Chivo's italic gives U+FEFF a cell where the roman gives it none; the
    # editor needs every character to measure alike in both.
    for cp in ZERO_WIDTH:
        g = font.getBestCmap().get(cp)
        if g and font["glyf"][g].numberOfContours == 0:
            font["hmtx"][g] = (0, 0)
    extra = drawn(cfg, src, symbols.SINGLE_CELL_MUSIC)
    if terminal:
        hhea, have = font["hhea"], font.getBestCmap()
        cell, dots = cells.build_cells(src.stems, cfg["terminal"], hhea.ascent, hhea.descent)
        # What Chivo has stays Chivo's.
        extra += [vg for vg in cell + signs.build_signs(src, cfg) if vg.unicode not in have]
        _add(font, extra)
        _add_composites(font, dots)
        _on_the_cell(font, src)
        # One cell height in every program: Windows' own console measures a
        # line by the win metrics, which Chivo sets to its tallest accents.
        font["OS/2"].usWinAscent, font["OS/2"].usWinDescent = hhea.ascent, -hhea.descent
    else:
        _add(font, extra + lu(src, cfg, 600))
    family = "Motif Mono" if mono else "Motif Code"
    return _finish(font, cfg, family, italic=italic, fixed_pitch=mono, features=features)


def code_factors(font, c):
    """Which glyphs the code face narrows or widens, and by what: the
    configured letters, their accented forms (by canonical decomposition),
    dotless i and l with stroke, and any unencoded alternate named after one
    of them. Also returns each one's base letter."""
    extra = {0x0131: "i", 0x0142: "l"}
    out, base = {}, {}
    cmap = font.getBestCmap()
    for cp, g in cmap.items():
        b = extra.get(cp) or unicodedata.normalize("NFD", chr(cp))[0]
        if b in c["narrow_letters"]:
            out[g], base[g] = c["narrow_factor"], b
        elif b in c["wide_letters"]:
            out[g], base[g] = c["wide_factor"], b
    for g in font.getGlyphOrder():
        root = g.split(".")[0]
        if g not in out and "." in g and root in out:
            out[g], base[g] = out[root], base[root]
    return out, base


def grid_extra(cfg):
    """Motif Grid's own glyphs: every drawn symbol and the lü."""
    def extra(src, cell):
        return drawn(cfg, src, symbols.SINGLE_CELL_MUSIC + symbols.GRID_PUA) + lu(src, cfg, 600)
    return extra


def _lone_mark(vg, height):
    """The index of the one contour standing wholly above the letter (an i's
    dot, a single accent), which keeps its size when the letter narrows; none
    when there are several (ï's two dots would collide)."""
    above = [i for i, c in enumerate(vg.masters[0.0]) if min(p[1] for p in c) > height * 0.95]
    return set(above) if len(above) == 1 else set()


def _lengthen(vg, length, advance, slant, y0):
    """A level bar made `length` units long at every weight, about its own
    middle, on a cell `advance` wide (centred as it was): the points left of
    the middle move left, the rest right. Italic bars are measured and moved
    along the slant, so they keep their angle."""
    shift = (advance - vg.advance) / 2
    def fn(t, ol):
        u = [x - slant * (y - y0) for c in ol for x, y, _ in c]
        mid, d = (min(u) + max(u)) / 2, (length - (max(u) - min(u))) / 2
        return [[(x + shift + (d if x - slant * (y - y0) > mid else -d), y, on) for x, y, on in c]
                for c in ol]
    return VarGlyph(vg.name, advance, {t: fn(t, vg.masters[t]) for t in vg.masters}, vg.unicode)


def _reaches(glyf, name, targets, seen=None):
    seen = seen or set()
    for comp in glyf[name].components:
        if comp.glyphName in targets:
            return True
        if comp.glyphName not in seen and glyf[comp.glyphName].isComposite():
            seen.add(comp.glyphName)
            if _reaches(glyf, comp.glyphName, targets, seen):
                return True
    return False


def _anchor_mover(s, adv_in, adv_out, slant, y0):
    def move(x, y):
        u = x - slant * (y - y0)
        return adv_out / 2 + s * (u - adv_in / 2) + slant * (y - y0)
    return move


def _add(font, glyphs):
    order = font.getGlyphOrder()
    for vg in glyphs:
        if vg.name not in order:
            order.append(vg.name)
    font.setGlyphOrder(order)
    font["glyf"].glyphOrder = order
    for vg in glyphs:
        assemble.put_glyph(font, vg)
    cmap = dict(font.getBestCmap())
    cmap.update({vg.unicode: vg.name for vg in glyphs if vg.unicode is not None})
    assemble.set_cmap(font, cmap)


def _on_the_cell(font, src):
    """Every glyph 600 units wide or, a combining mark, none, at every weight.
    Chivo has a few others without a character of their own: parts of accented
    letters, whose advance nobody reads, and the acute that Polish text puts
    for ´, which does move what follows it."""
    glyf, hmtx = font["glyf"], font["hmtx"]
    for variations in font["gvar"].variations.values():
        for v in variations:  # the last four points are the glyph's edges: its advance
            v.coordinates[-4:] = [(0, 0)] * 4
    parts = {c.glyphName for g in font.getGlyphOrder() if glyf[g].isComposite() for c in glyf[g].components}
    for name in font.getGlyphOrder():
        advance, lsb = hmtx[name]
        if advance in (0, cells.W):
            continue
        if name in parts:
            hmtx[name] = (cells.W, lsb)
        else:
            vg = src.glyph(name)
            assemble.put_glyph(font, VarGlyph(name, cells.W, {
                t: translate(ol, (cells.W - advance) / 2, 0) for t, ol in vg.masters.items()}))


def _add_composites(font, table):
    """{code point: (name of a glyph, [(dx, dy), …])}: that glyph repeated."""
    order = font.getGlyphOrder()
    names = {cp: cells.glyph_name(cp) for cp in table}
    order += names.values()
    font.setGlyphOrder(order)
    font["glyf"].glyphOrder = order
    for cp, (part, at) in table.items():
        assemble.put_composite(font, names[cp], part, at)
    assemble.set_cmap(font, {**font.getBestCmap(), **names})


def _finish(font, cfg, family, italic, fixed_pitch, features=()):
    # A second pass drops what nothing reaches any more (components that were
    # decomposed away).
    assemble.subset_font(font, list(font.getBestCmap()), features)
    assemble.set_names(font, family, italic, cfg["version"], META)
    assemble.finish(font, cfg["version"], cfg["date"], fixed_pitch)
    return font
