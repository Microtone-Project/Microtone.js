# Tracker Quirks

A collection of obscure facts: what ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker really do with the modules made in them, where that differs from their manuals, from each other, and from the players of today. Most of it came to light while Microtone's compilers were being mended, one wrong song at a time, and nearly all of it was then read in the original programs or asked of them while they ran.

The [Conversion Notes](TAUD_CONVERSION_NOTES.md) say what a compiler **writes** for a module. This document says what the module **meant**, and how that is known. It is for whoever writes a compiler or a player, and for whoever wonders why an old song goes to pieces somewhere.

A tracker's command is written here with that tracker's own letter and a two-digit argument, `E $6x`; Taud's have four digits, `S $Bx00`. FastTracker 2's volume column goes by the letters it shows: `S $x` the vibrato's speed (byte `$Ax`), `V $x` a vibrato, `P $x` a pan, `L $x` and `R $x` its slides, `M $x` a tone portamento. A tracker's part is a **channel**, Taud's a **lane**. Addresses such as cs:0A17 are those of the running program's code, not of the file.

## 1. How these things are known

| Tracker | The program asked | Asked how |
|---|---|---|
| ProTracker | 1.0C, 1.1A and 1.1B as released, and 2.3D, a repaired 2.3a that is no release of its authors | Unpacked and read; its music interrupt run in a 68000 emulator, some hundred modules a second; 2.3D whole on an emulated Amiga 1200 (FS-UAE), and recorded |
| Scream Tracker 3 | `ST3.EXE` 3.21 | Unpacked and read; run under DOSBox, its channels read out of memory at every tick |
| FastTracker 2 | `FT2.EXE` 2.09 | The same |
| Impulse Tracker | `IT.EXE` 2.14 patch 3, and the source its author has released, which is patch 4 and later | Read; run under DOSBox and recorded, or its channels read out of memory |

What stands here was found in one of these, or in what their makers wrote. **What only a later program says is left out.** MilkyTracker, Schism Tracker and OpenMPT are programs of their own; where they are named, it is for what they do themselves.

**No source is right by itself**, and that includes the originals' own papers: FastTracker 2's manual is wrong about its retrigger, Impulse Tracker's about its header, and [§11](#11-where-the-books-are-wrong) lists more. Two traps are worth knowing before anything else:

