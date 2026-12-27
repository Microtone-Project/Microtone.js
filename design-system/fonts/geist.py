#!/usr/bin/env python3
"""Cut Geist, the wordmark's face, for serving with the apps.

"Microtone" at the head of both apps, the product page's headings and the
player's titles are set in Geist (weights 400–900). It used to come from
Google Fonts, so an app without a connection showed another typeface, and
everybody's visit was told to Google. This makes the one file both apps serve
instead, core/fonts/geist.woff2, with its licence beside it.

    python3 geist.py

Every character of the font is kept (a song's title is set in it, in whatever
script it is written), and so are the layout features that act by themselves
and the figures' ones, the same set Google's files have; the font's stylistic
alternates, which nothing asks for, go. The weight axis is cut to the range
the stylesheets declare. Deterministic: the same source and fontTools make
the same bytes. test/node/geist-font.test.js pins the result.

Source (sources/): Geist[wght].ttf, Version 1.800, from
github.com/google/fonts, ofl/geist/ at 87a44ad3d453 (2026-04-09), the version
Google Fonts serves, renamed Geist-VF.ttf; the licence is Geist-OFL.txt (OFL
1.1, no Reserved Font Name).
"""

from __future__ import annotations

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

from opensans import HERE, SOURCES, subset_woff2

OUT = HERE.parent.parent / "core" / "fonts"
WEIGHTS = (400, 400, 900)  # lightest, default, heaviest
FEATURES = ("ccmp", "locl", "liga", "kern", "mark", "mkmk", "pnum", "tnum", "frac", "numr", "dnom")


def main() -> None:
    font = TTFont(SOURCES / "Geist-VF.ttf", recalcTimestamp=False)
    font = instancer.instantiateVariableFont(font, {"wght": WEIGHTS}, updateFontNames=False)
    if "meta" in font:  # design languages: nothing reads it here, and the subsetter cannot
        del font["meta"]
    data = subset_woff2(font, set(font.getBestCmap()), FEATURES)
    (OUT / "geist.woff2").write_bytes(data)
    (OUT / "Geist-OFL.txt").write_bytes((SOURCES / "Geist-OFL.txt").read_bytes())
    print(f"wrote core/fonts/geist.woff2 ({len(data) / 1024:.0f} KiB) and Geist-OFL.txt")


if __name__ == "__main__":
    main()
