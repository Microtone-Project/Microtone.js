# Taud Motif Language

**Motif** is Microtone's way of writing a song as a program. A Motif program — written in the **Taud Motif Language**, TML for short, and kept in a `.tml` file — describes the music itself (notes, melodies, chords, instruments, the arrangement) and the rules that make it (functions, probability, transformations). Building the program makes a whole Taud project: the patterns and cues, an instrument bank drawn from a soundfont, the mix, the mastering chain and the texts. The project carries its program, so it can be opened in the Motif view, changed and built again.

TML is **declarative**: a program says what the song is, not what to do in which order. Music is a value that can be named, passed, transformed and combined; every line on its own is part of the song; a name can be used anywhere in the block that defines it; and nothing, once made, changes. So a program can be read, and rearranged, in any order, and the song it builds stays the same.

TML is a small language of its own rather than JavaScript, so that a program can be shared and built by anyone without being trusted: it can reach nothing but the builtins listed here — not the page, the network, the files or the clock — and it runs on a budget of steps, so the worst a program can do is fail to build.

Companion documents: the **Taud File Format** defines the project a build writes, and the **Note Effects** reference what the effect letters in a program mean.

- **Created** by CuriousTorvald, 2026-10-11. Language version 2.
- **Files** — UTF-8 text with the extension `.tml`, at most 2 MiB.
- **Determinism** — the same program, built against the same soundfont by the same version of Microtone, makes the same project byte for byte, in the app and on the command line alike. Nothing in a program depends on the time, the machine, or chance that is not keyed to the song's seed.

## Conformance language

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** and **MAY** are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals and bold.

## 1. A first program

```
tml 2
song {
  title: "Three bars"
  tuning: "31-TET"
  tempo: 110
  bars: 3
  bar_rows: 16
}

instrument PIANO { bank: 0, program: 0 }
instrument KIT   { bank: 128, program: 0 }

lane tune { inst: PIANO }
lane kick { inst: KIT, pan: $80 }

// A tune in 31-TET: Dp is D half-flat, the neutral third over B flat.
melody(tune, at(1), "Bb4:4 Dp5:4 F5:8 | ~Ft5:12v r:4 | Bb5:16")

// A kick on every bar, and on a coin toss a second one.
let KICK = hit(kick, 0, 'Kick1', 50)
for bar in 1..3 {
  shift(KICK, at(bar))
  if chance(0.5, "second kick", bar) { hit(kick, at(bar, 10), 'Kick1', 36) }
}
```

Line by line: every program starts with `tml` and the language version. The `song` block says what the song is — its tuning, tempo and length. Each `instrument` is a preset of the soundfont, and each `lane` is one of the song's monophonic parts, playing an instrument. The rest is the music. `melody` is a line written as a string of notes (§8.4). `KICK` names a single kick drum — `'Kick1'` is the drum's name, the same in every tuning (§7.2) — which is music like any other; the `for` places it on the first row of every bar, and on a coin toss adds a second kick. The coin is keyed to what it is for — the second kick of that bar — and to the song's seed (§10), so the same program always tosses it the same way.

## 2. How a program is read

A program is made of **definitions** — the song and its parts (`song`, `instrument`, `lane`, `section`, `master`, `chain`, `articulation`), values (`let`) and functions (`fn`) — and **music**. A value can be a number, a list, a record, a function — or a **phrase**: music, the notes and effects a part of the song plays (§8.2). Every line on its own (a call, usually) is a piece of music, and the song is every piece of music the program's lines make, put together.

Three rules make a program declarative:

- **Order does not matter.** A name can be used anywhere in the block that defines it, above its own line as well as below, and the song's music is put together by rules (§8.2) that give the same result whatever order its pieces come in. The song's declaration can come last, its instruments after its lanes, and its helper functions before or after the music that uses them.
- **Nothing changes.** A name keeps the value it is given; lists and records are never changed, only used to make new ones. There is no assignment and no loop that runs "until": a value is built in one go (a comprehension, `map`, `scan`).
- **Music is a value.** The event builtins (`hit`, `melody`, `keyoff`…) do not write anything anywhere: they *make* music, which a program can name, move, repeat, transform and combine before it becomes part of the song.

Some music can only be placed once the rest of the song is known: a vibrato that steps round the effects of its lane, a volume ramp that steps round the volumes, music placed `under` the rest or made to `follow` another lane. These are **fitted** parts (§8.6). A build places the song in two passes: every cell that is placed for certain, then each fitted part against those.

The interpreter **MUST** give a program nothing but the values and builtins this document defines, and **MUST** stop a program that exceeds the limits in §12 with an error rather than run it further.

## 3. Lexical structure

### 3.1 Comments and line breaks

`//` starts a comment that runs to the end of the line; `/*` … `*/` encloses one that may span lines (they do not nest).

A line break ends a statement, as `;` does. Inside `( )`, `[ ]` and a record's `{ }`, line breaks are ignored, and so they are after an operator, a comma, `=`, `=>`, `then` and `else`: break a long expression after an operator or inside brackets.

```
let total = 1 + 2 +
  3                        // continues: the line ended on an operator
let chord = [
  'C4', 'E4', 'G4',        // continues: inside brackets
]
```

### 3.2 Numbers

| Form | Example | Value |
|---|---|---|
| decimal | `120`, `0.8`, `1e-3` | as written |
| tracker hexadecimal | `$7300`, `$80` | hexadecimal, as the pattern grid writes it |
| hexadecimal | `0x7300` | the same |
| binary | `0b1010` | ten |

A number may not run straight into letters: `12ab` is an error. Every number is an IEEE 754 double; the bitwise operators work on whole numbers as 32-bit integers.

### 3.3 Strings

`"…"` is a string on one line. Escapes: `\n` `\t` `\r` `\0` `\\` `\"` `\'` `\$` `\{` `\}`, `é` (four hexadecimal digits) and `\u{1F3B5}` (one to six).

`${…}` inside a string puts the value of an expression there: `"${n} bars"`. A list or a record reads as TML would write it.

`"""…"""` is a string over several lines. When the opening quotes end their line, that line break is not part of the text; when the closing quotes start a line of their own, the line break before them is not either, and their indentation is taken off every line — so the text can be indented with the code around it:

```
let ABOUT = """
  First paragraph.

  Second paragraph.
  """
```

reads `"First paragraph.\n\nSecond paragraph."`.

### 3.4 Pitches

`'…'` is a pitch: a note name in the song's tuning, such as `'C4'` or `'Cp4'` (§7.2). It is a number — a count of steps. The name of a General MIDI drum, such as `'Kick1'`, is a pitch too, though not a number.

### 3.5 Names and reserved words

A name is ASCII letters, digits and `_`, not starting with a digit; case matters. These words are reserved and cannot be names:

`tml` `let` `fn` `for` `in` `while` `if` `then` `else` `return` `break` `continue` `and` `or` `not` `true` `false` `none`

`song`, `instrument`, `lane`, `chain`, `articulation`, `master` and `section` are declarations only at the start of a statement, and `by` only after a range, so all eight may still be used as names (`fn dr(lane, bar)` is fine).

## 4. Values

| Type | Written | Notes |
|---|---|---|
| number | `42`, `0.5`, `$7300`, `'D5'` | an IEEE 754 double |
| string | `"text"` | |
| bool | `true`, `false` | |
| none | `none` | the absence of a value |
| list | `[1, 2, 3]` | ordered; a trailing comma is allowed |
| record | `{ root: 2, ivs: [0, 10] }` | named fields in the order first written |
| range | `1..8`, `0..<14 by 2` | whole numbers, made on demand (§5) |
| function | `fn(x) => x * 2` | §6 |
| phrase | made by the music builtins | music: §8.2 |
| pitch | `note("C4", GAMELAN)` | a pitch of a notation that is not the song's: §7.2. (A pitch of the song's is a number) |
| drum | `'Kick1'`, `drum(36)` | a General MIDI drum: §7.2 |
| lane | declared by `lane` | fields `name`, `label`, `index`, `inst`, `trim` |
| instrument | declared by `instrument` | field `name` |
| articulation | declared by `articulation` | fields `name` and `label`, its name in the project |

A record's fields are separated by commas or line breaks, and `{ name }` is short for `{ name: name }`. A field name may also be a string: `{ "pad 1": 3 }`.

No value ever changes. `xs + [v]` is a new list with `v` on the end, `with(xs, i, v)` a new list with item `i` replaced, and `merge(r, { f: v })` a new record with field `f` set.

**Truth.** `false`, `none`, `0` and `""` are false; every other value is true.

**Equality.** `==` compares numbers, strings and bools by value; lists, records and ranges by their contents; phrases by the cells they place for certain (and the very same fitted parts); pitches of other notations by their notation and step, and never equal to a number; and functions, lanes, instruments and articulations by identity.

### 4.1 Builtins and their arguments

§8–§10 list every builtin. Each entry gives the builtin's parameters in order, what it returns, and a table of its arguments: the name, the type it takes, the **default** — or *required* when it has none — and what it does.

- **Giving arguments.** Arguments are given by position, then by name (`hit(lead, 0, 'C4', vol: 40)`); any parameter can be named. A parameter written `name…` takes every positional argument left over, as many as are given, and cannot be named. A required argument left out is an error, and so are two values for one parameter and a name the builtin does not have.
- **`none` as a default** means the argument was not given, and passing `none` for it is the same as leaving it out. An argument whose default is something else must be given a value of its type: `none` is not one.
- **Checking.** A builtin checks each argument against its type and range before it does anything, and stops the build with an error that names the argument when one is wrong. Nothing is silently clamped or rounded unless its entry says so.

The types the entries name:

| Type | Takes |
|---|---|
| any | Any value |
| number | Any number |
| whole number | A number with no fractional part. Where a range is given (0–15), both ends are included |
| bool | `true` or `false`. Where an entry says *by truth*, any value is taken and read by its truth (§4): `0`, `none` and `""` are off |
| string | A string |
| list | A list — or a range, read as the list of its numbers |
| record | A record |
| function | A function: `fn(…) => …`, a function named with `fn name`, or a builtin's name (`map(xs, abs)`). Its entry says what it is called with and what it must return |
| pitch | A whole number of steps of the song's notation (§7.2), usually written `'C4'`; or a pitch of another notation, or a drum. Any whole number is a pitch; one that becomes a note must lie on the pattern grid — 65536-TET pitches `$00200`–`$FFFFF` (note words `$0020`–`$FFFF` in a legacy-format song): in 12-TET, C♯−1 to B14 |
| notation | A notation as the song's `tuning` takes it (§7.2), or `"General MIDI drums"`; or an instrument, for the notation it has of its own, or a lane, for the one its notes are read in — the song's when there is no other |
| row | A whole number naming a row of the song: 0 up to the song's length in rows less 1. A row outside the song is an error |
| end row | A whole number naming the row a span of rows stops *before* (it is not included). It may lie past the song's end: the span stops there |
| rows | A whole number of rows: a length, or a distance to move |
| volume | A number, 0–255 (0–63 in a legacy-format song). It need not be whole: the lane's trim is applied and the result rounded when the song is compiled (§11, step 3) |
| effect | A one-character string: a digit or a letter (`"S"` and `"s"` are the same effect) or a symbol (`":"`), as the Note Effects reference spells them; or an articulation, by the name its `articulation` declaration gives it. A small letter in quotes never means the articulation of that letter, and is an error where the song has one |
| effect argument | A whole number, $0000–$FFFF, as the grid writes it |
| lane | A lane: the name its `lane` declaration gives it, or an item of `lanes()` |
| instrument | An instrument: the name its `instrument` declaration gives it |
| articulation | An articulation: the name its `articulation` declaration gives it |
| music | A phrase; or `none`, which is no music; or a list of these (lists inside lists too), put together as §8.2 says |
| chord | A record: `root`, a whole number, the chord's root as a degree (§8.8: only its pitch class counts, so 31 is 0 in 31-TET); `ivs`, a list of at least one whole number, the chord's notes as intervals above the root in steps; and, optionally, `name`, any value, which errors call the chord by |
| direction | A record with the whole-number fields `az` and `el`, as `dir()` makes it (§8.8) |
| key | What a random choice is for (§10): a whole number, −2147483648 to 4294967295, or a string |

## 5. Expressions

From the loosest binding to the tightest:

| Operators | Meaning |
|---|---|
| `if c then a else b` | `a` when `c` is true, else `b` |
| `or` | the left value when it is true, else the right |
| `and` | the left value when it is false, else the right |
| `not` | true when the value is false |
| `==` `!=` `<` `<=` `>` `>=` | comparisons (numbers with numbers, strings with strings); they do not chain |
| `a..b` `a..<b` `… by s` | a range: `..` includes `b`, `..<` stops before it |
| `\|` | bitwise or |
| `^` | bitwise exclusive or |
| `&` | bitwise and |
| `<<` `>>` | bit shifts |
| `+` `-` | add (numbers, strings, lists) and subtract |
| `*` `/` `%` | multiply (a list or string times a whole number repeats it), divide, modulo |
| `-` `+` `~` (prefix) | negate, plus, bitwise not |
| `**` | power, right to left: `2 ** 3 ** 2` is 512, `-2 ** 2` is −4 |
| `f(…)` `x[i]` `x.name` | call, index, field |

The bitwise operators bind tighter than the comparisons, so `variant & 1 == 0` means `(variant & 1) == 0`.

`%` is a **floored** modulo: the result takes the sign of the divisor, so `-1 % 31` is 30 and a pitch class is never negative. Division and modulo by zero are errors.

**Ranges** run between whole numbers. `1..8` is one to eight; `0..<14 by 2` is 0, 2, … 12; `5..1` is empty, and `5..1 by -1` counts down. A range is a value: loop over it, index it, or make a list of it with `list`.

**Indexing.** `xs[i]` counts from 0; a negative index counts from the end (`xs[-1]` is the last item). `xs[a..b]` and `xs[a..<b]` are slices, of lists and strings alike. `r["name"]` is the field `name`, as `r.name` is. Reading a field a record does not have is an error; `get(r, "name", default)` is the gentle way.