- **A playroutine is not the tracker.** ProTracker's authors published the routine that plays a module inside a game or a demo. It runs `E $Fx` on a row's first tick as well as on the later ones, a fifth more often at speed 6, and the tracker does not. What a musician heard was the tracker.
- **A module seldom says who wrote it.** The four formats were taken up by later trackers that kept the bytes and not the habits. A rule of ProTracker's is wrong for most eight-channel MODs, one of Scream Tracker 3's for most S3Ms saved since ([§9.1](#9-1-who-wrote-the-file)).

## 2. Which row comes next

Jumps, breaks, pattern loops and row delays are harmless one at a time. Two of them on one row, or one inside another, and each tracker goes its own way. This is where a compiler goes wrong most easily and most audibly: when Microtone's were first tried on random tangles of the four commands, between 15 and 25 modules in a hundred came out in the wrong order (and half of the six-channel MODs), though every module of OpenMPT's test suite and 306 real ones had played right.

### 2.1 The questions, and five answers

| | ProTracker 1.1A to 2.3D | Scream Tracker 3.21 | FastTracker 2.09 | Impulse Tracker 2.14 | Taud |
|---|---|---|---|---|---|
| A pattern loop belongs to | its channel | the whole song: there is one | its channel | its channel | its lane |
| A new pattern forgets | nothing | the loop's start, but not its count | nothing | nothing | start and count |
| When a loop is over, the next one starts | where that one did | on the row after it | where that one did | on the row after it | where that one did |
| A jump or break beside a loop that goes back | leaves the pattern, for row 0 | waits until the loop is over | leaves the pattern, for the row written last: the break's or the loop's | loses to a loop on its right; beside a loop on its left a break waits and a jump is made | a break waits; a jump is made, to the row the loop began at |
| A jump or break beside a row delay | is made at once. The row it leads to is spent on the repeats that are left, and never heard | is made again with every repeat: each leaves one pattern more | is made at once, as in ProTracker | waits for the repeats | waits for the repeats |
| A loop beside a row delay counts | at every repeat | at every repeat | once | at every repeat | once |
| Of several jumps and breaks on a row | the last jump names the order and puts the row back to 0, so a break counts only on its right | the last jump and the last break | as ProTracker | the last jump and the last break | the first jump and the first break |
| Of several row delays | the last, one of 0 included | the first that is not 0 | the last, one of 0 included | the first, one of 0 included | the first, one of 0 included |
| A break to a row past 63 | goes to row 0 | is no break at all | goes to row 0 | goes to row 0, as does any past the pattern's end | goes to row 0 |
| A break in the last order | goes on in the first order, at its row | the same | goes on at the restart position, at its row | goes on in the first order, at its row | the song is over |
| A jump past the end of the list | goes to the first order | the same; `B $FF` stops the song | goes to the restart position | goes to the first order | goes to the first cue |
| A speed of 0 | `F $00` stops the song | `A $00` does nothing | `F $00` holds its row for ever | `A $00` does nothing | `A $0000` does nothing |
| An order that names a pattern the file has not got | – | plays 64 blank rows | the same | the same | – |
| A channel that is switched off | – | runs none of its commands | – | is silent, and all its commands are obeyed | – |

"First" and "last" go by the channels from left to right, but in Scream Tracker 3 by its own order: `L1`…`L8`, then `R1`…`R8`, as the header assigns them and wherever the columns stand.

### 2.2 The same rows in five players

Two patterns of ten rows, 0 to 9, played one after the other. *Loop 1 at 7* is a loop command on row 7 that goes back once; → is the way into the second pattern. Each line was played by the four programs themselves.

| In the first pattern | ProTracker | Scream Tracker 3 | FastTracker 2 | Impulse Tracker | Taud |
|---|---|---|---|---|---|
| Start at 4, loop 1 at 7, and nothing else | 0–7, 4–9 → 0–9 | 0–7, 4–9 → 0–9 | 0–7, 4–9 → **4–9** | 0–7, 4–9 → 0–9 | 0–7, 4–9 → 0–9 |
| Start at 2, loop 1 at 4, loop 1 at 7 | 0–4, **2–7 for ever** | 0–4, 2–7, 5–9 → 0–9 | 0–4, **2–7 for ever** | 0–4, 2–7, 5–9 → 0–9 | 0–4, **2–7 for ever** |
| Start at 2, loop 1 at 4; in the second pattern a loop 1 at 6 without a start | 0–4, 2–9 → 0–6, **2–9** | 0–4, 2–9 → 0–6, 0–9 | 0–4, 2–9 → 0–6, **2–9** | 0–4, 2–9 → 0–6, **5–9** | 0–4, 2–9 → 0–6, 0–9 |
| Start at 2, loop 1 at 5, a break to row 6 on its right | 0–5 → 0–9 | 0–5, 2–5 → 6–9 | 0–5 → 6–9 | 0–5, 2–5 → 6–9 | 0–5, 2–5 → 6–9 |
| The same, the break on its left | 0–5 → 0–9 | 0–5, 2–5 → 6–9 | 0–5 → **2–9** | 0–5, 2–5 → 6–9 | 0–5, 2–5 → 6–9 |
| Start at 2, loop 1 at 5, a jump to the second pattern on its right | 0–5 → 0–9 | 0–5, 2–5 → 0–9 | 0–5 → 0–9 | 0–5 → 0–9 | 0–5 → **2–9** |
| The same, the jump on its left | 0–5 → 0–9 | 0–5, 2–5 → 0–9 | 0–5 → **2–9** | 0–5, 2–5 → 0–9 | 0–5 → **2–9** |
| Loop 1 back to row 2 and, in the next channel, loop 2 back to row 3, both at 5 | 0–5, 3–5, 3–5, 2–5, 3–5, 3–9 → 0–9 | 0–5, **3–5 for ever** | as ProTracker | 0–5, 3–5, 3–9 → 0–9 | as ProTracker |
| A break to row 4 at row 3, beside a delay of two repeats | 0–3 → **5–9** | 0–3, two patterns skipped, then 4–9 | 0–3 → **5–9** | 0–3 → 4–9 | 0–3 → 4–9 |
| Start at 2, loop 1 at 5, beside a delay of one repeat | 0–5, **3–5 for ever** | 0–5, **2–5 for ever** | 0–5, 3–9 → **2–9** | 0–5, **2–5 for ever** | 0–5, 2–9 → 0–9 |

And these are only the first rounds. Where ProTracker or FastTracker 2 leaves a loop by the jump beside it, the loop's count stays behind, so the song's second round goes another way: ProTracker plays the fourth line as 0–5 → 6–9 the next time, and as written here again the time after that.

### 2.3 ProTracker

Versions 1.1A, 1.1B and 2.3D play alike: 1900 random modules, every row the same.

- **Nothing clears a loop.** `E $60` and the count behind an `E $6x` belong to the channel, and neither a new pattern nor a new round of the song touches them. A loop that a break has cut short goes on counting where the song next meets a loop command on that channel.
- **A jump or break beside `E $Ex` is made on the row's first pass.** What is left of the delay is then spent on the row it leads to, whose cells are not read; the commands that run meanwhile are still the old row's, its `E $6x` among them. So `D $04` beside `E $E1` goes on at row 5.
- **A loop beside a delay counts once a repeat**, and goes to its row at once, as the break does.
- **`F $00` stops the song** on its row. The notes of that row are struck, and ring on.
- **`B $xx` counts in seven bits**: `B $80` is `B $00`.
- **ProTracker 1.0C is alone in two things.** Its `E $60` saves the row the *editor's cursor* stands on, which does not move while a song plays, so every loop goes back to that row, whatever the module says. And its `F $00` does nothing. The playroutine published for it shares the second slip and not the first.
- **A MOD of more than four channels is FastTracker 2's**, or was made to be played by it, and every rule of [§2.5](#2-5-fasttracker-2) holds for it, the restart position in the header included. (Asked of `FT2.EXE` with six-channel files.)

### 2.4 Scream Tracker 3

Read at cs:3DC9 (`B`), cs:3DEA (`C`), cs:43EA (`S $Bx`) and cs:4457 (the ticker), and run.

- **There is one pattern loop, the song's.** Loops in two channels are one loop with two ends, and two on one row take turns at one count, which may never let either finish.
- **Its start is forgotten at a new pattern and its count is not.** A loop that is carried into the next pattern counts on there, and since it has no row to go back to, it goes nowhere.
- **No jump or break leaves a pattern while the count is running.** They wait. A count that never reaches 0 therefore locks the song in: `S $B2` beside `S $E1` counts to its end within one visit and starts again behind itself, on the row below, and from then on every break is passed over, in the next pattern as well.
- **Every repeat of a delayed row is the row again**: the program takes a step back and runs its commands once more (cs:448B). So a break beside an `S $Ex` leaves again, from the pattern it has just come to, one pattern further for every repeat.
- **A break past row 63 is no break** (cs:3DFC), and nor is one with a digit past 9: `C $xx` is decimal, two digits to the byte.
- **`B $FF` stops the song**, where the pattern is left.
- **`S $00` recalls the channel's last parameter of any effect at all**, so it can be a loop or a delay that nobody wrote.

### 2.5 FastTracker 2

Read at cs:08AB, cs:08D8, cs:0A17, cs:0A9B and cs:1342, and run.

**The E60 bug.** One variable holds both the row a loop goes back to and the row a break names, and only a new pattern empties it. A loop uses it and leaves it standing. So **the pattern played after a loop starts at the row the loop did**, and so does the song's next round when the loop was in the last pattern.

- It takes an `E $6x` that has *gone back*. `E $60` alone writes the channel's own start and does nothing to the next pattern, whatever the bug is called and whatever MilkyTracker's manual says of it; MilkyTracker's code has it right.
- A break or a jump between the loop and the end of the pattern puts it right, since each writes the variable anew. `D $00` on the pattern's last row was the musicians' cure.
- Songs lean on it, knowingly or not. It is no fault to be mended in a player.

The rest:

- A loop's start and count are the channel's, and outlive the pattern.
- **Beside an `E $Ex`** a jump, a break and a loop are made on the first pass. The row they lead to is held for the repeats that are left and its cells are not read; the song goes on with the row after it.
- **A row past the pattern's end is played, once**, and is empty, if a break has led there. FastTracker 2 does not check; it reads what lies in memory behind the pattern.
- The last order's break, and a jump past the end of the list, go on at the song's **restart position** (cs:13C0).
- `F $00` puts the speed to 0 and the row never ends, unless a speed further right on the row replaces it.
- **An `S $0` in the volume column runs the effect beside it twice**, the second time on what is left of it, and `D $xy` becomes a break to row `y` alone; [§6.6](#6-6-fasttracker-2-s-s-0-runs-the-effect-twice) has the whole table.

### 2.6 Impulse Tracker

From its source (`IT_MUSIC.ASM` `UpdateData`, `UpdateGOTONote`; `IT_M_EFF.INC` `InitCommandB`, `InitCommandC`, `InitCommandSBx`, `InitCommandSEx`), and run in 2.14 patch 3, whose rows are the source's.

- **The commands of a row act from left to right, each on where the song goes next.** A loop overrules the jump or break on its left. A break on its right is not read while the loop goes back, and a jump on its right is taken at once.
- **A loop that is over starts the next on the row after it.** On the last row of a pattern that is a row the pattern has not got, and a loop that goes back to it leaves the pattern.
- The start and the count are the channel's, and outlive the pattern.
- A `+++` in the order list is passed over, by a jump that leads to it as well.
- `S $00` recalls the channel's last `S`, a loop or a delay among them.
- **A cell whose instrument has no sample for its note is skipped whole**, and a jump, loop or delay in it with it ([§7.6](#7-6-keyboard-maps)).
- **A muted channel's commands are obeyed.** Only its notes are not heard. `A`, `B`, `C`, `T`, `V`, `W`, `S $Bx` and `S $Ex` were tried.

### 2.7 Songs that never end

**A song has come round only where everything is as it was.** Not the order and the row alone: every channel's loop start and count, a break or jump that still waits, a delay's remainder, and the parameter an `S $00` would recall. A row met with a loop running, and met again with none, is two places. A player that remembers only which rows it has been on ends some songs in the middle and cannot find the end of others.

**Some tangles really never end.** Two loops that share a start start each other again for ever in ProTracker and FastTracker 2 ([§2.2](#2-2-the-same-rows-in-five-players), second line). So do two `E $61` on one row, one of them still counting from before a break. That is a song that repeats there, and a compiler has to write it as one: a list of rows that never comes back to a row with no loop running is no sign that the walk has gone wrong.

**A loop and a delay on one row** seldom do what was meant. In ProTracker, Scream Tracker 3 and Impulse Tracker the loop counts at every repeat, so a loop of 1 beside one repeat is always started again by the repeat after the one that ended it. FastTracker 2 counts once, but goes back before the repeats are over and spends them on the row it goes back to, which is not heard. Taud counts once as well ([Note Effects](TAUD_NOTE_EFFECTS.md#s-bx00-pattern-loop)), and goes back when the repeats are over.

### 2.8 The tests everyone fails

OpenMPT's `weirdloop` is one song in three formats, and says numbers aloud as its rows are played:

| | The original says |
|---|---|
| `weirdloop.s3m` in Scream Tracker 3.21 | 1, then 4 2 1 2 for ever |
| `weirdloop.it` in Impulse Tracker 2.14 | 1 4 2 1 4 2, then 3 4 2 for ever |
| `PatLoop-Weird.xm` in FastTracker 2.09 | 1 4 2 1 4 2, then 3 4 2 for ever |

In all three a break in the last order goes on in the first one, at the row it names, so the first round differs from the others. `PatLoop-Overflow.xm` says "success" in FastTracker 2; libopenmpt says "fail" there, as OpenMPT's own wiki admits.

### 2.9 Writing the commands back

An exporter meets the same questions the other way round. Three things that are easily missed:

- **The starting speed and tempo of a MOD stand in the first row of its first order**, there being no other place for them. A song that goes round takes them again, where the tracker's own song would go on at the speed it had come to.
- **ProTracker's skipped row** falls on whatever row a pattern ends on. A row with a delay must not be the last of a shortened pattern, where the break that ends it stands.
- **An `S $E0` claims its row** in Impulse Tracker as it does in Taud: the first delay counts, and one of none is a delay. Left out as if it did nothing, it lets a later channel's delay through.

## 3. Rows and ticks

### 3.1 The first tick

All four trackers keep two routines: one for a row's first tick, one for its other ticks. Which effects are in which is where they differ. *First* is the first tick alone, *later* every tick but the first, *all* every tick. A row of `n` ticks therefore holds `n − 1` steps of a *later* effect, and none at a speed of 1.

| | ProTracker | Scream Tracker 3 | FastTracker 2 | Impulse Tracker |
|---|---|---|---|---|
| Volume slide | later | later; all, with fast slides ([§9.1](#9-1-who-wrote-the-file)) | later | later |
| Volume slide by 15 | later | **all** | later | **all** |
| Pitch slide, tone portamento | later | later | later | later |
| Fine slides | first | first | first | first |
| Vibrato, tremolo | later | later | later | **all**; later under Old Effects |
| Panbrello | – | – | – | all, Old Effects or not |
| Arpeggio | later (the first is the note) | later | later | later |
| Tremor | – | all | **later** | all |
| Retrigger | all; the first only without a note | all, counting on from row to row | `R $xy` all, the first only where the volume column leaves 0 behind; `E $9x` later | all; beside a note the first only loads the count |
| Set global volume | – | **later**, so never at a speed of 1 | first | first |
| Global volume slide | – | – | later | later |
| Vibrato or portamento with a volume slide | as its halves | **no fine slide**: with an `F` in it `K` and `L` do nothing at all, the vibrato or glide included | as its halves | as its halves |
| Set tempo | first, but heard a tick later ([§3.4](#3-4-speed-and-tempo)) | first | first | first; `T $0x` and `T $1x` slide, later |

Taud keeps Impulse Tracker's column.

### 3.2 What an oscillator does while it rests

"The vibrato rests on the first tick" is three different things to hear:

| | The vibrato, on the next row's first tick | The tremolo |
|---|---|---|
| ProTracker 1.0C to 2.3A (playroutines) | goes back to the note | holds its last level |
| ProTracker 2.3D | goes back to the note | goes back to the note's volume |
| Scream Tracker 3, FastTracker 2 | holds | holds |
| Impulse Tracker, Old Effects | holds | holds |
| Impulse Tracker | runs on | runs on |

**Read, then step; or step, then read.** ProTracker, Scream Tracker 3 and FastTracker 2 read the oscillator and then move it, so the first step of a fresh vibrato is no bend at all. Impulse Tracker moves it first. OpenMPT and Schism Tracker read Impulse Tracker's tremolo first and are a tick behind it.

**In FastTracker 2 a vibrato can be left hanging.** A row without one puts the pitch back only when the row before had a `4 $xy` or `6 $xy`: it asks for the last row's effect and not for its volume column (cs:0633). After a volume-column vibrato alone, the pitch stays where the last tick left it. A tremolo or a tremor leaves its level behind in the same way, until something sets the volume.

**In Scream Tracker 3 it always is, until a row puts it back.** Only a row without a command, or with a `D`, does so (cs:3CEF, 3D0B). On a row with any other command the note stays where the vibrato's last tick had it, and an `E` or an `F` slides on from there: 352 random channels in 3.21, period for period. A tremolo leaves its volume behind as in FastTracker 2, and a `D` goes on from that.

### 3.3 A row that is played twice

What the first tick of a *repeat* does, under a row delay:

| | Which routine runs | A slide at speed 6, one repeat | Fine slides |
|---|---|---|---|
| ProTracker | the one for later ticks | **5 + 6** steps | on every repeat |
| Scream Tracker 3 | the first tick's | 5 + 5 | on every repeat |
| FastTracker 2 | the one for later ticks | **5 + 6** | **once** |
| Impulse Tracker | the first tick's, for the effect column only | 5 + 5 | on every repeat in the effect column, **once** in the volume column |

- **Impulse Tracker strikes a delayed note again on every repeat.**
- **FastTracker 2 cuts again** with `E $C0`, on the first tick of every repeat.
- **ModPlug Tracker added a delay by ticks** to two formats, `S $6x` in S3M and `X $6x` in XM. Neither original knows it.

### 3.4 Speed and tempo

- **ProTracker's tempo is a tick late.** It goes into the latch of a timer that is already running (the CIA chip's), which reads it when the tick it is counting is over. The row's first tick still has the old tempo, and a song's very first tick has 125 BPM, whatever its first row says.
- **ProTracker 1.1B and 2.3D read `F $20` and up as a speed** while their timing is set to the screen's refresh (VBlank) instead of the timer. Nothing in a module says which its author had set.
- **Scream Tracker 3's tempo depends on the sound card** (cs:3D5D, cs:29C9):

| Card | How long a tick lasts | At tempo 33 |
|---|---|---|
| Sound Blaster | `mixing rate × 125 ÷ (tempo × 50)` samples, rounded down | 13.2 ticks a second: 33 |
| Gravis Ultrasound | the PC's timer at `tempo × 2 ÷ 5` **whole** hertz, and never under 19 | 19 ticks a second: **47.5** |

So nothing is slower than 47.5 BPM on a Gravis, and 128 plays as 127.5. OpenMPT's `weirdloop.s3m` asks for 33 and has a recording of Scream Tracker 3 in its second channel, which keeps in step only on a Gravis: that is where it was made.

- **A `T` below `$20` does nothing in Scream Tracker 3**, and slides the tempo in the trackers that took up its format, as in Impulse Tracker.

### 3.5 Late notes and cuts

| | A delay of 0 | A delay past the row's end | A cut at 0 |
|---|---|---|---|
| ProTracker | is none | the note is not struck, but the next row starts from its pitch | silent from the first sample, and the volume stays 0 |
| Scream Tracker 3 | **the note is lost** | the note is lost | nothing |
| FastTracker 2 | is none | the note is not struck | as ProTracker |
| Impulse Tracker | is a delay of 1 | the note is lost | is a cut at 1 |

- **ProTracker loads the volume and the sample at once**, on the first tick, and delays the strike alone.
- **FastTracker 2 strikes without a note.** `E $90`, and an `E $Dx` on a row with no note, call the routine that strikes with note 0, which means the last note: a strike nobody wrote.
- **A key-off beside FastTracker 2's `E $Dx` lets nothing go.** The instrument starts over straight after it. A pan in that cell's volume column is stored and not heard.
- **FastTracker 2's volume column does not wait** for `E $Dx`: its slide runs from the row's second tick, on the note before, and a fine slide there is not run at all. Impulse Tracker's `S $Dx` holds the whole cell back.
- **Scream Tracker 3's `S $Cx` stops the voice and leaves the channel's volume alone**, so the next note without an instrument number sounds at the volume there was. FastTracker 2's `E $Cx` does the opposite: the voice runs on at volume 0, and anything that sets a volume brings it back. Impulse Tracker's `S $Cx` ends the note.
- **In Impulse Tracker an `S $Cx` cuts nothing** beside a note and a tone portamento in the volume column.

## 4. What a `$00` recalls

| Tracker | |
|---|---|
| ProTracker | The slides (`1`, `2`, `A`, `E`) remember nothing. `3`, `4`, `7` and `9` do, `4` and `7` each digit by itself |
| Scream Tracker 3 | **One parameter a channel, for everything.** Every parameter that is not 0 goes into it, a jump's, a speed's, even that of a cell with no command letter; and a `$00` on `D`, `E`, `F`, `I`, `J`, `K`, `L`, `Q`, `R` or `S` reads it back, whatever it was put there for: `D $01` then `Q $00` is `Q $01`. `H` and `U` have a memory together, `G` one of its own, and `O` remembers its offset |
| FastTracker 2 | One each for `1`, `2`, `E $1x`, `E $2x`, `E $Ax`, `E $Bx`, `X $1x`, `X $2x`, `H`, `P` and `T`; one between `A`, `5` and `6`; one between `3` and the volume column's `M`; two for `R`, a digit each; one speed and one depth for every vibrato. `9 $xx` is remembered **only when a note is struck beside it** |
| Impulse Tracker | One between `D`, `K` and `L`; one between `E`, `F` and `G`, the volume column's `e`, `f` and `g` included; one between `H`, `U`, `K` and the volume column's `h`; `S`, `Q` and the rest have their own. `V` and `X` have none: `X $00` is hard left |

- **Impulse Tracker's *Compatible Gxx* gives `G` a memory of its own** when the header's bit 5 is **set** (`InitCommandG`). `ITTECH.TXT`, the format's own description, says the reverse. OpenMPT and Schism Tracker follow the program.
- **Impulse Tracker remembers a vibrato's *swing***, not its digit: a `U $00` after an `H` bends as far as the `H` did, four times what its own digit would.
- **Old Effects changes `H`, `I`, `O`, `R` and `U` alone.** `E $00`, `F $00` and `J $00` recall under it as without it.
- **Scream Tracker 3 keeps a vibrato's speed and not its depth.** `H $40` is a vibrato of no depth (cs:4057, and heard). OpenMPT and Schism Tracker recall the depth too, and an S3M they saved means that.
- **Slides in both columns of an Impulse Tracker cell go by one value, twice.** The effect's parameter is written last, so `e $9` beside `E $02` is `E $02` twice.

## 5. Pitch

### 5.1 The unit of a slide

- **ProTracker** counts Amiga periods, 113 to 856 for its three octaves.
- **Scream Tracker 3** counts quarters of those: `E` and `F` move four a tick for each of their argument, `E $Fx` four on the first tick, `E $Ex` one. **It has no linear slides.** The bit in the header that looks like a flag for them is the one for fast volume slides ([§9.1](#9-1-who-wrote-the-file)).
- **FastTracker 2**, with linear periods, counts 1/64 of a semitone. **With Amiga periods it moves the period the *sample* plays at**, relative note and finetune included, and not that of the written note: `1 $20` on a sample at relative note 17 climbs 0, 378, 864, 1542, 2672 and 7063 cents in one row of six ticks, seven octaves at a go.
- **Impulse Tracker's Amiga slides** move the frequency the sample plays at: `f × K ÷ (K ∓ x × f)`, `K` = 1712 × 8363 (`PitchSlideUpAmiga`). They go five times as far on a sample recorded at 44100 Hz as on one at 8363. The vibrato an instrument's sample brings along is linear all the same.
- **Impulse Tracker keeps a pitch in whole hertz.** Up to 2.14 patch 3 a linear slide multiplies it by a number from a table and drops the fraction, on every tick (`PitchSlideUpLinear`, `PitchSlideDownLinear`). So slides down go further and slides up less far, the more so the lower the note. Recorded: 200 ticks of `E $01` from C-5, on a sample at 8363 Hz, go 1279 cents down instead of 1250; 80 down and 80 up again from C-2 end 159 cents flat. The released source, which marks its files 2.17, rounds, and so does OpenMPT.
- **That table has misprints**, and they are heard: `E $E7` slides as far as `E $E3`, and `F $23` is 76 cents short in four ticks.
- `E $E0` and `E $F0` slide nothing in Impulse Tracker.

### 5.2 Where a slide ends

- **ProTracker stops at periods 113 and 856**, at full speed and then dead. It checks after it has subtracted: `AND $0FFF`, then a comparison with 113. A step larger than the period wraps below zero and passes the check, so a `1 $82` at period 113 leaves 65519 in the channel, and the slides go on from there. At finetune +7, where B-3 is 108, a `1 $6D` is enough.
- **The Amiga goes no higher than period 113.5**, whatever ProTracker writes. Commodore's *Hardware Reference Manual* gives an audio channel "one DMA slot per horizontal scan line", which is two bytes of its sample, and a line is 227 of the clocks a period counts. The top of the period table lies past that: B-3 is 113, and 108 at finetune +7, so B-3 of a sample tuned up is as much as 86 cents flat.
- **What is heard in Scream Tracker 3 stops at 64** (of its own quarter periods), and at the far end at 32767. With header flag `$10` the limits are the Amiga's, 453 and 3424. The period behind it slides on, and **at 0 the note is over**: the channel is silent until the next one.
- **FastTracker 2's period is a 16-bit number that wraps round.** A long slide falls out of hearing and comes back from the top. A `2 $xx` past 32767 is not held at the limit of 31999, the comparison being a signed one.
- **FastTracker 2 plays no note off its scale.** One whose pitch, with the sample's relative note, leaves C-0 to B-9 strikes nothing, and what sounds goes on. One that comes to the step just below C-0 is struck at the pitch of the note before it.

### 5.3 Tone portamento

- **Which way a glide goes is settled when its note is named**, in ProTracker (`n_toneportdirec`) and in FastTracker 2. If other slides have since taken the channel past the note, the next `3 $xx` is there in one step, whatever its speed.
- **Before any speed has been given the speed is 0**, and a `3 $00` moves nothing but for that one step.
- **ProTracker forgets a target it has reached; FastTracker 2 does not.** It keeps the target and a direction, "down" for good once it is there. So a later `3 $00` goes back to the note after other slides, and from below it does it in one step.
- **Scream Tracker 3's `G` never forgets**: its target is the last note named in the channel, with a `G` beside it or without.
- **An `L` in Impulse Tracker with nothing in the glide's memory** still glides, *downwards and at a speed of 0*, since the direction is set only where there is a speed. A target above the note is found to be passed already and is jumped to, on the row's second tick. One below is never reached.
- **With a glide in both columns** FastTracker 2 takes the volume column's speed, forgets the other and slides twice a tick: `M $2` beside `3 $FF` is `M $4` by itself.
- **A portamento strikes nothing in FastTracker 2**, not even on a channel that has never played. In Impulse Tracker one onto a note that was cut, or whose sample has run out, strikes it.
- **An instrument number beside it** is a chapter by itself: [§7.2](#7-2-an-instrument-number-without-a-note).
- **On an AdLib channel** Scream Tracker 3 (after 3.01) makes a glide heard a row late.
- **After `^^^` Scream Tracker 3 glides without a note to arrive at.** The cut leaves 65535 as the target, the longest period there is. Once an instrument number alone has brought the sample back, a `G` goes down towards it and does not stop (cs:3FD9; recorded on both cards: eight rows of `G $08` go down ten semitones).
- **Scream Tracker 3's `L` with an `F` in it** does nothing (cs:3F98), but still keeps the note beside it from being struck: the note is only the target of the next `G`.
- **On a Scream Tracker 3 AdLib channel a `G` beside a note does not glide.** The new note becomes the channel's pitch and its target at once (cs:4CE4), and the chip is not told. It is heard with the next row that has no command, or a `D`. With the key up, on a first note say, the key goes down there as well, and an `F` or an `S $2x` that comes sooner loses the note. An `L` strikes the note.

### 5.4 Arpeggio

- **FastTracker 2 counts a row's ticks down**, and its arpeggio with them. At speed 6 it plays the note, `y`, `x`, the note, `y`, `x`; at speed 4 the note, the note, `y`, `x`.
- **Its table has sixteen entries.** Above speed 16 it reads the vibrato table that lies behind it in memory (ds:3CC2), where any value over 1 means `y`: at speed 31 the note, `y` fourteen times, the note twice, then `y`, `x` and the note.
- **It counts from the nearest note**, not from where a slide has left the channel, and no higher than the 96th note. On a sample with a high relative note an arpeggio can so come out *below* the note it stands on.
- **ProTracker's is a walk through its period table** (`mt_Arpeggio`). It adds no semitones: it looks in the finetune's row for the first period no longer than the channel's, and plays the one `x` or `y` places on. So a channel that a slide has left between two notes gets an arpeggio of table notes over the pitch it stands at, and even a digit of 0 moves it, up to the nearest note.
- **Past the top of the table it comes round to low notes.** A row of the tracker's table is 37 words, 36 notes and a 0. One place past B-3 is that 0. Paula's counter runs down to one before it is loaded again, so from 0 it goes through all 65536 steps, 18.5 ms over every byte of the sample, and the sound all but stops; and as it is loaded only when a byte ends, most of the next tick is lost as well (*Hardware Reference Manual*, "The Audio State Machine"). From two places on it is the next finetune's row, from its C-1: `0 $2F` on B-3 goes B-3, C-1, C#2. Finetune +7 runs on into −8, and −1 into the editor's own data: 774, 1800, 2314, 3087 and up to 24625. Run in 1.0C, 1.1A, 1.1B and 2.3D (`protracker_1/probes/arpeggio.py`); 1.0C alone has 233 for 224 in finetune +2's row. The published playroutines have rows of 36 words and no 0, and are at each of the low notes one place sooner.
- **ProTracker 1.0C and 1.1A stay on the arpeggio's last note** through the first tick of the next row, and through all of a row without a command. From 1.1B on every row begins at the note.
- **Scream Tracker 3's starts from the last note named**, not from where slides have taken the channel, **and stays where its last tick had it.** Only a row with no effect, or with `D`, puts the pitch back; any other command goes on from the arpeggio's last note. The limits of [§5.2](#5-2-where-a-slide-ends) stop its notes like any other: with header flag `$10` an arpeggio on B-5 goes nowhere (run: the `E $01` after it sets out from 453, and without the flag from 226).

### 5.5 Vibrato

**Which way it goes.** Three of the four add their oscillator to the *period*, and a longer period is a lower pitch.

| | ProTracker, FastTracker 2 | Scream Tracker 3 | Impulse Tracker | Impulse Tracker, Old Effects |
|---|---|---|---|---|
| 0 | sine, down first | sine, down first | sine, **up** first | sine, down first |
| 1 | ramp down, from the middle | ramp down, from the top; its first step stands in the middle | ramp down, from the top | ramp up, from the bottom |
| 2 | square, below and above the note | square, below the note and on it | square, above the note and on it | square, below the note and on it |
| 3 | as 2; there is no random | the sine, read at a place that jumps by 0…30 steps a tick | a random value every tick | the same |

FastTracker 2's *instrument* vibrato has four shapes of its own: sine up first, square up first, ramp down and ramp up, both ramps from the middle. That Old Effects turns the vibrato over is nowhere in `ITTECH.TXT`; it does not touch the one a sample brings along.

**How far.** `255 × y ÷ 128` periods to each side in ProTracker; `255 × y ÷ 32` of its quarter periods in Scream Tracker 3 (`U` a quarter of that, and twice it with header flag `$01`); `255 × y ÷ 32` of its own periods in FastTracker 2; `y ÷ 16` of a semitone in Impulse Tracker, `U` a quarter. Old Effects doubles `H` and `U` and **not** the volume column's `h` (`InitVolumeEffectH`; read, not run); OpenMPT and Schism Tracker double all three.

**What starts it over:**

| | The vibrato | The tremolo |
|---|---|---|
| ProTracker | a note, unless the shape's bit 2 is set | the same |
| Scream Tracker 3 | every note, whatever the shape says; and a row with any effect but `D`, `H`, `U`, `K` or `R`, unless bit 2 is set | the same: `H`, `U` and `R` step **one** counter |
| FastTracker 2 | an instrument number, with a note or without, unless bit 2 is set | the same |
| Impulse Tracker | a note with `H` or `U` beside it, and no other | **nothing** |

Impulse Tracker's rule is not OpenMPT's or Schism Tracker's, which start over at every note. Asked with four rows of `H $1F`, a bare note, and `H $1F` again two rows on: in the original the vibrato comes in 56 cents above the note and falling, where the first had stopped.

**In both columns at once** the oscillator is stepped twice a tick, in FastTracker 2 and in Impulse Tracker. In FastTracker 2 only the second bend is heard, so it is a vibrato at twice the speed. In Impulse Tracker both are, by the volume column's depth both times, so it is a deeper one as well.

**FastTracker 2's volume column divides the work**: `V $x` sets the depth and vibrates, `S $x` sets the speed and vibrates nothing.

### 5.6 Finetune

- **ProTracker's `E $5x` replaces the sample's finetune**, and is not added to it. Its digit is signed: 8 to 15 are −8 to −1. It lasts until the next sample number.
- **FastTracker 2 uses a finetune in sixteenths of a semitone, rounded down**: `finetune >> 3`. The −28 that every sample recorded at 44100 Hz gets is played as −32, three cents flat.
- **FastTracker 2's `E $5x`** counts only beside a note that is struck, and lasts for the glides after it until the next one.
- **Scream Tracker 3.21 hears an `S $2x` from the next note without an instrument number on**, whatever version the file is marked with. It works the period of the sounding note out with the old rate (cs:43AA), so that note stays where it is. That period becomes the note's own, so if a vibrato or an arpeggio has moved it at that moment, it stays there until the next note, blank rows and all. AdLib channels do the same.

## 6. Volume

### 6.1 The digits of a retrigger

`Q $xy` (Scream Tracker 3, Impulse Tracker) and `R $xy` (FastTracker 2, MilkyTracker) strike the note again every `y` ticks and change its volume by `x` each time. They agree on what most values of `x` do, and not on what an empty digit means:

| Tracker | `x` = 0 | `x` = 8 | `y` = 0 | What it remembers |
|---|---|---|---|---|
| ProTracker `E $9x` | there is no volume part: `x` is the interval | – | `E $90` does nothing | nothing |
| Scream Tracker 3 `Q $xy` | no change | no change | strikes nothing, but the count runs on | the whole parameter, for `Q $00` alone, in the one memory all of the channel's effects share |
| **FastTracker 2 `R $xy`** | **the last `x`** | no change | the last `y` | **each digit by itself** |
| Impulse Tracker `Q $xy` | no change | no change | strikes on **every tick**, and so does a `Q $00` with nothing to recall | the whole parameter, for `Q $00` alone, in a memory of `Q`'s own |
| MilkyTracker `R $xy` | the last `x` | no change | the last `y` | each digit by itself, after FastTracker 2 |
| **Taud `Q $xy00`** | no change | no change | the command does nothing, and is not remembered | the whole argument, for `Q $0000` alone, in a memory of `Q`'s own |

In FastTracker 2 `R $12` and then `R $02` goes on taking the volume down by 1 a strike, and only `R $8y` leaves it alone. Its own manual says otherwise (0 "None", 8 "Unused") and is wrong; MilkyTracker's says it as it is. Neither a note nor an instrument number clears the digits. On a channel that has had no `R $xy` yet, `x` = 0 changes nothing. A song can lean on it heavily: in one that was checked, 88 of the 112 `R $xy` are `R $0y`.

What `x` does to the volume, at each strike:

| `x` | Scream Tracker 3 | FastTracker 2 | Impulse Tracker, Taud |
|---|---|---|---|
| 1 2 3 4 5 | −1 −2 −4 −8 −16 | the same | the same |
| 6 | × 10 ÷ 16 | × 11 ÷ 16, as a half, an eighth and a sixteenth, each rounded down | × 2 ÷ 3 |
| 7 | × 1 ÷ 2 | the same | the same |
| 9 A B C D | +1 +2 +4 +8 +16 | the same | the same |
| E F | × 3 ÷ 2, × 2 | the same | the same |
| No higher than | 63 | 64 | 64; Taud 255 |

(Taud counts volumes to 255, and each amount added there is four of its steps.)

**FastTracker 2 puts a volume in the volume column back at every strike**, and a pan too. Beside one, `x` changes nothing, though it is remembered: at speed 6, `v32` with `R $12` stays at 32 for the whole row, and an `R $02` on the next row takes it down to 29.

### 6.2 When a retrigger strikes

- **ProTracker's `E $9x`** strikes on every tick it divides, the row's first included unless a note is struck there, and starts its count over in every row.
- **Scream Tracker 3's `Q`** counts on over notes, stands still on a row with another command and starts again on a row with none, or with `D`. **It shares its counter** (`[si+2E]`) with `S $Cx` and `S $Dx`, which count down in the same byte, so a cut or a delay leaves the count at 0, or at what the row was too short for. OpenMPT and Schism Tracker keep three counters. After `^^^` or `S $Cx` there is nothing to strike until an instrument number or a note comes.
- **FastTracker 2's `R $xy`** counts up from the last instrument number, and counts the tick the note itself is struck on: `R $82` beside a note strikes on ticks 1, 3 and 5, where Impulse Tracker's `Q $02` strikes on 2 and 4. A note delay and a strike of `E $9x` put the count back to 0 as well.
- **A row's first tick counts in FastTracker 2 only where the volume column leaves 0 behind.** It asks for the value its handler has left over and not for the byte, so an empty column, a volume of 0 and a pan of 0 are all one to it, and so is a fine slide that comes to 0.
- **FastTracker 2's `R $xy` starts the sample alone again; `E $9x` the whole instrument**, its envelopes and its fade.
- **Impulse Tracker counts down.** A note loads the count, and that tick is not counted.
- **A sample that has run out** is started again by ProTracker and FastTracker 2. Impulse Tracker turns the channel off when its sample ends, and strikes nothing. Scream Tracker 3 does as Impulse Tracker on a Sound Blaster and as the others on a Gravis (recorded on both).

### 6.3 Volume slides

- **With both digits set there are three answers.** ProTracker and FastTracker 2 slide **up** by the first. Scream Tracker 3 slides **down** by the second (cs:3F4C). Impulse Tracker does nothing (`InitCommandD6`), and nor does Taud. In the last three an `F` beside another digit makes a fine slide of it.
- **`F` is a speed like any other in ProTracker and FastTracker 2**, whose fine slides are `E $Ax` and `E $Bx`.
- **Scream Tracker 3 plays volumes to 63.** 64 is written, and played as 63.
- **Impulse Tracker's `W $FF` is a fine slide *down***.

### 6.4 Tremolo and tremor

- **The ramp of a tremolo looks at the vibrato.** In ProTracker, and in FastTracker 2 after it, the tremolo's ramp climbs from the volume for half its cycle and falls from it for the other half; and *both backwards while the **vibrato's** position is past half its own cycle*. It is a slip: the routine takes the sign from the wrong counter (cs:0D61 in `FT2.EXE`).
- **The depth differs by two.** About `4 × y` of 64 steps to each side in ProTracker and FastTracker 2, `2 × y` in Scream Tracker 3 and Impulse Tracker.
- **Scream Tracker 3's tremolo is not turned over**, being added to the volume: its sine goes up first, its ramp climbs from the bottom, its square lies above the volume and on it.
- **Tremor counts one more of each**: `x + 1` ticks on and `y + 1` off, in Scream Tracker 3, in FastTracker 2 and in Impulse Tracker under Old Effects. Without Old Effects Impulse Tracker plays `x` and `y`, a 0 being a 1.
- **Scream Tracker 3's tremor begins with the off ticks.** Any command but `D` and `I` sets it to “on, and over” (cs:3CB1), so the next `I` starts by shutting. Only on a channel that has had no other command yet does it start open. Rows without a command, and `D`, leave its count standing: `I $21` after an `A`, at speed 6, is 0 0 40 40 40 0.
- **Scream Tracker 3 leaves the volume where a tremolo or a tremor ends**, for good: `R $38` on a volume of 32 leaves 46, and a tremor shut on its last tick leaves silence. A `D` goes on from there. The next `R` or `I` does not: both go by the volume last set, in the volume column or by an instrument number (cs:41C7, 4216).
- **FastTracker 2 has two volumes**, and a tremolo and a tremor move only the one that is heard (`outVol`; cs:0D50, 0E55). It stays where their last tick had it, past notes without an instrument number too, until anything sets the volume. A slide does so from the volume itself (`realVol`), and not from what was heard: 32 under `7 $38` ends at 61 and hangs there, and an `A $01` then plays 31, 30, 29. A slide by nothing copies the volume as well. (2580 rows of random channels.)
- **FastTracker 2's tremor starts over at an instrument number.**

### 6.5 Two volume commands in one FastTracker 2 cell

Both count, on the first tick and on every later one: the volume column's first, then the effect's, and the volume is stopped at 0 and 64 after **each**. From 48:

| Cell | The volume, tick by tick |
|---|---|
| `v40` (hexadecimal) beside `E $B1` | 63 throughout |
| Column slide down 7, beside `C $20` | 32, 25, 18, 11, 4, 0 |
| Column fine slide down 4, beside `E $B3` | 41 |
| Column slide up 3, beside `E $C3` | 48, 51, 54, 0, 3, 6 |
| Column fine slide down 12, beside `E $AC`, from 8 | 12, not 8 |

A key-off, and the volume an instrument number puts back, come before both.

### 6.6 FastTracker 2's `S $0` runs the effect twice

`S $0` in the volume column — a vibrato speed of 0 — is a command that ought to do nothing. Its routine jumps where it should return (cs:084A), to the instruction its caller goes on with, so the effect beside it is handled, and then handled again with whatever the first pass has left in the registers:

| Beside `S $0` | The second pass |
|---|---|
| `D $xy` | breaks to row `y`, not `xy` |
| `E $D0` | breaks to row 0 |
| `E $Cx` | sets the volume to `x`: the note plays at `x` until tick `x` cuts it |
| `E $8x` | sets the pan to `$8x` (alone, `E $8x` does nothing in FastTracker 2) |
| `E $Fx` | sets the tempo to `$Fx` |
| `R $xy` | the interval becomes `x` |
| `B $xx` | is the effect numbered `xx − 1`, with parameter 0: beside `B $0D` the volume goes to 0 |
| `8`, `C`, `F`, `G`, `L` | does the same again: nothing to hear |

No player of today does this. Songs hold `S $0` seldom, precisely because it does nothing.

### 6.7 Global volume

- **FastTracker 2's `G $xx` reaches the channels to its left late.** Each channel does its row and then its volume before the next one starts, and the mixer is told only of channels marked as changed. A channel to the right hears the new volume at once. One to the left hears it a tick late if it has a volume envelope, and otherwise **not until something else changes its volume**: a channel at 191 stayed there through the next row and went to 93 with the first `A $01`. OpenMPT's wiki has the first case only.
- **Scream Tracker 3's `V`** acts on the later ticks alone, so at a speed of 1 it does nothing. OpenMPT plays it on the first.
- **It does not reach a note that is held, either.** `V` only sets a factor (cs:56EF), which a channel takes in when its own volume is worked out (cs:5A8E): at an instrument number, a volume or a slide of it, a tremolo, a tremor, a `Q` that strikes. A note without a number works out nothing. So a fade of `V`s leaves a held note at its level: recorded on both cards, `V $10` under a sine changed nothing for eight rows, and the first `D $01` then took it down 13 dB.
- **Impulse Tracker's `V $81` to `V $FF`** are out of range, and change nothing.
- **Scream Tracker 3 takes a global volume of 0 in the header at its word**: the song is silent, whatever version wrote the file (3.21, with files marked 3.01, 3.03 and 3.20). Its AdLib channels know no global volume at all.
- **On a Gravis, Scream Tracker 3 does not use the header's master volume.** `TECH.DOC` says so, and songs at `$10`, `$30` and `$60` are recorded equally loud.

## 7. Samples, instruments and envelopes

### 7.1 Where a sample starts

- **ProTracker's `9 $xx` moves the start and leaves it moved.** It advances the channel's own sample pointer. A note struck later without a sample number starts there too; a second `9 $xx` moves on from there; and a note beside `9 $xx` has it move **twice**, once before it is struck and once after, for the next. Past the sample's end one word is read and then the loop, if there is one. A sample number puts the pointer back.
- **Scream Tracker 3's `O` past a loop's end wraps round the loop.** Past the end of a sample without one there is no note. The offset stays in force until an instrument number comes, but a retrigger beside it starts from the sample's beginning.
- **FastTracker 2's `9 $xx` past the end of the sample or its loop stops the voice.**
- **Impulse Tracker's `O` acts only on a row with a note or an instrument number**, and not while the channel's last note is a note-off, a cut or a fade (`InitCommandO`). What it is told is remembered all the same. 2.14 patch 3 plays it beside a lone number after a note-off, and the released source does not.

### 7.2 An instrument number without a note

| Tracker | |
|---|---|
| ProTracker | The volume counts at once. The sample is swapped **when the hardware has finished with the old one**: at the end of its loop, or of its run. An empty slot plays one word round and round (2.3D, file offset $13E8A), so out of one the swap comes at once. Beside a slide or a glide it strikes nothing |
| Scream Tracker 3 | The volume counts. Beside a tone portamento the sample stays on a Gravis, and changes on a Sound Blaster. After a `^^` the sample plays again from its start, at the pitch it had |
| FastTracker 2 | Puts back the volume and the pan of the sample the last **note** played (0 before any note), and not of the instrument it names, which waits for the next note. It starts the envelopes over and lifts a key-off. A voice faded out, or at the end of an envelope that ends at 0, comes back where it has got to |
| Impulse Tracker | **Strikes the last note again** when it names another instrument, or when the note was cut or has stopped by itself. On a note that sounds, and naming the instrument the channel has, it only puts back the volume. Beside or after a note-off, a cut or a fade it sets the volume, and is remembered: see below |

**With Old Effects, Impulse Tracker starts the instrument over** on the note that sounds, beside or after a note-off as well, which it lifts again. It does so whichever instrument is named: another's envelopes then play on the old one's sample. Beside a note-off the pan goes back to that instrument's default too, or to the channel's; alone on a note that sounds it does not. A cut and a fade are left alone.

**The volume beside a note-off is another sample's.** Impulse Tracker looks an instrument's sample up by the key, and a note-off, a cut or a fade is no key. So it takes the *instrument's* number for a *sample's* (`PreInitCommand`, `InitNoCommand7`): `=== 06` sets the default volume of sample 6, whatever instrument 6 plays, and 64 where there is no sample 6. Under Old Effects the restart takes that sample's default pan as well. In files whose instruments and samples are numbered alike nobody notices.

**Beside a tone portamento in Impulse Tracker** three things happen, each by a rule of its own:

- The volume goes back to the sample's, before the cell's volume column acts (`InitCommandG2`).
- The envelopes start over with Compatible Gxx (`InitCommandG18`), and do **not** without it, whether the instrument asks for Carry or not. Schism Tracker's comment on the conditions round this is "experimentally determined… seems like it's just a total mess", and OpenMPT was still mending corners of it in 1.32.11.
- The sample changes to that of the note's own key without Compatible Gxx, from its start and at the rate the old one was playing at. With it the old sample stays. The *first* such change after a note-off leaves the new sample's sustain loop released, and later ones do not.

### 7.3 A note without an instrument number

It strikes in all of them: the sample plays from its start at the new pitch, and the volume is the one the channel has come to, not the sample's own. The rest differs. Asked of the four programs with the same handful of rows, and of Taud for comparison:

| | ProTracker | Scream Tracker 3 | FastTracker 2 | Impulse Tracker | Taud |
|---|---|---|---|---|---|
| It plays | the last number on the channel, a lone one too | the same, one beside `^^` too | the same, one beside a key-off too | the same, one beside a note-off, a cut or a fade too | the same, one beside a key-off, a cut or a fade too |
| With no number so far | silence | silence; a volume beside it is not taken either | silence | silence | silence |
| The pan | there is no other | there is no other | stays | goes back to the **default pan** of the instrument or sample, if it has one | stays |
| The envelopes and the sample's vibrato | – | – | **go on** from where they are | start over | start over |
| A key-off before it | – | see the cut | **stays in force**, its fade goes on | is over | is over |
| After a cut | silence: `E $Cx` has left the volume at 0 | after `S $Cx` the volume there was; after `^^` silence | silence, as in ProTracker | the volume there was, after `S $Cx` and after a note cut | after a note cut the volume there was; after `S $Cx` silence |
| A sample offset before it | **stays** | **stays** | is gone | is gone | is gone |

- **FastTracker 2 starts nothing over**, even when the last number named another instrument and the note switches to it. A key-off fades on: a note let go had 29696 of its 32768 left on the row before, and the bare note began at 29184. On an instrument without a volume envelope the key-off has put the volume at 0, so the bare note is silent. Only beside an `E $Dx` do the envelopes start over.
- **What a lone number puts back after it is the new sample's.** FastTracker 2 remembers the volume and pan of the sample the last *note* played, and a note without a number is one: `C-4 01`, `03` alone, `E-4` and `03` alone again play at volume 48, 48, 48 and 30, for samples of 48 and 30.
- **Scream Tracker 3's `^^` takes the sample away**, and not only the volume. The end of the sample is put at 0, and a number alone sets it again. A note without one is silent after it even with a volume of its own beside it, for as long as no number comes.
- **Impulse Tracker's default pan** counts at every strike (`InitPlayInstrument`; in sample mode `InitNoCommand`). With instruments it goes for that note alone, and the channel keeps the pan an `X` gave it for instruments without one. With samples it becomes the channel's. Taud leaves the pan to the last number or pan command, on purpose.
- **ProTracker's finetune** (`E $5x`) stays until a sample number comes. FastTracker 2's is for its own note, and the next one has the sample's again, with a number or without.
- **The oscillators** go by rules of their own ([§5.5](#5-5-vibrato)), and so does the count of a retrigger ([§6.2](#6-2-when-a-retrigger-strikes)).
- **A default volume of 0 is a volume** in every format, and not "none given".

### 7.4 Loops

- **What stands behind a loop's end is heard** by any interpolation that reads ahead. A file may have silence at another level there, and then every time round is a click. Scream Tracker 3 copies 512 bytes of the loop's beginning in behind its end as it loads a song (`TECH.DOC`; seen in its memory with a song loaded). Of the loops in local modules with other data behind them, 11 of 28 in S3Ms and 11 of 17 in XMs were wrong by more than a tenth of their level without that.
- **Impulse Tracker's ping-pong loops last `2L − 1` frames**, and not `2L`, in its software mixer. A loop of 16 frames sounds 55 cents sharp; from 1024 frames on the difference is under a cent. Its Gravis driver does not do it.
- **Impulse Tracker's sample can have two loops.** The sustain loop plays while the key is held, and the other from the key-off on, even when the playhead is past it already: it is wrapped in by the loop's length, as often as it takes.

### 7.5 Envelopes and fades

**FastTracker 2's loop laps a tick sooner than one would think.** It goes back to the loop's start on the very tick it reaches the end, so a lap is `end − start` ticks. Impulse Tracker gives each of the two nodes a tick. The rest follows from FastTracker 2's order of work; traced, with nodes as (tick, value):

| Envelope | Loop | Sustain point | What it plays |
|---|---|---|---|
| (0, 64) (4, 0) (8, 64) | nodes 0 to 2 | – | a lap of 8 ticks |
| (0, 64) (4, 32) (12, 0) | node 1 to itself | – | no loop: it runs on to 0 |
| (0, 64) (4, 32) (8, 48) (12, 0) | nodes 1 to 2 | on node 2, the loop's end | no hold: it loops while the key is held, then runs on from where it is |
| (0, 64) (4, 32) (8, 48) (12, 10) | nodes 0 to 1 | on node 3, behind it | loops for ever, the key up or down |

- **A key-off on the very tick the loop goes round** finds FastTracker 2 at the loop's end, which it then leaves.
- **An envelope that ends at 0 does not end the note** in FastTracker 2. It goes on unheard, and an instrument number brings it back.
- **Its panning envelope never leaves a sustain point it reached before the key-off**: the key-off winds it on only when the envelope is switched *off* (cs:0221).
- **Its `L $xx` moves the panning envelope only where the *volume* envelope has a sustain point** (cs:059C reads the wrong flag).
- **A key-off on an instrument without a volume envelope** cuts the volume to 0. It comes first in the row: an instrument number, a volume in the volume column and a `C $xx` act after it, and any of them keeps the note sounding.
- **Its fade takes its first step on the key-off's own tick.** 32767, which MilkyTracker writes for the "cut" at the end of its slider, is over at once.
- **Impulse Tracker's fade-out starts where the volume envelope *ends***, and not at the key-off, when that envelope has no regular loop. One that ends above 0 starts it with or without a key-off (`UpdateVolumeEnvelope`, and recorded). A note that a New Note Action lets go keeps its whole release for that reason.
- **A key-off does not move Impulse Tracker's volume envelope.** It goes on from where it stands, and plays all that is left of the decay before it comes to the nodes behind the sustain loop (`UpdateEnvelope`, and recorded in 2.14 patch 3). A note let go by a New Note Action does the same. Only a fade-out makes such a note end sooner.
- **Impulse Tracker 2.14 patch 3 has no Envelope Carry.** The flag is in the file, and the program puts every envelope back to its start at a note. The released source carries, whenever the note before is of the same instrument and still sounds, let go or not.
- **An envelope switched off stops where it stands** in Impulse Tracker (`S $77`, `S $79`, `S $7B`). It goes on being heard at that value, and once switched on again it goes on from there.

### 7.6 Keyboard maps

- **Neither tracker that has them goes by the pitch.** FastTracker 2 looks a sample up once, by the key that is struck (cs:02B3). Impulse Tracker looks on every row that has something in the channel, and always by the note as written, never by where slides have brought it. A note bent into another sample's range keeps its sample in both.
- **A key that maps to nothing** makes Impulse Tracker skip the cell **whole**: note, number, volume column and effect, a jump or a tempo as well (`PreInitCommand`). The note is the cell's, or else the channel's last, C-0 at the start; the instrument is the last number *written* in the channel, whether or not anything has played by it.
- **A number that names no instrument** is a blank instrument to it, whose keys all map to nothing. So it silences the notes after it as well, until another number comes.
- **A note in a channel that has had no number yet** strikes nothing, and the rest of its cell runs.

### 7.7 Impulse Tracker's filter

- **It is heard with one driver and one setting.** 2.14 filters only under *MMX, Filtered* mixing (Shift-F5). The plain Sound Blaster driver never does, so a module may never have been heard filtered by the one who made it.
- **Cutoff 127 with no resonance is no filter**, and only a struck note takes a filter off. `Z $7F` on a note that sounds changes nothing until the next, and an envelope that comes back up to the top keeps the filter of the step before.
- **The cutoff and the resonance are the channel's.** A struck note loads its instrument's own, if the instrument has them, and else keeps what the channel had.

### 7.8 `E $Fx`: one command, two effects

`E $Fx` is the one ProTracker command whose *meaning* depends on which ProTracker the file was written for, and nothing in the file says which.

| | 1.0C and 1.1A: Funk Repeat | 1.1B and later: Invert Loop |
|---|---|---|
| Each step | adds one whole loop length to the channel's repeat pointer and writes it into the hardware's loop register | moves a cursor one byte on through the loop and one's-complements the byte it lands on |
| At the end | snaps back to the real loop start, when the next block would not fit inside the sample | goes round |
| The sample | is never touched: the loop hops through its body | is changed for good: the loop degrades into a buzz |

The two share the handler, the speed digit, the accumulator and the speed table, and in the authors' sources they share every name (`mt_FunkIt`, `mt_FunkTable`, `n_funkoffset`): 1.1B replaced one routine's body and left everything round it, the sample-length field that only Funk Repeat had read included. That is why the two are so widely taken for one, and why a listing labelled "funk" is no evidence of which effect it holds.

1.1B's changelog says so as well: "Funk Repeat changed to Invert Loop". 1.1A's published playroutine is damaged exactly where the routine sat, but its program holds 1.0C's unchanged.

- Both step on a row's later ticks, and on the first only where the row itself holds the `E $Fx`. The count runs on from one command to the next.
- The cursor goes back to the loop's start at a sample number, with a note or without, and not at a note.
- Funk Repeat needs room: a loop at the end of its sample, or as long as the sample, has nowhere to hop to.

### 7.9 Scream Tracker 3's AdLib channels

Read in 3.21 at cs:4AF9 to cs:5016, and recorded.

- **It plays the chip flat.** The F-number is `hz × 1024 ÷ 3125`, cut down (cs:4E9A), 11.7 cents under the samples and up to 3 more for what is cut: C-4 is 259.4 Hz.
- **A C2SPD of 999 or less is 8363** (cs:4C88). Only its low 16 bits count. A drum's is taken as it is (cs:4D6F).
- **A volume is a total level**, `63 − (63 − TL) × (v + 1) ÷ 64` on the carrier, and on the modulator too where both are heard (cs:4EEA). So volume 32 is 23 dB down and not 6, and volume 0 is 47 dB down, not silence.
- **`^^^` lets the key go**, and the envelope's release is heard. **`Q` does not strike again**: it moves a sample's place and changes the volume, and the chip gets the volume alone. **`SCx` does nothing**: it stops a sample (cs:435A).
- **There is no pan**, the chip having one output, and no global volume.
- **A note does not start the vibrato over** (cs:4C3D), as a sample's does. **A tremolo swings about the last volume in the volume column**, and does nothing before there was one: an instrument number does not count here (cs:4C99, 419A).
- **A channel plays its own kind of instrument alone.** A sample on an AdLib channel, or the other way round, strikes nothing, and nor do the notes after it until a number that fits (cs:48FF, 4C74). OpenMPT plays any on any.
- **The drums play, all but one.** Instruments of type 4 to 7 (snare, tom, cymbal, hi-hat) sound on the channels of type 26 to 29. The bass drum, type 3 on channel 25, does not, and no drum sounds on a melody channel. But channel 25 is served as a melody channel is (cs:4852: `cmp al,19h; ja`), so a **melody** instrument there is played as the bass drum.
- **A drum's key is down for one tick.** Register `$BD` is cleared on every tick (cs:4E14) and written after that with the drums struck on it (cs:500A), read in the chip's registers. On the next tick rhythm mode is off, and the two operators are a melody channel's again, let go. So a snare and a cymbal are one tick of noise and then a plain tone at half the level, falling at the release rate; the bass drum likewise, with both its operators; a tom and a hi-hat are the modulator of theirs, and gone.
- **Nothing else reaches a drum**: no volume, slide, `Q`, `SCx` or `^^^`. A `G` beside a note keeps it from being struck, an `L` does not.
- **The drums are silent until a cell has been played on a channel from 16 to 25**: only that sets the flag by which the chip is driven at all (cs:4C3E, 58F2).
- **Drums and melodies share channels 6, 7 and 8 of the chip**, and each finds what the other has written (random modules, their registers read row by row). Channel 22 and the bass drum are on 6, channel 23 with the snare (its carrier) and the hi-hat (its modulator) on 7, channel 24 with the cymbal (carrier) and the tom (modulator) on 8.
  - **The pitch is the channel's.** A hi-hat retunes a snare that still rings, and a tom a cymbal. Of two struck on one tick both sound at the later one's pitch, the hi-hat's or the cymbal's (cs:4F64 goes from the bass drum to the hi-hat).
  - **A drum writes that pitch without the key bit** (cs:4FD1), so a melody there is let go; and one on its carrier takes the note's sound with it.
  - **The next command that writes the melody's pitch sets its key again** (cs:4E86): a vibrato, a slide, an arpeggio, or the row that ends one. The note is struck anew.
  - **The registers stay** until the channel's instrument **number** changes (cs:4C59). A melody after a snare plays with the snare's carrier, all but its level, which is written on every tick.
  - **A hi-hat's operator is the snare's modulator** as soon as they ring, and a tom's the cymbal's, so they ring on as FM, whichever was struck first: a hi-hat turns a plain ringing snare into a bright one (recorded: from nothing above 1 kHz to 84 % of the sound).
  - **Every strike turns the rhythm mode on for its tick, for all of them.** A snare or a cymbal that still rings is noise again for that tick, twice as loud as its tail, whatever drum is struck.

## 8. Panning

- **Impulse Tracker pans linearly**: left and right add up to the same at every pan (measured, both of its Sound Blaster drivers alike). **FastTracker 2 pans by a square root**: `√((256 − p) ÷ 256)` left, `√(p ÷ 256)` right, which keeps the power the same. OpenMPT pans an XM by either, and goes by the version of OpenMPT that wrote the file.
- **FastTracker 2 starts every channel centred** and takes each note's pan from its sample. There is no left-right-right-left in it.
- **In FastTracker 2's volume column** `P $x` pans to `x × 16`. `L $0`, a slide to the left by nothing, pans hard left (cs:0E9A), and `R $0` does nothing. In the effect column `P $xy` goes right when `x` is set and left otherwise, never both.
- **Impulse Tracker's `X $00` is hard left**, and not a recall of the last `X`: its own tutorial, `TUTE.IT`, uses it so.
- **After a cut `P` slides the channel's pan** in Impulse Tracker, which the next note without a default pan plays at; while a note sounds it slides that note's, and the channel takes it over.
- **Impulse Tracker's `P $xy` with two ordinary digits does nothing** (`InitCommandP7`). Schism Tracker slides to the right.
- **Impulse Tracker's panbrello** swings `2 × y` of the pan's 64 to each side, at a quarter of the vibrato's pace. **It holds**: when its rows are over the pan stays where it was left, until a note or a pan command. No note starts it over, but an `S $5x` does. With the random shape the speed is the number of ticks a value is held.
- **A surround channel** ignores every pan in Impulse Tracker, and its instrument's random pan as well.
- **Impulse Tracker's random volume** goes no louder than the instrument at full volume.
- **An instrument number's pan is faded in over 5 ms in FastTracker 2's mixer, a volume-column pan over a whole tick**, so two channels made to cancel do not, for 20 ms after each.

## 9. In the file

### 9.1 Who wrote the file

**S3M.** The format was kept by trackers that kept few of Scream Tracker 3's habits, so a reader has to look at the version word before it applies any of these:

| Only in | What |
|---|---|
| Scream Tracker 3.00 files, and any with header flag `$40` | `D` slides on a row's first tick too. `WHATSNEW.321` says `K` and `L` do as well; the program does not |
| Scream Tracker files | `K` and `L` have no fine slides; no period is longer than 32767; retriggers do not key an AdLib channel on again; no volume-column panning, `S $6x`, `S $Fx` or tempo slides |
| Scream Tracker files, and OpenMPT's from 1.31 | A `G` beside a note on an AdLib channel does not glide ([§5.3](#5-3-tone-portamento)) |
| Any with header flag `$01` | Vibrato twice as deep |
| Any with header flag `$10` | Periods from 453 to 3424, the Amiga's |

- **ModPlug Tracker called itself Scream Tracker 3.20.** It gives itself away by the header words it left empty.
- **Flag `$40` is "ST3.00 volume slides"**, and ModPlug Tracker and OpenMPT set it in every S3M they save. Read as a flag for linear slides, as it has been, it turns such a file's slides into fractions of a semitone.
- **A file saved with a Gravis Ultrasound** still has its samples' addresses in the card's memory in it, and plays at master volume `$30` whatever the header says, since that card did its own mixing.

**MOD.** ProTracker itself could have made a file with four channels, one of its own signatures (`M.K.`, `M!K!`, `M&K!`, `FLT4`, `N.T.`) and no note outside its 36. Anything else came from a later tracker: no period limits, plain memories, and a late note that moves to the next row. The byte at `$3B7` is a restart position in FastTracker 2's files; ProTracker writes 127 there.

**IT.** The released source marks its files 2.17. Many other programs say 2.14, but leave the editing time empty that Impulse Tracker has written since 2.07.

**XM.** "FastTracker v2.00" in the header is what nearly everyone writes.

### 9.2 Bytes that mislead

- **A break's row is decimal in MOD, S3M and XM, and plain binary in IT.** `$10` is row 10 in three of them and row 16 in the fourth.
- **An IT instrument's keyboard table starts at `IMPI+$40`**, straight after the MIDI bank word. Read four bytes late, every split lands two keys low, and the topmost keys take the volume envelope's flags and node count for a note and a sample.
- **An IT default pan is used when bit 7 is *clear* in an instrument, and *set* in a sample.** Where both have one **the sample's wins**, since 2.13 (`UPDATE.TXT`: "Sample panning reset to override instrument panning due to demand"); from 2.08, where samples got theirs, until then the instrument's did. Schism Tracker still has it so, OpenMPT the sample's.
- **Every IT note value from 120 to 252 is a fade**, and not only the 246 that today's trackers write (`InitNoCommand4`; 200 was asked).
- **IT samples say one by one whether they are compressed** (bit 2 of the sample's `cvt` byte). The file's version does not.
- **Two IT samples may share one block of data**, two headers with nothing but the C-5 speed between them.
- **An IT sample's vibrato with a rate of 0 is none**, however deep and fast it says it is: the rate alone lifts its depth off 0.
- **A blank XM pattern is 64 rows in FastTracker 2**, whatever length its header gives. OpenMPT writes a `D $00` into such a pattern when it saves one, and reads one at its stated length. Files by other trackers mean the length they state, and nothing tells the two apart.
- **FastTracker 2 loads an even number of channels**, and no other.
- **An S3M's parameter counts without its command letter** ([§4](#4-what-a-00-recalls)).

## 10. Modules that stop the original

- **A pattern of 3 or 4 rows can crash Impulse Tracker.** Its play screen shows the rows round the current one, out of the pattern before and the pattern after as well, up to 23 to a side. It never asks whether a pattern has as many. From one that is shorter it reckons a negative row, decodes some 65,000 rows of whatever lies in memory, and writes past the end of a table into its own program. Whether that kills it depends on what lies there, so one module dies nearly every time and the next one never. Its own editor makes no pattern under 32 rows, and an exporter that keeps to that is safe.
- **FastTracker 2 hangs on a waveform.** `E $74` to `E $77`, or `E $7C` to `E $7F`, and then a note with an instrument number: the program jumps to itself (cs:03A2). Run: `E $75` and an instrument number two rows on, and the song stands still for good.
- **`F $00` in FastTracker 2** does not stop the program, only the song ([§2.5](#2-5-fasttracker-2)).

## 11. Where the books are wrong

Documents and players that are right nearly everywhere, and the places found so far where they are not:

| Who | Says or does | The original |
|---|---|---|
| `FT2.DOC` | `R $xy`: `x` = 0 is "None", 8 "Unused" | 0 is the last `x`; 8 changes nothing |
| `ITTECH.TXT` | header bit 5 set: `G` shares the memory of `E` and `F` | set, it has its own |
| `WHATSNEW.321` (Scream Tracker 3) | fast volume slides cover `D`, `K` and `L` | `D` alone |
| MilkyTracker's manual | `E $60` makes the next pattern start at its row | it takes an `E $6x` that has gone back |
| OpenMPT's wiki | a global volume in FastTracker 2 reaches the channels on the left "until the second tick" | only those with a volume envelope; the others wait longer |
| The same | `AmigaLimitsFinetune.mod` "should stay completely in tune" in ProTracker | its periods do, but the first high note is one the Amiga cannot reach ([§5.2](#5-2-where-a-slide-ends)): 54 cents flat |
| Schism Tracker | an instrument's default pan wins over its sample's | the sample's, since Impulse Tracker 2.13 |
| ProTracker's published playroutines | run `E $Fx` on every row's first tick | the tracker does not |
| OpenMPT, ProTracker's modules | a repeat of a delayed row skips slides and oscillators on its first tick | they run: 11 steps where it takes 10 |
| OpenMPT, S3M | `V` acts on the first tick | on the later ones |
| OpenMPT, S3M and XM | read the oscillator at the place it has already moved to, on a row's first tick | they hold the last value |
| OpenMPT and Schism Tracker, IT | every note starts the vibrato over | only one with `H` or `U` beside it |
| The same | Old Effects doubles the volume column's vibrato too | only `H` and `U` |
| The same | read the tremolo, then step it | step it first |
| OpenMPT, S3M | `K` and `L` with an `F` keep up the vibrato or glide | the row does nothing |
| Schism Tracker, IT | a pan slide with two digits goes right | goes nowhere |

OpenMPT knows about several of its own, and says so in its source and its wiki.

## 12. The Korean AdLib formats, and MIDI

Facts of the same kind about the other formats Microtone reads. How each is compiled is in [§7 to §9 of the Conversion Notes](TAUD_CONVERSION_NOTES.md#7-midi-and-soundfont-2-mid-sf2).

- **An Iyagi Music Sound file says its rows a beat, if one knows where to look.** Header byte 50 has the number outright in 59 of 1128 songs, and agrees in all of them with the greatest common divisor of the song's delta times. The other 1069 leave it 0.
- **Note 1.0, the OPL3 sequencer behind `.sop`, has a clock of its own.** Its timer runs at 4 × BPM interrupts a second with the divisor rounded down, so 120 is 120.04; and it leaves a rate of under 19 Hz at the timer's own 18.2, so that tempos 2 to 4 all play at about 4.55. `4OPDANCE.SOP` asks for them.
- **The credits of a SOP are instruments.** An instrument record of type 12 is an empty slot of the editor's 128-slot box, and musicians typed their scrolling credits into those, 19 characters a line. An instrument's index counts them too.
- **A SOP's `basicTempo` is not its tempo.** Note writes 120 into it and never reads it.
- **Note reads every event code on every track**, though the format keeps the control track's apart. `MUSIC1.SOP` has a tempo of 161 on a track of notes, which a reader that keeps them apart refuses; Note takes it in, ignores it, and plays 157.
- **MIDI drums are written as short as can be**, a tick or two, since General MIDI percussion ignores the note-off. A reader that rounds times to a grid and drops what comes out at nothing loses the whole kit.
- **SoundFonts are quieter on paper than on the hardware.** The EMU chips they were voiced on apply an initial attenuation at 0.4 of what it says. The specification does not mention it, and players that mean to sound like the hardware do the same.

## 13. Finding the next one

What the hunt has taught, for whoever takes it up:

- **A test suite passes and the song is wrong.** Its modules each show one rule by itself. The faults left over are in two rules at once, and in long songs. Random modules find them in seconds, if there is an original to ask; random modules that make a compiler crash need none.
- **Compare one channel at a time.** A fault in one of twenty channels moves the likeness of the whole mix in its third digit.
- **Judge a slide by the note that is held after it.** While it slides, a hair of time looks like a hair of pitch.
- **Two equal errors look like none.** Many test modules play one thing in two ways and let the two cancel. A wrong slide against an equally wrong glide is perfect silence.
- **Suspect the ruler.** A recording at −48 dB against silence is no 48 dB of error. A sound card's output filter, a start 40 ms late, an emulator that plays a little faster or slower to keep its buffer full, a song that came out silent: each has passed for a tracker's habit once.
- **Know whose file it is.** A module that breaks a rule in a puzzling way may be an export of one's own.
- **Ask again.** A program that answers the same question in two ways is being read wrongly.
