# Motif — Microtone's typefaces

Motif is [Chivo Mono](https://github.com/Omnibus-Type/Chivo) rebuilt for five
jobs in the tracker, plus the symbols a tracker grid needs and twelve Chinese
pitch names. It is built here and shipped from `core/fonts/`, where the tracker
and Microtone Touch both serve it.

| Family | File | Used by | What changes |
|---|---|---|---|
| **Motif Grid** | `motif-grid.woff2` | Timeline, Cues, Patterns, chord and notation makers, keymap (`--cv-font`), every note shown as a symbol outside them, vibrato wave buttons; Microtone Touch's notes (grid, keys) | every glyph 20% wider in the same 600-unit cell; ASCII, `·`, `−`, the symbols below and the lü only |
| **Motif Notes** | `motif-notes.woff2` | a note's name inside those note cells (`--note-font`): letter, accidental, octave digit | every glyph 20% wider than Motif Grid's, the letter's and the digit's cells with it, and the accidental on what they leave of the note's four cells; the natural a short thin dash; `A–Z`, `0–9`, `?`, the two-cell accidentals and the lü only |
| **Motif Transport** | `motif-transport.woff2` | the transport readouts (Oct, Inst, Step, Cue, Row, BPM, Spd) | every glyph and its cell 10% narrower; ASCII only |
| **Motif Code** | `motif-code.woff2`, `motif-code-italic.woff2` | the Motif editor, the manual's code | restricted proportional: `i I l` ×0.75, `M m W w` ×1.25 (stems as heavy as `n`'s and `H`'s at every weight), digits and punctuation stay on the cell; the hyphen lengthened so `-=` does not read as `.=`, and the en and em dashes after it (the em dash on a 750-unit cell); all of Chivo Mono's characters |
| **Motif Mono** | `motif-mono.woff2` | every other monospace in the tracker (`--mono-font`): hex and number fields, indexes, readouts, key names, canvas labels; also what Grid and Transport fall back to | Motif Code with every letter left on the cell — Chivo Mono's own widths, strictly monospaced; all of Chivo Mono's characters. The released font has an italic and all a terminal draws besides (below) |

In all of them the capital **O is square and wide** and the **zero narrow and
oval**, the way HP's terminals told them apart — no slashed or dotted zero.
Between them the **D's bowl is round**, half an ellipse from top bar to bottom
bar, so the D is neither a square O nor a stemless 0 (Ð and Đ follow it).
**C, G, c, e, 5, 6 and 9 are opened**: their terminals end further round the
bowl than Chivo's, so C and G stand apart from O, 0 and 6, c and e from o, and
5, 6 and 9 from S, 8, 0, b and q, at grid sizes and at heavy weights. The **z
is drawn wider in its own cell**, as wide as the n and x beside it (Chivo's is
narrower), its strokes no heavier. Every face is variable on weight, 100–900, with
Chivo's own three masters (Thin, Medium, Black); the drawn symbols and the lü
follow the weight too.

Why separate families rather than a width axis: some browsers lack
`font-variation-settings`, and unlike body text the grid cannot tolerate a
width that silently fails to apply.

## Building

```sh
python3 build.py              # every variant, then proof sheets in build/proof/
python3 build.py --no-proof
```

Needs Python 3.11+ and fontTools with brotli (WOFF2); the proofs need `hb-view`
(HarfBuzz) and Pillow. The build is deterministic: the same sources and
`motif.toml` make the same bytes (the date in `motif.toml` is stamped into the
fonts). It writes the `.woff2` files, `notewidths.js` and `OFL.txt` into
`core/fonts/`, which are committed — the sites have no build step —
and installable `.ttf` copies into `build/` (not committed).

**To try other widths**, change the three numbers at the top of `motif.toml` —
`[grid] widen`, `[notes] widen` and `[transport] narrow` — rebuild, and reload the app. Every
other dial (the O's squareness, the D's roundness, the apertures of C G c e 5 6 9, the z's width, the code face's
letters and factors, the symbols' stroke weight, the lü's weights and size) is
in the same file with a comment. The WEIGHT a note is written at is not in this build, since every face is
variable: it is `--weight-note` in `microtone-worker/css/microtone.css`, for the
canvases and the pages both, and needs only a reload.
`test/node/motif-font.test.js` (run from
`microtone-worker/`) reads the shipped fonts and fails if they no longer match
`motif.toml`, or lack a character the cell painter writes — so a config edit
that was never rebuilt shows up there.

## The Motif Code and Motif Mono release

Motif Code and Motif Mono are also released as fonts of their own, from the
sibling repository `../motif-code/` (beside this checkout): the variable fonts,
a static font for every named weight, WOFF2s and specimen pictures, an archive
for each family, built by its `build_dist_package.py`. It carries a copy of
`motiffont/`, four of `sources/`, `motif.toml`, `OFL.txt` and the Syntello
scheme; after a change to either face, run `python3 build_dist_package.py
--sync` there (it copies them from here, then builds), bump `version` in
`motif.toml` if the shapes changed, and add a line to that README's *Versions*.
Its Motif Code WOFF2s are byte for byte the `motif-code*.woff2` this build
writes.

**Motif Mono is released for terminals** (`build_code(…, mono=True,
terminal=True)`): with an italic, a thousand more characters, and without the
lü. The apps' `motif-mono.woff2` has none of that, and is a third smaller for
it; `build.py` leaves the terminal's version in `build/`
(`motif-mono-terminal*.ttf`) with its proof sheets, for looking at. That repository's build
checks what a terminal needs of it, and stops where something is missing.

## How it is made

Everything is fontTools working on Chivo Mono's own variable TTF — no
glyphsLib/fontmake, so `sources/` holds the compiled release rather than the
`.glyphs` file (its outlines are the same). `motiffont/faces.py` makes each
face into a finished font; `build.py` only says where Microtone keeps them, so
the release repository can build the code face from the same package.

- **Wider and narrower without getting bolder or lighter** (`widths.py`). A
  plain stretch thickens every vertical stem by the stretch. Instead each
  master takes its *x* coordinates from the weight whose stems, once scaled,
  come out exactly as thick as the master's own, and its *y* coordinates from
  the master itself. Chivo's masters are point-compatible, so mixing two
  weights' coordinates is legitimate. `[stems] compensate` dials this between
  none and full. In the grid face a widened glyph also stops `margin` units
  short of the cell edge (`#`, `M`, `W`, `@` widen less or not at all), so
  neighbouring cells never touch.
- **Motif Notes** (`faces.py build_notes`) is Motif Grid's own glyphs made by
  `[notes] widen` more, on cells wider by as much. Three characters stand on a
  note's four cells, so there is room: at 20% the letter and the octave digit
  take 720 units each and the accidental the 960 left. The build writes those
  widths to `core/fonts/notewidths.js` as well, where the painters get them
  (`motifglyphs.js noteNameCells()`): a canvas lays the three characters out
  itself, and with other widths than the font's the accidental stands off
  centre. Each accidental's ink is centred on its slot. The accidentals are drawn again with
  their centre lines spread and the same nib, no nearer than `SLOT_MARGIN` to
  the slot's edge (`symbols.py Ctx.wide`), so the widest, the triple flat, hardly
  grows; the double sharps grow in both directions. The lü are rescaled as the
  letters are, their stems kept. The natural is `[notes] natural` units long and
  `natural_weight` of a bar thick: it is in most notes and says the least. It
  is a face of its own rather than more code points of Grid's so that a note
  written in a page is still text, for a screen reader and the clipboard. A
  Kite note on a legacy cell has its tick among the four, so there the name
  stays in Motif Grid, as sentinels, raw pitches, periods and interrupts do.
- **The code face's narrow and wide letters** (`widths.py matched_weights`)
  get their stems from wherever they match the `n`'s (lowercase) or the `H`'s
  (capitals) at that master, not from their own. Chivo squeezes `M m W w`
  harder the heavier it gets — at Black an `m`'s stems are three quarters of
  an `n`'s — because they must share one cell; widened, they have the room
  again. A narrowed `i I l` at Black needs a weight heavier than Black, which
  is read past the master (`[code] extrapolate`; these letters have no counters
  to close). Strokes are measured across the letter's leftmost stroke, at a
  height where that stroke thickens steadily with weight (low down, `W`'s
  diagonals merge). A lone mark above a narrowed letter — the `i`'s dot, a
  single accent — keeps its own size and only moves with the letter.
- **The O** (`widths.py hp_capital_o`) is redrawn as a superellipse in each
  master's own box, pushed out by `[capital_O] widen`, keeping the master's
  stroke thicknesses; italic O is drawn upright and slanted after.
- **The D** (`widths.py round_capital_d`) keeps Chivo's stem and bars and
  redraws the bowl as half a superellipse (`[capital_D]`: nearly an ellipse,
  as wide as half the D is tall), its counter likewise, every master keeping
  its own stem, bar and bowl thicknesses. In the grid face the D is fitted
  by its stem alone, which lands where the H's does, and the bowl is redrawn
  to end at the margin: Chivo's D sits right of the cell's middle, so fitted
  whole it stopped at the bowl and came out narrower than the H beside it —
  narrower still to the eye, being round. Ð and Đ are Chivo's D with a bar
  laid over it; the bar is kept and the D under it redrawn. Ď is a composite
  and follows; the narrow digraphs Ǆ ǅ are drawn separately and keep Chivo's.
- **The apertures** (`apertures.py`): Chivo cuts the arms of C, G, c, e, 5, 6
  and 9 level, about where the bowl turns vertical. Each cut moves `[apertures]` units
  further from the middle and stays level; the outer and inner curves into it,
  from the bowl's top or bottom, are refitted as the same curves made shorter,
  every spline keeping its points (least squares on the TrueType off-curve
  points, within 1 unit of Chivo's curve), so the masters still interpolate.
  The cuts are found in the outline, not named, and the accented forms follow
  their letter; ¢, ©, æ, œ and the superscript and fraction digits are drawn
  separately in Chivo and keep its closed forms.
- **The wider z** (`faces.py Source.letter`, `[in_cell]`) is the same rescale
  as the grid's widening, about the cell's centre with the advance kept, so its
  stems keep their thickness; ź ż ž are Chivo's composites over it and follow.
- **The symbols** (`symbols.py`, `stroke.py`) are centre lines stroked with an
  *elliptical* nib whose axes are Chivo's vertical stem and horizontal bar at
  that weight (times `[symbols] weight`), so a symbol's verticals, horizontals
  and diagonals carry the same contrast as the letters' — and apexes are cut
  flat the way Chivo cuts `^ < > v`. The point count of a stroke depends only
  on its centre line, never on the nib, so the three masters interpolate.
  A flat's bowl leaves the stem a little above mid-height, is widest high up
  and runs in one long curve into the foot, which it shares with the stem in
  a single flat cut; double and triple flats are full-size flats, each bowl
  leaning on the next stem, as engraved music writes them.
- **What fills a terminal's cell** (`cells.py`): box drawing, blocks, shades,
  the legacy-computing mosaics, braille, Powerline, bracket pieces, on a cell of
  600 units by the line's whole height. The characters with a descriptive
  Unicode name are drawn from the name, so there is no table of 300 shapes to
  mistype. Shapes made of rectangles are put together on a grid of *named*
  coordinates and traced once, so a junction is one contour and the masters
  agree by construction. A double's lines keep their places at every weight, and
  nothing here slants, so that bold, italic and regular boxes join. `[terminal]
  overlap` is what covers the seams where a renderer rounds the cell up;
  upright lines reach further (`overlap_down`), as Fira Code's and JuliaMono's
  do, because xterm sets its rows a pixel or two apart. Blocks do not: their
  colour would show in the next row.
- **What programs print** (`signs.py`): arrows, shapes, dingbats, keyboard and
  mathematical signs, control pictures, code page 437's Greek. They are stroked
  as the musical symbols are, with a most to the nib's width, because a Black
  arrow of Black stems is a blot. Arrows and shapes stand on the box lines'
  height (`──▶`), mathematics on Chivo's `+`.
- **No glyph of the terminal's Motif Mono may be wider than the cell**, the lü
  included: fontconfig then calls the font "dual" and Qt, and so Konsole, does
  not list it as monospaced. Chivo has one such glyph that text can reach, the
  acute that Polish puts for `´` (`faces.py _on_the_cell`).
- **The lü** (`cjk.py`) come from Chiron Hei HK, a CFF2 variable font: each is
  read at the Chiron weights `[cjk] weights` maps onto Motif's masters,
  converted to quadratics with cu2qu across all three at once (so they stay
  compatible), and centred in two cells. `sources/ChironHeiHK-lu.otf` is those
  twelve glyphs cut out of the 26 MB original; `build.py --chiron PATH`
  refreshes it from a full `ChironHeiHKVF.otf`.

## Character set

`core/fonts/motifglyphs.js` names every code point below; the painter
(`src/ui/cellpaint.js`) is the grid's only writer of them.

| Code points | Cells | What |
|---|---|---|
| U+266F ♯, U+266E ♮, U+266D ♭, U+1D12A 𝄪, U+1D12B 𝄫, U+1D260 (triple flat) | 1 | Unicode accidentals |
| U+1D1EB–U+1D1EE | 1 | Stein-Zimmermann quarter-tone accidentals (Unicode 18.0): half sharp, one-and-a-half sharp, reversed flat, reversed flat and flat |
| U+F000 / U+F001 | 1 | Kite up tick (top on the capitals) / down tick (bottom on the baseline) |
| U+F002 / U+F003 | 1 | Kite double up / double down, spanning the capitals |
| U+F004 | 1 | Kite's unmarked degree, the big dot |
| U+F00C / U+F00D | 1 | volume slide up / down (the tick, centred) |
| U+F00E / U+F00F | 1 | panning slide left / right |
| U+F010–U+F018 | 2 | two-cell sharp, flat, double sharp, double flat, triple flat, half sharp, sesquisharp, reversed flat, sesquiflat — matched by eye to one width, `DW_WIDTH` in `symbols.py` (a sharp's beams span it; a flat's open bowl gets about four fifths) |
| U+F01B | 2 | the grid's natural: the minus centred on two cells, so a note is one string (`C` + U+F01B + `4`) |
| U+F019 / U+F01A | 2 | two-cell triple sharp (♯𝄪) and quadruple sharp (𝄪𝄪, the two enlarged and overlapping), which Unicode has no code point for |
| U+F030–U+F033 | 4 | note sentinels: key-off, note cut (three wedges), fade (three waves), fast fade (sinc with a wedge) |
| U+F040–U+F045 | 2 | vibrato and LFO waveforms: sine, ramp down, square, random, ramp up, triangle — one period edge to edge, so `` draws two that join |
| 黃大太夾姑仲蕤林夷南無應 | 2 | the twelve lü (Grid and Code) |

Motif Notes has U+F010–U+F01B again, 1.6 cells wide, and the lü, 2.4.

The grid's natural (the `-` of `C-4`) is U+F01B, the minus sign centred on
the two-cell accidental slot. In Motif Grid, `·`, `-`, `−` and `+` are moved to
the middle of the capitals (`[grid] centred`), level with the Kite marks and
the digits, so empty cells, naturals and fine slides line up with the notes.

## Open Sans, baked static

The tracker's chrome is Open Sans (not Motif) at four widths. It is NOT
built here into a face of our own: `opensans.py` only cuts the variable
Open Sans into static instances — four families (`Open Sans W75`, `W87`
(wdth 86.67), `W96`, `W100`) × weights 400–800 × upright and italic, each
split into a Latin file (every Latin letter, IPA, the combining marks) and an
"ext" file (Greek, Cyrillic, Hebrew, symbols) — and writes them with their
`@font-face` rules to `microtone-worker/fonts/` (Microtone Touch has no Open
Sans). The reason is the desktop app on Linux: Google Fonts sniffs the user
agent, and WebKitGTK's reads as an old Safari, so it was sent static files at
three named widths (75, 87.5, 100) with no axes — `font-variation-settings`
had nothing to vary, and the chrome came out at full width. Self-hosted
static families give every browser the same files. The stylesheet names a
width by its token (`--ui-font`, `--ui-small-font`, `--ui-full-font`,
`--ui-condensed-font`), never by `font-variation-settings`.

```sh
python3 opensans.py           # about 25 s; deterministic
```

A new width or weight is an entry in `WIDTHS`/`WEIGHTS` at the top of the
script and a rebuild (a width also wants a token in `microtone.css`).
`test/node/opensans-font.test.js` checks the generated stylesheet against the
files and the table, and that no page reaches for a font variation.

## Korean: Pretendard and Microtone Hanja

Neither Open Sans nor Motif has Hangul, so Korean used to come out in
whatever the platform had (or as boxes, in a desktop build on a machine
without a Korean font). `korean.py` writes `microtone-worker/fonts/korean.css`
and `korean/`, and every font stack in `microtone.css` names the two families
right after its own faces; their `unicode-range`s keep them off every other
character, so nothing but Hangul and ideographs changes face.

- **Pretendard** is NOT rebuilt here: it is its author's own web build (the
  variable font cut into 92 files by character, npm package `pretendard`
  1.3.9), copied byte for byte. `korean.py` keeps the 86 files that hold Hangul
  and narrows each one's range to the Hangul and CJK punctuation in it, so a
  page fetches only the files for the syllables it shows (2.8 MB in all).
  Pretendard declares a Reserved Font Name; shipping its own files unmodified
  keeps that out of question.
- **Microtone Hanja** is the few ideographs the interface writes (`HANJA` in
  the script: 十二律, the lü as the notation spells them, a language's own
  name, a glossed Korean word) cut from Chiron Hei HK, as the lü in Motif
  are, and kept variable (wght 200…900). Pretendard has no hanja.

```sh
python3 korean.py                                   # deterministic
python3 korean.py --pretendard PKG                  # refresh from an unpacked npm package
python3 korean.py --chiron ChironHeiHKVF.otf        # refresh the hanja cut (a new HANJA)
```

`test/node/korean-font.test.js` checks the stylesheet against the files, that
every syllable has exactly one file, and that every ideograph in the app's
sources is in `HANJA` — a new one fails it until it is added and cut.

## Geist

The wordmark in both apps, the product page's headings and the player's titles are
Geist, at weights 400 to 900. `geist.py` cuts one file from the variable font,
`core/fonts/geist.woff2` (43 KB): every character, because a song's title can be in
any of its scripts, and the same layout features as Google's own files, without
the stylistic sets. Until 2026-12-27 it came from Google Fonts, which now serves
nothing to either app. The glyphs and widths are the ones Google served
(compared at 400, 650 and 900 over all 604
characters Google sends; only `¤` differs, by less than a unit).

```sh
python3 geist.py              # deterministic
```

`test/node/geist-font.test.js` checks the file, that both apps declare it, and
that no page fetches a typeface from another company's server.

## Licence

The fonts are under the [SIL Open Font License 1.1](OFL.txt), as their sources
are: Chivo Mono © 2018 The Chivo Project Authors (*Chivo is a trademark of
Omnibus-Type*, which is why this is called Motif); Chiron Hei HK © 2023–2026
Tamcy, based on Source Han Sans © 2014–2025 Adobe. Neither source declares a
Reserved Font Name. The build scripts are part of Microtone.

Sources, as copied in on 2026-10-20:

| File | From | SHA-256 |
|---|---|---|
| `sources/ChivoMono-VF.ttf` | `ChivoMono[wght].ttf`, Chivo Mono 1.008 | `725256f30b7b1b25dd001a96ff8d4a23773197bb886cd847a97ff8eabc9c1d9d` |
| `sources/ChivoMono-Italic-VF.ttf` | `ChivoMono-Italic[wght].ttf`, 1.008 | `e6c3e5469d99fee864414845d95ef6aa2fb166121bddd7486d6958c4a54e3aea` |
| `sources/ChironHeiHK-lu.otf` | cut from `ChironHeiHKVF.otf` 2.609 | (original: `6ae76cc51e033a8ba83d13b8261186706b6019a99ecdd8519500b5dda56ab53e`) |
| `sources/OpenSans-VF.ttf` | `OpenSans[wdth,wght].ttf`, Open Sans 3.003 (google/fonts `ofl/opensans/` at `db398e70ce14`, copied 2026-11-05) | `36643644f318a812aab2d2ed3bb98f8cf0872527f835fe9398d95fe6b9adb878` |
| `sources/OpenSans-Italic-VF.ttf` | `OpenSans-Italic[wdth,wght].ttf`, 3.003 | `fe269381e992f32e135801740998544d6235061e37c93ec067ad2be3edd5b17b` |
| `sources/Geist-VF.ttf` | `Geist[wght].ttf`, Geist 1.800 (google/fonts `ofl/geist/` at `87a44ad3d453`, copied 2026-12-27) | `73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659` |
| `sources/ChironHeiHK-hanja.otf` | cut from the same `ChironHeiHKVF.otf` 2.609 (2026-11-20) | — |
| `sources/Pretendard-dynamic-subset.css` | `dist/web/variable/pretendardvariable-dynamic-subset.css` of npm `pretendard` 1.3.9 (tarball `0ffc240cee83be02520fb4ac1b2a0a51052b9d13506ade0ba90c591dbbb3bd53`), with the files `microtone-worker/fonts/korean/pretendard/` holds | — |

Geist is © 2024 The Geist Project Authors under the OFL 1.1
(`sources/Geist-OFL.txt`, shipped as `core/fonts/Geist-OFL.txt`), with no Reserved
Font Name. Open Sans is © 2020 The Open Sans Project Authors under the OFL 1.1
(`sources/OpenSans-OFL.txt`, shipped as `microtone-worker/fonts/open-sans/OFL.txt`),
with no Reserved Font Name. Pretendard is © 2021 Kil Hyung-jin under the OFL
1.1 **with Reserved Font Name Pretendard** (`sources/Pretendard-OFL.txt`,
shipped as `microtone-worker/fonts/korean/pretendard/OFL.txt`); we ship its
files unmodified.