**Comprehensions** make a list in one go: `[n * 2 for n in 1..4]` is `[2, 4, 6, 8]`. A `for` may be followed by any number of `if` conditions, which keep only the items they are true for, and by further `for`s, which run inside it: `[[x, y] for x in 0..<3 for y in 0..<x if x + y > 1]`. `for i, x in xs` gives the index (a record: the field's name) as well. The element is written first, but the names its `for`s bind are its own.

**Calls** take positional arguments, then named ones: `melody(lead, at(9), THEME, vol: 55)`. A named argument names a parameter.

**Function values** are written `fn(x, y) => expression` or `fn(x, y) { statements }`.

## 6. Statements and blocks

| Statement | |
|---|---|
| `let name = value` | a name for a value; `let [a, b] = pair` unpacks a list |
| `fn name(a, b = 2) => expression` | a function whose value is the expression |
| `fn name(a, b = 2) { … }` | a function with a body of statements (below) |
| `if c { … } else if d { … } else { … }` | `else` may start the line after the closing brace |
| `for x in xs { … }` | the body for each item of a list or range, each character of a string |
| `for x in xs if c { … }` | only for the items `c` is true for |
| `for i, x in xs { … }` | with its index (a record gives each field's name and value) |
| `for [a, b] in pairs { … }` | unpacking each item |
| `{ … }` | a block: a scope of its own for the names it defines |
| `return value` | ends a function, with that value (`return` alone: none) |
| an expression | music: a phrase, a list of phrases, or none |

The body of a function, a branch of an `if`, the body of a `for` and a bare `{ }` are **blocks**. The top of the program is a block too, and the only place a declaration may stand (§7).

**Names.** Every name a block defines — its `let`s and `fn`s, and at the top its lanes and instruments — can be used anywhere in that block, and in every block and function inside it, above its own line as well as below. A name is defined once per block (an inner block may define the same name again, for itself). When a block runs, each of its `let`s is computed in the order written, each after whatever it needs; a value defined in terms of itself (`let x = x + 1`, or two names defined in terms of each other) is an error.

**Music.** Every statement of a block that is an expression must make music — a phrase, a list of phrases, or none (`print(…)` and `assert(…)` make none) — and the block's music is all of it put together (§8.2). A value that is not music, on a line of its own, is an error: nothing would use it. An `if` makes the music of the branch it takes; a `for` makes the music of every round put together.

**Functions.** A parameter may have a default, written after the ones without, which may use the parameters before it: `fn f(a, b = a * 2)`. A function sees the names around the place it was written. A function written with `=>` gives the value of its expression. A function with a body gives the music its body makes — together with the phrase it returns, if it returns one — or, when its body makes no music, the value it returns. A body that makes music and returns something else is an error.

**Blocks after conditions.** The `{` after the condition of `if` and after the list of `for` (or its `if` condition) starts the block, so a record written there needs parentheses: `for k, v in ({ a: 1 }) { … }`.

**What the language leaves out.** Nothing in it changes a thing once made, and a program that writes such a statement is told what to write instead:

| Not in the language | Write instead |
|---|---|
| `x = x + 1`, `x += 1`, `xs[i] = v`, `r.f = v` | a new name: `let y = x + 1`, `with(xs, i, v)`, `merge(r, { f: v })` |
| a value built up in a loop | a comprehension, `map`, `filter` or `scan` |
| `while c { … }` | a `for` over a range, or a function that calls itself |
| `break`, `continue` | `for x in xs if c { … }`, or an `if` |
| `push`, `pop`, `insert`, `remove` | `xs + [v]`, `xs[0..<len(xs) - 1]`, slices joined with `+` |
| `seed(n)` and the random stream | keyed randomness (§10) |
| `occupied(lane, row)`, `cell(lane, row)` | `under`, `follow` (§8.6); `occupied`, `cell` and `cells` of a phrase (§8.7) |

## 7. Declarations

Declarations stand at the top of the program, never inside a block or a function: each says what the song is. They may come in any order. The song is read first, then the master, the effect racks, the articulations, the instruments, the lanes and the sections; lanes are numbered, and instruments take their slots and articulations their letters, in the order they are written.

### 7.1 `song`

```
song { title: "…", tuning: "31-TET", tempo: 120, speed: 6, bars: 64, bar_rows: 14 }
```

| Option | Default | |
|---|---|---|
| `bars` | — | **Required.** How many bars the song lasts |
| `bar_rows` | 16 | Rows in a bar, 1–64 |
| `cue_bars` | as many as fit in 64 rows | Bars in a cue; a cue holds at most 64 rows |
| `beat_rows` | 4 | Rows between the grid's beat bands (the bar bands are `bar_rows`); display only |
| `tempo` | 125 | Beats per minute, 25–1048 |
| `speed` | 6 | Ticks per row, 1–127 |
| `tuning` | `"12-TET"` | The notation pitches are counted and named in (§7.2) |
| `a4` | 440 | The frequency A4 sounds at, in Hz |
| `title`, `composer`, `copyright` | empty | The project's name, author and copyright |
| `message` | empty | The Project message |
| `surround` | `"stereo"` | `"stereo"`, `"planar"` (the circle) or `"spatial"` (the sphere) |
| `format` | 3 | The pattern cell (TAUD_FILE_FORMAT.md §5.1). 2 builds the legacy format (§5.2): volumes and pans of six bits, notes on whole note words, one effect column |
| `global_volume`, `mixing_volume` | 128, 128 | The song's two volumes, 0–255 |
| `seed` | 1 | The seed every random choice is keyed to (§10) |
| `soundfont` | the bundled GeneralUser GS | The soundfont the instruments come from: a file name — a SoundFont (`.sf2`) or a sound archive (`.tsar`) — which the app asks for when it is first needed and the command line finds next to the `.tml` |
| `retune` | `false` | Measure every zone the song plays and correct its tuning onto the grid (§11) |

An option the song does not have is an error, with a suggestion when it looks like a misspelling.

### 7.2 Tunings and pitches

A pitch is a whole number of **steps** of the song's notation, counted from degree 0 of period 0. In 31-TET, C0 is 0, C4 is 124, and adding 31 goes up an octave; in 12-TET a step is a semitone and C4 is 48.

A note name is the name the Timeline gives the degree, followed by its period number (the octave, in an octave-based tuning): `'Cp4'` is the degree named `Cp` in period 4 — in 31-TET, just below C5. Degree names are a letter A–J; after it an accidental (`#` sharp, `b` flat, `t` half sharp, `p` half flat, `x` double sharp, `B` double flat, `3` and `4` triple and quadruple sharp, `T` triple flat), and before it, in the Kite notations, a tick (`u` up, `d` down, `U` and `D` double). The plain dot of the Kite notations is silent: the unmarked degree is spelt with the letter alone.

`tuning` takes:

- a built-in notation, by the name the Project view gives it — `"12-TET"`, `"24-TET"`, `"31-TET"`, `"41-TET (Kite)"`, `"53-TET (Pythagorean)"`, `"Shi'er lü"`, `"Equal-Tempered Bohlen-Pierce"` and the rest — or by its notation number, such as `310`;
- `"N-TET"` or `"N-EDO"` for any equal division of the octave: the built-in notation when there is one, otherwise a custom notation saved with the project, its degrees named after the nearest quarter tone;
- a record for a scale of your own: `{ name: "Pelog", cents: [0, 120, 270, 540, 670, 785, 950], period: 1200, names: ["C", "D", "E", "F", "G", "A", "B"] }` (`period` defaults to 1200 cents; `names` to the nearest quarter tones), or `{ name: "29-TET", edo: 29 }`.

Notations that list a fixed set of notes rather than repeating a period, such as ProTracker pitch, cannot be used.

**Drums.** A General MIDI drum has a name that is a pitch in every tuning: `'Kick1'`, `'Snar1'`, `'HHCls'`. It sounds exactly the pitch of its MIDI key, on the song's grid or off it, so a drum kit answers with the right drum whatever the song is tuned to. A drum's name can stand wherever a note's can: between quotes, in a melody string (`"Kick1:4 HHCls:2 HHCls:2"`), in `note()`. `drum(key)` (§8.8) gives one by its key.

| Keys | Names |
|---|---|
| 27–34 | `HighQ` `Slap` `ScrPs` `ScrPl` `Stcks` `SqClk` `MtClk` `MtBel` |
| 35–42 | `Kick2` `Kick1` `SdStk` `Snar1` `Clap` `Snar2` `LFTom` `HHCls` |
| 43–50 | `HFTom` `HHPed` `LoTom` `HHOpn` `LMTom` `HMTom` `Crsh1` `HiTom` |
| 51–58 | `Ride1` `China` `RBell` `Tamb` `Splsh` `CowBl` `Crsh2` `VSlap` |
| 59–66 | `Ride2` `HBngo` `LBngo` `MHCng` `OHCng` `LCnga` `HTimb` `LTimb` |
| 67–74 | `HAgog` `LAgog` `Cabsa` `Mrcas` `SWhis` `LWhis` `SGuir` `LGuir` |
| 75–82 | `Clavs` `HWBlk` `LWBlk` `MCuic` `OCuic` `MTri` `OTri` `Shakr` |
| 83–87 | `JBell` `BTree` `Cstnt` `MSurd` `OSurd` |

The keys from 12 to 127 that are not in the table are `key12`, `key13` and so on. A drum is not a number and has no steps: `transpose`, `invert`, `mirror`, `map_notes` and a melody's `transpose` and `map` leave drums as they are, so a phrase of melody and drums can be moved as a whole, and `'Kick1' + 1` is an error.

**A notation of its own.** An instrument or a lane may have a notation other than the song's: `notation`, in §7.3 and §7.4, takes what `tuning` takes, or `"General MIDI drums"`. It is how the project shows the notes and how the editor types them, and it is how a melody string on that lane is read: in the notation of the lane's instrument if it has one, else in the lane's, else in the song's.

```
let PELOG = { name: "Pelog", cents: [0, 120, 270, 540, 670, 785, 950], names: ["C", "D", "E", "F", "G", "A", "B"] }
instrument GONG { wave: "triangle", notation: PELOG }
lane gong { inst: GONG }
melody(gong, at(1), "C4:4 E4:4 G4:8")            // degrees 0, 2 and 4 of the pelog
hit(gong, at(2), note("E4", GONG) + 1, 180)      // the degree above its E
hit(gong, at(3), 'E4', 180)                      // the song's E, here as anywhere
```

A number is **always** a step of the song's notation, and so is `'E4'`, whichever lane plays it. A pitch of another notation is a value of its own, a `pitch`, that keeps the notation it is of: `note()`, `notes()` and `midi()` make one when given a `notation`.

- `p + n` and `p - n` move it by steps of its own notation, and `p - q` is the steps between two pitches of one notation, which can also be compared (`<`), sorted, and given to `min`, `max` and `clamp`. Pitches of two notations cannot be reckoned together, and a pitch cannot be compared with a number.
- `transpose`, `invert` and `map_notes` move each note of a phrase in the notation it was written in.
- `nearest_chord` and `chord_line` work in the notation of the pitches they are given; the chords' roots and intervals are then counted in its steps: `degree("F", GONG)`.
- A notation that is the song's own, however it is written, is the song's: its pitches are numbers.

### 7.3 `instrument`

```
instrument EP   { bank: 0, program: 4, layer_gain: 3 }
instrument SINE { wave: "sine", envelope: [[0, 255], [0.4, 120], [2, 0]] }
instrument BELL { fm: { operators: [{ inst: SINE }, { inst: SINE, ratio: 3.5, level: -6 }], algorithm: "0[1]" } }
instrument HAT  { opl: { kind: "hi_hat", operators: [{ decay: 10, sustain_level: 15, sustain: false, release: 10 }] } }
instrument BUZZ { psg: { a: { waveform: "pulse2", decay: 6, sustain_level: 15, sustain: false } } }
instrument KA   { formant: { syl_ipa: "kʰa" }, chain: ROOM }
```

Declaring an instrument binds its name. A song has at most 255. Each has exactly one **source**:

| Source | Options | |
|---|---|---|
| A soundfont preset | `bank`, `program` | Bank 0–128 (128 holds the drum kits), program 0–127, from the song's `soundfont` |
| An instrument pack | `pack`, `slot` | An instrument of a `.tsii` bank (or a whole `.taud` project): `pack` names the file, `slot` the instrument's slot number in it or its name there. The app asks for the file the first time a build needs it; the command line finds it next to the `.tml` |
| A waveform | `wave`, `length` | One cycle of `"sine"`, `"triangle"`, `"saw"`, `"square"`, `"noise"` or one of OPL's eight (`"opl0"` … `"opl7"`), `length` samples long (256 unless given), looped and tuned so C4 sounds at C4 — the Sample Lab's paint presets |
| Layers | `layers` | A layered metainstrument: a list of layers over other instruments, each sounding on its own voice (below) |
| An FM rack | `fm` | An FM operator rack: operators reading other instruments, combined by an algorithm, on one voice (below) |
| An OPL chip | `opl` | One channel of a Yamaha YM3812 / YMF262 FM chip, sounding where a sample would: its kind, its connection and its operators, as the Instruments view's OPL tab sets them (below) |
| A PSG chip | `psg` | Two programmable-sound-generator oscillators, added or multiplied, sounding where a sample would, as the Instruments view's PSG tab sets them (below) |
| A sung syllable | `formant` | A formant instrument: consonants, a vowel and a consonant spoken on the key-off, sung through a model of the vocal tract — written in the IPA, in X-SAMPA or field by field, as the Instruments view's Formant tab sets it (below) |
| Sung lyrics | `lyrics` (with or without `formant`) | A lyric instrument: a formant instrument that sings lyrics, one syllable a note, as the Instruments view's Lyrics tab sets them (below) |

Every instrument also takes:

| Option | Default | |
|---|---|---|
| `name` | the soundfont's or pack's name; else the instrument's own | The instrument's name in the project |
| `retune` | `true` for soundfont presets and layers, `false` otherwise | Whether the song's `retune` measures this instrument — noises are better left out, and a waveform is in tune already. A note written as a drum (§7.2) is never measured |
| `layer_gain` | — | (A layered preset from a soundfont or a pack.) Decibels applied to every one of its layers, as the layer-mix octet that comes nearest (TAUD_FILE_FORMAT.md §7.10) |
| `keep_layers` | all | (The same.) Which of its layers to keep, numbered from 0; the others are removed |
| `min_fadeout` | — | Every zone fades out at least this fast (in the engine's fadeout units, which a soundfont's release becomes at the song's tempo) |
| `fadeout` | — | Every layer and zone fades out at exactly this rate |
| `nna` | — | The New Note Action: `"off"`, `"cut"`, `"continue"` or `"fade"` |
| `envelope` | — | (A waveform, an OPL, a PSG or a formant instrument.) Its volume envelope: up to 25 `[seconds, volume]` points, the last held; at most 15.75 s between two points. The volumes are the song's: 0–255 (0–63 in a legacy-format song) |
| `sustain` | — | (One with an envelope.) The point it holds while the key is down (`sustain: 1`), or a range of points it loops through (`sustain: 1..3`) |
| `percussion` | `false` | (Layers, an FM rack, an OPL, a PSG or a formant instrument.) Marks the instrument as percussion |
| `random_phase` | `false` | (An FM rack.) Every note starts a random fraction of a period into the rack's sound rather than at the same point, so repeated and overlapping notes do not reinforce or cancel each other the same way every time; the rack's timbre is unchanged (TAUD_FILE_FORMAT.md §7.7). Off unless asked for, so a program builds the song it always did |
| `strict` | `false` | (Layers.) Strict layering: a layer whose own zones do not cover a note stays silent for it, rather than falling back to its base sample (TAUD_FILE_FORMAT.md §7.5) |
| `notation` | — | A notation of its own (§7.2), ahead of its lane's and the song's; or `"follow"`, to be shown in the lane's or the song's whatever it plays. Without it, an instrument whose every note is a drum is shown in General MIDI drums, as the editor shows any drum kit. A pack's instrument does not bring the notation it had there |
| `chain` | none | Its effect rack (§7.7): a chain declared with `chain NAME { … }`, which instruments share, or a record of the same pieces, a chain of its own |

**Layers.** Each layer is a record:

| Field | Default | |
|---|---|---|
| `inst` | — | **Required.** The instrument it sounds |
| `gain` | 0 | Its level, in decibels |
| `detune` | 0 | Its detune, in cents |
| `notes` | every pitch | The pitches it answers: a range such as `'C3'..'C5'`, or the two ends in a list, `['Snar1', 'Snar2']`, which may be drums or pitches of any notation; one drum alone, `'Kick1'`, is that drum's key — so a kit can be made of any instruments, a layer for each drum |
| `vols` | every volume | The volumes it answers, in the song's units (0–255; 0–63 in a legacy-format song). Both ends are inside, and each is taken as it stands: `65..126` answers 65 to 126. In TML 1 they are in steps of four, and each end answers the whole step its volume falls in |
| `fixed` | — | A pitch it always plays, whatever note triggers it — a click, a breath, a noise bed (no `detune` then) |

A layer over a layered instrument stands in for all of that instrument's layers (a layer cannot hold a metainstrument): each keeps its own layer, with the two gains and the two detunes added and the two ranges narrowed to where they overlap. So `layers: [{ inst: PIANO }, { inst: STRINGS, gain: -6 }]` stacks two soundfont presets whatever they are made of. A metainstrument holds at most 25 layers.

An instrument's pitches are kept as finely as the song's notes: a detune, a ratio, a fixed pitch and the ends of a range land on the nearest 65536th of an octave, which the project carries in its pitch extensions (TAUD_FILE_FORMAT.md §9.18). `detune: 7.3` is 7.3 cents to within a hundredth, and a range ending on a 31-TET note ends exactly there; a range whose top is a whole note word — a pitch whose last hex digit is 0, as every 12-TET C is — runs through the sixteen steps that word names.

**FM racks.** `fm` is a record of `operators` — a list of 1–16 — and an `algorithm`. Each operator is a record:

| Field | Default | |
|---|---|---|
| `inst` | — | **Required.** The instrument it reads: one sample or one chip — a `wave`, usually, or an `opl` or `psg` instrument — not a metainstrument, nor a formant instrument |
| `level` | 0 | Its output level, in decibels |
| `ratio` | 1 | Its frequency ratio: 2 an octave up, 3.5 a minor seventh above that. It is kept to the nearest 65536th of an octave, so `ratio: 3` is three times the key to within 0.002 cent |
| `detune` | 0 | Added to the ratio, in cents. The two together may reach past eight octaves either way |
| `fixed` | — | A pitch it always plays, whatever note triggers it — a **fixed-frequency** operator, the DX7's FIXED mode: a modulator that keeps a formant or a noise band in one place on every key (no `ratio` or `detune` then) |
| `notes`, `vols` | everything | The pitches and volumes it plays for; outside them it is silent (key scaling, velocity-switched brightness) |

The algorithm is written the way the Instruments view's FM tab reads one back: `0` is operator 0 free-running; `0[1]` is operator 0 with its phase modulated by operator 1, so `0[1[2]]` is a chain of three; `1'` is what operator 1 put out one sample before (a feedback tap, so `0[0']` is operator 0 feeding back into itself); `a + b` mixes, `a * b` ring-modulates, `-a` inverts, and parentheses group. Without one, the rack is a chain: the last operator into the one before it, all the way down to operator 0. Operator 0 is the principal — its envelope, its fadeout and its ending are the note's (TAUD_FILE_FORMAT.md §7.7). An algorithm that does not make a playable rack is an error.

**OPL instruments.** `opl` is a record of the chip channel's settings and its `operators`, every one a register value the OPL tab edits ([TAUD_FILE_FORMAT.md §7.8](TAUD_FILE_FORMAT.md)):

| Field | Default | |
|---|---|---|
| `kind` | `"2op"` | `"2op"` or `"4op"`, or one of the chip's five rhythm-mode drums: `"bass_drum"`, `"snare"`, `"tom"`, `"cymbal"`, `"hi_hat"` |
| `operators` | — | **Required.** Two for a `2op` and a `bass_drum`, four for a `4op`, one for every other drum (below) |
| `connection` | `"fm"` | (`2op`, `bass_drum`.) `"fm"`: operator 1 bends operator 2's phase and only operator 2 is heard; `"additive"`: both are heard. (`4op`.) One of the OPL tab's four, `"1>2>3>4"`, `"1>2+3>4"`, `"1+2>3>4"` or `"1+2>3+4"` — an arrow (`>`, `->` or `→`) is one operator bending the next, a plus two heard side by side — or its place in that list, 0–3 |
| `feedback` | 0 | (`2op`, `4op`, `bass_drum`.) 0–7: how much operator 1 bends its own phase |
| `deep_tremolo`, `deep_vibrato` | `false` | Tremolo of 4.8 dB instead of 1 dB, vibrato of 14 cents instead of 7, for the operators that have them |
| `note_select` | `false` | Which bit of the pitch key-scale rate follows (the chip's NTS) |
| `low_fnum` | `false` | Drive the chip with F-numbers 343…685 a block, as the SOP player does |
| `partner_multiple` | 1 | (`snare`, `cymbal`, `hi_hat`.) The multiple of the partner operator whose phase the drum mixes in |
| `partner_pitch` | 700 for a `cymbal`, −700 for a `hi_hat` | (`cymbal`, `hi_hat`.) How far, in cents, the partner's channel sits from the drum's own pitch |

Each operator is a record:

| Field | Default | |
|---|---|---|
| `multiple` | 1 | The operator's frequency as a multiple of the note, 0–15: 0 is a half, then 1 to 10, 12 and 15 (11 plays as 10, 13 as 12, 14 as 15) |
| `level` | 0 | Total level, as attenuation, 0–63: 0 the loudest, each step 0.75 dB quieter. On a modulator it sets how hard it bends |
| `attack`, `decay`, `release` | 15, 0, 7 | Rates, 0–15: 0 never, 15 at once |
| `sustain_level` | 0 | Where the decay stops, 0–15: 0 at the peak, each step 3 dB lower, 15 at −93 dB |
| `sustain` | `true` | Hold at the sustain level while the note is held; `false` lets the release follow the decay at once — what a drum wants |
| `waveform` | 0 | 0 sine, 1 half sine, 2 rectified sine, 3 quarter-sine pulses; 4–7 the OPL3's alternating sine, camel sine, square and logarithmic saw |
| `tremolo`, `vibrato` | `false` | The chip's 3.7 Hz tremolo and 6.1 Hz vibrato |
| `key_scale_level` | 0 | How much quieter higher notes are, in the chip's order: 0 none, 1 3 dB per octave, 2 1.5 dB, 3 6 dB |
| `key_scale_rate` | `false` | Make the envelope quicker on higher notes |

So an operator written `{}` is a sine at full level, held while the note is, that speaks at once and lets go within a second.

```
instrument ORGAN { opl: { kind: "4op", connection: "1+2>3+4", operators: [
  { multiple: 1 }, { multiple: 4, level: 30, decay: 5, sustain_level: 7 },   // 8', and a click on the 4'
  { multiple: 2, level: 5 }, { multiple: 3, level: 10 },                      // 4' and 2⅔'
] } }
instrument KICK { opl: { kind: "bass_drum", feedback: 4, operators: [
  { multiple: 0, level: 18, decay: 8, sustain_level: 15, sustain: false },
  { decay: 7, sustain_level: 15, sustain: false, release: 10 },
] } }
```

**PSG instruments.** `psg` is a record of the mixer and the two oscillators, `a` and `b` ([TAUD_FILE_FORMAT.md §7.9](TAUD_FILE_FORMAT.md)):

| Field | Default | |
|---|---|---|
| `a`, `b` | — | The two oscillators (below); at least one. An oscillator left out is muted |
| `mix` | `"additive"` | `"additive"`, A + B, or `"multiplicative"`, A × B taken as 0-to-1-volt signals |
| `mute_a`, `mute_b` | `true` for one left out | Leave an oscillator out of the mix. It keeps running, so `S $AF00` brings it back where it would have been |

Each oscillator is a record of an OPL operator's `multiple`, `level`, `attack`, `decay`, `sustain_level`, `release`, `sustain`, `key_scale_level` and `key_scale_rate`, with the same meanings and defaults, and:

| Field | Default | |
|---|---|---|
| `waveform` | `"pulse4"` | 0–15, or by name: `"dc"`; `"pulse1"` … `"pulse7"`, low for that many eighths of the cycle (`"pulse4"` the square); `"saw"`, `"triangle"`; the 1-bit noises `"noise32767"`, `"noise2047"` and `"noise127"` (white to metallic), clocked sixteen steps a cycle, so the note sets their colour; `"saw4"` and `"triangle4"` on sixteen levels; `"silence"` |
| `tremolo`, `vibrato` | 0 | Depth 0–2: tremolo of 1 dB or 4.8 dB at 3.7 Hz, vibrato of 7 or 14 cents at 6.1 Hz |
| `invert` | `false` | Turn the waveform over within its 0…1 V |
| `reset` | `false` | Start the oscillator afresh at every note — its phase, its noise, its auto-advance and its tremolo and vibrato — rather than running on from the note before |
| `advance` | 0 | Auto-advance, in quarter ticks, 0–255: a pulse takes the next step of its pattern every this many (4 is once a tick); 0 is off, and only the pulses advance |
| `pattern` | 0 | Which of the four auto-advance patterns it walks, 0–3 |

```
instrument SUB   { psg: { a: { waveform: "triangle4" } } }                    // the Famicom's triangle
instrument CLOCK { psg: { mix: "multiplicative",                               // ring modulation
  a: { waveform: "triangle", decay: 7, sustain_level: 15, sustain: false, reset: true },
  b: { waveform: "pulse4", multiple: 3, decay: 6, sustain_level: 15, sustain: false, reset: true },
} }
```

An OPL or a PSG instrument holds no sample and is in tune as it is, so `retune` leaves it alone unless asked. It may be a layer and an FM operator. Its New Note Action is `"cut"` unless given, and a chip note cut by a note of the same chip is not cut at all: the next note keys the same channel on again from wherever its envelopes stand, as on the chip itself. `nna: "off"` lets the old note go into its release on a voice of its own instead, so notes on one lane overlap; `"continue"` leaves a held note sounding for good.

**Formant instruments.** `formant` is a record saying the **syllable** a note sings and what it is sung **with** ([TAUD_FILE_FORMAT.md §7.6](TAUD_FILE_FORMAT.md)). A note says up to two consonants (the **onset**), an optional **glide**, then holds the **vowel** — nasalised or r-coloured if asked — for as long as the key is down; a key-off speaks the **coda**, one consonant, and ends the note. A syllable may have no vowel: then the last onset consonant is held in its place — a hummed [ŋ̍], a long [s̩].

The syllable is written as text, in either of two alphabets, or field by field, or both — each field given by name overriding what the text says:

| Field | Default | |
|---|---|---|
| `syl_ipa` | — | The syllable in the IPA, as the Formant tab spells it: `"kʰa"`, `"[pʲa]"`, `"tɔ̃k̚"`, `"n̩"` (below) |
| `syl_sampa` | — | The same in X-SAMPA: `"k_ha"`, `"p_ja"`, `"tO~k_}"`, `"n="`. One of the two, not both |
| `source` | `"saw"` | What the vowel is sung with: a waveform (one of the `wave` names), a single cycle of which becomes the instrument's own sample; or an `opl` or `psg` instrument, whose voice is sung in place of a sample — the instrument then takes nothing from the sample pool, and its consonants' noise is the engine's noise generator |
| `onset` | the syllable's | A list of up to two consonants, each an IPA string (`"s"`, `"t͡ʃ"`), a consonant id (TAUD_FILE_FORMAT.md §7.6), or a record `{ consonant, tilt, gain }`: `tilt`, −128…127, brightens (above 0) or darkens the consonant's noise, `gain` (dB) sets its level. `[]` or `none` for no onset |
| `coda` | the syllable's | One consonant, as for `onset`, or `none` |
| `vowel` | [a] | A vowel of the chart as IPA (`"ɛ"`, `"ɑ̃"`, `"ɚ"`), its tongue and lips as `[front, open, round]` (each 0–255: back 0 to front 255, close 0 to open 255, spread 0 to rounded 255), or `none` for no vowel |
| `front`, `open`, `round` | the vowel's | One coordinate of the vowel, 0–255, given alone |
| `nasalised` | `false` | The vowel said with the velum lowered, as French [ɑ̃] |
| `r_coloured` | `false` | The vowel coloured with an r, as American English [ɚ] |
| `glide` | the syllable's | The semivowel between the onset and the vowel: `"j"`, `"ɥ"`, `"ɰ"`, `"w"` or `none` |
| `secondary` | the syllable's | A second gesture on the onset's last consonant: `"none"`, `"palatalised"` (ʲ), `"velarised"` or `"pharyngealised"` (ˠ, ˤ — the same dark tongue), `"glottalised"` (ˀ) |
| `coda_release` | the syllable's | How the coda lets go: `"released"`, `"unreleased"` (◌̚), `"velarised"` or `"pharyngealised"`, `"glottalised"` |
| `size_follows_pitch` | 0.25 | How far the formants rise with the note, as a power of its pitch (0–0.996); 0 keeps one size at every pitch |
| `reference` | C3 (the note word `$4000`) | The pitch at which the vowel chart's formants (a man's) are sung exactly. A syllable with no vowel has none |
| `consonant_length` | 1 | Every consonant's timing, longer or shorter: 2 is twice as slow, 0.5 twice as quick (0.25–3.96) |
| `vowel_glide` | 40 | How long, in milliseconds, `S $Afgr` takes to move the vowel, and `S $90kx` to nasalise it or r-colour it (0–510, in steps of 2) |

With neither a syllable nor a field, a formant instrument sings [a]. Its New Note Action is `"off"`, and the next note on its lane, whatever plays it, keys off every syllable of it still singing there — each speaks its coda as the next begins; its fadeout is the Formant tab's 256. `nna` and `fadeout` change those. It sings at the note's own pitch, so it has nothing to `retune`. It may be a layer, but never an FM operator: it is a sound made out of a source rather than one.

**Writing a syllable.** A syllable is up to two consonants, a glide, one vowel and one consonant — every part but the vowel optional — written with the letters the Formant tab's charts show:

- **Consonants** are the tab's: [p b t d ʈ ɖ c ɟ k ɡ q ɢ ʔ]; the aspirated and breathy [pʰ tʰ kʰ ʈʰ bʱ dʱ ɖʱ ɡʱ sʰ]; the nasals [m ɱ n ɳ ɲ ŋ ɴ]; the trills [ʙ r ʀ]; the taps [ⱱ ɾ ɽ]; the fricatives [ɸ β f v θ ð s z ʃ ʒ ʂ ʐ ç ʝ x ɣ χ ʁ ħ ʕ h ɦ ɬ ɮ ɕ ʑ ʍ]; the approximants [ʋ ɹ ɻ j ɰ w ɥ l ɭ ʎ ʟ]; and the affricates, written with a tie bar — [t͡s d͡z t͡ʃ d͡ʒ t͡ɕ d͡ʑ ʈ͡ʂ ɖ͡ʐ p͡f k͡x c͡ç ɟ͡ʝ t͡θ d͡ð ɡ͡ɣ ʔ͡h] — or as the ligatures ʦ ʣ ʧ ʤ ʨ ʥ. Without a tie, [ts] is two consonants, [t] then [s]. A plain `g` is [ɡ]; a voiced stop written aspirated ([dʰ]) or with the breathy mark ([d̤]) is the breathy [dʱ].
- **Vowels** are the chart's marks: [i y ɨ ʉ ɯ u ɪ ʏ ʊ e ø ɘ ɵ ɤ o ə ɛ œ ɜ ɞ ʌ ɔ æ ɐ a ɶ ɑ ɒ]. ◌̃ after one nasalises it (as do ã ẽ ĩ õ ũ ỹ), ˞ r-colours it, and [ɚ] and [ɝ] are [ə] and [ɜ] r-coloured. A syllable has one vowel; a diphthong is a vowel moved with `S $Afgr`.
- **The glide** is [j], [ɥ], [ɰ] or [w] straight before the vowel: `"kwa"`, `"sja"`. Anywhere else, or with a mark of its own, it is a consonant.
- **Marks** after the onset's last consonant: ʲ palatalised; ˠ or ˤ velarised or pharyngealised; ˀ glottalised (and ◌͈, as Korean's tense consonants are written). [ɫ] is a velarised [l]. After the coda: ◌̚ unreleased, and ˠ ˤ ˀ as for the onset.
- **No vowel**: the consonant held in the vowel's place carries the syllabic mark, ◌̩ or ◌̍: `"n̩"`, `"ŋ̍"`, `"sŋ̍"`, `"t͡ʃ̩"`.
- Square brackets or slashes around the syllable are allowed and ignored. Length (ː), stress (ˈ) and syllable breaks are not: a note is one syllable, as long as it is held.

**X-SAMPA** is read into the IPA first, by its own chart (J. C. Wells, 1995): `_` before a diacritic attaches it — `_h` ʰ, `_t` breathy, `_j` or `'` ʲ, `_G` ˠ, `_?\` ˤ, `_e` velarised or pharyngealised, `_}` ◌̚, `~` or `_~` nasalised, `=` or `_=` syllabic — and anywhere else ties two letters into an affricate: `t_S` is [t͡ʃ], `k_x` [k͡x], `?_h` [ʔ͡h]. A grave accent after a vowel r-colours it — `@` and `3` followed by one are [ɚ] and [ɝ] — and after `t d n r s z l r\` it makes the consonant retroflex. X-SAMPA has no mark for glottalisation, so Motif reads `_?` as one (`"s_?al"`, Korean 쌀).

```
instrument KA   { formant: { syl_ipa: "kʰa" } }                               // sung from a saw
instrument HUM  { formant: { syl_sampa: "N=", source: BUZZ }, nna: "fade" }   // a hummed [ŋ̍], sung from a PSG
instrument KUK  { formant: { syl_ipa: "kuk̚", consonant_length: 0.8 } }        // Korean 국
instrument AIR  { formant: { onset: [{ consonant: "s", tilt: 40 }], vowel: [255, 0, 0], round: 120,
  coda: "n", nasalised: true, reference: 'A3' } }
```

**Lyric instruments.** `lyrics` makes a formant instrument a **lyric instrument**: it sings its lyrics one syllable a note, as the Instruments view's Lyrics tab has it sing them. Its `formant` record — which may then be left out, for one sung from a saw — says only what every syllable shares: `source`, `size_follows_pitch`, `reference`, `vowel_glide`, and `consonant_length`, the base every consonant is timed from. Each syllable says the rest, so the record's own syllable fields (`syl_ipa`, `onset`, `vowel` and the others) are an error beside `lyrics`.

`lyrics` is the text in the IPA, or a list of strings that are read one after another, or a record. Syllables are separated by spaces, full stops, hyphens, commas or bars, and the stress marks begin one. Each is read as a formant instrument's syllable is (above), with one difference: a syllable with no vowel needs no syllabic mark, so `"n"` is [n̩] and `"s"` a held [s]. A syllable may leave parts of itself to be drawn, as in the Lyrics tab: `*` is a whole syllable drawn, `(` before a vowel a drawn onset, `)` after one a drawn coda, and with nothing between the brackets the vowel is drawn too (`"a.(.(.*.( | *.(.).("`). What can be drawn, and how, is the User Manual's ([Jiva](USER_MANUAL.md#jiva-gibberish-lyrics)); the draw is the `seed`'s, so the same program builds the same syllables. A syllable that cannot be read stops the build, which names it, counting from 0. As a record:

| Field | Default | |
|---|---|---|
| `ipa` | — | The lyrics in the IPA: a string, or a list of strings |
| `sampa` | — | The same in X-SAMPA, where `"` and `%` begin a syllable as the stress marks do. One of the two, not both |
| `towards_median` | 0 | How far, 0–1, each syllable's onset (its consonants and glide, up to the vowel) is drawn towards the lyrics' median onset, shortened or lengthened. At 1 every vowel begins the same time after its note, and the vowels fall on the beat together |
| `consonant_lengths` | — | A record of consonants, written in the lyrics' alphabet, each given a length that scales the base as `consonant_length` does (0.25–3.96): `{ "s": 1.5, "t͡ʃ": 0.8 }`. Each must be a consonant the lyrics say |
| `seed` | 0 | Which draw the lyrics' `*`, `(` and `)` sing, 0–4294967295: the Lyrics tab's **Draw**. The lyrics' own, not the song's (§10), so a song's seed never changes its words |
| `syllable_lengths` | — | A list of `[syllable, length]` pairs, syllables counted from 0: every consonant of that syllable scaled by the length, and the syllable left out of `towards_median`, as a run of foreign words keeps its own pace |

```
instrument VOX     { lyrics: "twɪŋ.kəl twɪŋ.kəl lɪ.təl stɑɹ" }
instrument REFRAIN { formant: { source: BUZZ, consonant_length: 0.8 },
  lyrics: { sampa: ["la la", "l_jA"], towards_median: 0.5, consonant_lengths: { "l": 1.5 } } }
```

A lane sings the lyrics on. Its first note of the instrument sings the first syllable, each note after that sings the next, and after the last the lyrics start again. The engine starts them over wherever a cell names the instrument, so the build names a lyric instrument only where the lane comes to it — on its first note, or the first after the lane played something else — and leaves the number off the notes that carry on. A note the lane plays with another instrument therefore starts the lyrics over when the lane comes back. That is the way to repeat a refrain: give it a lyric instrument of its own, and each time the lane turns to it, it sings from its first syllable. A `glide` strikes no note, so it sings no syllable: a melisma, one syllable over several pitches, is one note gliding. The lyrics are text, so a program can put them together: `lyrics: [verse_1, refrain, verse_2]`. Every consonant sounds the engine's noise generator, as a formant instrument's do. A preview in the Motif view sings the lyrics from the first syllable at the call's first note, wherever the call lies in the song.

**Slots.** A build gives each instrument its slot: the soundfont presets first (1, 2, … in the order they are written), then the instruments from packs, the waveforms, the OPL and PSG instruments, the formant instruments and the metainstruments, each in the lowest slot free. An instrument used only as a layer or an operator still has a slot of its own.

### 7.4 `lane`

```
lane bass { inst: FRETLESS, pan: $80, label: "Fretless", trim: 0.8 }
```

A lane is one of the song's monophonic parts; declaring one binds its name. Lanes are numbered in the order they are written, at most 64 (more than 32 makes a 64-lane project).

| Option | Default | |
|---|---|---|
| `inst` | — | **Required.** The instrument the lane plays |
| `pan` | — | The lane's starting pan, written as `S $8xxx` on the song's first row, in the second effect column where the first is taken: 0 left, 128 ($80) centre, 256 ($100) right, and round the circle past that in a surround song |
| `label` | the lane's name | What the lane's patterns are named after |
| `trim` | 1 | Every volume the lane sets is multiplied by this (`db(-3)` is a trim of −3 dB) |
| `jitter` | 0 | Every volume the lane sets moves by up to this much either way, by a fixed noise (§11), in the song's volume units |
| `notation` | the song's | A notation of its own (§7.2), for the notes of instruments that have none |

### 7.5 `section`

```
section "theme" 9..16
```

Names part of the arrangement: every cue that starts in those bars names its patterns `"<lane label> <section>"`, so the Timeline reads "Lead theme", "Bass theme 2". Bars may be given as `9..16` or `9..<17`. A cue in no section names its patterns after the lane alone; a cue in two takes the first written.

### 7.6 `master`

```
master { trim_db: -2, lim_on: true, lim_ceiling_db: -0.2 }
```

The song's mastering chain (the Mastering view's), saved with the project. An option left out keeps the Mastering view's default; `on` defaults to `true` once there is a `master` block at all.

| Option | |
|---|---|
| `on` | The chain is switched on |
| `trim_db` | Input trim, dB |
| `hp_on`, `hp_freq`, `hp_slope` | High-pass: on, cut-off in Hz, 12 or 24 dB per octave |
| `eq_on`, `eq_oversampling`, `eq` | Equaliser: on, how many times the sample rate it runs at (1, 2, 4 or 8), and up to four bands `{ on, type, freq, gain_db, q }`, `type` being `"low_shelf"`, `"peak"` or `"high_shelf"` (only the first and last band may shelve) |
| `comp_on`, `comp_detector`, `comp_mode`, `comp_thresh_db`, `comp_ratio`, `comp_attack_ms`, `comp_release_ms`, `comp_knee_db`, `comp_makeup_db` | Compressor; the detector is `"peak"` or `"rms"`, the mode `"feed_forward"` or `"feedback"` |
| `width_on`, `width` | Stereo width (1 is unchanged) |
| `lim_on`, `lim_true_peak`, `lim_ceiling_db`, `lim_release_ms` | Limiter |
| `out_gain_db` | Output gain, dB |

### 7.7 `chain`

```
chain ROOM { name: "Room", mode: "bus", reverb: { size: 0.7, decay: 2.5, mix: 0.3 }, compressor: { threshold: -20, ratio: 4 } }
instrument PAD  { bank: 0, program: 89, chain: ROOM }
instrument LEAD { wave: "saw", chain: { tape_delay: { time_ticks: 12, feedback: 0.4 }, limiter: {} } }
```

An **effect rack**, which a program calls a `chain`: the equipment an instrument's sound goes through on its way to the master, as the Instruments view's Effect rack tab builds it ([TAUD_FILE_FORMAT.md §9.15](TAUD_FILE_FORMAT.md)). Declaring one binds its name, which an instrument's `chain` takes; every instrument naming it is on the same chain. A record given to `chain` straight away is a chain of that instrument's own. The pieces always run in the chain's fixed order — the harmonic filter (on each note, before the rest), input trim, expander, equaliser 1, dynamic EQ 1, transient shaper 1, compressor, equaliser 2, dynamic EQ 2, unison, saturator, tape delay, reverb, limiter, mix tool — whatever order they are written in. A piece written is in the chain, starting from the settings the Effect rack tab inserts it with (the reverb alone is another, below); a piece not written is not in it.

| Option | Default | |
|---|---|---|
| `name` | the declared name (none for a record given to an instrument) | The chain's name in the project |
| `on` | `true` | The whole chain switched in; `false` leaves the instruments sounding as if they had none |
| `mode` | `"separate"` | `"separate"`: every instrument on the chain runs its own copy of it. `"bus"`: their sounds are summed and the chain runs once over the sum, as a group bus on a desk |
| `order` | `"delay_reverb"` | Whether the tape delay feeds the reverb or, `"reverb_delay"`, the reverb feeds the delay |
| the pieces | — | `harmonic_filter`, `input_trim`, `expander`, `equaliser_1`, `dynamic_eq_1`, `transient_shaper_1`, `compressor`, `equaliser_2`, `dynamic_eq_2`, `unison`, `saturator`, `tape_delay`, `reverb`, `limiter`, `mix_tool`: a record each (below) |

Every piece takes `on` (default `true`; `false` keeps it in the chain, bypassed), and the harmonic filter, the expander, the transient shaper, compressor, unison, saturator, tape delay and reverb take `mix`, 0–1: how much of the processed sound replaces the dry one. Each value must lie in the range the Effect rack tab offers for it; one outside it is an error. Gains and levels are in dB, frequencies in Hz and times in milliseconds, unless the field says ticks: a time in ticks follows the tempo, in quarter-tick steps.

| Piece | Fields (defaults: the Effect rack tab's) |
|---|---|
| `harmonic_filter` | Filters every note by its own pitch, before the rest of the chain. `harmonics`, which of the note's harmonics: a list of their numbers, or the Effect rack tab's expression in `n` as a string (`"n % 2 == 0"`, the even ones); `level`, by how much: dB, or an expression in `n` as a string (`"-inf"` removes, the default; `"-6 * log2(n)"` a slope); `up_to`, the highest harmonic worked out (the list's highest, else 32; at most 128). Or, instead of those three, `gains`: a list of levels by harmonic, `none` for one removed, as the tab's drawn levels. `width` (0.1–10: how narrow each harmonic's filter is, and how far it reaches to find its partial), `stretch` (0–0.05: a stiff string's partials, n · √(1 + stretch · n²)), `root_offset` (cents) |
| `input_trim` | `gain` |
| `expander` | `detector` (`"peak"` or `"rms"`), `threshold`, `ratio` (each dB under the threshold becomes that many), `range`, `attack`, `hold`, `release`; `floor`, below which it shuts like a gate — none is a pure expander, the threshold itself a pure gate, above it an error — and the floor's `hysteresis`; `key_low_cut` and `key_high_cut` (Hz), either of which switches the key filter on |
| `equaliser_1`, `equaliser_2` | `bands`: up to eight `{ shape, freq, gain, q, slope, on }`. `shape` (required) is `"high_pass"`, `"low_shelf"`, `"bell"`, `"high_shelf"`, `"low_pass"` or `"notch"`; `slope`, 12, 24, 36 or 48 dB per octave, is the two passes' alone. Without `bands`, the four flat bands the tab starts with. `oversampling`, 1 (the default), 2, 4 or 8: how many times the sample rate it runs at |
| `dynamic_eq_1`, `dynamic_eq_2` | The six bands by name — `low_shelf`, `bell_1` … `bell_4`, `high_shelf` — each `{ freq, q, gain, threshold, ratio, attack, release, range, actor_gain, above, sidechain_freq, sidechain_q, on }`. A band written is on. `gain` is the static gain; `above`, `"cut"` or `"boost"`, is what the band does above the threshold, and `actor_gain` how strongly; `sidechain_freq` or `sidechain_q` lets it listen somewhere other than where it acts (`sensor_freq` and `sensor_q`, their names before, are still read). `oversampling`, as the equalisers' |
| `transient_shaper_1` | Either one band's `attack` and `sustain` (dB: what it does to a note's start and to its decay), `attack_time` and `sustain_time` (ms) and `output`, or `bands`, a list of one to six such records (with `on`), split at `crossovers` as the compressor's are |
| `compressor` | `detector` (`"peak"` or `"rms"`), `mode` (`"feed_forward"`, the default, or `"feedback"`: the detector listens to what comes out), then either one band's `threshold`, `ratio`, `attack`, `release`, `knee` and `make_up`, or `bands`, a list of one to six such records (with `on`), split at `crossovers` (Hz, rising, one fewer than the bands) |
| `unison` | `voices` (2–8), `detune` (cents), `width`, `spacing`, and four LFOs: `detune_lfo` and `width_lfo`, which spread the copies and close them up, and `detune_centre_lfo` and `width_centre_lfo`, which move the centre they sit either side of (at a depth of 1, as far as the outermost copy sits), each `{ waveform, rate, period_ticks, depth, restart }`: `waveform` `"sine"`, `"triangle"`, `"square"`, `"saw_up"`, `"saw_down"`, `"random"` (a value held for a cycle) or `"smooth_random"` (the same values glided between); `rate` in Hz, or `period_ticks` to follow the tempo; `restart` starts it again at each note |
| `saturator` | `curve` (`"tape"`, `"soft_clip"`, `"hard_clip"`, `"tube"`, `"wavefolder"`), `drive`, `input`, `output`, `bias` |
| `tape_delay` | `time` (ms) or `time_ticks`, `feedback`, `high_cut`, `low_cut`, `wow`, `drive`, `ping_pong` (`"left"` or `true`: the echoes alternate, the first on the left; `"right"`: the first on the right; `false`, the default: none) |
| `reverb` | `size`, `decay` (seconds), `pre_delay` (ms), `damping` (Hz, off the highs) and `low_damping` (Hz, off the lows). `band_times`, two to four numbers from 0.2 to 5, low to high: what the decay is multiplied by in each band, split at `crossovers` (Hz, rising, one fewer than the bands). Without `band_times` it is one band with a `damping` of 8000, whatever else is given; with them it is damped only where the program says so |
| `limiter` | `ceiling`, `release` (ms), `gain`, `true_peak` |
| `mix_tool` | `gain`, `width`, `swap`, `invert_left`, `invert_right`, `remove_dc` |

A chain no instrument names is not saved. The build numbers the chains in the order the instruments that use them are written, after any chain an instrument from a pack brought along, which an instrument's own `chain` replaces. An instrument heard only as a layer of a metainstrument goes through the metainstrument's chain, not its own.

### 7.8 `articulation`

```
articulation ARP   { chord: "min7", steps: { order: "up_and_down", octaves: 2, rows: 1/2, gate: 60 } }
articulation STRUM { letter: "s", chord: { notes: "maj7", strum: 2, degrees: { D: "min7", E: "min7" } } }
articulation DROP  { argument: { a: { moves: "pitch", to: 4800, fade: { over: 12, curve: "exponential", halfway: 10 } } } }

hit(lead, at(1), 'C4', 200, fx: ARP)
through(STRUM, melody(pad, at(2), "D4:8 G4:8", vol: 160))
```

An **articulation**: an effect command of the song's own, which plays the note it stands beside as a chord, an arpeggio, a phrase, a polyrhythm or a run of echoes, or bends it as its argument says. The User Manual's [Articulations](USER_MANUAL.md#articulations-shift-f5) chapter says what each part does; this section says how it is written. The parts, and their options, have the names the Articulations tab gives them, and what is left out is as the tab starts it.

Declaring one binds its name, which is used as an effect is: `hit(…, fx: ARP, arg: $4000)`, `fx(lane, row, ARP, $FF00)` on a row of its own to give the sounding note a new argument, and `through(ARP, music)` (§8.5) to play every note of a phrase through it. The project calls it by a **letter**, `a` to `z`, which is what the pattern grid shows: `ARP` above is `a`, so the first note's cell reads `a $0000`. A song has at most 26, and every one declared is saved, used or not.

The declaration was `effector` at first, and so was `through`'s first parameter. Both words are still read, and mean the same.

| Option | Default | |
|---|---|---|
| `name` | the declared name | Its name in the project |
| `letter` | the first that no other articulation has, in the order they are written | Its letter, `"a"` to `"z"` |
| `notation` | the song's | The notation its degrees, note names and `keep_to_tuning` are counted in (§7.2). It cannot be General MIDI drums |
| `chord` | none | One key, several notes (below) |
| `steps` | none | Which note, when, how loud and where (below) |
| `dice` | none | What chance moves (below). It moves the steps, so there must be some |
| `echo` | none | A delay made of notes (below). With neither a chord nor steps, it is the note itself that is struck and echoed |
| `argument` | nothing | What the four digits of the command move (below) |

A part that is written is switched on; `on: false` in one keeps it in the project, switched off. An articulation with none of `chord`, `steps`, `echo` and `argument` does nothing, and is an error.

**A time** is given as a number of `rows`, `ticks` or `ms`, whichever name it is written under: `rows: 1/2` is half a row, and keeps step with the pattern whatever its speed. It is kept as a fraction of whole numbers up to 65535, so `rows: 1/3` is exactly a third.

**`chord`** is a chord, or a record:

| Field | Default | |
|---|---|---|
| `notes` | the key alone | The chord every key plays: the name of one of the library's, or a list of 1–6 notes. The names are `"major"`, `"minor"`, `"sus2"`, `"sus4"`, `"dim"`, `"aug"`, `"maj7"`, `"dom7"`, `"min7"`, `"minmaj7"`, `"halfdim"`, `"dim7"`, `"sus7"`, `"maj6"`, `"min6"`, `"add9"`, `"madd9"`, `"add11"`, `"six9"`, `"maj9"`, `"dom9"`, `"min9"`, `"dom11"`, `"dom13"`, `"power"`, `"quartal"`, `"octaves"` and `"detune"` |
| `inversion` | 0 | (A library chord.) How many of its lowest notes are lifted an octave |
| `keep_to_tuning` | `true` | Round every note to a degree of the notation |
| `strum` | 0 | Ticks from each note to the one above it, 0–255 |
| `degrees` | none | Chords for degrees of the notation, in every octave: a record from the degree's name to its chord, `{ D: "minor", "F#": "dim" }`, or a list of `[degree, chord]` pairs, the degree a name or a number from 0 |
| `keys` | none | Chords for single keys: the same, from a note's name or a pitch, `{ "C4": "maj7" }` |

A note in a list is how far it is from the key: a whole number of degrees (`7`), a ratio in quotes (`"3/2"`), cents (`"702c"`), or a record `{ interval, octave, vol }`, `vol` being its share of the volume, 0–255. A chord of `degrees` or `keys` is written as `notes` is, or as a record `{ notes, inversion }`. The most particular chord is played: the key's, else its degree's, else `notes`.

**`steps`** is a table of steps, written by these knobs:

| Field | Default | |
|---|---|---|
| `order` | `"up"` | Which note of the chord comes next: `"up"`, `"down"`, `"up_and_down"`, `"as_written"`, `"shuffled"`, `"all_at_once"`, or `"held"`, which strikes the chord once and lets the steps shape its volume and pan |
| `octaves` | 1 | Octaves the order runs over, 1–4 |
| `rows`, `ticks` or `ms` | `rows: 1/2` | How long a step lasts |
| `swing` | 0.5 | Where the second step of a pair falls, 0–0.99 of the pair: 0.5 is straight, 2/3 a triplet's swing |
| `length` | the table's; without one, what the order needs | How many steps the phrase has, 1–64; 0 is what the order needs |
| `gate` | 80 | How much of its step a note sounds for, 1–100 per cent |
| `bend` | 0 | −100…100: below 0 the phrase speeds up as it goes, above 0 it slows down |
| `volume_shape`, `volume_depth` | `"level"`, 60 | The volume across the phrase: `"level"`, `"rise"`, `"fall"` or `"alternate"`, by 0–100 per cent |
| `pan_shape`, `pan_width` | `"still"`, 80 | The pan across it: `"still"`, `"left_right"`, `"across"` or `"there_and_back"`, 0–100 per cent wide |
| `loop` | `true` | Play the phrase over and over while the key is held |
| `whole_ticks` | `false` | Strike on the song's ticks alone, as an old tracker must |
| `table` | none | Steps typed over what the knobs write (below) |
| `polyrhythm` | none | Several rhythms at once, in place of even steps (below): no step length, `swing`, `length` or `table` then |

**A table** is a list with an item for each step: `none` where the knobs are to write it, a **note**, or a record of columns. A note is a number, 1 the chord's lowest (one past the last is the same notes an octave up), or `"all"`, `"rest"` or `"hold"`. The columns are `note`, `octave` (−8…8), `degrees` (−128…127), `cents` (−1200…1200), `vol` (0–255), `pan` (0–255, 128 the note's own place), `gate` (1–100), `late` (−90…95 per cent of the step), `chance` (0–100) and `throw` (0–100, what of it goes to the echo). A column that is written is exact: no knob and no dice move it, and those left out are the knobs'. A table of notes alone can be written as the tab's Note column, in a string: a number, `A` for all, `-` a rest, `=` a hold and `.` for the knobs.

```
articulation RIFF  { chord: "min7", steps: { rows: 1, table: "1 = 3 A - 5 . 2" } }
articulation STABS { chord: "min7", steps: { gate: 60, length: 8,
  table: [{ note: 1, octave: -1, gate: 100 }, none, none, "all", "rest", none, { note: "all", vol: $A0 }] } }
```

**A polyrhythm** is a ratio in a string, `"3:2"`, where `3/8` is three hits spread evenly over eight beats (`"3/8:4"`); or a list of layers; or a record of the cycle's length (`rows`, `ticks` or `ms`; 8 rows) and its `layers`, given either way. There are at most six, and the first plays the chord's lowest note, the second the next, unless they say otherwise. A layer is a record:

| Field | Default | |
|---|---|---|
| `beats` | — | **Required.** The equal beats it divides the cycle into, 1–32 |
| `hits` | every beat | How many beats are struck, spread evenly; or a list of the very beats, from 1: `hits: [1, 4, 7]` |
| `turn` | 0 | (A number of hits.) Which beat the spread begins on, 0–31 |
| `plays` | its place among the layers | A note of the chord, `"all"`, `"next_in_order"` (one order shared by every layer that says so) or `"own_order"` |
| `octave`, `vol`, `pan` | 0, 255, 128 | Its octave, −8…8, its volume and its pan, 0–255 |
| `swing`, `late` | 0.5, 0 | As a step's, but this layer's alone |
| `drift` | 0 | How far it falls behind every time round, in per cent of a beat (−100…100) |
| `table` | none | Beats typed over what the layer writes, as above |
| `on` | `true` | |

**`dice`** move what the knobs wrote, never what the table says. Each column has how far a throw may move it either way: `note` (0–24), `octave` (0–4), `degrees` (0–127), `cents` (0–1200), `vol` (0–255), `pan` (0–128), `gate` (0–100) and `late` (0–95), all 0 unless given. `chance` (100) is how often a step sounds at all, in per cent. `wander` (`false`) has each step go on from about where the last one was; `new_each_time` (`true`) throws anew each time round. `seed` (1) is which throw it is, 0–4294967295: the articulation's own and not the song's (§10), and the shuffled order draws on it too.

**`echo`** repeats what is struck: `rows`, `ticks` or `ms` between the repeats (3 rows), `repeats` (3; 0–32), `fall` (60: each is so many per cent as loud as the last), `pitch` (0: each so many cents higher, −1200…1200) and `ping_pong` (`false`: left and right in turn). `throw` is how much of every note is sent on, 0–100: 100 unless the table throws steps of its own, and then 0, so that only those are echoed.

**`argument`** says what the command's digits move: up to four controls, `a`, `b`, `c` and `d`. `digits` shares the four digits out among them, `"$AAAA"`, `"$AAAB"`, `"$AABB"`, `"$AABC"` or `"$ABCD"`; without it, one control has all four, two have two each, three are `"$AABC"` and four have one each. A control is a record:

| Field | Default | |
|---|---|---|
| `moves` | — | **Required.** What it moves (below) |
| `to` | — | **Required.** Where that stands with the digits at their most, `F` |
| `from` | 0; for `pan` −128, `bend` −100, `swing` 0.5, `octaves`, `speed` and `gate` 1 | Where it stands with them at 0 |
| `turned_round` | `false` | 0 is the most and `F` the least |
| `between` | all of them | The values of its digits it runs between, `[$20, $C0]`: it stands at `from` up to the first and at `to` from the second on |
| `curve` | `"straight"` | `"straight"`, `"exponential"`, `"power"` or `"s"` |
| `halfway` | 50 for a straight one and an `"s"`, else 25 | How far along it is at the middle, 1–99 per cent. A straight one that is not at 50 is an exponential |
| `fade` | none | A record `{ over, hold, curve, halfway }`: after `hold` ticks (0) it wears off over `over` more (**required**), back to what it was without the command. Here `halfway` is how much is left at the middle, 75 for an exponential and a power |

| `moves` | From and to |
|---|---|
| `"pitch"`, `"cutoff"` | The whole note's pitch, −9600…9600 cents; its filter's cutoff, −13500…13500 cents |
| `"volume"`, `"pan"`, `"resonance"` | Its volume, 0–400 per cent; its pan, −128…128; its filter's resonance, −960…960 centibels |
| `"degrees"`, `"octave"` | The key, before the chord is made on it: −999…999 degrees; −8…8 octaves |
| `"inversion"`, `"strum"` | 0–6; 0–255 ticks |
| `"order"`, `"octaves"`, `"gate"`, `"swing"`, `"bend"`, `"volume_depth"`, `"pan_width"` | As the steps have them |
| `"speed"` | 1–1600 per cent |
| `"dice"`, `"chance"` | How far the dice are thrown, 0–400 per cent of what they say; as the dice have it |
| `"throw"`, `"repeats"`, `"fall"`, `"echo_pitch"` | As the echo has them |

The first five act on the whole note, chord or no chord; the rest replace a knob, and are an error in an articulation that does not have it to move.

```
// how long the notes are on the first two digits, how wide they are thrown on the last two
articulation LOOSE { chord: "min9", steps: { order: "as_written", ticks: 4 }, dice: { octave: 1, pan: 90, late: 15 },
  argument: { a: { moves: "gate", from: 5, to: 100 }, b: { moves: "dice", to: 100 } } }
hit(lead, at(1), 'A3', 180, LOOSE, $1000)
for r in 1..15 { fx(lead, at(1, r), LOOSE, ($10 + r * 15) << 8 | r * 17) }   // opening up over the bar
```

## 8. Music

### 8.1 Rows

Music is placed by **row**, counted from 0 at the start of the song. `at(bar, row)` is the row of a bar (counted from 1) and a row within it (from 0): with 14-row bars, `at(9)` is row 112 and `at(9, 4)` row 116. Music always lies within the song: a row outside it is an error — except that a key-off, cut or fade which moving music (`shift`, `seq`, `loop`) pushes past the song's end is left out, as a melody leaves out the key-off it would write where the song ends: the song is over, and has nothing left to end.

#### `at(bar, row)`

The row of a bar and a row within it: `(bar − 1) × bar_rows + row`. **Returns** a whole number. Nothing is checked against the song: `at(0)` is −`bar_rows`, and `at(1, 20)` with 16-row bars is row 20, in bar 2. The builtin the result is given to checks it.

| Argument | Type | Default | |
|---|---|---|---|
| `bar` | whole number | required | The bar, counted from 1 |
| `row` | whole number | `0` | The row within the bar, counted from 0 |

#### `bar_of(row)`

The bar a row lies in, counted from 1: `floor(row ÷ bar_rows) + 1`. **Returns** a whole number (0 or less for a negative row).

| Argument | Type | Default | |
|---|---|---|---|
| `row` | whole number | required | A row, counted from the start of the song |

#### `row_in_bar(row)`

Where a row lies within its bar, counted from 0. **Returns** a whole number, 0 to `bar_rows` − 1 (a negative row counts back from the end of the bar before).

| Argument | Type | Default | |
|---|---|---|---|
| `row` | whole number | required | A row, counted from the start of the song |

### 8.2 Phrases, cells, and how music is put together

A **phrase** is a piece of music: the **cells** it writes, on lanes and rows, and the rows it spans, from its first row up to (not including) the row where it ends — a melody of eight two-row notes spans 16 rows, though the key-off after its last note lies on the row after. A cell is what one row of one lane holds: a note, an instrument, a volume-column command, a panning-column command and two effects (one in a legacy-format song).

When phrases are put together — the lines of a block, or the arguments of `stack` — their cells **MERGE** row by row. Two cells that give one field two different values are a mistake in the program and stop the build, naming the lane, the bar and the row, with one exception: a note wins over a key-off, note cut or note fade on its row. So a phrase can end with a key-off on the row where the next phrase begins with a note. The volume column holds a volume or a command (a slide, a fine slide), not both: a note's volume and a slide on its row are a clash too.

These rules do not depend on the order phrases are put together in, so neither does the song.

### 8.3 The event builtins

Each makes music: a phrase one row long — a key-off, cut or fade lasts no rows, since it marks the moment a note ends — unless its entry says otherwise.

#### `hit(lane, row, pitch, vol, fx, arg, inst, pos, delay)`

A note. **Returns** music spanning its row.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane that plays it |
| `row` | row | required | Where it is struck |
| `pitch` | pitch | required | What it plays |
| `vol` | volume | `none` | Its volume; none writes none, and the note plays at its instrument's default volume |
| `fx` | effect | `none` | An effect on the note's row |
| `arg` | effect argument | `0` | The effect's argument; ignored without `fx` |
| `inst` | instrument | `none` | The instrument it plays; none plays the lane's |
| `pos` | direction | `none` | Where it sounds (an error in a legacy-format song) |
| `delay` | whole number, 0–15 | `0` | Ticks to wait before striking it (`S $Dx`); above 0 it takes the effect column, so it cannot go with `fx` |

#### `keyoff(lane, row)`, `cut(lane, row)`, `fade(lane, row)`

A key-off (the note is let go: its envelopes release), a note cut (it stops at once) and a note fade (it fades out by its instrument's fadeout). **Returns** music spanning no rows, at `row`.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane whose note ends |
| `row` | row | required | Where it ends |

#### `fx(lane, row, op, arg)`, `fx2(lane, row, op, arg)`

An effect with no note: in the effect column, or with `fx2` in the second effect column (not in a legacy-format song). `fx(lane, row, "S", $7300)` is `S $7300`. **Returns** music spanning its row.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | The row |
| `op` | effect | required | The effect |
| `arg` | effect argument | `0` | Its argument |

#### `set_vol(lane, row, vol)`

The volume column's SET, with no note: the sounding note's volume changes. **Returns** music spanning its row.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | The row |
| `vol` | volume | required | The volume (`none` is an error) |

#### `set_pan(lane, row, pan)`

The panning column's SET. **Returns** music spanning its row.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | The row |
| `pan` | a direction; or whole number, 0–63 | required | A direction (`dir(az, el)`). In a legacy-format song, the note's pan, from 0 far left to 63 far right |

#### `vol_fine(lane, row, delta)`

A one-shot volume change on the row's first tick, up when `delta` is positive and down when it is negative. **Returns** music spanning its row (with nothing in it when `delta` is 0).

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | The row |
| `delta` | whole number, −127–127 (−31–31 in a legacy-format song) | required | How much the volume changes |

#### `vol_slide(lane, row, per_tick)`

A volume slide on every tick of the row after its first, up when `per_tick` is positive and down when it is negative. **Returns** music spanning its row (with nothing in it when `per_tick` is 0).

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | The row |
| `per_tick` | whole number, −255–255 (−63–63 in a legacy-format song) | required | How much the volume changes on each tick |

#### `glide(lane, row, pitch, speed)`

A tone portamento: the sounding note glides to `pitch` with no new attack (`G` with no instrument). The glide goes on over the rows after its own until it arrives or the lane strikes another note. **Returns** music spanning its row.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `row` | row | required | Where the glide starts |
| `pitch` | pitch | required | Where it goes |
| `speed` | whole number, 1–$FFFF | required | How fast, as `G`'s argument: note-word units (sixteen 65536-TET steps each) a tick. `glide_speed()` works one out |

#### `glide_speed(from, to, rows)`

The `G` speed that covers `from` → `to` in `rows` rows at the song's speed: the distance in note-word units (its steps ÷ 16) over the ticks that glide (`rows × (speed − 1)`), rounded up, and at least 1. The song's `speed` must be 2 or more. **Returns** a whole number, 1–$FFFF.

| Argument | Type | Default | |
|---|---|---|---|
| `from` | pitch | required | Where the glide starts |
| `to` | pitch | required | Where it arrives (either way: up or down) |
| `rows` | whole number, at least 1 | required | How many rows it takes |

#### `vibrato(lane, from, to, speed, depth)`

`H` on the rows from `from` up to `to`, fitted (§8.6): the first row states speed and depth and the rest continue it; a row with another effect is stepped round (the next free one states them again), and a key-off ends it. **Returns** music spanning `from` up to `to` (no rows when `to` is not after `from`).

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `from` | row | required | The first row |
| `to` | end row | required | The row it stops before |
| `speed` | whole number, 0–255 | required | `H`'s speed (its argument's high byte) |
| `depth` | whole number, 0–255 | required | `H`'s depth (its low byte) |

#### `vol_ramp(lane, from, to, from_vol, to_vol)`

A smooth change of the sounding note's volume over the rows from `from` up to `to`, fitted (§8.6): one fine slide a row, each the rounded share of what is left. The volumes are in the lane's own units — its trim applies to them, as to a volume it sets — and a row whose volume column is taken is stepped round. **Returns** music spanning `from` up to `to`.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane |
| `from` | row | required | The first row |
| `to` | end row, not before `from` | required | The row it stops before |
| `from_vol` | volume | required | The volume it starts from |
| `to_vol` | volume | required | The volume it reaches |

#### `lanes()`

Takes no arguments. **Returns** a list of every lane, in the order they are declared.

### 8.4 Melody strings

#### `melody(lane, row, text, vol, vib, glide_rows, transpose, ring, map)`

A line written as a string of notes. **Returns** music spanning its notes and rests, from `row`. The last note is keyed off where the line ends, unless the song ends there.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane that plays it |
| `row` | row | required | Where it starts |
| `text` | string | required | The notes: tokens, below, separated by spaces or line breaks |
| `vol` | volume | `none` | The volume of every note without an `@` of its own; none writes none |
| `vib` | list of two whole numbers, each 0–255 | `none`, which is `[$7D, $14]` | `[speed, depth]` of the `v` vibratos |
| `glide_rows` | whole number, at least 1 | `1` | How many rows a `~` glide takes to arrive |
| `transpose` | whole number | `0` | Steps added to every note, drums excepted |
| `ring` | bool, by truth | `false` | When true, no key-offs at all — for bells and plucks |
| `map` | function: pitch → pitch | `none` | Every note's pitch, after `transpose`, passes through it, drums excepted; it must return a pitch. `map: fn(p) => mirror(p, 'C4')` turns the line upside down |

The tokens:

| Token | |
|---|---|
| `D5:2` | The note D5, lasting 2 rows. The name is a note of the notation the lane is read in — its instrument's, else its own, else the song's (§7.2) — or a drum; the length a whole number, at least 1 |
| `~F5:4` | Glide into F5 from the note before (no new attack), arriving in `glide_rows` rows. With no note before it, it is struck as a note |
| `r:3` | A rest of 3 rows: the note before is keyed off |
| `…@40` | This note's volume, written in digits (else `vol`) |
| `…v` | Vibrato from two rows into the note, when it lasts 4 rows or more |
| `…>` | A tie: no key-off after this note, even before a rest or at the end |
| `\|` | A bar line: an error unless the notes before it fill whole bars |

`@` comes straight after the length, and `v` and `>` after that, in either order: `D5:8@40v>`. A rest takes none of them.

```
melody(lead, at(9), """
  D5:2 Fp5:2 G5:2 A5:2 ~Cp5:6v |
  A5:3 G5:1 Fp5:4v D5:4v E5:2 |
  """, vol: 55)
```

### 8.5 Combining and transforming music

These are TML 2's alone. Each takes music (§4.1) and makes new music; none changes what it is given. A transformation applies to a phrase's fitted parts as well, so a vibrato moved with its melody still steps round the effects where it now lies.

#### `stack(music…)`

The music together, as the lines of a block are (§8.2). **Returns** music spanning from the earliest start to the latest end of what it is given, or none when it is given no music.

| Argument | Type | Default | |
|---|---|---|---|
| `music…` | music | none given | The pieces |

#### `seq(music…)`

The music one after another: each piece moved to start where the one before ends (the first stays where it is). A list is taken item by item, and none is skipped. **Returns** music, or none when it is given no music.

| Argument | Type | Default | |
|---|---|---|---|
| `music…` | music | none given | The pieces, in order |

#### `shift(music, rows)`

The music moved later, or earlier for a negative count. Everything must still lie within the song (§8.1). **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | What to move |
| `rows` | rows (negative moves earlier) | required | How far |

#### `loop(music, times, every)`

The music `times` times, each `every` rows after the last. **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | What to repeat |
| `times` | whole number, at least 1 | required | How many times it plays, the first included |
| `every` | whole number, at least 1 | `none`: the music's own length | Rows from each start to the next. Music lasting no rows needs it |

#### `rest(rows)`

Nothing, lasting `rows` rows from row 0: a gap in a `seq`, or a bar's length for `loop`. **Returns** music with no cells.

| Argument | Type | Default | |
|---|---|---|---|
| `rows` | whole number, at least 0 | required | How long |

#### `slice(xs, from, to)`

The cells on the rows from `from` up to `to`. Of its fitted parts, music placed `under` the rest and the music a `follow` makes are cut to the same rows; vibratos and volume ramps are left out. (`slice` of a list or a string: §9.) **Returns** music spanning the rows the music and `from` … `to` share.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | phrase | required | What to cut from (a list or a string: §9) |
| `from` | whole number | required | The first row kept, counted from the start of the song |
| `to` | whole number | `none`: the end of the music | The row it stops before |

#### `on(lane, music)`

The music played on another lane: every lane's cells move to `lane`. A note that played the instrument of the lane it came from plays the new lane's; a note given an instrument of its own keeps it. **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | Where it goes |
| `music` | music | required | What moves |

#### `through(articulation, music, arg)`

Every note the music strikes, played through an articulation (§7.8): its command goes into the note's effect column or, where another effect has that, the second one. A note with no column free is an error. A glide strikes nothing and is left as it is, and so are key-offs and rows without a note. **Returns** music with the same span.

| Argument | Type | Default | |
|---|---|---|---|
| `articulation` | articulation | required | What to play them through |
| `music` | music | required | The notes |
| `arg` | effect argument; or function: cell → effect argument or none | `0` | The command's argument. A function is called with each note's cell, as the record `cells()` gives (§8.7), and a note it returns none for is left plain |

#### `transpose(x, steps)`

Every note moved by `steps` of the notation it was written in — glides too; their speeds stay. Drums stay as they are. (`transpose` of a list of pitches: §8.8.) **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | phrase | required | What to move (a list of pitches: §8.8) |
| `steps` | whole number | required | How far, up when positive |

#### `invert(x, axis)`

Every note reflected through the axis: `2 × axis − pitch`. The axis is of the notation the notes were written in. Drums stay as they are. (`invert` of a list of pitches: §8.8.) **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | phrase | required | What to reflect (a list of pitches: §8.8) |
| `axis` | pitch | required | The pitch that stays where it is |

#### `map_notes(music, f)`

Every note's pitch through `f`. Key-offs, cuts, fades and drums pass untouched. **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | The notes |
| `f` | function: pitch → pitch | required | Called with each note's pitch; must return a pitch |

#### `map_vols(music, f)`

Every volume a cell sets through `f`. Volume-column commands (slides) pass untouched. **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | The volumes |
| `f` | function: volume → volume | required | Called with each volume; must return a volume |

#### `filter(xs, f)`

Only the cells `f` is true for. Of its fitted parts, music placed `under` the rest and the music a `follow` makes are filtered by `f` too; vibratos and volume ramps are left out. (`filter` of a list: §9.) **Returns** music with the same span.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | phrase | required | The cells (a list: §9) |
| `f` | function: cell → any | required | Called with each cell, as the record `cells()` gives (§8.7); the cell is kept when the result is true |

#### `reverse(xs)`

The music backwards (retrograde), as below. (`reverse` of a list or a string: §9.) **Returns** music with the same span.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | phrase | required | What to turn round (a list or a string: §9) |

#### `stretch(music, factor)`

The music `factor` times as slow (augmentation; a factor below 1 is diminution), counted from its start, as below. **Returns** music.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | What to stretch |
| `factor` | number, above 0 | required | 2 is half as fast, 0.5 twice as fast. Every moment must land on a whole row |

**Backwards.** A row of a lane is not a note: a note *sounds* from its row until something ends it, a glide carries the sound on to another pitch, and effects and volume commands act on it in between. So `reverse` turns round what the music does rather than its rows. On each lane, the sounds and the silences between them come in the opposite order, each as long as it was, and the phrase keeps its span:

- A sound keeps how it is struck — its instrument, its position and its own effects — but is struck at the volume it *ended* at, and every change of volume inside it is undone in reverse: a slide up becomes a slide down, a fitted ramp from 20 to 50 becomes one from 50 to 20, and so a swell becomes a fade. Its glides run the other way, each at the speed of the glide between the same two notes.
- A sound is let go where the original was entered from silence: with the ending that began that silence, or — after the phrase's start or a leading rest — the way the music lets its notes go (its ending on its last row, else its last ending). A reversed melody is therefore let go at its end as a melody is; music that lets nothing go (`ring: true`) is let go nowhere.
- Inside a sound, what is on a row keeps its distance from the sound's *end*: an effect one row after the strike lands one row before the reversed sound ends. Between sounds, rows are mirrored. A fitted vibrato is fitted again over the mirror image of its rows.

Reversing twice gives the music back, with three exceptions where what a reversed note did is not written in the music: a note that is never let go (a ring, a tie at the very end) after a leading rest; a note struck without a volume of its own whose volume changes inside it; and a volume that a slide drives against its limit, 0 or the maximum.

**Slower and faster.** `stretch(music, 2)` makes every row of the music two rows long, from its first row; `stretch(music, 0.5)` halves them. What happens at a moment — a note, a glide, an ending, a volume or pan set, a lone effect, a fine volume step — moves with its row, and must land on a whole row (`stretch(…, 0.5)` of a note on an odd row is an error, naming it). A glide takes as much longer: its speed is divided by the factor, rounded, and never falls below 1. What goes on through rows is drawn out over its new length: a run of one effect on rows in a row (a vibrato is stated once and recalled; a roll of retriggers, or an articulation given a new argument on every row, goes on being stated), the change a volume slide makes (spread over the new rows), and fitted vibratos and ramps (fitted again over their new rows). Stretching by a factor and then by its inverse gives the music back (glide speeds to within their rounding), and `reverse` and `stretch` can be applied in either order to the same notes.

```
let motif = melody(lead, 0, "D5:2 F5:2 A5:4 ~G5:4v", vol: 44)
seq(motif, reverse(motif), stretch(motif, 2))    // the motif, backwards, then at half speed
```

```
let riff = melody(bass, 0, "D2:2 A2:2 D3:4", vol: 44)
seq(riff, transpose(riff, 5), riff, rest(8))   // three times, the second a fourth up
on(bass2, shift(invert(riff, 'D2'), at(5)))    // upside down, from bar 5, on another lane
```

### 8.6 Fitted music

Some music can only be placed once the rest of the song is known. A **fitted** part is placed in the build's second pass, against every cell the song places for certain — never against another fitted part, so two that land on one row of one lane clash like any other cells. So the order the program is written in still does not matter. `vibrato` and `vol_ramp` (§8.3) and the `v` of a melody (§8.4) are fitted, and so are these two, which are TML 2's alone.

#### `under(music, columns…)`

The music, row by row, only where the rest of the song leaves room: a row of a lane on which the song already writes anything — or, given column names, anything in those columns — is left out, the music's whole row with it. **Returns** music with the same span.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | What to place |
| `columns…` | string: `"note"`, `"inst"`, `"vol"`, `"pan"`, `"fx"` or `"fx2"` | none given: every column | The columns that must be free |

#### `follow(lane, from, to, f)`

The music `f` makes from what the rest of the song writes on `lane` from `from` up to `to`. **Returns** music spanning `from` up to `to` (cut at the song's end).

| Argument | Type | Default | |
|---|---|---|---|
| `lane` | lane | required | The lane to listen to |
| `from` | row | required | The first row heard |
| `to` | end row, not before `from` | required | The row it stops before |
| `f` | function: list → music | required | Called once, with a list holding one item for each row heard: that row's cell as a record, as `cell()` gives it (§8.7), or none when the song writes nothing there. It returns music (which may have fitted parts of its own, §12) or none |

```
// a ride in eighths, except where a crash is struck
for r in 0..<14 by 2 { under(hit(cym, at(bar, r), 'Ride1', 40)) }
// a second voice a major third over whatever the lead plays in bars 9–16
follow(lead, at(9), at(17), fn(heard) => [hit(harmony, at(9) + i, c.note + 10, 30) for i, c in heard if c != none and type(c.note) == "number"])
```

### 8.7 Reading music

A phrase has the fields `from` and `to` (whole numbers: the rows it spans, `to` not included), `rows` (how many: `to − from`) and `lanes` (a list of the lanes it plays on). What it places for certain can be read with these builtins. Its fitted parts are only placed with the whole song, so they cannot be read.

A cell reads as a record holding only the fields the cell has:

| Field | Type | When |
|---|---|---|
| `lane` | lane | From `cells()` only |
| `row` | whole number | From `cells()` only |
| `note` | pitch, `"off"`, `"cut"`, `"fade"` or none | A note (its pitch as it was written — a number, a pitch of another notation or a drum — or none when it lies between the notation's steps), a key-off, a note cut or a note fade |
| `inst` | instrument | The cell names an instrument (every note does) |
| `vol` | number | The volume column sets a volume |
| `vol_cmd` | `true` | The volume column holds a command (a slide or fine slide) instead |
| `fx`, `arg` | effect, whole number | The effect column is used: its effect, as a capital letter or a symbol, or the articulation it is, and argument |
| `fx2`, `arg2` | effect, whole number | The second effect column is used |
| `pos` | direction | The panning column places the note. A legacy-format song's pan is not shown |

#### `cells(music, lane)`

Every cell the music places for certain, in lane order and then row order. **Returns** a list of records, as above, with `lane` and `row`.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | music | required | What to read |
| `lane` | lane | `none`: every lane | Only this lane's cells |

#### `cell(music, lane, row)`

One row's cell. **Returns** a record, as above, without `lane` and `row`; or none when the music writes nothing there.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | phrase | required | What to read |
| `lane` | lane | required | The lane |
| `row` | whole number | required | The row, counted from the start of the song |

#### `occupied(music, lane, row)`

Whether the music writes anything on that row of that lane. **Returns** a bool.

| Argument | Type | Default | |
|---|---|---|---|
| `music` | phrase | required | What to read |
| `lane` | lane | required | The lane |
| `row` | whole number | required | The row, counted from the start of the song |

### 8.8 Pitches and chords

#### `note(name, notation)`

**Returns** the pitch a note name names (§7.2): `note("Cp4")` is `'Cp4'`. Unlike `'…'`, the name can be made at run time, `note("C${octave}")`, and read in another notation: `note("E4", GONG)`.

| Argument | Type | Default | |
|---|---|---|---|
| `name` | string, or whole number | required | A degree name and a period number, as §7.2 spells them, or a drum's name. Case matters. Or the pitch as a number of steps from degree 0 of period 0: `note(0, GONG)` |
| `notation` | notation | `none`: the song's | The notation to read it in |

#### `notes(names, notation)`

**Returns** a list of pitches, one for each name in the string; an empty list for an empty string.

| Argument | Type | Default | |
|---|---|---|---|
| `names` | string | required | Note names separated by spaces or line breaks: `"C4 E4 G4"` |
| `notation` | notation | `none`: the song's | The notation to read them in |

#### `note_name(pitch)`

**Returns** the name of a pitch in its own notation, as a string: `"Cp4"`, `"Kick1"`.

| Argument | Type | Default | |
|---|---|---|---|
| `pitch` | pitch | required | Any pitch, even one off the pattern grid |

#### `degree(name, notation)`

**Returns** the number of a degree, 0 to `period()` − 1: `degree("Bb")` is 26 in 31-TET.

| Argument | Type | Default | |
|---|---|---|---|
| `name` | string | required | A degree name with no period number |
| `notation` | notation | `none`: the song's | The notation whose degree it is. General MIDI drums have none |

#### `period(notation)`

**Returns** the number of steps in one period of the notation: 31 in 31-TET.

| Argument | Type | Default | |
|---|---|---|---|
| `notation` | notation | `none`: the song's | The notation. General MIDI drums have no period |

#### `word(pitch)`

**Returns** the pitch as the pattern grid stores it, a whole number: its 65536-TET pitch, `$00200`–`$FFFFF` (`word('C4')` is `$50000`); in a legacy-format song its note word, `$0020`–`$FFFF`. A pitch off the grid is an error.

| Argument | Type | Default | |
|---|---|---|---|
| `pitch` | pitch | required | The pitch |

#### `midi(key, notation)`

**Returns** the pitch nearest a MIDI key (60 is C4), a tie going to the lower step. For a drum, use `drum()`: the nearest step of a tuning with fewer than twelve steps to the octave may be another drum's.

| Argument | Type | Default | |
|---|---|---|---|
| `key` | whole number, 0–127 | required | The MIDI key |
| `notation` | notation | `none`: the song's | The notation the pitch is of |

#### `drum(which)`

**Returns** a General MIDI drum (§7.2), at exactly its key's pitch whatever the tuning: `drum(36)` and `drum("Kick1")` are `'Kick1'`.

| Argument | Type | Default | |
|---|---|---|---|
| `which` | whole number, 12–127; or string | required | The drum's MIDI key, or its name |

#### `mirror(pitch, axis)`

**Returns** the pitch reflected through the axis: `2 × axis − pitch`. The two are of one notation. A drum is returned as it is.

| Argument | Type | Default | |
|---|---|---|---|
| `pitch` | pitch | required | The pitch |
| `axis` | pitch | required | The pitch that stays where it is |

#### `transpose(x, steps)`

**Returns** a new list, every pitch moved by `steps` of its own notation, drums excepted. (`transpose` of music: §8.5.)

| Argument | Type | Default | |
|---|---|---|---|
| `x` | list of pitches | required | The pitches |
| `steps` | whole number | required | How far, up when positive |

#### `invert(x, axis)`

**Returns** a new list, every pitch reflected through the axis, drums excepted. (`invert` of music: §8.5.)

| Argument | Type | Default | |
|---|---|---|---|
| `x` | list of pitches | required | The pitches |
| `axis` | pitch | required | The pitch that stays where it is |

#### `dir(az, el)`

A position for the panning column. **Returns** a direction: a record with `az`, the azimuth as the engine counts it (0–511, a full turn; 128 is ahead), and `el`, the elevation (−128–127; 128 would be straight up).

| Argument | Type | Default | |
|---|---|---|---|
| `az` | number | required | The azimuth in degrees: 0 ahead, 90 right, 180 behind, −90 (or 270) left. Any number: it is taken round the circle, to the nearest of 512 steps |
| `el` | number | `0` | The elevation in degrees: 90 straight up, −90 straight down. Rounded to the nearest of 128 steps a quarter-turn, and held within −90 and just under +90 |

#### `dir_arg(az, el)`

The same direction as the argument of the effects `X` and `4`. **Returns** a whole number, $0000–$FFFF: `$eeaa`, the elevation (as a byte, two's complement) and then the azimuth halved.

| Argument | Type | Default | |
|---|---|---|---|
| `az` | number | required | As `dir()` |
| `el` | number | `0` | As `dir()` |

A **chord** (§4.1) is a record with `root` (a degree number) and `ivs` (its intervals in steps), and optionally a `name` for error messages: `{ root: degree("D"), ivs: [0, 10, 18, 25] }` is D 4:5:6:7 in 31-TET. Its **pitch classes** are its root plus each interval, taken round the period.

#### `nearest_chord(prev, chord, lo, hi, n, need_root)`

The notes of `chord` that move least from the notes `prev`. **Returns** a list of `n` pitches, ascending, every one within `lo`…`hi` and of the chord's pitch classes, covering as many of its classes as `n` allows — the root among them when `need_root` — and moving the least in total from `prev`, note by note (what harmony textbooks call smooth voice leading). Ties go to the lower spelling. It is an error when no spelling fits. All the pitches are of one notation, and the result is of it too.

| Argument | Type | Default | |
|---|---|---|---|
| `prev` | list of pitches, at least one | required | The chord to move from. Its pitches are compared in order with the result's, which ascend: its first with the lowest, and so on |
| `chord` | chord | required | The chord to move to |
| `lo` | pitch | required | The lowest pitch allowed |
| `hi` | pitch | required | The highest pitch allowed |
| `n` | whole number, 1 to `len(prev)` | `none`: `len(prev)` | How many notes. With fewer than `prev` has, the first `n` of `prev` are compared |
| `need_root` | bool | `false` | When `true`, the root must be among the notes. Only `true` turns it on: any other value leaves it off |

A chain of chords, each voiced from the one before, is a `scan`:

```
let voicings = scan(CHORDS, notes("C4 E4 G4"), fn(prev, ch) => nearest_chord(prev, ch, 'G3', 'G4'))
```

#### `chord_line(chords, lo, hi, key, per, role, scale, start, end, variety, against)`

A line — a melody, or with `role: "bass"` a bass — over a chord progression, TML 2's alone. **Returns** a list of pitches, `per` for each chord, every one within `lo`…`hi`, of the notation `lo` and `hi` are of.

| Argument | Type | Default | |
|---|---|---|---|
| `chords` | list of chords, at least one | required | The progression |
| `lo` | pitch | required | The lowest pitch allowed |
| `hi` | pitch, not below `lo` | required | The highest pitch allowed |
| `key` | key, or a list of keys | `none` | What the line is for, as in §10. Required unless `variety` is 0 |
| `per` | whole number, at least 1; or a list of them, one for each chord | `1` | How many notes each chord gets |
| `role` | string: `"melody"` or `"bass"` | `"melody"` | How the line moves, below |
| `scale` | list of whole numbers | `none`: the chords' own pitch classes | The pitch classes (degrees, taken round the period) the line may pass through. The chords' own are always added |
| `start` | pitch, within `lo`…`hi` | `none` | The first note |
| `end` | pitch, within `lo`…`hi` | `none` | The last note |
| `variety` | number, 0 or more | `1` | How much the random material counts, below |
| `against` | list of pitches and nones, one for each note of the line | `none` | Another line to fit this one to, below; none where it is silent |

It is made in two steps. First every note is drawn at random from what its chord allows, keyed like any random choice (§10) to the song's seed and `key`. Then that material is smoothed: of all the lines the chords allow, the result is the one that keeps the most of it while moving best as a line. The search is exact, so the same program always gives the same line. What a line keeps to and what it prefers:

- The first note over each chord is one of the chord's notes. The others may be any note of `scale`, but a note outside its chord is only ever a passing or neighbour note: it is reached by a step and left by a step, and never ends the line. A *step* is one place along the scale. Unless given, the scale is every pitch class the progression's chords have, which over C, Am, Dm and G7 is the C major scale, so the line works in any tuning.
- A melody prefers steps to skips and skips to leaps, does not like repeating a note, turns after a leap rather than carrying on the way it leapt, avoids two skips the same way, and avoids leaps wider than the period. A bass leaps more freely and repeats more readily, and takes each chord's root on its first note unless the material strongly says otherwise.
- The line keeps near the middle of `lo`…`hi`, and ends on the last chord's root unless the material strongly says otherwise.
- `start` and `end` fix the first and last notes. Given `against`, the line stays on its side — above it, or with `role: "bass"` below — and moves into no unison, period or fifth (3:2, in a tuning whose period is the octave) in parallel with it, and leaps into one by similar motion only reluctantly.
- `variety` scales the random material: higher gives freer lines, and 0 the smoothest line there is, the same for every seed and key.

```
fn ch(name, ivs) => { root: degree(name), ivs, name }
let [MAJ, MIN, DOM7] = [[0, 4, 7], [0, 3, 7], [0, 4, 7, 10]]       // in 12-TET
let CHORDS = [ch("C", MAJ), ch("A", MIN), ch("D", MIN), ch("G", DOM7), ch("C", MAJ), ch("F", MAJ), ch("G", MAJ), ch("C", MAJ)]
let TUNE = chord_line(CHORDS, 'C4', 'C6', "tune", per: 4)          // four notes a chord
let BASS = chord_line(CHORDS, 'C2', 'C4', "bass", per: 2, role: "bass", against: [TUNE[i * 2] for i in 0..<16])
melody(lead, 0, join(["${note_name(p)}:4" for p in TUNE], " "), vol: 50)
melody(bass, 0, join(["${note_name(p)}:8" for p in BASS], " "), vol: 50)
```

The search weighs every three notes in a row, so its work grows with the cube of how many notes the range and scale allow: a line over a whole chromatic scale of a wide range is refused, with a note to narrow one or the other.

## 9. General builtins

### 9.1 Numbers

#### `abs(x)`, `floor(x)`, `ceil(x)`, `round(x)`, `trunc(x)`, `sign(x)`, `sqrt(x)`, `exp(x)`, `log(x)`, `log2(x)`, `log10(x)`, `sin(x)`, `cos(x)`, `tan(x)`, `asin(x)`, `acos(x)`, `atan(x)`

One number in, one out. Each takes one argument, `x`, a number (required).

| Builtin | Returns |
|---|---|
| `abs` | `x` without its sign |
| `floor`, `ceil` | The whole number at or below `x`; at or above it |
| `round` | The nearest whole number, halves going up (towards +∞): `round(2.5)` is 3, `round(-2.5)` is −2 |
| `trunc` | `x` with its fractional part dropped (towards 0) |
| `sign` | −1, 0 or 1 |
| `sqrt` | The square root |
| `exp`, `log`, `log2`, `log10` | e to the power `x`; the logarithm of `x` to base e, 2 and 10 |
| `sin`, `cos`, `tan` | Of an angle in radians |
| `asin`, `acos`, `atan` | The angle, in radians |

A result that is not a number — `sqrt(-1)`, `log(-1)`, `asin(2)` — is NaN ("not a number"), which is false (§4) and which no builtin takes as an argument; `log(0)` is −∞.

#### `atan2(y, x)`

**Returns** the angle, in radians from −π to π, of the point (`x`, `y`) from the positive `x` axis.

| Argument | Type | Default | |
|---|---|---|---|
| `y` | number | required | The point's height |
| `x` | number | required | The point's distance along |

#### `PI`

Not a function: the number π.

#### `min(values…)`, `max(values…)`

**Returns** the smallest, or the largest, of the numbers, or of pitches of one notation.

| Argument | Type | Default | |
|---|---|---|---|
| `values…` | numbers; or a single list | at least one | The numbers, as arguments or as one list (or range) of them. None at all, or an empty list, is an error |

#### `clamp(x, lo, hi)`

**Returns** `x` held within `lo`…`hi`: `lo` when it is below, `hi` when it is above. When `lo` is above `hi`, the result is `hi`. The three may be pitches of one notation instead of numbers.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | number | required | The number |
| `lo` | number | required | The least it may be |
| `hi` | number | required | The most it may be |

#### `db(decibels)`

**Returns** the gain factor of a level in decibels: `10 ** (decibels ÷ 20)`. `db(-6)` is about 0.5.

| Argument | Type | Default | |
|---|---|---|---|
| `decibels` | number | required | The level |

### 9.2 Lists

Indexes count from 0, and a negative one counts from the end (−1 is the last item).

#### `len(x)`

**Returns** a whole number: the items in a list, the numbers in a range, the characters in a string, the fields in a record.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | list, range, string or record | required | What to count |

#### `range(a, b, step)`

A range, as `a..<b by step` writes it (§5): `range(n)` is `0..<n`. **Returns** a range.

| Argument | Type | Default | |
|---|---|---|---|
| `a` | whole number | required | With `b`, the first number; alone, where the range stops (it starts at 0) |
| `b` | whole number | `none` | Where the range stops: it is not included |
| `step` | whole number, not 0 | `1` | The step; a negative one counts down |

#### `list(x)`

**Returns** a new list: the numbers of a range, the items of a list (a copy), the characters of a string, or the field names of a record.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | range, list, string or record | required | What to list |

#### `repeat(value, n)`

**Returns** a list of `n` copies of `value` (separate copies, when it is a list or a record).

| Argument | Type | Default | |
|---|---|---|---|
| `value` | any | required | What to repeat |
| `n` | whole number, at least 0 | required | How many |

#### `with(x, key, value)`

**Returns** a new list with one item replaced, or a new record with one field set (added, when it has no such field). TML 2's alone.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | list or record | required | What to start from |
| `key` | whole number (a list); string (a record) | required | The index of an item that exists, or the name of the field |
| `value` | any | required | What goes there |

#### `slice(xs, from, to)`

**Returns** a new list, or a new string, of the items from `from` up to `to`. An index past either end stops at it. (`slice` of music: §8.5.)

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list or string | required | What to cut from |
| `from` | whole number | required | The first index kept |
| `to` | whole number | `none`: the end | The index it stops before |

#### `reverse(xs)`

**Returns** a new list, or a new string, in the opposite order. (`reverse` of music: §8.5.)

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list or string | required | What to reverse |

#### `rotate(xs, n)`

**Returns** a new list, rotated left by `n`: `rotate([1, 2, 3], 1)` is `[2, 3, 1]`, and a negative `n` rotates right. An empty list stays empty.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The list |
| `n` | whole number | required | How far |

#### `sort(xs, key)`

**Returns** a new list, ascending. The sort is stable: items that compare equal keep their order.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list of numbers, of strings, or of pitches of one notation | required | What to sort. The kinds cannot be mixed |
| `key` | function: item → number or string | `none`: the items themselves | Called once for each item; the items are sorted by what it returns |

#### `map(xs, f)`

**Returns** a new list: `f` of each item.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `f` | function: item → any | required | Called with each item; a function of your own with two parameters or more is called with the item and its index |

#### `filter(xs, f)`

**Returns** a new list of the items `f` is true for. (`filter` of music: §8.5.)

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `f` | function: item → any | required | Called with each item; it is kept when the result is true |

#### `reduce(xs, f, initial)`

**Returns** `f(f(f(initial, x0), x1), x2)…`: the last value, or `initial` for an empty list.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `f` | function: (value, item) → value | required | Called with the value so far and each item |
| `initial` | any | required | The value before the first item |

#### `scan(xs, initial, f)`

As `reduce`, keeping every value on the way. **Returns** a list, `[f(initial, x0), f(that, x1), …]`, as long as `xs`. TML 2's alone.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `initial` | any | required | The value before the first item |
| `f` | function: (value, item) → value | required | Called with the value so far and each item |

#### `sum(xs)`

**Returns** the sum of the numbers; 0 for an empty list.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list of numbers | required | The numbers |

#### `any(xs, f)`, `all(xs, f)`

**Returns** whether any item — or every item — is true (by `f`, when given). `any` of an empty list is false and `all` of one is true.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `f` | function: item → any | `none`: each item's own truth | Called with each item until the answer is known |

#### `contains(xs, x)`

**Returns** a bool: whether a list holds an item equal to `x` (§4), a string holds the text `x`, or a record has a field named `x`.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list, string or record | required | Where to look |
| `x` | any; a string, for a string or a record | required | What to look for |

#### `index_of(xs, x)`

**Returns** the index of the first item equal to `x`, or of the first place the text `x` starts in a string; −1 when there is none.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list or string | required | Where to look |
| `x` | any; a string, for a string | required | What to look for |

#### `count(xs, x)`

**Returns** how many items of the list are equal to `x`.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `x` | any | required | What to count |

#### `unique(xs)`

**Returns** a new list without repeats: each item the first time it appears.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |

#### `flatten(xs)`

**Returns** a new list with every item that is a list replaced by its items — one level deep: `flatten([[1, [2]], 3])` is `[1, [2], 3]`.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |

#### `zip(a, b)`

**Returns** a list of pairs, `[a[i], b[i]]`, as long as the shorter list.

| Argument | Type | Default | |
|---|---|---|---|
| `a` | list | required | The first items |
| `b` | list | required | The second items |

#### `copy(x)`

**Returns** `x`, with every list and record inside it copied. Any other value comes back as it is.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | any | required | What to copy |

### 9.3 Strings

A string's **characters** are what `len`, `list`, `reverse` and `for` count. Indexing, `slice` and `index_of` count UTF-16 code units, the same thing for every character except those outside the Basic Multilingual Plane (most emoji), which count as two.

#### `str(x)`

**Returns** a value as text: a string as it is, anything else as TML would write it (`str([1, "a"])` is `[1, "a"]`).

| Argument | Type | Default | |
|---|---|---|---|
| `x` | any | required | The value |

#### `num(x)`

**Returns** text as a number: decimal (`"12"`, `"1e3"`), `"$ff"` for tracker hexadecimal, `"0x10"` and `"0b10"`; spaces around it are ignored. A number comes back as it is. Text that is not a number is an error.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | string or number | required | The text |

#### `split(s, sep)`

**Returns** a list of strings: the pieces of `s` between each `sep`. With no `sep`, the words between runs of white space — spaces, tabs, line breaks — and none for blank text; with `sep: ""`, each UTF-16 code unit (above).

| Argument | Type | Default | |
|---|---|---|---|
| `s` | string | required | The text |
| `sep` | string | `none`: white space | What separates the pieces |

#### `join(xs, sep)`

**Returns** a string: the items, each as `str` writes it, with `sep` between them.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `sep` | string | `""` | What goes between them |

#### `replace(s, find, with)`

**Returns** `s` with every occurrence of `find` replaced by `with`.

| Argument | Type | Default | |
|---|---|---|---|
| `s` | string | required | The text |
| `find` | string | required | What to replace |
| `with` | string | required | What replaces it |

#### `trim(s)`, `upper(s)`, `lower(s)`

**Returns** `s` without the white space at its ends; in capitals; in small letters (any alphabet that has them: `upper("é")` is `"É"`). Each takes one argument, `s`, a string (required).

#### `starts_with(s, prefix)`, `ends_with(s, suffix)`

**Returns** a bool: whether `s` starts, or ends, with the text. Every string starts and ends with `""`.

| Argument | Type | Default | |
|---|---|---|---|
| `s` | string | required | The text |
| `prefix`, `suffix` | string | required | What to look for |

### 9.4 Records

#### `keys(r)`, `values(r)`

**Returns** a list of the record's field names (strings), or of its values, in the order the fields were first written.

| Argument | Type | Default | |
|---|---|---|---|
| `r` | record | required | The record |

#### `has_key(r, key)`

**Returns** a bool: whether the record has the field.

| Argument | Type | Default | |
|---|---|---|---|
| `r` | record | required | The record |
| `key` | string | required | The field's name |

#### `get(r, key, default)`

**Returns** the field's value, or `default` when the record has no such field (reading `r.key` would be an error).

| Argument | Type | Default | |
|---|---|---|---|
| `r` | record | required | The record |
| `key` | string | required | The field's name |
| `default` | any | `none` | What to return instead |

#### `merge(a, b)`

**Returns** a new record: `a`'s fields, with `b`'s over them — set where `a` has them, added after where it does not.

| Argument | Type | Default | |
|---|---|---|---|
| `a` | record | required | The record to start from |
| `b` | record | required | The fields to set |

### 9.5 Checks and output

#### `type(x)`

**Returns** the name of a value's type, as a string: `"number"`, `"string"`, `"bool"`, `"none"`, `"list"`, `"record"`, `"range"`, `"function"`, `"phrase"`, `"lane"` or `"instrument"`.

| Argument | Type | Default | |
|---|---|---|---|
| `x` | any | required | The value |

#### `print(values…)`

Writes a line in the build log: the values as `str` writes them, separated by spaces. **Returns** none, which is no music, so it can stand on a line of its own.

| Argument | Type | Default | |
|---|---|---|---|
| `values…` | any | none given: an empty line | What to write |

#### `error(message)`

Stops the build with the message, at the line that called it. It never returns.

| Argument | Type | Default | |
|---|---|---|---|
| `message` | any | required | What to say, as `str` writes it |

#### `assert(condition, message)`

Stops the build with the message when `condition` is false (§4). **Returns** none.

| Argument | Type | Default | |
|---|---|---|---|
| `condition` | any, by truth | required | What must be true |
| `message` | any | `"assertion failed"` | What to say when it is not, as `str` writes it |

## 10. Randomness

A random number is not drawn from a stream: it is a function of the song's `seed` (1 unless given) and of **keys** the program gives — whole numbers and strings that say what the choice is for. `random("swing", bar)` is the same number every time it is asked, wherever it is asked, however many other choices the program makes; change the seed for another set. Since the same keys give the same number, give each kind of choice a name of its own: `chance(0.4, "extra kick", bar)` and `choose(FILLS, "fill", bar)` are independent; `chance(0.4, bar)` and `choose(FILLS, bar)` are not.

`random(keys…)` **MUST** be computed exactly as follows, so that every implementation builds the same song:

```
mix(t):
  t ← (t + 0x6D2B79F5) mod 2^32
  t ← imul(t xor (t >>> 15), t or 1)
  t ← t xor (t + imul(t xor (t >>> 7), t or 61))
  return (t xor (t >>> 14)) >>> 0

h ← seed (as an unsigned 32-bit integer)
for each key k:
  a whole number (−2^31 … 2^32 − 1):  h ← mix(h xor 0x4E554D00);  h ← mix(h xor (k mod 2^32))
  a string, as UTF-8 bytes b:         h ← mix(h xor 0x53545200);  h ← mix(h xor len(b))
                                      then for each 4 bytes of b (the last zero-padded),
                                      as a little-endian word w:  h ← mix(h xor w)
return mix(h) ÷ 2^32
```

(`imul` is the low 32 bits of the product, `>>>` an unsigned shift.) Test vectors: with seed 1, `random(0)` is 0.6445763253141195, `random("walk", 1)` 0.8974380060099065 and `random("héllo, 世界")` 0.9516397698316723; with seed 19, `random("walk", 1)` is 0.4422831176780164.

Each of these needs at least one key.

#### `random(keys…)`

**Returns** a number in [0, 1), computed as above.

| Argument | Type | Default | |
|---|---|---|---|
| `keys…` | key | at least one | What the number is for |

#### `random_int(lo, hi, keys…)`

**Returns** a whole number from `lo` to `hi`, both included: `lo + floor(random(keys…) × (hi − lo + 1))`.

| Argument | Type | Default | |
|---|---|---|---|
| `lo` | whole number | required | The least it can be |
| `hi` | whole number, not below `lo` | required | The most it can be |
| `keys…` | key | at least one | What the number is for |

#### `chance(p, keys…)`

**Returns** a bool: `random(keys…) < p` — true with probability `p`.

| Argument | Type | Default | |
|---|---|---|---|
| `p` | number | required | The probability: 0 (or less) is never, 1 (or more) always |
| `keys…` | key | at least one | What the choice is for |

#### `choose(xs, keys…)`

**Returns** an item of the list: `xs[floor(random(keys…) × len(xs))]`.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list, not empty | required | The items |
| `keys…` | key | at least one | What the choice is for |

#### `choose_weighted(xs, weights, keys…)`

**Returns** an item of the list, each as likely as its weight: `r ← random(keys…) × total`, then the first item whose weight takes `r` below 0.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list, not empty | required | The items |
| `weights` | list of numbers, as long as `xs` | required | Each item's weight. A negative weight counts as 0, and at least one must be above 0 |
| `keys…` | key | at least one | What the choice is for |

#### `shuffle(xs, keys…)`

**Returns** a shuffled copy of the list: for `i` from the last index down to 1, item `i` swaps with item `floor(random(keys…, i) × (i + 1))`.

| Argument | Type | Default | |
|---|---|---|---|
| `xs` | list | required | The items |
| `keys…` | key | at least one | What the shuffle is for |

#### `noise(a, b)`

Another fixed hash, with no seed and no keys: the same every time it is asked, in either version of TML. It is what lane jitter uses (§11). **Returns** a number in [−1, 1), computed as:

```
t ← (imul(a + 1, 0x9E3779B1) xor imul(b + 7, 0x85EBCA6B)) >>> 0
t ← imul(t xor (t >>> 15), t or 1)
t ← t xor (t + imul(t xor (t >>> 7), t or 61))
return (((t xor (t >>> 14)) >>> 0) ÷ 2^32) × 2 − 1
```

| Argument | Type | Default | |
|---|---|---|---|
| `a` | whole number | required | The first number |
| `b` | whole number | `0` | The second number |

## 11. Building

A build turns the song's music into a project in these steps:

1. **Place.** Every cell the program places for certain, then each fitted part against them (§8.6). Each lane's cells are then read in row order — the order the following steps see them in.
2. **Compile.** Each lane's cells in each cue become one pattern of 64 rows (rows past the cue's length stay empty). Patterns with identical bytes are shared, and a lane with nothing in a cue leaves that cue empty. A lyric instrument's number is written only where a lane comes to it, not on the notes that sing its lyrics on (§7.3). Patterns are named `"<label> <section>"`, numbered when names repeat. Every cue shorter than 64 rows carries its length, and the last cue stops the song.
3. **Volumes.** Each volume a lane sets becomes `clamp(round(v × trim + round(noise(lane index, row in its pattern) × jitter)), 1, max)` — `max` being 255 (63 in a legacy-format song) — except that a volume of 0 stays 0. The jitter depends on the row's place in its pattern, not in the song, so a repeated phrase still shares one pattern.
4. **Pans.** Each lane with a `pan` gets `S $8xxx` on the song's first row, in the first effect column or, where that is taken, the second, and in a pattern of its own when its first pattern is used anywhere else.
5. **Bank.** The soundfont presets are built into a bank by Microtone's soundfont converter, at the song's tempo (a soundfont's release times become fadeouts per tick); from a sound archive — the bundled GeneralUser GS is one — they are the archive's programs, which that converter already built, with their fadeouts fitted to the tempo, and the bank is the same. Instruments from packs are imported as the Instruments view imports a bank — only those the program names, with whatever their layers need — waveforms become new samples, OPL and PSG instruments new records of their own, formant instruments records of their own over a new cycle of their waveform (identical cycles shared) or naming their chip — a lyric instrument's lyrics written beside it as the Lyrics tab writes them — and metainstruments new records over the instruments they are made of. This is where each instrument gets its slot (§7.3).
6. **Instruments.** `keep_layers`, `nna` and `fadeout` are applied.
7. **Cleanup.** Every zone of every instrument that no note in the song, nor any an articulation strikes for one, can reach is removed with its samples, as Housekeeping does — and, when `keep_layers` left some layers behind, every instrument nothing plays.
8. **Adjustments.** `min_fadeout`, then `layer_gain`, then the effect racks (§7.7), each a block of the project's that its instruments name.
9. **Re-tuning** (when the song asks for it). Soundfont samples are tuned for twelve-tone music, a few cents either way — nothing in a piano, a fifth of a step in 31-TET. For each combination of zones the song's notes trigger, or the articulations that play them, a held note is rendered at the pitch the song plays it, its pitch measured, and those zones' detune moved by the error, to the nearest 65536th of an octave; three passes, so the last measures the result. Layers a note sounds together move together, so a deliberately detuned pair keeps its spread.
10. **Source.** The program itself is saved in the project, in a `PMtf` section (TAUD_FILE_FORMAT.md §9.14), so that the Motif view can show it, and build it again.

The project is new and unsaved when the build finishes; save it like any other.

### In Microtone

The **Motif** tab (Shift+F7) holds a program and builds it. When the open project was built by Motif, the tab shows its program; otherwise it holds a draft of your own, kept in the browser. **Build** (Ctrl+Enter) runs the program away from the page, so a long one never freezes the app, and **Cancel** stops it. An error stops the build and is shown with its line and column — click the position to go there — and, inside a function, the calls that led to it. Opening a `.tml` file anywhere a project can be opened puts it in the tab and builds it. The editor colours the program as it is typed — keywords, declarations, numbers, strings, pitches, comments, calls, fields, and each name by what it refers to: a parameter, a lane, an instrument, a chain or an articulation, or a local variable (underlined) — in the Syntello scheme on the light themes and Dimtello (a grey page) on the dark ones, and lights the line the caret is on. A song that plays a soundfont other than the bundled one, or instruments from a pack, asks for that file the first time a build needs it.

The editor reads the program as it is typed, by the scope rules of §6: the caret in a name marks the other places it is used, and right-clicking a name offers **Rename**, which changes the name wherever it refers to the same definition — named arguments and `{ name }` shorthands included — and refuses a new name that would make any name in the program refer to something else. A side panel outlines the program (**Structure**) and shows what calls a function and what it calls (**Call hierarchy**). **Preview**, on a call, runs the program and plays only what that call makes — each time it is made, as the song plays it — through the open project's instruments and the program's own articulations, as they are written at that moment.

### On the command line

From `microtone-worker/` in Microtone's source:

```
node tools/motif.js song.tml [out.taud] [-v] [--check] [--no-source] [--signature TEXT]
```

`--check` runs the program and compiles the song without making the bank, and says what it would make; `--no-source` leaves the program out of the project. `--signature` sets the file's 14-character signature, which says what wrote the file and so is not the program's to choose (the app signs what it builds, and keeps the signature of a project it rebuilds); the demo songs' Makefile is what signs them "Microtone Demo". A song that needs more than a program — samples processed, an instrument pack made — is built by a Makefile too: the pack first, then the program that plays it. The bundled soundfont is a sound archive, read as the app reads it; an `.sf2` of the song's own is built by the same converter the app runs, with the local `python3`.

## 12. Limits and errors

| Limit | |
|---|---|
| Steps | 50 000 000 — each statement and each expression evaluated is a step |
| Calls | 200 deep |
| Nesting | 200 deep in the source |
| Lists and strings | 1 000 000 items or characters |
| Fitted music | 16 deep (music a `follow` makes may itself have fitted parts) |
| Source | 2 MiB |
| Lanes, instruments, effect racks, articulations | 64, 255, 255, 26 |

Every error names its line and column, and a mistake inside a function also lists the calls that led to it, innermost first. Errors are written to be acted on: a misspelt option suggests the one that was probably meant; a clash names the lane, the bar, the row and both values, at the line that brought the second; a bar line that falls mid-bar says how many rows in it falls; a statement the language does not have says what to write instead.

## 13. Version history

| Version | Date | |
|---|---|---|
| 2 | 2026-10-14 | Declarative: music is a value (phrases, §8.2) that can be combined and transformed — played backwards and stretched among the rest — names can be used anywhere in their block, nothing changes once made, fitted music (§8.6), keyed randomness (§10), comprehensions, `for … if` and `fn name() =>` |
| 1 | 2026-10-11 | The first version |

Additions that leave every program building as it did:

| Date | |
|---|---|
| 2026-10-22 | OPL and PSG chip instruments, `opl` and `psg` (§7.3) |
| 2026-10-28 | Formant instruments, `formant`, their syllables written in the IPA or X-SAMPA (§7.3); mixing chains, `chain` (§7.7) |
| 2026-10-29 | The transient shaper in a mixing chain, `transient_shaper_1`, and the expander / gate, `expander` (§7.7) |
| 2026-11-04 | `chord_line`, a melody or bass line made from a chord progression (§8.8; TML 2) |
| 2026-11-05 | Lyric instruments, `lyrics` (§7.3) |
| 2026-11-20 | Drawn syllables in `lyrics` (`*`, `(`, `)`) and the lyrics' `seed` (§7.3) |
| 2026-12-23 | General MIDI drums by name in any tuning, `'Kick1'` and `drum()`; a notation of a lane's or an instrument's own, `notation`, and pitches of it, the `notation` argument of `note`, `notes`, `degree`, `period` and `midi` (§7.2; TML 2) |
| 2026-12-28 | Articulations, `articulation` (§7.8), and `through`, which plays a phrase through one (§8.5; TML 2). A lane's `pan` no longer clashes with an effect on the song's first row, but takes the second effect column (not in a legacy-format song) |
| 2027-01-02 | `articulation` is the new name of `effector`, which is still read (§7.8). `type()` of one is `"articulation"` |
| 2027-01-02 | In a `chain` (§7.7): `oversampling` of the equalisers, the compressor's `mode`, the unison's two centre LFOs, and the reverb's `band_times`, `crossovers` and `low_damping`; a dynamic EQ's `sidechain_freq` and `sidechain_q` are the new names of `sensor_freq` and `sensor_q`, which are still read. In `master` (§7.6): `eq_oversampling` and `comp_mode` |

Changes to what a TML 2 program builds (a TML 1 program builds as it did):

| Date | |
|---|---|
| 2026-11-13 | `word()` returns a note's 65536-TET pitch as a whole number (`$50000` is C4), where it returned the note word with the four bits below it as a fraction (a legacy-format song still gets the note word); a pitch may reach `$FFFFF` |
| 2026-11-13 | An instrument's pitches — a detune, a ratio, a fixed pitch, a range's ends, an OPL partner's pitch, a formant reference, a waveform's tuning, a re-tuned zone — are kept to the nearest 65536th of an octave (TAUD_FILE_FORMAT.md §9.18) rather than the nearest 4096th, and an operator's `ratio` and `detune` together may reach past eight octaves. Re-tuning measures a note at the pitch the song plays it |
| 2027-01-01 | `vols` of a layer and an operator is taken as it stands, 0…255 (TAUD_FILE_FORMAT.md §9.18), where each end settled on a step of four volumes; the bundled soundfont's velocity zones are cut as finely |
