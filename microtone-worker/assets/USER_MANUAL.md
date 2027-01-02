# Microtone User Manual

***Microtone™*** is a microtonal music tracker for the TSVM **Taud** format. It
runs in your browser, or as [an app of its own](#the-desktop-app) on Linux,
Windows and macOS. Either way the work is done on your own machine, MIDI and
module conversion included. Your projects are kept there too, in the browser's
private storage or in the desktop app's Microtone folder, and leave it only when
you put them [online](#online-projects) or send them somewhere yourself. The
audio engine is a faithful port of the TSVM Taud engine — a ScreamTracker
3-lineage tracker extended with 16-bit effect arguments and a 65536 tone-equal
temperament pitch grid. It renders **48 kHz** stereo, which is the rate browsers
run their audio at, so what you hear and what you export leave the engine
untouched by any resampling stage.
(Hardware that insists on another rate — 44.1 kHz laptops — and exports at any
other rate go through a band-limited Kaiser-sinc resampler, the same kernel the
Sample Lab uses, rather than losing the top octave to a cheaper conversion.)
(The TSVM device itself is a 32 kHz machine, and the 8-bit dithered character
its output stage gives the format is intentional and unchanged — everything
rate-derived, from tick length to the Amiga filters, is computed for whichever
rate the engine is running at, so a song plays and sounds the same on both.)

> Press **?** in the app (or the **?** button in the top bar) at any time for a
> compact keyboard reference. The full effect-command specification lives in
> the **Note Effects** document in the sidebar, and what changed in each build
> is listed under **Patch Notes** (also linked from the About popup).

> Looking for the specifications rather than the manual? The sidebar also
> carries the three Taud reference documents: **Engine Spec** (how playback
> works — timing, envelopes, voices, filters, mixing), **File Format** (the
> `.taud`) and **Conversion Notes** (how
> MOD, S3M, XM, IT, MON and MIDI files map onto Taud, and where they lose
> something on the way).

## Introduction

### Tracker concepts

If you have used Impulse Tracker, Schism Tracker or OpenMPT, you will feel at
home. If not, here is the vocabulary this manual uses:

| Term | Meaning |
|---|---|
| **Lane** | One monophonic playback lane — where one part of the song is written down and played back. A song has 32 or 64 of them. Older trackers call the same thing a *channel* or a *voice*. |
| **Pattern** | A 64-row grid of cells for **one** lane. Unlike most trackers, a Taud pattern is single-lane. |
| **Row** | One line of a pattern. Each row holds a note, an instrument, a volume, a pan and an effect. |
| **Tick** | The engine's time slice. Each row lasts *speed* ticks; effects update per tick. |
| **Cue** | One entry of the song's order list: for every lane, which pattern plays next, plus optional flow commands (jump, halt, length…). A song is a sequence of cues. |
| **Instrument** | A playable definition: a sample plus envelopes, filter, panning, NNA rules — or a **metainstrument**, which holds a table of other instruments instead of a sample, or an **OPL instrument**, which has a channel of an FM sound chip where the sample would be, or a **formant instrument**, which sings its sample through a model of the vocal tract. |
| **Metainstrument** | The family, and it has two kinds: a **Layered** metainstrument sounds its instruments side by side, an **FM Rack** wires them into each other. Both live in an ordinary instrument slot and are played by an ordinary pattern cell. |
| **Sample** | Raw 8-bit audio data in the shared sample pool. Several instruments may use the same sample. |
| **Note word** | The top sixteen bits of a pitch, the units the effect column counts pitch in; see the pitch system below. |

### The pitch system: 65536-TET

Pitch is counted on a grid of **65536 steps per octave**: `0x50000` is middle C
(C4) and each `0x10000` is one octave — written in hex, the octave digit, then
the place within it. A note in the pattern is that fine, so a tuning system's
degrees sit exactly where its definition puts them.

An instrument's pitches are just as fine: a detune, a zone's or a layer's pitch
range, a fixed pitch, an FM operator's ratio, the pitch-pan centre. Their boxes
count the same steps — `$50000` is C4, as in the note column, and a cents box
reads to a thousandth of a cent — and a fixed pitch or an operator's ratio can
also go beyond the sixteen octaves a note names: a fixed-frequency operator an
octave below C0 reads `−$10000`.

A pitch's first four hex digits are its **note word** (`0x5000` is C4, `0x1000`
an octave), and the effect column counts pitch in note words: a pitch slide or
an arpeggio moves sixteen steps for each unit of its argument, so `E $0155`
slides down about a semitone a tick. The song's tuning base note is a note word
too. Note words `0x0000`–`0x001F` are reserved for sentinels (key-off, note
cut, fades) and [interrupts](#interrupts).

You almost never type raw note words. Instead each song carries a **pitch
table** (a notation preset such as 12-TET, 19-TET, 31-TET, Bohlen-Pierce…)
and the editor snaps entry, display and stepping to that table's degrees. See
[Microtonality in depth](#microtonality-in-depth).

## Getting started

### Opening and creating projects

- **Drop a file anywhere** on the window, or use **Open…** in the top bar. `.taud` (full project) is the native format of the Microtone. Tracker modules (`.mod`, `.s3m`, `.xm`, `.it`, `.mon`) and AdLib songs (`.ims`, `.sop`, and `.imac` from The IMS Archive) are compiled into Taud as they open.
- **MIDI…** in the top bar compiles a `.mid` file through a SoundFont — see [Importing music](#importing-music). The welcome screen and the File tab call it **Import MIDI…**.
- **A Motif program** (`.tml`) opens in the Motif view, which builds it into a project — see [Motif](#motif-shift-f7).
- **New…** opens the New Project wizard, which collects every song setting before the blank project is built:
  - **Tempo** — BPM (25–1048) and speed (ticks per row, 1–127), with a live *blinkenlights* strip previewing the feel of that tempo.
  - **Meter** — a time signature and rows-per-beat. These set the two beat divisors (rows/beat and the derived rows/bar) that colour the row highlighting; the **Row highlight** preview shows exactly how the Timeline gutter will band.
  - **Tuning** — the reference base note (C4 or A4) and its frequency.
  - **Metadata** — song name, composer and copyright.
  - **Layout** — 32 or 64 lanes, the panning model, and the **Instruments** it starts with: the **Starter set** (the default) or **None**.
  - **Notation** — the display pitch table (12-TET, 24-TET, 31-TET, Bohlen-Pierce…), defaulting to **12-TET**. You can change it later in the Project view.

The **starter set** is fifteen small instruments to begin with: piano, electric
piano, bass, pluck, lead, pad and organ in slots `$01`–`$07`, and a drum kit of
eight — kick, snare, closed and open hats, clap, two toms and a rim — in
`$08`–`$0F`. They are Microtone Touch's own, so a sketch from Touch and a project
begun here sound alike. With **None** the project starts with no instruments at
all. Either way, add or replace instruments at any time from the Instruments
view.

### Demo songs

The welcome screen (the Timeline tab before anything is loaded) lists the
**demo songs** bundled with Microtone, and **Demo songs…** in the File view
reaches the same list once you have a project open. Loading one replaces what
is open, exactly as opening a file would; nothing is written to browser storage
unless you save it yourself.

A demo is a whole project, samples and all — open it, play it, and take it
apart. The composer's own note on the piece is usually in the project
**Message**, in the [Project](#project-f7) view.

*Huygens' Clock* was not played in at all: a [Motif](#motif-shift-f7) program composed it, instruments and mix included, and the project carries that program. Open the Motif view after loading it to read how the piece is made, change it, and build it again. *Troll Chord*, *Eighteenfold Euphonic DisOrder* and *Eighth Baffling Incongruity Theorem* are made the same way; the last, in eight-tone equal temperament, plays only FM instruments whose overtones the program put on that tuning's own steps, so its chords sound smooth where an ordinary instrument would make them grind.

Demo songs are included with the permission of their composers and keep their
own copyright; they are not covered by Microtone's licence.

The app warns before discarding unsaved changes, and autosaves your work — see
[Saving and autosave](#saving-and-autosave).

### Playing

| Control | Action |
|---|---|
| **Enter** | Play from the cursor row / stop |
| **Shift+Enter** | Play from the start |
| **Ctrl+Enter** | Play from the cue under the cursor / stop |
| **Alt+Enter** | Play the cursor's row alone and go to the next ([more](#one-row-at-a-time)) |
| **◀** button, against a bar | Take the cursor to the start of the song; while the song plays, it plays on from there |
| **■** button | Stop |
| **▼** button, under a bar | Play from the start of the cue under the cursor |
| **▶** button | Play from the cursor row; green while the song plays |
| **●** button | [Record mode](#record-mode); red while it is on |
| **follow** button | Keep the playhead in the middle of the view (its lamp is lit while it does; each pane of a split screen has its own, and the lamp shows the focused pane's): the Timeline row by row, the Cues view each time a new cue starts, and every Patterns column showing a pattern the playing cue uses |

Playing from the middle picks the song up as it stands there. Before the first row sounds, Microtone runs silently through everything that comes before it — in the song's own order, jumps and loops included — so every lane starts with the volume, panning, bitcrusher and overdrive settings, instrument and effect memory it would have had if you had played from the start, and the tempo, speed and global volume are the song's at that point too. Notes still ringing from earlier rows are not restarted: each lane is silent until its next note. A row the song never reaches when played from the start — after a halt, past a pattern break, or beyond a loop that never ends — is picked up by going through the cues in order instead.

Audio starts in a suspended state (browsers require a user gesture before
sound); the first click or key press activates it — the badge in the top bar
turns from a red *no audio* to a green one with the sample rate. Under the rate
it says *Web audio* in a browser, and the size of the audio buffer in the
desktop app. Jamming on the piano keys works immediately, without pressing Play.

#### The audio profiler

If playback crackles or drops out, click that badge (or tab to it and press
Enter): the **audio profiler** opens at the bottom right and measures the audio
while it is open, at no cost the rest of the time. Drag it by its title; close
it with its ✕ or the badge again. It says where the engine runs — on the audio
thread itself, or in a thread of its own that keeps a queue of audio ready —
how much of real time it takes to render the song, the most voices it carried,
how busy the audio thread is, and how many dropouts there were. Its verdict
below says what kind of trouble it is: a song heavier than the computer can
render in real time (mute or simplify the heaviest lanes; FM instruments cost
the most), work arriving in bursts because something else held the processor
(close other tabs and programs), or time spent outside the engine converting
to the output's sample rate (set the system's output to 48 kHz).

### The screen at a glance

From top to bottom:

- **Top bar** — from left to right:
  - The **Microtone** logo: click it for the About box.
  - The **follow** lamp, then the keyboard: octave, input step, and the current instrument with its name. Hover over one and roll the mouse wheel to change it.
  - The transport: [to the start, stop, play the cue, play, record](#playing).
  - The display: [where the song is](#where-the-song-is-cues-and-rows-or-bars-and-beats), its tempo and its speed (the mouse wheel changes either), and the **select** and **scrub** lamps, lit in [selection mode](#block-selection-and-clipboard) and [scrub mode](#scrub-mode). Click a lamp to switch its mode.
  - Undo and redo, with how many steps there are of each, then **New…**, **Open…** and **MIDI…**.
  - Two badges, audio and MIDI, red while there is none. The MIDI one says **Kbd** for a keyboard, **Ctr** for a control surface and **Kbd/Ctr** for both. After them, reload and help.
  - In a narrow window the bar becomes two lines, the transport and the display on the second.
- **Tabs** — the eight views, on **F1**–**F7** and **F9**. The strip belongs to the pane below it, so a split screen has one per pane, each ending in the button that splits the view (**⊞**) or closes that pane (**✕**).
- **Toolbox** (Timeline and Patterns only), in four groups: the quick **Instruments** lookup panel; what the grid shows — the **2nd FX** column, the Timeline's **Cells** width, the **Keys** strip, the **Pitch** plot, the **Raw** hex-note toggle, the **Ghosts** and the Timeline's lane **Scope**s; the tools that open a dialog — **Panner…**, **To sample…** and **Retune…**; and the **Master** strip.
- **The main view.**
- **Command palette** — a context strip above the status bar showing the actions and documentation for the column under the cursor while recording.
- **Status bar** — file name, project name, which song is open if the project has several, dirty marker, a hint for the view you are in, and a link to these docs.

### Zooming the interface

**UI scale**, in [Settings](#settings) under **User interface**, scales the
whole interface, from 50% to 250%: the grids, the panels and the dialogs
together. It belongs to the computer and is nothing to do with any song.

The grids are **redrawn** at the new size rather than magnified, so a cell is as
crisp at 175% as at 100% — and clicking still lands on the cell you aimed at.
It is independent of the browser's own zoom (Ctrl+ +/−), which also works and
which this does not touch.

### Settings

The **Settings** tab (**Ctrl+,**) holds your own choices: how Microtone looks
and what it opens with. They belong to the computer, never to a song, and take
effect the moment you make them, except the Cues view's, which waits for the
next project. In a browser they are kept by that browser for
the site; the desktop app keeps them in a file, `config.toml`, in your
Microtone folder (`~/Microtone`, or `%USERPROFILE%\Microtone` on Windows),
beside your projects, so they are backed up and copied with them. Edit that file
only while Microtone is closed.

- **User interface**
  - **Language** — the language of the interface, changed at once. The manual is in English.
  - **UI scale** — the size of everything on screen (see [above](#zooming-the-interface)).
  - **Theme** — dark, dim, light or fancy: the theme Microtone starts in. **Fancy** opens a second row with the fancy themes: **Ember**, black stage gear lit by neon lamps, which is the one Microtone starts with, and **Airy**, the blue glass of the mid-2000s. The manual follows the choice, and the button at its top right offers the same five.
  - **Narrow arguments** — the instrument, the volume and the panning — their slide and fine-step symbols included — and the digits of both effects are set closer together, the digits in Motif Transport, as Impulse Tracker narrowed its track views, so more lanes fit across the Timeline and more panes across Patterns. The command letters and the notes keep their width. The preview below it shows a lane as it will look, the second effect included when that is on, and how many characters a lane takes.
  - **Second effect at the start** — every lane and pattern pane shows the second effect column when a project opens. The **2nd FX** button still switches it for the project in hand.
  - **Wavescopes at the start** — the Timeline starts with a wavescope in every lane header. The **Scope** button still switches them.
  - **Cues view at the start** — whether the [Cues view](#cues-f2) shows the picture of the song or text (pattern numbers) when Microtone starts and each time a project opens. It leaves the sheet on screen as it is. The switch in the view's header corner still changes it for the project in hand, and leaves this setting alone.
  - **Sample Lab in the Samples view** — the selected sample is shown in the whole [Sample Lab](#the-sample-lab) instead of a waveform, ready to edit, and **Edit…** goes. While it is on, the waveform does not show the live play cursors, or what the invert loop, funk repeat and the other sample modification effects are doing to the sample.
  - **Lay layered instruments open** — a layered instrument's **Layers** tab shows every layer's own editor below the layer list, instead of an **Edit…** button on each row; an instrument's release instrument is laid open below its **Release** group the same way.
- **Shortcuts** — which key does what: a preset, your own changes to it, and a file to carry them in. See [Keyboard shortcuts](#keyboard-shortcuts).
- **Audio** — the desktop app chooses its output here (see below). In a browser, the browser plays through the system's default output: the tab shows the rate and latency it opened, and how the engine reaches it.
- **Performance** — how the audio thread keeps up; on the desktop, the polyphony limit too (see below). The website plays 64.
- **MIDI** — the keyboards and the control surface, as the top bar's **MIDI** badge opens them.
- **Soundfonts** — **Minify every soundfont added**: every soundfont added to the [library](#soundfonts) from then on is minified as it comes in, exactly as **Minify…** would. That cannot be undone, so switch it off before adding a soundfont you want whole.

### Keyboard shortcuts

**Settings → Shortcuts** lists every command with its keys, and every key there can be changed. The keys named in this manual are those of the preset **Microtone Default**; the help popup (**?**), the tooltips and the status bar name the ones you have.

- **Preset** — the set to start from: Microtone's own, the keys of a tracker (Impulse Tracker, FastTracker II, OpenMPT, MilkyTracker or Renoise) or those of a workstation (Cubase, Logic Pro or Studio One). Each has that program's keys for everything it has a key for and Microtone can do. What it has no key for keeps Microtone's, unless the program uses that key for something else here. Its keys that would do nothing here, or something else, are left out. Impulse Tracker's and Renoise's also select as those trackers do, whole cells and never a single column of them, when you select with the keys. A tracker that goes round and round one pattern plays on from it here. In the workstations' presets the arrow keys are Microtone's own, as time runs down here and not to the right, and the single letters they use for **Mute**, **Solo** and **Record** (and for **Follow** in Cubase's and Studio One's) work with **Shift** too, because the letter alone is a note or a digit in most places. On a Mac, **Control** and **Command** are one key here, so the keys Logic Pro has on **Control** are mostly left out. Tabs whose F key the program needs are on the same F key with **Shift+Ctrl**.
- **Change a key** by pressing its button and then the new key, or several at once; **Add** gives the command another. Every key counts, **Esc** included, so click elsewhere, or **Cancel**, to leave it as it was. **Remove** takes the key away.
- **A key does one thing at a time.** If the new one belonged to another command, it is taken from that one, and the line under the command says so. Keys for different views, or for a block and for the cell, can be the same.
- **Restore**, beside a command you have changed, gives it the preset's keys back. **Restore all**, beside **Export…** once something has changed, does that for every command, after asking.
- **Hold to select** — **Shift** or **Alt** (FastTracker II's): held with a key that moves the cursor, it selects. Changing it swaps **Shift** and **Alt** in every shortcut that is one of them and an arrow key, your own included, and the list shows them as they are then: with **Alt** to select, the octave is on **Shift+↑** and **Shift+↓** and the instrument on **Shift+←** and **Shift+→**. Shortcuts of both keys and an arrow, such as **Shift+Alt+←**, and those of any other key, such as **Shift+Z**, stay where they are.
- **Find** narrows the list to the commands with that word in their name, or with that key: type `Ctrl+G` to see what it does.
- **Export…** saves the shortcuts as a file, and **Import…** reads one, for another computer or another person. It is plain text, and can be written by hand.

The website keeps your shortcuts in the browser. The desktop app keeps them in a file of their own, `shortcuts.toml`, beside `config.toml` in your Microtone folder; it is there once you have chosen something, and it is the same file that **Export…** writes. Every command is in it: take the `#` away from a line, write the keys you want with a space between them, and start Microtone again. Edit it only while Microtone is closed.

**Letters, digits and signs by themselves** type into the cells while you record, and the piano has its keys everywhere else. A command given such a key works where it does neither. The notes are not shortcuts: the [Keymap](#keymap-shift-f9) tab lays them out, and no preset changes them.

**Some keys never reach Microtone.** Browsers keep **Ctrl+T**, **Ctrl+N**, **Ctrl+W**, **Ctrl+Tab** and **Ctrl+PageUp** / **Ctrl+PageDown** for their tabs, and the list says so when you choose one; the desktop app gets them. Your system may keep a few more, such as **Alt+F4** or **Alt+F2**, so **Alt+F4**, which copies a block in FastTracker II and Renoise, is left out.

A few commands have no key until you give them one, or choose a preset that does: inserting a row and taking one out, in the cursor's lane or in every lane, or as many rows as are selected; clearing the whole cell; moving only the notes of a block up or down; the first and last row of the cue; an octave, an input step or a lane by its number; the instrument in the cell taken in hand, or the one in hand given to a block; the cursor's lane, or every lane, selected in this cue alone; opening a file, and saving under another name; and the tools of the [right-click menu](#the-right-click-menu).

| | Microtone Default | Impulse Tracker | FastTracker II | OpenMPT | MilkyTracker | Renoise |
|---|---|---|---|---|---|---|
| Play from the cursor | Enter | F7, Ctrl+F6 | Enter | F5, Ctrl+F6 | Shift+Enter | Shift+Space |
| Play from the start of the cue | Ctrl+Enter | F6, Ctrl+Enter | RightCtrl, RightAlt | F7 | Enter, Ctrl+Enter | Space, RightCtrl |
| Play from the start of the song | Shift+Enter | F5, Ctrl+F5 | Shift+Enter | F6, Shift+Enter | — | Shift+Enter |
| Stop | Space | F8, Space | Space | Esc, F8 | Esc | Space |
| Record mode | Space | Space | Space | Ctrl+Space, Space | Space | Esc |
| Play one row | Alt+Enter | 8 | Alt+Enter | Ctrl+Enter | Shift+Space | Enter |
| Timeline tab | F1 | F2 | Ctrl+X | Alt+P | Ctrl+Alt+X | F1 |
| Patterns tab | F3 | Shift+Ctrl+F3 | Ctrl+P | F3 | Shift+Ctrl+F3 | F3 |
| Cues tab | F2 | F11 | Shift+Ctrl+F2 | F2 | Shift+Ctrl+F2 | F2 |
| Samples tab | F4 | F3 | Ctrl+S | Alt+S, F4 | Ctrl+Alt+S | F4 |
| Instruments tab | F5 | F4 | Ctrl+I | Alt+N | Ctrl+Alt+I | F5 |
| File tab | F9 | F9, Ctrl+L | Ctrl+D | F9 | Ctrl+Alt+D | Shift+Ctrl+F9 |
| Open a file | — | — | — | Ctrl+O | Ctrl+O | — |
| Save | Ctrl+S | Ctrl+S | Shift+Ctrl+S | Ctrl+S | Ctrl+S | Ctrl+S |
| Save under another name | — | F10 | — | Shift+Ctrl+S | Shift+Ctrl+S | — |
| Undo | Ctrl+Z | Ctrl+Backspace, Ctrl+Z | Ctrl+Z | Ctrl+Z | Ctrl+Z | Ctrl+Z |
| First / last row of the cue | — | Ctrl+PageUp / Ctrl+PageDown | Home / End | Ctrl+Home / Ctrl+End | Home / End | Home / End |
| Next cue or pattern | Shift+Ctrl+Alt+↓ | Num+, Ctrl+Num+ | Shift+→, Shift+Ctrl+Alt+↓ | Ctrl+→, Num+ | Alt+↓ | Ctrl+↓, Shift+Ctrl+Alt+↓ |
| Next lane | Shift+Ctrl+→ | Alt+→, Shift+Ctrl+→ | Shift+Ctrl+→ | Shift+Ctrl+→ | Ctrl+→ | Shift+Ctrl+→ |
| Select | Shift+movement | Shift+movement | Alt+movement | Shift+movement | Shift+movement | Shift+movement |
| Select the lane in this cue | — | Alt+L | — | Ctrl+L | — | — |
| Copy | Ctrl+C | Alt+C, Ctrl+C | Shift+Ctrl+C | Ctrl+C | Ctrl+C | Ctrl+C |
| Cut | Ctrl+X | Alt+Z, Ctrl+X | Alt+F3, Shift+Ctrl+X | Ctrl+X | Ctrl+X | Ctrl+X, Alt+F3 |
| Paste | Ctrl+V | Alt+O, Ctrl+V | Alt+F5, Ctrl+V | Ctrl+V, Shift+Insert | Ctrl+V | Ctrl+V, Alt+F5 |
| Porous paste | Shift+Ctrl+V | Shift+Ctrl+V | Shift+Ctrl+V | — | Shift+Ctrl+V | Shift+Ctrl+V |
| Paste, pushing the rows down | Ctrl+P | Alt+P, Ctrl+P | — | Ctrl+Alt+V, Ctrl+P | Ctrl+P | Ctrl+P |
| Paste into what is empty | Ctrl+M | Alt+M, Ctrl+M | Ctrl+M | Shift+Ctrl+V | — | Ctrl+M |
| Duplicate the selection | Ctrl+D | Ctrl+D | — | — | Ctrl+D | — |
| Key-off | Shift+Z | Backtick, Shift+Backtick | CapsLock | = | 1, Backtick | CapsLock, A |
| Note cut | Shift+X | 1 | Shift+X | Backtick | Shift+X | Shift+X |
| Clear the column | Delete, Backspace | . | Delete | Delete, Shift+. | Delete | Delete |
| Insert a row / take one out | — | Insert / Delete | Insert / Backspace | Insert / Backspace | Insert / Backspace | Insert / Backspace |
| Notes one degree up / down | — | Alt+Q / Alt+A | Alt+F2 / Alt+F1 | Ctrl+Q / Ctrl+A | Alt+F2 / Alt+F1 | Alt+F2 / Alt+F1 |
| Previous / next instrument | Alt+← / Alt+→ | Ctrl+↑ / Ctrl+↓ | Shift+↑ / Shift+↓ | Ctrl+↑ / Ctrl+↓ | Ctrl+↑ / Ctrl+↓ | Num- / Num+ |
| Octave up / down | Alt+↑ / Alt+↓ | Num* / Num/ | Num* / Num/ | Num* / Num/ | Num* / Num/ | Num* / Num/ |
| Octave by number | — | — | F1…F7 (0…6) | Num0…Num9 (0…9) | F1…F8 (0…7) | — |
| Input step up / down | ] / [ | ] / [ | Backtick / Shift+Backtick | ] / [ | Ctrl+= / Ctrl+- | Ctrl+= / Ctrl+- |
| Mute / solo the lane | Shift+M / Shift+N | Alt+F9 / Alt+F10 | Shift+M / Shift+N | F10 / Ctrl+F10 | Shift+M / Shift+N | Shift+M / Shift+N |
| Insert rows in every lane / take them out | — | Alt+Insert / Alt+Delete | Shift+Insert / — | Ctrl+Insert / Ctrl+Backspace | Shift+Insert / — | — |
| Set the marker / go to it | Ctrl+B / Ctrl+J | Ctrl+B / Ctrl+J | Ctrl+B / Ctrl+J | Ctrl+B / Shift+Ctrl+B | Ctrl+B / Ctrl+J | — / Ctrl+J |
| Follow | — | ScrollLock | — | F11, ScrollLock | Ctrl+F | ScrollLock |
| Unmute all | — | Alt+Backslash | — | — | Shift+U | — |
| Mastering tab | F6 | Shift+Ctrl+F6 | Shift+Ctrl+F6 | Shift+Ctrl+F6 | Shift+Ctrl+F6 | F6 |
| Project tab | F7 | F12 | Shift+Ctrl+F7 | Alt+G | Shift+Ctrl+F7 | F7 |
| Settings tab | Ctrl+, | Ctrl+, | Ctrl+C, Ctrl+, | Ctrl+F1, Ctrl+, | Ctrl+Alt+C, Ctrl+, | Ctrl+, |

The workstations, where **Space** both plays and stops:

| | Microtone Default | Cubase | Logic Pro | Studio One |
|---|---|---|---|---|
| Play from the cursor | Enter | Space, NumEnter | Space, NumEnter | Space, Enter |
| Stop | Space | Num0 | Num0 | Num0 |
| Record mode | Space | Num*, Shift+R | Shift+R, Num* | Num*, Shift+R |
| Play one row | Alt+Enter | Alt+Enter | — | Alt+Enter |
| Timeline tab | F1 | F1 | Ctrl+1, F1 | Shift+Ctrl+F1 |
| Patterns tab | F3 | Shift+Ctrl+F3 | Ctrl+4, F3 | F2 |
| Cues tab | F2 | F2 | F2 | Shift+Ctrl+F2 |
| Samples tab | F4 | Ctrl+P | Ctrl+8, F4 | F10, F4 |
| Instruments tab | F5 | F11 | F5 | F6 |
| File tab | F9 | F5, F9 | F9 | F5, F9 |
| Open a file | — | Ctrl+O | Ctrl+O | Ctrl+O |
| Save under another name | — | Shift+Ctrl+S | Shift+Ctrl+S | Ctrl+Alt+S |
| Next cue or pattern | Shift+Ctrl+Alt+↓ | Shift+Ctrl+Alt+↓ | Shift+., Shift+Ctrl+Alt+↓ | Shift+Ctrl+Alt+↓ |
| Next lane | Shift+Ctrl+→ | Shift+Ctrl+→ | Shift+Ctrl+→ | ], Shift+Ctrl+→ |
| Paste | Ctrl+V | Ctrl+V | Ctrl+V, Shift+Ctrl+V | Ctrl+V |
| Porous paste | Shift+Ctrl+V | — | — | Shift+Ctrl+V |
| Paste, pushing the rows down | Ctrl+P | Shift+Ctrl+V | Ctrl+P | Ctrl+P |
| Duplicate the selection | Ctrl+D | Ctrl+D | Ctrl+R | Alt+D |
| Notes one degree up / down | — | — | Alt+↑ / Alt+↓ | — |
| Previous / next instrument | Alt+← / Alt+→ | Alt+← / Alt+→ | [ / ] | Alt+← / Alt+→ |
| Octave up / down | Alt+↑ / Alt+↓ | Alt+↑ / Alt+↓ | Num+ / Num- | Alt+↑ / Alt+↓ |
| Input step up / down | ] / [ | ] / [ | Shift+] / Shift+[ | Ctrl+] / Ctrl+[ |
| Mute / solo the lane | Shift+M / Shift+N | Shift+M / Shift+S | Shift+M / Shift+S | Shift+M / Shift+S |
| Insert rows in every lane / take them out | — | Shift+Ctrl+E / Shift+Backspace | — | Ctrl+Alt+I / Ctrl+Alt+D |
| Set the marker / go to it | Ctrl+B / Ctrl+J | Insert / Shift+N | Alt+' / Num1 | Insert / Shift+N |
| Go to a cue and row | Ctrl+G | Shift+P, Ctrl+G | Ctrl+G | Ctrl+G, Ctrl+T |
| Follow | — | F, Shift+F | Backtick | F, Shift+F |
| Unmute all | — | — | Shift+Ctrl+M | Shift+Ctrl+M |
| Mastering tab | F6 | F3, F6 | Ctrl+2, F6 | F3 |
| Project tab | F7 | F7 | Alt+P, F7 | F7 |
| Settings tab | Ctrl+, | F4, Ctrl+, | Ctrl+, | Ctrl+, |

**Num** is a key of the numeric keypad. In FastTracker II's and Renoise's presets the right **Ctrl** key, pressed and let go by itself, plays from the start of the cue, as does the right **Alt**, which on Patterns previews the pattern. **Duplicate** in Cubase and **Repeat** in Logic Pro leave what was there where it is, under the copy. A cell holds one thing, so here it is pushed down.

### The desktop app

Microtone also comes as an application for Linux, Windows and macOS. The
[About page](https://microtone.cc/about/#desktop) says where to get it, and
**Get the desktop app** on the website's welcome screen opens that page. It is
this same tracker in a window of its own, and it works without a connection.
A few things differ from the browser:

- **Its projects are its own.** The app keeps them apart from any browser's, so the File tab in each lists different projects. To move one across, **Export** it in one and open the `.taud` with **Open…** in the other — or save it to your online projects, which both can open.
- **Exports ask where to go.** A project, a WAV or a ZIP of stems opens your system's Save dialog instead of landing in Downloads.
- **Closing the window asks first** when the open project has unsaved changes, as closing a browser tab does.
- **It updates itself.** A few seconds after it starts, a note in the corner says when a new version is out. **Download** fetches it; then **Restart now** installs it at once, and **When I quit** leaves it until you close Microtone.
- **The manual opens beside it** in a window of its own, and links to websites open in your browser.
- **Audio and settings.** Settings → **Audio** chooses the output: the audio system, the device, the sample rate and the buffer. The rest of the [Settings](#settings) are the website's, kept in `config.toml` in your Microtone folder, and the [keyboard shortcuts](#keyboard-shortcuts) in `shortcuts.toml` beside it.
- **It converts much faster.** Importing a module or a MIDI file, and adding soundfonts and folders of SFZ or EXS24 instruments to the [library](#soundfonts), run in native code instead of the web page's: a soundfont of 150 MB is ready in about two seconds, and one too large for a browser works too.
- **It can sound more at once.** Settings → Performance → **Polyphony** sets how many voices may sound besides each lane's own — the notes a New Note Action leaves ringing, a layered instrument's further layers (an FM rack counts as one, however many operators it has): 64 to 2048, starting at 256 (the website plays 64). Past the limit the oldest is faded out. Exports from the app use the same limit.
- **Online projects sign in through your browser.** **Sign in with SceneID** on the File tab opens your usual browser at microtone.cc; sign in there (if you already are, there is nothing to do) and it hands you back to Microtone — the browser may ask whether to open it. The app then stays signed in until you sign out, separately from the browser.

### Microtone Touch

[Microtone Touch](https://touch.microtone.cc/) is Microtone's sketchpad for
phones and tablets: an isomorphic keyboard or a stack of pianos, in 4- to 53-tone
equal temperaments, Bohlen–Pierce, the twelve lü or any moment-of-symmetry
scale, eight lanes of preset instruments, and a pattern grid cut down to notes
and a handful of effects. The welcome screen and **About** link to it.

- **The piano** in its layout picker is one keyboard above another, each an octave above the one below, with the tuning system's natural notes on the white keys. Where a step holds more than one note, as in 31-TET, its black key is split across, the lower note at the front. A scale with more notes than the screen has room for carries on from the left end of the next keyboard up. It works in 12-TET, in every tuning system up to 31 notes that names at least four natural notes, and in every moment-of-symmetry scale.
- **Temperament… → Moment of symmetry…** builds such a scale: choose the interval it repeats at, its large and small steps, their sizes and the mode, and the sketch moves to the equal tuning they make, spelled in [the scale's own notation](#a-mos-scale-s-own-notation). A sketch written in one opens in the tracker with that notation.
- **A sketch comes over through your online projects.** Save it online in Touch, signed in with the same SceneID account, and it is listed under **Online projects** on the File tab; opening it there makes it an ordinary project. Touch can also give you a sketch as a `.taud` file, which **Open…** reads like any other.
- **On a phone, microtone.cc opens Touch.** A link that brings a song with it opens the song player instead. **Open the tracker** — in Touch's menu, on its start screen, or in the player — takes you to the tracker, and that phone keeps opening the tracker until you follow a link to Touch from it.
- **Tablets are not sent anywhere**: an iPad or an Android tablet opens the tracker, with Touch a link away.

## Views

| Key | View | Purpose |
|---|---|---|
| **F1** | Timeline | The whole song, all lanes — main editing view |
| **F2** | Cues | The order list and flow commands |
| **F3** | Patterns | Single-pattern editor with bulk tools |
| **F4** | Samples | The sample pool: waveforms, DSP editing |
| **F5** | Instruments | The instrument bank: envelopes, zones, layers |
| **F6** | Mastering | The delivery chain and its meters |
| **F7** | Project | Song properties, tuning, song list |
| **F9** | File | Browser storage, import/export |
| **Shift+F9** | Keymap | What the jam keys play — the isomorphic keyboard |
| **Shift+F5** | Articulations | The project's own effect commands, `a` to `z`: chords, arpeggios, rhythms, echoes |
| **Shift+F6** | Calculator | Numbers, intervals, chains, chords, vals and temperaments, worked out beside the song |
| **Shift+F7** | Motif | A song written as a program, and the build that makes it |

### Value controls

Every number field and dropdown in the panels is a value between two buttons:

    ┌─┬───┬─┐        ┌─┬───┬─┐
    │–│123│+│        │◄│abc│►│
    └─┴───┴─┘        └─┴───┴─┘

- **`–` / `+`** step the number, **`◄` / `►`** move through a list; hold either and it repeats, faster the longer you hold. An arrow greys out at the end of its list.
- **The middle is a real field.** Click it and type, or use **↑ / ↓** on a number; click a dropdown and its full list opens. The value sits centred between the two buttons, and shuffles left only when it is too long for the box — so what gets cut off is the end of it, never the start.
- **Hex is understood everywhere a number is.** Type `$FF` or `0xFF` into any spinner and it becomes 255 — handy when the annotation beside the field, the effect argument you are matching, or the pattern you are reading it off is written in hex. The box settles on the decimal it landed on, and `–` / `+` step from a hex value just as readily. A sign goes in front of either spelling (`-$10`). Anything that is not a number at all leaves the field as it was rather than quietly becoming zero.
- **Pitch fields also take cents, ratios and monzos.** Wherever a field holds an interval or a detune — an instrument's detune, a layer's or an FM operator's, the notation maker's cents, the chord maker's raw offset — you can type it the way you think of it: `700c` for 700 cents, `3/2` (or `3:2`) for a just fifth, `-5/4` for a major third down, `[-1 1>` for the fifth again as a monzo, or `$100` / `0x100` in hex. A plain number still means whatever the box shows, cents in a cents box. These fields hold the 65536 steps per octave the note column does: hex counts those steps (`$095C0` is the fifth, `$100` a 256th of an octave), and cents, ratios and monzos go straight onto the nearest of them, so `5/4` lands within 0.002 cent of a just major third.
- **A monzo** writes a ratio as the powers of the primes 2, 3, 5, 7, 11 and so on, in that order, between `[` and `>`: `[-1 1>` is 2⁻¹ × 3 = 3/2, `[-2 0 1>` is 5/4, `[-2 0 0 1>` is 7/4 and `[0 0 -1 1>` is 7/5. Every number is a whole one, and zeros at the end change nothing: `[-1 1 0 0>` is still 3/2. Commas may stand between the numbers and `⟩` may close it, so one copied from the Xenharmonic Wiki can be pasted as it is, and a minus sign in front of the bracket goes down by that interval. It works wherever a ratio does, and saves the long division when a comma has hundreds of factors.
- **Some fields read in one unit and step in another**, because the file stores something else. An envelope segment shows **seconds** and steps one storable length at a time; a metainstrument layer's mix shows **decibels** and steps one mix level, with the raw byte beside it; a layer's detune shows **cents** and steps a whole degree of the song's own notation; A **pitch** — a fixed pitch, a layer's or a zone's pitch range, the pitch-pan centre — reads as its count of 65536-TET steps in hex (`$50000` is C4, never with a point), takes the same count as a plain decimal (`327680`) or a note name (`C-4`), and steps a degree of the song's notation. The top of a range is the last step inside it: a note name or a step lands on the last of the sixteen steps its note word names (`C-4` as a top is `$5000F`), and a typed number is taken as it stands. An instrument's **detune** reads in **cents** and steps the same way; the **sample pointer** reads in hex; and in SoundFont filter mode the **cutoff** reads in **Hz** (and takes `1.2k`) and steps a semitone, while the **resonance** and an Advanced Edit zone's **attenuation** read in **dB**. Typing works in whatever the box shows, and the value settles on the nearest one the file can hold.

### Several views at once

**F8** (or the **⊞** button at the end of the tab strip) splits the screen in
two, and every pane carries its own set of the nine tabs — Timeline against
Patterns, a pattern against the instrument it plays, the Cues list against the
song it orders. Each half can then be split once more, across the first split,
for three panes or four.

- Which way it splits follows the shape of the screen: side by side while it is wider than tall, one above the other otherwise. Turning a tablet on its side re-splits it the other way by itself.
- **Splitting a half**: once the screen is split, each pane that has its half to itself shows a second **⊞** beside its **✕**; it (or **Ctrl+Shift+F8**) divides that half the other way. Side-by-side halves divide top and bottom, stacked halves left and right — so splitting both makes a two-by-two grid.
- **Drag a seam** between panes to give one more room; double-click it to even them up again. The seam inside a half moves only that half's two panes.
- The pane you last clicked in has the keyboard — its active tab is the one in the accent colour. **Shift+F8** moves to the next pane, going through one half and then the other.
- **Any number of panes can show the same view**: two Timelines scrolled to different bars of the song, two Patterns views, two of anything. Each is a copy of its own, with its own scroll position and its own selection, and all of them edit the one document — a change in one shows up in the others at once. (**F1**–**F7** and **F9** change the tab of the pane you are working in, just as clicking its tab does — even when another pane already shows that view.)
- **Each pane has its own Follow.** The **follow** lamp in the top bar shows and switches the Follow of the pane that has the keyboard, so with two Timelines on screen you can switch it off in one and leave it on in the other: one scrolls with the music, the other stays on the place you put it, whichever one you are working in. A new pane starts with Follow on.
- **Each Timeline has its own Cells width**: one can show full cells while another shows the whole song in mini. The **Cells** button shows and steps the width of the Timeline you are working in (while the keyboard is in another view, the Timeline you used last); a new Timeline starts on the width you chose last.
- **Ctrl+G** (Go to) moves only the Timeline you are working in; another Timeline stays where it was.
- **F8** again, or the pane's **✕**, closes the pane the keyboard is in; the others close up to fill the gap, each keeping its view — including which bar it was scrolled to, so closing the pane you are working in leaves the others where they were. When a half loses its last pane, the other half's two panes become the two halves.
- The master strip (see [Timeline](#timeline-f1)) stays where it is down the right-hand edge, beside every pane, and is on screen whenever *any* pane shows the Timeline.
- The Instruments view's **Mixing** tab can meter two chains at once; with the tab open in more panes than that, the extra ones show their meters at rest until one of the others closes the tab.

## Timeline (F1)

The Timeline unrolls the entire song: every lane side by side, every cue
stacked vertically. The left gutter — the *trough* — shows `cue:row` and selects
whole song rows; lane headers carry
live VU/pan meters, the lane's current pitch, the lane's own volume and position,
and the name of the pattern while playing.

### What a lane header tells you

Top to bottom: the lane number, the note and instrument sounding on it right
now, and the number of the pattern playing there; then the **VU** and **pan**
strips; then the lane's own two settings; then the pattern's name.

The bottom pair are the **lane axis** — what the pattern's own commands have
left on this lane, as opposed to where the note currently sounding ended up.
They are written as the cell that would put the lane where it already is, so
what you read is what you would type:

- **`M` `$xx00`** — the lane volume.
- **`S` `$8aaa`** — the lane's position, in a stereo or planar song.
- **`X` `$eeaa`** — the same in a spatial song, where it carries the height too.

A setting the song has never MENTIONED is drawn grey, so the lanes it has
something to say about are the ones that catch your eye. That is not the same
as "still at its default": `M` `$3F00` sets full volume and `S` `$8080` sets
dead centre, which are the values a lane starts at anyway — write either and
the header colours it, because you said so. Both keep reading while the lane is
silent, which is the point: an `M` `$2000` twenty rows back is still in force,
and no amount of staring at a meter will tell you so.

The strips carry the same two readings as marks — a notch on the VU where the
lane volume caps it, and a tick on the pan strip where the lane sits before the
note's own panning offsets it.

**Scope** in the toolbox adds a small oscilloscope to every lane header: the
lane's own sound, in mono — its note, the further layers of a layered
instrument and the notes it has left ringing, added up as the mixer adds them,
before the lane's effect rack. It is there to find out what a lane is really
doing, so it draws every sample of the last ten milliseconds or so, scaled to
fill the scope whatever the lane's level (the VU shows that). The trace is
lined up on a rising edge, at a level halfway between its lowest and highest
point, so a steady tone stands still; the small triangles at the top and
bottom mark where that edge is put. It starts in the middle: turn the wheel
over a scope, or drag across it, to move the triangles and look further back
or ahead of the edge. Where a sound crosses that level upwards more than once a
cycle, the scope keeps to the edge that makes its trace look most like the one
before, so it holds still rather than flicking between them; the scale rises
at once and eases down. A lane with nothing sounding shows a flat line, and
opening another song clears every scope and centres its triangles again.

### Reading a cell

Each cell is five columns:

```
 C--4   01   FF   80  A0F00
└note┘└inst┘└vol┘└pan┘└─fx─┘
```

- **Note** — the pitch in the song's notation (or a sentinel symbol: `===` key-off, `^^^` cut, `~~~` fade, `~^~` fast fade, `I·0`–`I·F` interrupt marker). Notes that don't sit on the current pitch table are shown snapped to the nearest degree and painted **yellow**. The narrow cell in front of the note is blank; with the toolbox **Raw** toggle on it holds the octave digit of the five-digit hex pitch, and the four cells after it the rest (`5` `0000` is C4). In raw mode you type all five digits.
- **Instrument** — two hex digits, `01`–`FF`.
- **Volume** — a **symbol** cell + two hex digits. The symbol says what the column *does*; the digits are its argument.
- **Pan** — the same shape, with sideways symbols (00 = left, 80 = centre, FF = right in a stereo song; a surround song's column is an angle, see [The pattern cell](#the-pattern-cell)). It pans the *note*, not the lane — see [Note volume vs lane volume, note pan vs lane pan](#note-volume-vs-lane-volume-note-pan-vs-lane-pan).
- **Effect** — a base-36 opcode letter and a 16-bit argument in four hex digits. See [Effect commands](#effect-commands).

#### The volume and panning symbols

| Symbol | Volume | Panning | Argument |
|---|---|---|---|
| *(blank)* | set the volume | set the panning | volume 00–FF; panning as the song reads it |
| ˄ / ˅ | slide up / down, once per tick | — | 00–FF |
| ˃ / ˂ | — | slide right / left, once per tick | 00–FF |
| **+** / **−** | fine (one-shot) rise / drop | fine step right / left | volume **00–7F**, panning 00–FF |
| `···` | nothing — the column is empty | | |

Full volume is **FF**, i.e. 255. An imported tracker song's volumes, which run
0–64, are scaled onto it — 64 arrives as FF — so the song keeps its full
dynamic range.

In a **surround song** the panning column carries a full-circle angle, and in a
spatial one a height as well. See [The pattern cell](#the-pattern-cell).

A fine slide happens once on the row rather than every tick, so its argument is
just a magnitude (00–7F for volume, 00–FF for panning) and the **+ / −** symbol carries the direction. Setting
a fine slide's argument to zero empties the cell, since "shift by nothing" and
"no command" are the same thing.

### Narrow cells

A full cell is twenty-odd characters wide, so a screen shows a handful of
lanes. To **watch** a song on 32 or 64 lanes whole, press **Cells** in the
toolbox: it steps through four widths (right-click it to step back), and this
browser remembers the one you left it on. With two Timelines on screen, each
has its own width, and the button steps the one you are working in.

- **Cells: full** — every column, as above.
- **Cells: 2 slots** — the first slot shows the note and instrument, or, on a row without them, the effect (then the second effect, when the lane shows one); the second slot shows the volume, or, without one, the panning.
- **Cells: 1 slot** — the first slot alone. The lane headers lose the row with the lane's own volume and position, which no longer fits.
- **Cells: mini** — no text at all: every row a few pixels high and every lane narrow, to see the shape of the whole song at once (see [Mini Mode](#mini-mode)).

In both narrow widths the lane header keeps the lane number, the pattern
number, the meters and the note sounding now, which moves down to where the
pattern name was; the name is still in the Cues view.

They are made for watching, but you can still type into them: what you type
goes to the column the slot is **showing** on that row, and into an empty slot
it goes to the note, or to the volume. Arrow up and down and the cursor stands
on whatever each row shows, then comes back to the column you put it on when a
row shows that column again.

A block selection here is made of **slots**, not columns: drag across, or
use Shift with the arrows, and the block covers the first slot's field (the
note or effect), the instrument, or the second slot (the volume or panning),
or any run of them. A slot stands for everything it can show, so a block over
the first slot's field takes the notes **and** the effects of its rows — Delete
clears both, and a copy carries both — while the instruments beside them stay.
Ctrl+A, Shift+click and the row numbers still select whole cells.

#### Mini Mode

**Cells: mini** shrinks each row to a few pixels and each lane to a narrow
strip, so a screen holds hundreds of rows of every lane. What you see is the
**pitch plot** — the melody's contour, joined from note to note, with its
register tab — drawn whether the **Pitch** switch is on or not, since it is
the one thing a row this small can show. To its right each row has a mark for
every column it writes: a key-off, cut, fade or interrupt marker, a volume, a
panning, an effect, each in its column's colour (grey where a ditto or a slide
puts it there). Each cue's number stands at its first row in the left margin,
and the playhead and the cursor are bands across the rows.

Mini Mode is for looking, not typing: a click puts the cursor on that row and
lane, the wheel scrolls, and keys move the cursor, but nothing you type goes
into a cell. Step **Cells** on to a wider cell to edit there.

### Navigation

| Key | Action |
|---|---|
| **← → ↑ ↓** | Move the cursor (left/right walks the sub-columns) |
| **Tab / Shift+Tab** | Next / previous lane (jumps to the note column) |
| **PageUp / PageDown** | ±16 rows |
| **Home / End** | First / last row of the song (on Cues, its first / last cue) |
| **Ctrl+G** | Go to a `cue:row` (cue in hex) |
| **Ctrl+B** / **Ctrl+J** | Set or clear the marker on the cursor's row / go to it ([below](#the-marker)) |
| **Ctrl+`** | Scrub mode: the rows ↑ ↓ move onto are played ([below](#scrub-mode)) |
| **Ctrl+F** | Find cells by what they contain ([below](#find-ctrl-f)) |
| **wheel / Shift+wheel** | Scroll rows / lanes |

### Mute and solo

In navigate mode (record **off**), **Shift+M** mutes and **Shift+N** solos the
cursor lane; pressing solo again unmutes everything. On a keyboard layout that
leaves the bottom row free, plain **M** and **N** do it (see
[The bottom row](#the-bottom-row)). With the mouse: click a
lane header to mute, **Ctrl+click** (⌘+click) to solo. Mutes are per-song
and cleared when a file loads.

### The right-click menu

Right-clicking a lane — its header, or any row down its column — opens a
palette of icon buttons. The mouse is not the only way in: **`\`** opens the
same menu over the cell the **cursor** is on, and on a touch screen **pressing
and holding** opens it under your finger. See
[Opening it without a right button](#opening-it-without-a-right-button).

Where Microtone has no menu to show, a right click does nothing. Text boxes and
selected text have the usual one, with Copy and Paste.

| Item | Action |
|---|---|
| **Copy** / **Cut** | Only with a block selected — the same as Ctrl+C / Ctrl+X |
| **Paste** | Only on a cell that has a pattern, with something on the clipboard |
| **Porous paste** | Beside *Paste*: the same paste, but the clipboard's empty cells leave what is under them alone — the same as Shift+Ctrl+V |
| **Lane left** | Insert an empty lane *before* this one |
| **Lane right** | Insert an empty lane *after* this one |
| **New pattern** | Where the cue leaves a lane empty: point the slot at a new pattern and put the cursor there. The number is the one **Renumber patterns** would give it: the next free number after the lane's own highest, or — on a lane with no patterns yet — a round number after the lanes to its left; it never lands among another lane's patterns, and when the lane has no room left it starts a run of its own after every number in use. Over a block it fills **every** empty slot the block covers, one fresh pattern each, lane by lane, leaving the slots that already have one alone |
| **Delete pattern** | Where the cue has one: empty the slot — and delete the pattern itself when nothing else in the song still plays it |

A **second row** underneath carries the Patterns-view edit tools, aimed at the
column you clicked (or, with a block selected, at the columns the block covers):

| Column | Tool |
|---|---|
| Note | **Transpose** — the same notation-aware shift as the Patterns toolbar |
| Instrument | **Instrument** — replace instrument numbers |
| Volume | **Volume** — rescale volumes |
| Panning | **Panning** — widen / narrow / shift; a **Panner** cell sits beside it, opening the same dial as the toolbox button |
| Effect | five much-used effect commands: **G** Tone portamento, **H** Vibrato, **D** Volume slide, **E** / **F** Pitch slide down / up. Picking one writes the opcode and leaves the argument alone; everything else is in the command palette at the foot of the screen. **Arpeggio…** and **Set BPM…** sit beside them. |

**Delete pattern** empties the slot: this cue simply has no pattern on that
lane any more. Over a block it empties every filled slot the block covers and
skips the empty ones. What becomes of the pattern *itself* is decided by
**sharing** — one other cues still play is left exactly as it was, and one the
selection was the last user of is deleted with the slot, freeing its number for
the next **New pattern**. Nothing is renumbered, so every other cue in the song
goes on meaning what it meant, and one **Ctrl+Z** brings back both the slot and
the pattern.

**Interpolate** appears whenever the columns in play are ones it can fill in —
one of note / volume / panning / effect, or volume and panning together — and
draws a curve between the values the block already holds. See
[Interpolate](#interpolate).

**Fill with effect…** appears on a block in one effect column: pick an effect
and type its argument, and every cell of the block gets that effect and
argument in one undo step — `(none)` clears them. The quick effects beside it
change only the effect letter and keep each cell's own argument.

**Arpeggio…** works out the arpeggio command for you: type how far above the
note the second and the third note are, and it writes the `J` that plays the
three in turn, one a tick. Each box takes any of these:

| Typed | Means |
|---|---|
| `7` | Seven steps of the notation the note is written in (semitones in 12-TET) |
| `386c` | Cents |
| `5/4` | A ratio |
| `[-2 0 1>` | A ratio as a monzo, the powers of 2, 3, 5 and so on: 5/4 again |
| `$5550` | 65536-TET steps, in hexadecimal |
| `0` | The note itself |

The cents beside each box are what the command really plays, and the command
stands under them as you type: `4` and `7` in 12-TET are `J $0555` with
`: $0955`. That takes both effect columns, so the second one is brought out if
it was hidden. In 1-, 2-, 4-, 8- and 16-TET, steps fit the short form, `J $0509`
for `5` and `9`, which takes only the column you clicked. An arpeggio can only
go up from its note, so an interval below it is refused.

On a block it goes into every cell the block covers, notes or no notes, and the
dialog says how many other commands it would replace. The block may cover other
columns too, as long as it reaches an effect column; only the effects are
written. Steps are counted from the note each cell sounds, its own or the last
one above it, so in a scale with unequal steps the cells can get different
commands. Opened on a cell that has an arpeggio, the boxes start from its
intervals.

A row with an [interrupt marker](#interrupts) needs care, since a `:` there is
the number the interrupt sends. The long form gives it a new one, and the short
form takes away one it had. The dialog says in red how many interrupts that
changes, before anything is written.

**Set BPM…** works out the tempo command for you: type a tempo from 26 to 1048
BPM and it writes the `T` command that sets it — `T $6400` for 125 BPM,
`T $FF64` for 380. The dialog shows the command as you type. It starts from
the tempo the cell already sets, or from the song's own. On a block it goes into
every cell, though one is enough: the whole song keeps the tempo until the next
`T`.

**Find & Change** closes that row whatever column you opened it on — it is the
general case of the tools beside it and has no column of its own. See
[Find & Change](#find-change-advanced-pattern-edit).

**To sample** sits just before it once a block is selected (in the Patterns
editor, always: there it takes the whole pattern when nothing is selected) and
renders the block into a sample that one note then plays. See
[To sample](#to-sample).

Each tool acts on the **selected block** — which on the Timeline may span
lanes and cross several patterns — or on the single cell you clicked when
nothing is selected, in one undo step either way. The Panner reads its starting
position off the block's first cell and writes its answer to every cell in it,
which is what a `Z` slide wants anyway: it has to be re-issued on every row it
moves over. A selection covering several
columns offers one tool per column but never the effect palette: picking an
effect is a write, not a transform, and stamping one across a band that merely
happens to include the effect column is never what was meant. **Arpeggio…** is
the one exception, since it asks before it writes.

The **Cues** view has the same menu — a column there is a lane too — except
that *Paste* needs no pattern under it, because a cue cell holds the pattern
*number*. The Cmd1/Cmd2 columns belong to the cue rather than to any lane, so
they have a menu of their own: the clipboard over the command words, and *Set
command…* — *Fill with command…* once a block of them is selected. The **Patterns** editor has the clipboard
half only: a Taud pattern is a single lane, so there is no lane to insert
one beside. There, right-clicking focuses the column you pointed at first, which
is what lets you *Copy* in one column and *Paste* into another. Its second row
is the same as the Timeline's. The Cues grid has no second row at all — it holds
pattern numbers, not note cells.

#### Opening it without a right button

A touch screen has no second mouse button, and neither does a keyboard — so the
menu has two other doors, and both open the same one:

- **`\`** opens it over the **cursor**, not over wherever the pointer was left. The cells are walked with **←** and **→** (and **Home** / **End**), **↑** and **↓** step between the menu's two rows, and **Enter** picks the one with the ring round it. **Esc** closes it. Boards with a dedicated **menu key** can use that instead, and so does **Shift+F10**.
- **Press and hold** opens it under your finger. A ring travels round what the menu will be about — the block you pressed inside, or the single cell, row band or lane header you pressed on — and the menu opens when the ring closes. Slide your finger before then and the press goes back to being a drag, which is how a block is selected on a touch screen; let go early and nothing happens.

Holding the **left mouse button** deliberately does nothing: the button that
opens the menu is right there, and a held click is how a block is dragged out.

Inserting slides the lane and everything to its right one place along. The
song's lane count is fixed at 32 or 64, so the last lane falls off the
end — you are asked first if it is carrying anything. Cue commands (pattern
length, halt, jump) stay on the lane they were written on and are never moved
by the shift. The whole insert is one **Ctrl+Z**.

### The row trough

The numbered gutter down the left addresses **song rows** rather than cells, so
it selects and edits whole rows. Drag it to select a band of rows across every
lane (**Shift+click** extends one); right-click it for the row commands:

| Item | Action |
|---|---|
| **Rows above** / **Rows below** | Insert blank rows before or after the band, asking how many first — the whole song below slides down |
| **Delete rows** | Take the selected rows out of the song; the whole song below slides up to close the gap |
| **Patterns above** / **Patterns below** | Insert an empty pattern on every lane — a blank cue as long as the one you clicked — without moving anything |
| **Split here** | Cut the cue in two at the clicked row, without moving a note of the song |
| **Cut here** | The same cut, with the whole song below it re-barred to follow |
| **Row highlights** | How many rows to a beat, to a bar and to a sub-beat |
| **Cue highlights** | The same three numbers for the cues the band covers alone |

Insert and delete act on the **whole song**, every lane at once, in one
**Ctrl+Z**.

A row here is a row of the *song*, not of a pattern, and the cue boundaries stay
where they are: the music **slides through** them. Delete four rows in the middle
of the second cue and the first four rows of the third cue move up into it, the
fourth cue's move into the third, all the way down, and the song ends four rows
earlier than it did. Every cue keeps the length it had — only the last one is
shorter — so a bar line drawn by a cue boundary stays put while the notes move
past it. Insert is the same in reverse, with the rows pushed off the bottom
landing in the last cue, or in a new one when it is already full.

That is what makes these two the expensive commands. Every pattern from the edit
to the end of the song now holds a different stretch of music and has to be
rebuilt — and where a pattern is **shared**, the sharing decides what happens to
it: one that another cue still plays whole is left exactly as it was and the
edited cue gets its own copy, so a shift never moves notes in music it did not
pass through. Lanes that were playing the same pattern at the same point go
on sharing one; the numbers the rebuilt cues let go of are used again rather than
left behind, so a shift costs roughly as many patterns as it frees. Cue commands
follow too — pattern lengths track the new lengths, and jumps still point at the
music they were aimed at.

Two edits avoid all of that, because they mean exactly the same thing as plain
cue surgery and are taken as such: **deleting a whole number of cues** (select
from one cue boundary to another) simply drops them from the order list, and
**inserting at a cue boundary** simply adds a blank cue. Neither touches a
pattern. **Patterns above / below** is the third of them, and the one to reach
for when what you want is a blank bar: it costs nothing, changes no pattern, and
leaves every bit of sharing alone.

**Split here** is the other direction: it puts a cue boundary where there wasn't
one. The cue you clicked keeps the rows above the split, and everything below
them moves to the top of a new cue right after it — so a 64-row cue split at row
20 becomes a cue of 20 rows followed by one of 44. Nothing is moved and nothing
is lost: the song is the same length and every row plays exactly where and when
it did. What changes is the grid, which is what you want when a section really
begins part-way through a pattern, or when a 64-row cue has grown into two ideas
that want their own bar lines, their own lengths and their own jumps.

The rows above the split keep the cue's own patterns, sharing and all — a shorter
cue simply stops reading them earlier — so a pattern another cue still plays
whole is never disturbed. Only the rows below it need patterns of their own,
since they now have to start at row 0 of one; lanes that were sharing a
pattern go on sharing the copy. Anything the cue did at its END — a **halt**, or
a jump — moves down to the new cue, because that is where the end of the music
now is. Splitting on a row that already is a cue boundary is offered greyed: the
split you are asking for is the one already there.

**Cut here** makes the same boundary, then **re-bars everything below it**. The
new cue takes the cut cue's own full length rather than just what was left over,
the cue after it keeps the length it had, and so on down the song — so a song of
64-row cues cut at row 20 reads 20, then 64, then 64, with the song's last cue
20 rows shorter to make up the difference. Nothing is moved and nothing is lost
here either: the music plays exactly when it did, and the cue count grows by one
just as a split's does. What changes is where every bar line below the cut falls.

That makes it the expensive one. Each cue under the cut now holds a different
stretch of music — its events pulled up, its end topped up out of the cue after
it — so every pattern from the cut to the end of the song is rebuilt, under the
same sharing rules as **Delete rows**: a pattern another cue still plays whole is
copied rather than moved, lanes playing the same music go on sharing one, and
the numbers the rebuilt cues let go of are used again. Reach for **Cut here**
when the music turns out to be written a few rows out of step with the bar lines
and you want the whole song re-barred from that point; reach for **Split here**
when you only want one section to end early.

**Row highlights** are the song's own **rows per beat** and **rows per bar**,
4 and 16 unless the file says otherwise. They only decide how the Timeline and
Patterns grids are banded; nothing about playback reads them. The same
numbers are on the [Project](#project-f7) tab.

**Rows per sub-beat** adds a third, fainter band inside the beat. It is counted
from the first row of **each beat**, so it can mark a swung off-beat as well as
an even division. In a song with 12 rows to a beat:

- **8** marks the off-beat of a triplet swing, and **7** that of a lighter one.
- **6** marks the straight half of the beat.
- **4** marks the triplets, and **3** the four quarters of the beat.
- **0**, which every song starts with, marks nothing.

A cue in another metre — a bar of 3/4 in a song in 4/4, a passage in triplets —
can have highlights of its own: **Cue highlights** on the row menu, or on the
command columns' right-click menu in the [Cues](#cues-f2) view, sets them for
every cue the band or block covers, and unticking **Highlights of its own**
gives them the song's again. Leave a number as the song's and only the others
change; a sub-beat of **0** there is none for those cues, whatever the song's is.
The Patterns view bands a pattern by the first cue that
places it. They are saved with the song.

### The marker

**Ctrl+B** puts the song's marker on the cursor's row — a notch at the edge of
the row trough — and on the marked row takes it away; **Ctrl+J** takes the
cursor back to it (and playback with it, if the song is playing). A control
surface's **Marker** and **Nudge** do the same. The marker is saved with the song.

### Where the song is: cues and rows, or bars and beats

The display in the top bar shows where playback stands, as cue and row in
hexadecimal: `$001A:3F` is row `3F` of cue `1A`. Click it and it counts in bars
instead, written *bar.beat.row*: `012.03.02` is the second row of the third beat
of bar 12. Beside it are the tempo and the speed the song is playing at. Bars and beats
are counted from the row highlights, each cue by its own, and start afresh at
every cue as the grids' banding does. The choice is the song's, saved with it,
and a control surface's display and its **BPM/Time** (Timecode/Beats) button follow it.

### Scrub mode

**Ctrl+`** switches **scrub mode**, and the **scrub** lamp in the top bar's
display is lit while it is on (click the lamp to switch it too). While it is on, every row the **↑** and **↓**
keys move the Timeline's cursor onto is played: hold the key and the song plays
past under the cursor, a row at a time, and stops when the cursor stops. On a
control surface, **Scrub** switches the mode and the **jog wheel** scrubs. A song
already playing is left alone.

### One row at a time

**Alt+Enter** plays the cursor's row and no other, and moves the cursor down to
the next. Every lane is heard, at the volume, the position and the tempo the song
has there, and the row's notes ring on after it, echoes and reverb included, until
the next row takes their lanes or they have died away. Press it again and again to go
through a passage by ear, a chord at a time, or hold it down. **Space** silences
what is still ringing. In Patterns it plays the row of that pattern alone.

Impulse Tracker has it on **8**, OpenMPT on **Ctrl+Enter**, MilkyTracker on
**Shift+Space** and Renoise on **Enter**, and their
[presets](#keyboard-shortcuts) do too.

### Picking up an instrument

Turn on the **Instruments** lookup panel in the toolbox — a
floating list of every top-level instrument; click one to select it.
Scrolling on the **Inst** cell on the top bar also changes selection.

### The master strip

The panel down the right-hand edge of the Timeline is where you check the mix as
a whole: a stack of vectorscopes over a meter and a fader. It is shown by
default; the **Master** toolbox button (and the ✕ in its corner) hides the whole
strip, and while it is hidden it costs no processing at all.

It answers a different question from the [Mastering](#mastering-f6) tab. The
strip asks *where is the energy in the room?* while you write, and follows the
song's surround model; the tab asks *what is going into the file, and what did
the chain do to it?* and is about delivery. They are separate panels with
separate meters, and both are only on while you are looking at them.

**The panels.** A scope panel is a fixed size — its chooser, a square dial and a
correlation bar — so how many of them you get is a question about your screen:
two by default, more on a tall window, fewer on a short one. There is no
arbitrary limit; the ceiling is simply one panel per view the song has — all six
on a spatial song, two on a stereo or planar one, since a third could only
repeat what the panel beside it is already showing. Each panel's
chooser picks what it shows, and its last entry, *Hide this panel*, drops **that
panel** (the strip stays). **+** in the header adds one back whenever there is
room, and hands it a view none of the others is using. A panel set to a view the
current song cannot express — a height view on a song that is not spatial —
simply waits: it is not drawn, it does not turn into a second copy of another
panel, and it comes back as itself the moment you open a song that has that
axis.

The **divider** above the meter is the same control by another name: a scope
panel is a fixed size, so where the divider sits and how many panels are above
it are one and the same thing. Drag it down and panels close as it passes them;
drag it back up and they open again, taking the next view the song has. The
meter always takes exactly what is left. Double-click the divider to go back to
two panels. Everything here is remembered between sessions — and if you open the
app in a window too short for the panels you had, the ones that no longer fit
are closed rather than left half-drawn, so what you see is always what the strip
thinks it has.

**The vectorscopes** come in four families, and all of them draw the same three
views of the same space, on the same axes — **top** (left–right against
front–back), **front** (left–right against height) and **side** (front–back
against height). Each labels its own edges, so there is never a question of
which way round it is, and any two panels showing the same view line up.

*Blobs* shows the **sources**: a dot for every sounding lane, drawn where the
engine actually has it — the same reading as the Panner and the lane radars.
*Blobs (top)* is the tracker's own view and the one you will use most; *front*
and *side* are there when you want to see the height of a mix at a glance. On
the top view a dot carries the height cue (it grows as it rises and casts a
shadow) because a dial seen from above cannot otherwise tell up from down; on
the other two, height is the vertical axis and needs no cue.

*Goniometer* traces the **sound** itself rather than the lanes. A stereo song
has no front–back axis and a planar song has no height, so every view that would
be a flat line is simply not offered — which leaves a stereo song with the two
top views.

A Goniometer view is drawn the way the hardware instrument of the same name drew it: as a
**beam**, dragged from where one sample was to where the next one is, leaving
light behind it. So the trace is a connected figure rather than a scatter of
dots, and three things about a real screen come with it.

*Brightness is dwell.* The beam lays down the same charge every sample, however
far it travels, so where it lingers the light piles up and where it races across
the dial it thins out — the turning points of a figure burn while the sweep
between them stays faint. A beam asked to slew hard dims a little further still.
What that adds up to is a display where the **bright part is where the sound
actually is**, not merely where it reached.

*Light adds up.* Twenty passes over the same spot really are twenty times the
energy of one. Ink runs out long before that, so a spot far past saturation
starts going white instead (dark, on the light theme) — density keeps reading
after opacity has nothing left to say.

*The screen fades rather than being wiped.* Each frame adds the samples that
arrived since the last one and lets the rest decay, over about a tenth of a
second. The figure therefore settles into something you can look at instead of
flickering, it looks the same whatever frame rate your machine manages, and when
the music stops the trace dies away rather than freezing on its last window.

In a stereo song the top view is the familiar mid/side goniometer: a vertical
trace is a mono-safe mix, a horizontal one is very wide, a diagonal one leans to
that side. This is not a special case — for two speakers, left–right and
front–back *are* side and mid — so the same display serves every song. It is
auto-gained so a quiet mix still fills the dial, with the factor shown in the
corner; the meters below it are the absolute reading. A mix that is already at
the clipping point is never magnified — the gain reads ×1 and the figure keeps
some room inside the rim. The gain glides over about
a third of a second rather than snapping, so a transient briefly overruns the
dial instead of yanking the whole figure smaller — the shape has to hold still
enough to compare from one moment to the next.

*Radiation* is the third family, and the only one that draws the field as a
**solid object**. For every direction around you it works out what the encoded
soundfield actually radiates that way, and pushes the surface of a sphere out by
that much: a mix with no direction to it is a sphere, one leaning forward grows a
lobe out of the front, a null in some direction is a dent. The three views are
the same object seen from three places — switching a panel from *top* to *front*
moves the camera and nothing else — so a lobe you see leaning left in one is the
same lobe leaning up in another.

What makes it worth having next to the goniometer is that it is built from the
field **before** the levels are taken, so what you are looking at is
interference and not a set of independent readings. Two identical sources sixty
degrees apart do not draw two lobes; they draw one, between them, because that
is what the sound does — the phantom centre you would hear. Flip the phase of
one of them and that centre becomes a **null**, and the same two sources fly
apart into two lobes with a hole between them. Two sources on opposite sides of
you collapse into a featureless sphere in phase, and into a figure of eight with
a dead plane through the middle out of phase. None of that is drawn as a special
case; it is the shape the arithmetic produces.

**Colour is spectrum, never level.** The field is analysed in five bands, and
each direction is tinted by the mixture it is carrying: bass through to air
runs salmon, yellow, green, cyan, violet — the same ramp as the effect columns —
and the five swatches in the corner of the dial are the key. A direction with
one band in it takes that band's colour; a broadband one comes out near-neutral.
A quiet cymbal and a loud one are the same colour and different sizes, which is
the only way round that makes a colour scale mean anything. Hover the panel for
the exact frequencies.

The analysis behind both the shape and the colour is **tilted by 4.5 dB per
octave**, lows down and highs up. Music is not a flat spectrum — it falls away
with frequency at roughly that rate — so an untilted analyser would hand almost
the whole surface to the bass and every song would be a salmon ball. With the
tilt, a normally balanced mix reads as a balanced surface, and what you see is
this mix rather than the shape of music in general. A song that really is
bass-heavy still shows it; it just has to be bass-heavy for its own material
rather than merely for being music. The tilt is on the analysis only: the fade
that takes the surface away when the music stops reads the field's true level,
so a loud bass passage never fades out for being low.

The surface is **auto-sized** like the goniometer, so its shape is readable at
any level and the meters below remain the absolute reading. It shades and shrugs
off jitter over about a fifth of a second, with a slower hand on the colour so
the hue does not strobe, and when the music stops it fades out rather than
freezing on its last window. A **latitude/longitude grid** rides on the surface —
that is what lets you see how far the sphere has been pushed out or pulled in —
and the far side of the shell shows faintly through the near one, so a lobe
pointing away from you is behind rather than gone.

A stereo song keeps the top view of this one too, and it is worth a look: with
no front–back and no height the surface becomes a figure of revolution about
the left–right axis, which is a sphere for a mono mix, a cardioid leaning to
one side for a hard pan, and a figure of eight with a null straight through the
middle for anything out of phase.

*Cloud* is the fourth family, and the one that draws the **spatial image**
rather than the field. It splits the sound into frequencies and asks, of each
one, where it is arriving from — then draws it as a splat there. Because a mix's
parts mostly occupy different frequencies, the cloud separates things the
radiation surface blurs together: two instruments panned wide are one broad lobe
on the surface and two distinct clusters here.

**How far out from the centre a splat sits is how far outside your head that
part of the image is**, and the rule is simply the cosine of the angle the
sources sit at. A single source is on the rim, fully localised and outside you.
A pair at ±30° — an ordinary stereo setup — images at cos 30°, most of the way
out; at ±60° it is exactly half way in; and a pair placed equidistant either
side of you, ±90°, collapses to the dead centre, because that is where such a
pair is heard: inside the head, with no direction at all. Reverb and anything
else without a direction arrives at the middle by the same route, with nothing
special written to put it there.

**Out-of-phase material is not treated as a phantom.** Invert one side of a
stereo pair and you no longer hear a centre image at all — you hear two separate
sources, wide apart — so the display must not drop it in the middle beside the
in-phase case. It does not: when two sources cancel in pressure they are still
moving the air, and that leftover motion is drawn as **a pair of splats on the
rim, at the two bearings the sources are actually at**. So an in-phase pair
collapses inward as it widens, while an out-of-phase one stays out at the edge
in two places — which is what you hear.

**Size and opacity are both the level.** A splat's size is its level in
decibels, and its opacity follows the same decibels over the same range, so the
loud parts of the image are big and solid and the quiet ones small and faint.
The two never disagree, which keeps a busy cloud readable. The scale they are
measured against drifts with the music rather than being reset every instant —
it rises quickly enough that a transient cannot wash the picture out, and falls
slowly, so the gaps between notes do not pump the brightness back up.

**What points away from you recedes.** The three views are flat projections, so
a direction behind the camera would otherwise land on top of one in front of it
and look identical. Instead the far side is drawn dimmer and slightly out of
focus, the way distance works on the eye — the hue stays the band's own and the
distance from the centre still means what it meant, so nothing is spent to buy
the depth.

The cloud **accumulates**: each analysis is laid over what is already there and
the whole thing fades, so a moving image draws a trail and what you see is the
last fraction of a second rather than one window of it. A still, sustained chord
settles into a sharp shape; a busy passage boils. When the music stops it fades
out.

Under each scope is the **correlation meter**, a thin bar growing out of the
centre: nothing at all when the mix folds to mono cleanly, wider as the two
sides disagree, full width when they are in anti-phase. It is measured over
about half a second of audio and then eased, because correlation is a statistic
and a fraction of a second is not enough of one — the bar moves at the speed of
the music rather than twitching at every transient.

**The meter** shows RMS and peak in one bar — the fill is the RMS, the line
across it is the peak, held for a moment before it falls — with a clip light on
top of each bar. The clip light **latches**: once a channel has clipped it stays
lit, however long ago it happened and however quiet the song has gone since, and
only starting playback again puts it out. You can leave the room and still know
whether that take clipped. Peak is a **true peak**: the level
between the samples, which is what a resampler or a decoder runs into even when
every sample is inside.

The fill is a **true RMS** — the root mean square of the samples themselves,
with no reference waveform assumed — so a sine reads 3 dB under its peak and a
square reads level with it. The peak line, being an inter-sample reading, is the
one that moves: a square wave has no signal between its samples that a
reconstruction filter can follow without overshooting, so its line sits a decibel
or two above its own fill, and further still at pitches where the sample rate
conversion puts the edges between output samples. That gap is the waveform's,
not the meter's. A filtered square is a different matter: close the instrument's
filter far enough and what reaches the bus is a sine, gap and all.

**What it measures is up to you** — the chooser at the foot of the meter panel —
and it need not be what you are listening to. A
surround song can be metered as stereo, as quadraphonic, 5.1 or 7.1 — those are
the same speaker feeds [Export audio…](#import-and-export) writes, so the bars
match the file you get — or as the **ambisonic** field. A speaker layout's bars
stand where its speakers do, left to right around you: `Ls L C R Rs` for 5.1,
`Lrs Lss L C R Rss Rrs` for 7.1. There is no LFE bar, because the exporter leaves
that channel silent by design and a permanently empty meter tells you nothing. There are no speakers in an ambisonic
master, so that setting meters the field itself: one bar for the acoustic energy
in the encoded sound field, which reads the same whichever direction the sound
arrives from, next to one bar per encoded channel so you can see which of them
is close to clipping. A planar song meters the three channels it can excite.

**The fader is the song's global volume**, not a monitor knob. While the song
plays it follows the `V` and `W` commands as they move it, so a written fade is
visible as it happens; dragging it writes the project's own value as a single
undo step, and stopping playback snaps it back to that value. Double-click
resets it to the default, and the mouse wheel nudges it.

## Editing

### Record mode

**Insert** (or the **⏺ rec** button) toggles record mode — the cursor caret
turns amber. With record **off** the piano keys only audition ("jam") notes;
with record **on** they write into the pattern and step down one row.

Auditions play on their own voices, apart from the song's lanes. That means
they are heard even when the lane you are working on is **muted** or soloed
away, they never cut a note the song is playing, and holding several keys at
once sounds a **chord** — up to sixteen notes. With record **on** the keyboard
goes back to one note at a time, because there each key writes a cell.

Letting go of a key stops its note, with one exception: a [formant
instrument](#formant-instruments) whose syllable ends in a consonant says that
consonant first, as a key-off in a pattern would — hold a key for the vowel,
lift it to hear the coda.

### Entering notes

The keyboard plays as a piano, laid out by key position rather than by the
letters printed on the keys, so it is the same on any keyboard layout. The
default, **Double-Deck Piano 12**, is the classic tracker keyboard: two pianos,
one above the other.

```
 black:    2   3       5   6   7       9   0
 white:  Q   W   E   R   T   Y   U   I   O   P     (an octave up)
 black:    S   D       G   H   J       L   ;
 white:  Z   X   C   V   B   N   M   ,   .   /
  note:  C   D   E   F   G   A   B   C   D   E
```

The lower piano's white keys run from **Z** = C of the jam octave to **/** = E
of the one above, with its black keys on the row above them where a piano puts
them; **A**, **F** and **K** sit where a piano has no black key and play
nothing. The upper piano is the same an octave higher: white keys on **Q…P**,
black keys on the number row. Because the piano takes the bottom row, the note
column's markers — key-off, cut, fade and the interrupt — are typed with
**Shift** (see [Note sentinels](#note-sentinels)). The keyboard can be laid out
other ways on the [Keymap](#keymap-shift-f9) tab, among them Double-Deck Piano
24, whose upper piano sits a quarter tone above the lower one.

**Alt+↑** and **Alt+↓** shift the octave, and **Alt+←** / **Alt+→** pick the
previous or next instrument. Entering a note also stamps the current
instrument into the cell (unless the cell already has one). A note can do
without it: see
[Notes with and without an instrument number](#notes-with-and-without-an-instrument-number).

**Shift+Alt+←** and **Shift+Alt+→** transpose the whole keyboard one step at a
time — a degree of the song's tuning, or a semitone on the piano layouts —
without touching the octave, so a tune that sits awkwardly across the rows can
be moved until it falls under the hand. The top bar shows it beside the octave:
**Oct 4+3** is octave 4, three steps up. A transposition that reaches a whole
octave's worth (12 semitones, or every degree of the tuning once) becomes the
next octave instead: **Oct 3+11** and one more step up is **Oct 4**, and
**Oct 3−12** is **Oct 2**. **Shift+Alt+↑** and **Shift+Alt+↓**
walk through the keyboard layouts, in the order the Keymap tab lists them.

After each note — or each finished field — the cursor moves down by the
**input step**, shown as **Step** in the top bar. **[** lowers it and **]**
raises it (or wheel over the display), from 0 to 16. At **0** the cursor stays
where it is, for filling in several columns of one row; at the song's beat
length every note you type lands on the next beat. The arrow keys always move
one row, whatever the step.

Entry is **notation-aware**: in a non-12-TET song, the keyboard's positions map
to the nearest degrees of the song's pitch table, so you play that tuning's
scale rather than fixed 12-EDO — and on Double-Deck Piano 24, the quarter-tone
keys land on real degrees in a table that has them (24-TET, 31-TET, 41-TET…).
To reach every
degree of a larger table, enter a nearby note and step it with the mouse wheel
(one wheel click = one table degree).

### Note sentinels

On the default layout the bottom row is piano keys, so the sentinels are typed
with **Shift**. On a layout that leaves the bottom row free (see
[The bottom row](#the-bottom-row)) they are the plain letters, without Shift.

| Keys | Word | Symbol | Meaning |
|---|---|---|---|
| **Shift+Z** | `0001` | `===` | Key-off — release the note (envelopes enter their release phase) |
| **Shift+X** | `0002` | `^^^` | Note cut — stop immediately |
| **Shift+C** | `0003` | `~~~` | Note fade — fade out at the instrument's fade rate |
| **Shift+V** | `0004` | `~^~` | Fast fade |
| **Shift+B** | `0010`–`001F` | `Int0`–`IntF` | Interrupt marker — see [Interrupts](#interrupts) |
| **Delete** or **Backspace**| — | | Clear the note (and instrument) |

**Delete** and **Backspace** are interchangeable everywhere on the
pattern grids and in the Cues view: whichever one you reach for erases the
column under the caret.

### Interrupts

An **interrupt** is the song calling out to whatever program is playing it —
in time with the music, without that program having to guess where the beat is.
A lighting cue on the downbeat, a subtitle that lands with the line, an enemy
wave that arrives on the fill: the composer places them, the game answers them.

Press **Shift+B** on the note column (just **b** on a layout that leaves the
bottom row free) to place `I·0`, then **Ctrl+←** / **Ctrl+→** or
the mouse wheel to pick which of the sixteen it is, `I·0` through `I·F`. The marker makes
no sound at all and disturbs nothing on its lane — a note already ringing
there carries on ringing.

The command palette's **interrupt…** button opens a dialog asking for both
halves at once: which interrupt, and an optional argument of up to four hex
digits. With an argument it writes the marker and a `: MMMM` effect on the
row; left blank, it writes only the marker and leaves the effects alone.

To hand the program a **number** with it by hand, put a `:` effect on the same
row and type the value: anything from `$0000` to `$FFFF`. Which lamp, which line of
dialogue, how hard to shake the screen — it means whatever the two of you agree
it means. A marker with no `:` beside it sends `0`.

Everything else on the row is the interrupt's business not at all. The
instrument, volume and panning columns, and any other effect, are ignored by
the marker and still do exactly what they always do — so an interrupt can share
a row with a lane-volume change or a pan slide without either getting in the
other's way. A row has two effect slots: if you put
a `:` in **both**, the left one is the argument and the right one is painted
**red** to say it is being ignored.

A marker can land part-way through a row like any other note event: put
`S $Dx00` on it and it fires `x` ticks in, which at the default tempo is 20 ms
a tick — enough to matter when something on screen is meant to hit with the
music. In a wide song either effect slot can hold it and the `:` the other, in
whichever order reads better to you.

The player library — `taudplay`, the same engine without the editor — answers
them with `setInterrupt(n, fn)`:

```js
player.setInterrupt(3, (arg) => flashLight(arg));
```

Interrupts are saved in the file like any other note, so a song carries its
cues with it.

### Instrument, volume and pan columns

Type **hex digits** to set values nibble by nibble.

The volume and panning columns are three positions wide — the **symbol** cell
and the two argument digits — and the left/right arrows walk through all three.
On the symbol cell one keypress chooses what the column does:

| Key | Volume | Panning |
|---|---|---|
| **^** or **u** | slide up | — |
| **v** or **d** | slide down | — |
| **>** or **r** | — | slide right |
| **<** or **l** | — | slide left |
| **+** or **=** | fine slide up | fine step right |
| **-** | fine slide down | fine step left |
| **.**, **Delete** or **Backspace** | plain set | plain set |

Any argument already in the cell is kept and re-read under the operation you
picked, and the caret hops onto the first digit so you can retype it straight
away. Picking a fine slide over a blank argument starts at 1 (a fine slide of
zero would be no command at all). Typing hex on the symbol cell skips ahead to
the digits, so you can also just type a value and leave the symbol alone.

On the two digit positions, **Delete** / **Backspace** / **.** write the no-op
sentinel so the cell goes blank. The command palette carries a button for every
operation.

### Notes with and without an instrument number

**Every note strikes**, with an instrument number or without one: its sample
plays from the start and its envelopes start over. The number decides what the
note takes from the instrument, and what it takes over from the lane.

| | With a number | Without one |
|---|---|---|
| It plays | the instrument named | the lane's instrument: the last number above it, whatever it stands beside. Before the first number the lane is silent |
| Volume, with the volume column empty | the instrument's default | the note volume the lane has come to, slides included |
| Pan, with the pan column empty | the instrument's default, if it has one | where the last note was panned, slides included |
| A [lyric instrument](#lyric-instruments) sings | its first syllable | the next one |

```
C-4 01  .. ....    full volume, the instrument's own
... ..  40 ....    turned down
E-4 ..  .. ....    struck again, still at 40
G-4 01  .. ....    full volume again
```

So write the number where a phrase begins, and leave it out where the notes
should carry on at the volume and pan you have brought the lane to. A volume in
the volume column counts either way. Typing a note writes the number for you;
**Delete** on the instrument column takes it out again.

- **A metainstrument is one instrument here too.** A note without a number plays all its layers, or its whole rack. The volume the lane has come to picks the layers, as a volume written beside the note would.
- **Beside a tone portamento** (`G` or `L`) the note is a place to glide to, and nothing is struck. Without a number only the pitch moves. With one, the volume goes back to the instrument's default, a note let go is held again, and the envelopes start over. If the lane has gone silent the note is struck after all, unless it has no number and a [release sound](#release-instruments) is still ringing: then it bends that.
- **A number without a note** strikes nothing. The note that sounds goes on with the new instrument at that one's default volume, and is held again if it had been let go. A metainstrument's number changes nothing until the next note. Beside `E`, `F` or `G` a lone number does strike, at the pitch the lane is at.
- **Beside a key-off, a cut or a fade** a number is for the next note, and lets the note before it go all the same. It does put the note volume back to that instrument's default, on the note that is fading out too; write a volume beside it to say otherwise.
- **After `S $Cx00`** the lane's note volume is 0, so a note without a number is silent. After a note cut, `^^^`, it plays at the volume there was.
- **Duplicate Check** on an instrument notices notes without a number only when it is set to **Lane**.

Other trackers have rules of their own. FastTracker 2's are quite different, and
Impulse Tracker goes back to an instrument's default pan at every note;
[Tracker Quirks](TRACKER_QUIRKS.md#7-3-a-note-without-an-instrument-number) sets
them side by side. Imported songs keep what they had.

### Note volume vs lane volume, note pan vs lane pan

Volume and panning each come in **two independent kinds**, and knowing which one
you are writing saves a lot of head-scratching:

| | The **note** kind | The **lane** kind |
|---|---|---|
| Volume | the **volume column** | **M** (set) and **N** (slide) |
| Panning | the **panning column** | **S $80xx** (set), **P** (slide), and **X** / **4** / **Z** in a surround song |
| Who else writes it | the instrument — its default volume and pan, and an Ixmp zone's | nothing but the commands above |
| Reset by a new note? | yes, when the note's instrument has a default of its own | no, ever |
| How they combine | volume multiplies, panning adds | |

The short version: **the mini-lanes are about the note, the effect column is
about the lane.** A note volume is how hard *this note* was struck; the
lane volume is how loud that part sits in the mix, and it stays put however
many notes go by. `M $2000` after a quiet note leaves the note quiet — it has not
turned anything up, it has set the fader for the lane.

Panning works the same way, and this is what makes zone-panned instruments
behave. If an instrument pans by pitch — a piano laid out across the stereo
image, a drum kit with the toms spread out, most things imported from a
SoundFont — that spread lives on the **note** side. So:

- **S $80xx** *rotates* the whole spread. `S $8040` swings that piano to the left as one instrument; the low keys stay left of the high keys.
- The **panning column** places one note outright, ignoring where its zone would have put it. Use it when you want *this* note somewhere specific.

Both can appear on the same row and both apply — they are not fighting over one
setting. If you want the older "everything to one spot" behaviour, put the
lane where you want it and write the panning column on each note.

**The Panner writes either one for you.** Press **Panner…** in the toolbox, or
pick **Panner** beside **Panning** when you right-click the panning column. In a
stereo song it draws a half-circle — hard left at one end, centre at the top,
hard right at the other — with a dot for every lane that is sounding, where it
is actually panned. Drag the handle or type the pan value, then press **Lane**
to write `S $80xx` into the cell under the cursor, or **Column** to write
the position into its panning column instead. Each button shows the exact value
it will write, and reopening the Panner on that cell starts the handle where the
cell already puts it. In a surround song the same button opens the full circle —
see [Surround panning](#surround-panning).

**A Layered metainstrument works the same way, one level down.** If its layers sit at
different places — an SF2 preset whose sub-instruments spread out, a kit built
by hand — that spread is the instrument's, and panning the note moves the whole
thing while the layers keep their distances from each other. The layer at the
top of the Layers tab is the one the pan command lands on; the rest arrange
themselves around it, exactly as detune is measured from that same layer. A
layer with no panning of its own just goes wherever the metainstrument goes.
An **FM Rack** is the simple case instead: however many operators it holds it is
one signal in one place, so it goes exactly where the note is put.

### The effect column

The first character is the opcode — any base-36 key (**1–9, A–Z**), or one of the
symbols `! # $ % @ ^ :`; the caret then moves into the four-digit hex argument. The command palette lists every
opcode with a tooltip, and while on the argument column it documents the
argument format of the current opcode. **Delete** clears the effect.

**Shift** and a letter writes a lower-case one, `a` to `z`: the project's own [articulation](#articulations-shift-f5) of that letter. The palette lists the ones the project has after the built-in effects.

The argument is coloured by what it *means*. Almost no command reads its four
digits as one number — `H` is a speed and a depth, `D` is a slide nibble over a
reserved byte — so each of a command's argument fields takes its own shade of
amber, running lighter left to right. Two extras fall out of that: the
sub-command digit of a multiplexed command keeps the opcode's own darker ink, so
`S8` and `SD` read as the two-character commands they are; and digits the engine
*reserves* go dim, which is how you can tell at a glance that the `00` at the end
of `D 4000` is not a value you can use. A value the player will ignore altogether, such as
a controller above `7F`, is drawn in red.

### Mouse-wheel editing

In record mode, the wheel over any cell steps the hovered column in place:
notes by one degree of the pitch table, everything else by one. On a fine
slide the wheel walks the signed delta (…−2, −1, +1, +2…) and stops either
side of zero, since the direction is the symbol cell's business. Hovering the
top-bar **Oct** / **Inst** / **Step** / **BPM** / **Spd** displays and wheeling
changes the jam octave, steps through the used instrument slots, changes the
input step, or nudges the live playback tempo or speed (until the next time you
press Play, which starts at the song's own).

### Nudging with Ctrl+arrows

**Ctrl+arrows** move what is already written, on the Timeline and in Patterns:

- **Ctrl+↓** / **Ctrl+↑** — notes down / up a whole **period** (an octave, or a tritave in Bohlen–Pierce); instrument, volume, panning and effect arguments down / up by **16**, one whole hex digit.
- **Ctrl+←** / **Ctrl+→** — notes down / up one **degree** of the pitch table (a semitone in 12-TET); numbers by **1**. An interrupt marker steps its number instead.

With a block selected they move every cell in it, in the columns the selection
covers — select just the note column and only the notes move — as one undo
step, in record mode or not. With nothing selected they move the column under
the cursor, in record mode only, like any other edit. Empty columns stay empty:
nothing is conjured into a blank cell, and a column already at its limit stays
there. The effect columns nudge their argument; the opcode is left alone. A fine
volume or panning slide moves its signed amount and stops at ±1 rather than
turning round.

### Moving around

**Shift+Ctrl+arrows** jump rather than step:

- **Shift+Ctrl+←** / **Shift+Ctrl+→** — to the previous / next lane (in Patterns, the next column). Add **Alt** for four at a time.
- **Shift+Ctrl+↑** / **Shift+Ctrl+↓** — to the previous / next **beat**, by the song's **Rows per beat** (or the cue's own). From between two beats, up lands on the start of the beat you are in, so the cursor always comes back onto the grid.
- **Shift+Ctrl+Alt+↑** / **Shift+Ctrl+Alt+↓** — to the start of the previous / next cue on the Timeline, or row 0 of the previous / next pattern in Patterns. Going up from the middle of one lands on its own start first.

### Undo and redo

Everything is undoable: **Ctrl+Z** undoes, **Ctrl+Y** (or **Ctrl+Shift+Z**)
redoes. Bulk operations (retune, transpose, imports, pattern tools, sample
DSP) are single undo steps. The counter next to the buttons shows the stack
depth.

## Block selection and clipboard

Timeline and Patterns support rectangular selections:

- **Drag** with the mouse to select rows × lanes. A drag also records which *columns* (note / instrument / volume / pan / effect) it covers, so a narrow drag lets you copy just volumes, or just notes. Any drag counts, including one that stays inside a single row or a single column — "just the panning of this row" is a selection you can copy.
- **Shift+arrows** (and **Shift+PageUp/Down/Home/End**) extend a whole-cell selection from the cursor.
- **Backtick** (the key left of 1) turns on **selection mode**, and the **select** lamp in the top bar's display is lit. While it is on, every cursor movement extends the block instead of moving: the plain arrows, **PageUp/Down**, **Home/End**, and the [Shift+Ctrl jumps](#moving-around) — so **Backtick**, then **Shift+Ctrl+Alt+↓** twice and **Shift+Ctrl+→** three times, selects two cues across four lanes in six keystrokes. Press **Backtick** again to leave it with the block still selected, ready to copy or nudge; **Esc** leaves it and clears the block. In Patterns a block stays inside its own pattern, so there the cue-sized jump grows it to the pattern's first or last row.
- **Ctrl+A** selects a whole column — on the Timeline and in Cues the cursor's single lane, top to bottom (in Cues, with the cursor on **Cmd1** or **Cmd2**, that command word all the way down instead); in Patterns the pattern you are looking at. In Cues, **Ctrl+←** and **Ctrl+→** then widen that selection a whole lane at a time (on a command column there is only the other command word to reach). The lane you started on stays put and the far edge walks, so a **Ctrl+←** after a **Ctrl+→** takes the last column off again. With nothing selected they start from the cursor's column, so **Ctrl+→** on its own selects this lane and the next. On the Timeline and in Patterns, **Ctrl+arrows** [nudge](#nudging-with-ctrl-arrows) the selection instead.
- **Ctrl+C / Ctrl+X / Ctrl+V** copy, cut and paste. A paste lands on the **start of the selection** when there is one — the corner you began the drag from, not the cursor, which sits wherever the drag ended — and on the cursor when there is not. Pasting across views clips to what fits; a column-limited block overwrites only its columns.
- **Shift+Ctrl+V** is **porous paste**: the same paste, except that whatever the copied block left **empty** is a hole, and the destination shows through it instead of being blanked. It goes column by column, so a copied note with no instrument, volume or effect lands its note and keeps the destination's instrument, volume and effect; a row that is empty all the way across changes nothing. Only a truly empty column counts — a key-off, a note cut or a volume *set* to 0 is a command and is pasted like any other. Use it to lay a line of effects over existing notes, or to merge two half-written parts into one lane.
- **Ctrl+P** pastes and makes room first: what is at the paste and below it moves down by as many rows as the block has, in the lanes the block goes into and no others, and nothing is written over. It works inside one cue, as the cue's patterns are what moves: rows pushed past the 64th row are lost, and a block longer than the rest of the cue ends where the cue does. A block of some columns moves only those, so volumes can be slipped in beside notes that stay where they are.
- **Ctrl+M** pastes only where there is nothing: into the cells that are empty altogether. Press it again straight away and it goes on to the empty columns of the others, so that a copied melody takes its place beside the effects already written there. It is the reverse of a porous paste: there the block wins wherever it has something, here what was there first does. Each press is one undo step.
- **Ctrl+D** duplicates the selection: a copy of it goes in straight after it, in its own lanes and its own columns, and what follows moves down as it does for **Ctrl+P**. The copy is selected then, so pressing it again adds another. With nothing selected it copies the cursor's cell, in record mode. The clipboard keeps what it had. The copy stays in the cue the selection ends in, so a selection that reaches the cue's last row has no room after it, and nothing happens: to repeat a whole cue, duplicate it on the Cues view.
- **Right-click** for the same as buttons: *Copy* and *Cut* while a block is selected, *Paste* and *Porous paste* on any cell that can take one. See [the right-click menu](#the-right-click-menu); the Cues view carries the same clipboard cells over its cue words.
- **Delete / Backspace** blanks the selection, **Esc** clears it.
- **The clipboard is shared between browser tabs.** Copy in one tab of Microtone and paste in another, so two songs open side by side can pass material between them; the copy outlives the tab that made it. The cue clipboard travels the same way.

## Cues (F2)

The Cues view is the song's order list: one row per cue, one column per
lane, each cell holding the pattern number (hex) that lane plays during
that cue.

- Type **hex digits** to enter a pattern number (`0000`–`7FFE`).
- **Delete**, **Backspace** or **.** empties the slot (a command too) and steps down, as on the pattern grids. Over a selected block, they empty the whole block.
- **Space** (or a double-click) opens the command popup for the cell — over a selected block of command words it fills every one of them at once. Commands occupy the slot instead of a pattern:

| Command | Meaning |
|---|---|
| **LEN** | Set this cue's pattern length (1–64 rows) |
| **HALT** | Stop playback after this cue — or, given a row count N, after N rows into it (shown as `HALT·N`; leave the argument empty for the whole cue) |
| **BAK** | Go back N cues |
| **FWD** | Skip forward N cues |
| **JMP** | Jump to cue N |

**Picture or text.** The Cues view shows the cue sheet as a **picture of the
song** (the blocks), or, with the two-way switch in the header's corner over
the cue numbers, as pattern numbers (the lines, a line per cue). In the picture every cue is a band
one pixel high for each row it plays — 64 for a whole pattern, fewer under
**LEN** or **HALT**, so a shortened cue is that much shorter, though never
lower than a line of the text sheet: a cue of fewer than 14 rows has them drawn
taller, to stay readable and easy to click — and each filled
lane slot is a block with its pattern drawn in it as a small piano roll: a
bright tick where a note starts and a thin line while it holds (until a key-off,
cut or fade), spread across the range the pattern spans (an octave at least),
and at the block's right edge a mark on every row that writes a volume, a
panning or an effect. Every block is headed by its pattern number, and is
**coloured by what is in its pattern**, so a pattern is the same colour wherever it is placed (and so is an identical copy under another
number): the instruments it plays decide the colour family — every instrument
has a hue and a lightness of its own — a higher register stands a little further
from the page, and two patterns that differ only in a note or two are near in
colour but, nearly always, a visible step apart. While the song plays, a thin line walks down the playing cue row by
row. Clicking, typing, selecting and the menus work as they do on the text
sheet; **Page Up**/**Page Down** move by a screenful of blocks. The switch
lasts until you open another project: Settings → User interface → **Cues view at
the start** says which one Microtone and every project start with, and it is the
picture until you change it.

**Ctrl+F** on the Cues view finds things on the cue sheet: a **pattern** number
(one, a range, or every empty or filled slot) in the lanes, or a **command** (any,
or one kind) in the command columns, cue by cue from left to right. Its
**Change…** button opens **Find & Change** for the cue sheet, which is also on a
lane cell's right-click menu, set to the number under the pointer: every slot it
finds — everywhere, or in the selected block — is **set to** a number, **moved
by** an offset (`-$10` moves down) or **cleared**, in one **Ctrl+Z**. A lane's
command bit is kept, and a slot an offset would take past `$7FFE` is left alone
(the dialog counts them). Numbers are hex, with `#` for decimal.

The grid **scrolls the whole cue address space** (up to 8192 cues, 4096 in
64-lane mode), like a spreadsheet — you can move to any row even if it is
empty. This is how you extend the song past a **HALT**, or grow a brand-new
project beyond its single cue 0.

The file **saves only up to the last used cue**: trailing empty cues are trimmed
away, so scrolling far down (or deleting the tail of a long song) never bloats
the save. The one caveat: *interior* gaps are kept — if you put content on cue 0
and cue 2000 with nothing between, all 2001 cues are stored (compression keeps
that cheap).

**The lamps over the lane numbers.** While the song plays, each lane has a
small **lamp** that lights whenever a row with anything on it — a note, a
volume, a panning, an effect, a row a pattern ditto repeats — reaches the lane,
and fades out after; beside it a **meter** shows the volume of the note
sounding there. A lane that is busy but silent shows a flickering lamp and no
level, so you can tell it from a lane that has nothing to do.

**Block copy/paste.** Select a rectangle of lane cells by dragging with the
mouse, with **Shift+arrows**, or a whole lane column at a time with **Ctrl+A**
and **Ctrl+←/→** (the column runs to the end of the cue list, not to the end of
the address space you can scroll into); then **Ctrl+C** / **Ctrl+X** / **Ctrl+V** copy,
cut and paste, **Delete**/**Backspace** blank the block, and **Esc** clears the
selection. Paste lands with its top-left corner at the cursor, so you can move a
block of lanes onto other lanes, onto other cues, or onto the blank row
to grow the order list. Only the pattern numbers move — each destination cell
keeps its own flow command. **Shift+Ctrl+V** is the porous paste here too: an
empty slot in the copied block leaves the slot it lands on alone, and over the
command columns a blank command word does the same. **Ctrl+P** pushes what the
block's lanes hold down the sheet to make room, **Ctrl+M** fills only the
slots that are empty, and **Ctrl+D** puts a copy of the block straight after it
and pushes the rest of its lanes down. The copies are the same patterns, not new
ones. (The Cues clipboard is separate from the
Timeline/Patterns cell clipboard.)

**The Cmd1/Cmd2 columns are a block space of their own**, with the same drag,
**Shift+arrows**, **Ctrl+A** and **Ctrl+←/→**, and the same **Ctrl+C** /
**Ctrl+X** / **Ctrl+V**, **Delete** and **Esc**. Two things it is for:

- **Copying commands around.** A copied block carries the whole instruction —
  **LEN**, **HALT**, **BAK**, **FWD**, **JMP** and their arguments — so an intro's set of
  cue lengths can be pasted onto the reprise. Pasting rewrites only the
  commands: every pattern number under the block stays exactly where it was,
  which is the mirror of a lane-cell paste leaving the flow commands alone.
- **Filling a run of cues with one command.** Select the command words —
  **Ctrl+A** on **Cmd1** takes the whole column — and press **Space**: the popup
  opens on the block's first cell, and what you pick is written to every word in
  it, in one **Ctrl+Z**. That is how a whole section gets **LEN** 30 rows without
  thirty visits to the popup.

A block never straddles the two spaces: a selection is either lane cells or
command words, and the arrows stop at the boundary rather than crossing it. The
one clipboard holds whichever kind you copied last, and it pastes back into the
space it came from — a command block dropped with the cursor on a lane lands on
that cue's **Cmd1**, not on the lane.

## Patterns (F3)

A focused editor for a small set of patterns, with the same cell editing as the Timeline.
The header shows which cues (and lanes) use the pattern — remember that
editing a shared pattern changes every place it plays.

- **▶ Preview** plays just this pattern in a loop-free scratch cue.
- **Duplicate** copies the pattern into a fresh slot.
- **Transpose…** shifts every note, notation-aware: the fine unit is semitones or steps depending on the preset, the coarse unit octaves (or periods for non-octave tunings). Percussion instruments and sentinels are skipped. Its **Mode** is *Chromatic* (every note moves by exactly the interval) or *Harmonic*, described below. Tick **Raw 65536-TET steps** to ignore the tuning system: the two fields become one, the shift in 65536-TET steps (65536 is an octave; hex, `700c`, `3/2` and `[-1 1>` work too), with the cents it makes shown beside it. A song with no tuning table starts with it ticked.

  **Harmonic transpose** is the arranger's harmoniser. Say how far the *first* note of the passage should move (up 4 semitones, say), and every other note moves the same number of steps *along the scale it is in*. In C major, C goes up to E, but D goes to F rather than F♯, and B goes to D. A third stays a third, major or minor as the key decides. The scale is never something you pick. It is read from the passage and from everything sounding with it in the other lanes, so the following happen without being asked for:
  - A melody on C D E G A, which fits C major and G major alike, is settled by the accompaniment. If F sounds, D goes to F; if F♯ sounds, D goes to F♯.
  - The harmony beats the key signature. Over the E7 in A minor, the passage is read in harmonic minor, so G♯ (not G) is the scale's seventh degree.
  - Modulations are followed. When the music moves from C major into G major, the harmony line moves with it. A bar or less in another scale (the E7 above) counts as a passing *detour* rather than a change of key, and a single chromatic note changes nothing.
  - The key is read from the music, never from your request, and it reads the same whichever lanes you select. Parts that ignore the key don't get a vote. A pitched part stuck on one note (a hi-hat sample tuned to C♯, say) is set aside, and a part that wanders off the key (a chromatic riser) counts for little.
  - Tone portamento is read the way it sounds. A note that slides into the next one within a beat (`G` on the next row) is a scoop or a bend, not a note of its own. It counts for little when the key is read, it is never the "first note", and it keeps its exact distance from the note it slides into: a semitone scoop stays a semitone scoop.
  - The key is a pitch *set*, not a mode, so the seven diatonic modes need no separate handling. The same reasoning runs in every tuning. It covers the diatonic family and the scales built on a generator chain (moment-of-symmetry scales, such as meantone in 19-, 31- or 17-TET, porcupine, or Bohlen–Pierce's nine-note Lambda over its tritave). It also covers the maqamat (Rast, Bayati, Saba, Sikah, Hijaz) wherever the tuning has neutral steps (17-, 24- or 31-TET, for example), slendro and pelog. Melodic minor and Rast read a rising note in their ascending form and a falling one in their descending form. With the Raw notation the scale is the set of pitches the song actually plays.
  - Some requests aren't a step of the passage's own scale, such as a semitone up over C major, or E up to G♯ in G major. These are carried out as an exact chromatic shift, and a notice says so.
  - The notice afterwards names the key or keys the passage was read in (for example "G major → A♭ major"), how many scale steps your interval made, how many passing detours were followed, and how many notes were moved off a clash. Strong beats and bar lines come from the song's own row highlights in the Project tab.

  *Notes outside the scale* (passing notes, blue notes) have four options. *Keep their offset* keeps them the same number of steps from the scale degree beside them. *Move with their neighbour* moves them by the same real interval as that degree. *Snap onto the scale* lands them on the degree. *Move by the exact interval* moves them chromatically. With *Avoid clashes with the other lanes* on, a scale step that would grind on a strong beat against what is sounding with it (judged by harmonic entropy, which works in any tuning) may be swapped for a nearby chord tone or the exact interval. The first note always lands exactly where you asked.
- **Lengthen… / Shorten…** stretch or squeeze the rows by given amount (Impulse Tracker's Alt-F/Alt-G maps).
- **Volume…** rescales set volumes (`new = old × multiply + add`).
- **Pan…** widens/narrows around centre and shifts (`new = 20 + (old − 20) × widen + shift`); a negative widen mirrors left/right.
- **Instrument…** replaces instrument numbers (leave *From* blank to replace all).
- **Find & Change…** is the general case of the four above it: pick cells by what they contain, then change any column of the ones that match. It has [its own section](#find-change-advanced-pattern-edit) below.

The volume/pan/instrument tools honour an active row selection; otherwise they
act on the whole pattern.

These tools work in the pattern cell's own units: volume runs 00–FF, so *add*
reaches ±255; and the panning column is a whole angle, so *shift* reaches a full turn, the centre it
widens about is **front**, and a move past hard left carries on round behind you
instead of stopping there — on a circle, hard left is a direction, not an edge.

### Find (Ctrl+F)

**Ctrl+F** opens a find bar under the grid. Pick a column, pick a test, type a
value, and **Enter** takes the cursor to the next cell that matches;
**Shift+Enter** to the previous one. Both wrap round the end, the count beside
the box says *3 of 17*, and **Esc** puts the bar away and hands the keys back to
the grid.

What it searches is whichever grid you opened it from, in that grid's own terms:

- from the **Timeline**, the song in **play order** — every cue, every row, every lane that has a pattern — so a match is a place the cursor simply goes. One pattern placed in six cues is found in all six.
- from **Patterns**, the **pattern bank** in ascending order, and the pane follows the match to whichever pattern it is in. This is the only way to reach a pattern no cue has placed yet.

The value is read in the column's own base — **hex**, like everywhere else —
with `#` for decimal, and the note column also takes names (`C-4`). The bar
reads back what it parsed (`$5000 C-4`) beside the box, so the base is never
something to remember.

One test covers nearly every search worth making. For more than one —
conditions ANDed, alternatives ORed, ranges, *every fourth row* — the
**Criteria…** button opens the full editor described below, without its Change
half; the bar then reports what it is holding rather than showing you half of
it. The criteria are shared with Find & Change, so *find these* and then
*change the ones I just found* is one thought and not two typings.

### Interpolate

Any column of a pattern is, underneath, a column of numbers with holes in it.
**Interpolate** fills the holes: the values you have already written are
**control points**, and a curve carries each gap between two of them from one
value to the next. Write the start and the end of a move, select the rows in
between, and the move gets drawn for you.

It sits in the right-click menu's tool row in the **Timeline** and **Patterns**
grids, and appears when the block covers **one** column it can speak for — the
note, volume, panning, or either effect column — or **volume and panning
together**, which it then interpolates in one pass, each between its own control
points. A wider band offers no *Interpolate*: a selection that merely happens to
include the note column is not a request to rewrite the tune.

Two control points is the floor. With fewer it says so rather than opening a
dialog that could only end in nothing happening.

**The curve** decides how the value travels between one control point and the
next:

| Curve | Shape |
|---|---|
| **Linear** | A straight ramp — equal steps all the way |
| **Cosine** | Eases out of each point and into the next; the same journey with the corners taken off |
| **Concave** | Hangs back, then rushes. This is SoundFont's own attack curve, so a fade written with it matches the shape an instrument's envelope would have drawn |
| **Convex** | Concave's mirror: moves at once, then settles |
| **Hermite** | One smooth line threaded through **every** control point at once, carrying its slope across each of them. Three or more points give a flowing shape rather than a chain of separate ramps — and it may overshoot past a point on its way out, which is usually the reason to pick it |

**Pitch** has a second choice of its own. *Continuous* writes a note on every
row, which is a true glide but retriggers the instrument each time. *Glissando*
snaps the curve onto the song's **own notation** and writes a row only where the
degree actually changes, so the glide reads as the notes it passes through — in
a 19-TET song it steps in 19-TET. (Raw notation has no grid to step on, so
glissando there behaves as continuous.)

**Dither** rounds each row up or down at random, in proportion to where it falls
between the two whole numbers either side of it. A ramp too shallow to move a
whole step per row — a long, gentle fade — then follows the true line *on
average* instead of laying down a staircase of its own. It is unavailable for a
glissando, which lands on the notation's degrees and has nothing left to round
towards.

**Nothing is ever stamped over a command.** A row carrying something
interpolation cannot speak for is left exactly as it is, and is not treated as a
control point either:

- note sentinels — key off, note cut, note fade, fast fade, the interrupt markers — so a glide with a key-off in the middle keeps the key-off and runs either side of it;
- effects whose argument is not a quantity (see below);
- a **lone** command of another kind between two of a kind — a volume slide between two volume sets, a tremolo between two vibratos. It has no partner to make a curve with, so it is an interruption rather than a join: the curve runs past it and leaves it as written.

**Volume and panning** columns are interpolated one kind of command at a time, like effects: sets ramp between sets, slides between slides, fine steps between fine steps, and nothing across the join between two kinds. A slide ramps its **speed** — slide down 2 to slide down 10 writes a slide that gets faster row by row — and a fine step ramps its **size**. Slides and fine steps count up (or right) as plus and down (or left) as minus, so the ramp can change direction: fine up 10 to fine down 30 passes through fine up 5, nothing, fine down 5 and on, and slide left 1 to slide right 1 slides left, then stops, then slides right. The row where the ramp crosses zero is left empty, which is what a slide or a fine step of zero would do anyway.

**Effect arguments** are interpolated one effect at a time: a block holding a
vibrato and then a tremolo gets a curve for each and nothing across the join.
The arguments that can be ramped are the ones where a value halfway between two
of them still means something, and an argument made of several fields ramps
each field as an axis of its own:

| Effect | What ramps |
|---|---|
| `E $xxxx` `F $xxxx` `G $xxxx` | The slide rate / portamento speed — an accelerating slide |
| `H $xxyy` `U $xxyy` `R $xxyy` `Y $xxyy` | Speed and depth, as two independent bytes |
| `I $xxyy` `J $xxyy` | The two on/off times; the two arpeggio offsets |
| `O $xxxx` | The sample offset — a sweep down a recording |
| `M $xx00` `V $xx00` | Lane volume; global volume |
| `A $xx00` `T $xx00` | Tick speed; tempo, plain set form only |
| `5 $xxxx` `6 $xxxx` | Filter cutoff; filter resonance — as one number, since in SoundFont mode the whole argument is the value |
| `8 $xyzz` `9 $x0zz` | Clipping mode, bit depth and sample skip; clipping mode and overdrive amount — each on its own |
| `S $80xx` | Lane pan position |
| `S $Axxx` | Whatever the instrument sounding it reads there: a formant instrument's vowel — openness, frontness and roundness, each on its own; an FM rack operator's vibrato speed and depth, one curve per operator; a PSG instrument's auto-advance or level, as a whole byte, one curve per register (its mute writes stay out). The instrument is the last one a note named, above the block or inside it, and a row under an instrument that reads the command differently is left alone |
| `a $xxxx` … `z $xxxx` | What the [articulation's](#articulations-shift-f5) **Digits** say: `$AAAA` as one number, `$AABB` as two bytes, `$ABCD` as four digits, each control on its own. The rows between get the letter too, so a plain note there is played through the articulation |
| `X $eeaa` `4 $eeaa` | The direction, along the shortest arc between the two — the path a `Z $0xxx` slide takes; two exactly opposite directions turn clockwise |

Everything else stays out. The nibble-packed slide pairs — `D`, `K`, `L`, `N`,
`P`, `Q`, `W` — pack "up by *x*" and "down by *y*" into one argument, so a value
halfway between two of them is a *different* command rather than a middle one.
An argument of `$0000` on an effect that recalls its last one means "carry on
with what you had", not the number zero, so it is not read as a control point.

**Smoothing a staircase.** A fade written by hand often has no gaps left in it
at all — thirteen rows of `24`, then thirteen of `20`, and so on down. There is
nothing there for the ordinary rule to fill, and the numbers you actually want
smoothed are the **steps**. When a block is almost entirely full and its values
sit in runs like that, *Interpolate* says so first and offers to treat **the
start of each step** as a control point and ramp the flat stretches between
them. That rewrites cells that already have values, which is why it asks; it is
one **Ctrl+Z** like everything else here.

The control points themselves are never rewritten, so interpolating the same
block twice changes nothing the second time. A block spanning several patterns
and both of its columns is still one **Ctrl+Z**.

### Find & Change (advanced pattern edit)

Every tool above answers one fixed question — *scale these volumes*, *replace
this instrument*. **Find & Change** lets you ask your own: it takes a
**predicate** that picks cells out by what they contain, and a list of
**changes** to make to the ones it picks. *Halve the volume of every note
quieter than $20*, *put a `H` vibrato on every fourth row*, *clear the second
effect wherever the first one is a `G`* — none of which any of the fixed tools
can express.

It opens from two places, and is the same dialog either way:

- the **Find & Change…** button on the Patterns toolbar, which acts on the selected rows (or the whole pattern with nothing selected);
- the last cell of the right-click menu's tool row in the **Timeline** and **Patterns** grids, which acts on the selected block — on the Timeline that may cross lanes and patterns — or on the single cell you clicked. (The Cues grid holds pattern numbers rather than note cells, so it has no tool row at all.)

**Apply to** names how far the edit reaches, and each of the wider answers is
counted so you know what you are agreeing to before you agree to it:

| Scope | What it covers |
|---|---|
| the cells you came in with | the selected rows or block — named **whole pattern (nnnn)** when they happen to be one whole pattern |
| **whole pattern (nnnn)** | all 64 rows of the pattern those cells sit in |
| **whole column (nn patterns)** | every pattern that one lane column plays, in full |
| **whole song (nnn patterns)** | every pattern the song has, in full |

A scope is only offered when it means something: the pattern one when the cells
sit in a single pattern, the column one when the lane is known — a Timeline
block knows the column it was drawn in, and elsewhere it is the column that
plays this pattern, when only one does. Unwritten pattern numbers are left out
of the counts and out of the edit; the whole of it is still one **Ctrl+Z**.

**Conditions and terms.** A *term* is one test on one column. The terms inside a
*condition* must **all** hold; **any one** condition matching is enough. So
`+ and…` narrows a condition, `+ or…` adds an alternative beside it. With no
conditions at all, every cell in range is a match, which is how you say "all of
them".

Each condition carries its **own event count** in its bottom-right corner — the
events (rows × lanes) *that* condition selects on its own, whatever the
others do. It is how you see which alternative of an *or* is doing the work, and
which one is quietly selecting half the song. A cell that two conditions both
match is counted on both, so the per-condition numbers can add up to more than
the total underneath: they answer "what does this one match", not "what did this
one add". A condition you have not finished typing shows no count at all rather
than a zero.

The columns you can test:

| Column | Notes |
|---|---|
| **Note** | the pitch in 65536-TET steps, five hex digits as the raw note column shows it (`50000` is C-4, `#327680` the same in decimal); or type a name (`C-4`, `F#3`). An amount to add is in the same steps: `-1000` moves a note down a sixteenth of an octave |
| **Instrument** | 00–FF |
| **Volume** / **Panning** | the column's value |
| **Volume column** / **Panning column** | what the column *does* — set, slide, fine slide, or blank |
| **Elevation** | signed −128…127 |
| **Effect** / **Effect argument** | picked from the named opcode list; the argument is four hex digits |
| **2nd effect** / **2nd effect argument** | as the first effect |
| **Row number** | 0–63 within the pattern — a test only, never written |
| **Whole cell** | *carries something* / *is blank* — a test only |

The operators are the ordinary comparisons (`is`, `is not`, `is below`, `is at
most`, `is above`, `is at least`), `is within` / `is outside` a pair of bounds,
`modulo` (`row number modulo 4 = 0` is every fourth row), and the two that need
no value at all: **carries something** and **is blank**. An opcode or a column
operation can only be matched, not ordered — there is no "effect above `G`".

**The changes.** Each one is a column, an operation and its values:

| Operation | Effect |
|---|---|
| **set to** | write the value |
| **add** | value + this (negative to subtract) |
| **multiply by … +** | value × this + that — the general case, and how a proportional change is made |
| **clear** | blank the column |

They run **in the order listed**, each seeing the one before it, so *× 2* then
*+ 1* is a two-line answer as well as a one-line one.

Three rules keep a bulk edit from doing damage on your behalf:

- **Arithmetic only moves what is already there.** *Add* and *multiply* skip a column that carries nothing, so a `+1` over a whole pattern will not stamp instrument 01 into every empty cell. *Set* writes regardless — that is what makes it *set*.
- **Setting a value into a blank volume or panning column makes it a plain *set***, not the fine slide the blank column's encoding would otherwise turn it into. Same rule as typing a digit into an empty column by hand.
- **Notes keep out of the sentinel space.** Arithmetic skips key-offs, cuts, fades and interrupts, and a downward transpose stops at the lowest playable note rather than falling into them. *Set* can still write a sentinel, which is how a key-off is stamped across a block.

Two smaller ones: changing what a column *does* leaves a blank column blank (the
operation describes what to do with a value it has not got), and clearing an
effect clears its argument with it. Clearing the panning column clears the
elevation too — they are one column on screen and one
statement to the engine.

**Typing values.** Columns are read in the base the grid shows them in, which is
**hex** — `30` in the volume column is $30. Prefix with `#` for decimal (`#48`),
or with `$` / `0x` if you like typing it. The note column also takes note names,
the effect columns their opcode from a list. Every row reads back what it
actually parsed — `$30 (48)`, `$5000 C-4` — so a column's base is never
something you have to hold in your head.

**Before you commit.** The line under the form counts what the query really
selects, live, as you type: *17 of 512 cells match · 12 will change*. The two
numbers differ when a change would leave some matches as they were. **Apply**
stays greyed out until something really would change, and the whole edit is one
**Ctrl+Z** however many patterns it crossed. The query is kept for as long as
the tab is open, so running it again with one field changed does not mean
retyping the other six.

### To sample

**To sample…** in the toolbox, or *To sample* in the right-click menu, plays a
block of music into a new sample and puts one note of that sample where the
block was — ProTracker's pattern-to-sample trick. Four lanes of drums become
one lane, and the three it frees are yours again.

**What it takes.** On the Timeline, the selected block: rows by lanes, across
as many patterns as it crosses. **Ctrl+A** selects the cursor's whole lane.
In the Patterns editor, the selected rows
of the pattern, or the whole pattern when nothing is selected. With nothing
selected on the Timeline it asks you to select a block first.

**What is rendered is what the grid shows.** The rows are played top to bottom
as you see them: jumps (`B`), breaks (`C`) and pattern loops (`S $Bx`) are left
out, and so are the cues' own jumps and halts. On the Timeline every lane
arrives at the block as it would playing the song from the start — with the
instrument, volume, panning and effect memory it had there — and the song's
tempo changes play as they do in the song, whichever lane they are written on.
Nothing outside the block sounds. A block in the Patterns editor is played the
way its **Preview** plays it: on its own, from a clean start, at the song's
tempo.

**The sample.** It starts at the block's first note and runs to the block's
end, then on while the last notes release (two seconds at most — a note that
holds for ever is faded out there), with any silence at the end trimmed. It is
made to replay **at the level the block had**, when it is triggered at full
volume on a centred lane: it is kept near full scale for the sake of its eight
bits, and the instrument's initial attenuation carries the rest. In a song
tuned away from A = 440 the sample is detuned to match, so its C-4 plays it as
it was made. The mastering chain is not in the render, since the sample goes
through it again when it plays; the instruments' own effect racks are.

**It opens in the Sample Lab** before anything is imported: listen to it, trim
it, cut its tail, choose its rate (a long block is squeezed to fit one sample,
the rate following), fold it to mono, as with any take. *Import* creates the
instrument; cancelling leaves the song as it was.

**The rewrite.** Every cell of the block is cleared, except for what belongs to
the song rather than to the lane — tempo (`T`), speed (`A`), global volume
(`V`, `W`), jumps and breaks (`B`, `C`), pattern loops and delays (`S $Bx`,
`S $Ex`, `S $6x`) and interrupt notes — and the block's first note becomes a
C-4 of the new instrument. A lane whose next note after the block names no
instrument, and so leans on the one the lane was playing, gets that instrument
written into it, so the music after the block goes on as before.

**A chord stack becomes a layered instrument instead.** When the lanes of the
block always strike together, always the same chord — every note row the same
on every lane except for the note and the instrument, each lane keeping one
instrument and one interval throughout — *To sample* offers a **layered
metainstrument** first: each lane's instrument as a layer detuned by its
interval, played on the lane of the lowest note. Nothing is rendered, every
note still sounds through its own instrument, and the stack's key-offs and
effects stay as they were. Only the lanes' different panning is lost. Choose
*A rendered sample* to render it anyway.

Either way it takes **two undo steps**: the first **Ctrl+Z** puts the music
back, the second removes the new instrument.

## Samples (F4)

Lists every distinct sample in the pool (from base instruments and Ixmp
patches alike) with its name, length and rate. The waveform display shades
loop regions and shows live play-position cursors while audio runs. Piano keys
audition the selected sample's instrument.

Move the pointer over the waveform and a hairline follows it, captioned with
the **byte offset** under the line, that offset in hex, and the byte's own
value. Bytes are the unit everything else about a sample is spelled in — loop
points, `O` sample offsets, the ranges the sample-modification effects work
over — so this is how you read a number off the picture instead of estimating
it.

If a voice using the sample is running the invert loop (`S $F0xx`) or one of
the sample-modification effects (`2` and `3`), the waveform display shows the
result live: bytes the invert mask has flipped are XORed, bytes a rotation has
moved are drawn where they are being read from, a level slide is drawn at the
level it is playing, and everything the modification touches is drawn in the
invert colour. You see the waveform actually being played back, not the
sample's original bytes.

Funk repeat (`Z $Ffxx`) leaves the bytes alone and moves the loop instead, so
what you see there is the play cursor: it jumps clean out of the loop shading
and works through the waveform a hop at a time, which is exactly where the note
has got to. The `$f` nibble picks that hop — a whole loop length, a half, a
quarter or an eighth of one, going forwards, going backwards, going forwards
with each landing jittered, or thrown anywhere in the sample — and the band
drawn over the waveform, with the next hop outlined beside it, follows whichever
you chose. It needs room to do that — a loop sitting at the very end of its sample
has nowhere to hop and the effect stays silent.

**Edit…** opens the selected sample in the [Sample Lab](#the-sample-lab) — the
one sample editor. Crop, EQ, chop, normalise, fade, chord: everything the Lab
does, it does here too, on a high-resolution float copy of the pooled bytes.
What differs is how you leave it, and the Lab offers both ways:

- **Replace** writes the edit back over the pooled sample. Every instrument using it plays the new audio — that is the point, and it is why the button asks first, listing the instruments it will reach. The length may change: the sample is re-placed in the pool, every instrument and patch bound to it follows, and each one's play and loop points are carried through the edits you made (a crop shifts them, a cut closes over them, a resample scales them). One undo step puts all of it back.
- **Import as new** lands the result as new samples and instruments and leaves the pooled original untouched — the right choice when you are deriving a variation rather than fixing the source.

Replace is offered only when the Lab was opened on a pooled sample, and only
for a single sample: chop the take into several chunks and only *Import as
new* remains. Two edits it will not do in place, because the format cannot
express them safely: turning a **mono** sample into a **stereo** one (import it
as new instead), and changing the length of a sample whose pool bytes overlap
another sample's.

**Rename** the sample by typing in the Lab's **Name** field before you Replace.

**Chord…** is the same trip with the [chord maker](#the-chord-maker) already
open: mix pitch-shifted copies of the sample into one chorded waveform.

### Stereo samples

A sample can be **stereo**: two channels that play as one voice. The list marks
those rows `ST`, the info line says *stereo*, and the waveform shows the two
channels stacked (L above R). A stereo sample is still ONE sample — one name,
one row, one set of loop points and one rate — it simply occupies two spans of
the sample pool, so it costs twice the bytes.

Only an instrument *patch* can carry a second channel, so an instrument that
plays a stereo sample always has at least one Ixmp patch (see
[Advanced Edit](#advanced-edit-ixmp-patches)); the instrument's own record
points at the left channel, which is what a mono player would fall back to.

Panning treats a stereo sample as a mixer balance: at centre you hear both
channels in their own speakers, and panning fully left silences the right
channel. A stereo sample whose channels are identical sounds exactly like the
mono sample it came from.

Editing follows the pair. **Edit…** opens both channels as one stereo take in
the Lab and applies each tool to both in one undo step (Normalise shares one
factor across them, so the stereo image is not re-balanced); **→ Mono** there,
followed by Replace, folds the pooled sample down to one channel and hands the
right channel's bytes back to the pool. **Paint…** opens one lane per channel:
a stroke edits the lane it starts in, so you can draw the channels apart — the
shape buttons (Sine, Saw, …) fill both lanes, since a seed is a whole-waveform
shape.

Stereo samples reach a project from a stereo audio file or recording (through
the Sample Lab), from an `.it` module whose samples are stereo, or from a
SoundFont import with **Import stereo instruments in stereo** ticked.

### Sample memory

The list is a census of *samples*, not a map of *memory*. It shows one row per
distinct claim — a pointer into the sample pool and a length — which is the
right unit for naming, editing and exporting, and it deliberately says nothing
about where those bytes are or who else is reading them. **Memory** in the
toolbar opens a panel that shows the pool itself. It stays open until you turn
it off, and it never changes anything: it only reports.

The pool is **two gigabits** of sample memory — 256 MB — but a project only
holds as much of it as it needs. A new project's pool is 8 MB, the size every
project had before; when an import, a recording or a copy needs more, the pool
doubles (16, 32, 64, 128, then 256 MB) and keeps everything where it was.
Undoing the step gives the room back, and so do Housekeeping's cleanup and
**Defragment sample memory** when they leave the top of the pool empty. A
project with an 8 MB pool is saved exactly as before; a bigger one opens only in
this version of Microtone or later.

Three strips, top to bottom:

- **The whole pool** — all of it at once, with a gridline every eighth, so how much room is left needs no arithmetic; the line above the strips also says how far the pool can grow. A tick marks the selected sample, and a rule marks the high-water mark (the end of the last claimed byte).
- **The claimed range** — 0 up to the high-water mark, one block per pool span. This is the map proper. Samples that overlap each other are drawn on separate lines, so a second line anywhere means two rows really are reading the same bytes.
- **Around the selected sample** — a few sample-lengths of neighbourhood, where names fit and each block carries a thin bar showing the loop region that row declares. This is where "these two rows are one recording" becomes obvious.

Hovering reads out an address range, the sample it belongs to and how many
instruments play it; clicking any block selects that row in the list, so the map
navigates. While the song plays, a tick per sounding voice shows where in memory
each note has got to.

Colours: **claimed** is one sample's bytes, **shared** means more than one row
claims them, **selected** is the row the list is on, **free** is unclaimed, and
**leftover** is unclaimed space that still holds the audio of something deleted.

Underneath, the panel names what it found — and these are the things worth
knowing about, because none of them are visible from the list:

- **Overlapping samples.** Two rows can be different windows onto one recording: the same bytes with different lengths, loop points or rates. Editing either one rewrites the other, which is why the Sample Lab refuses to *change the length* of a sample whose bytes another sample overlaps. A stereo sample's own two channels are not an overlap — it is one sample occupying two spans.
- **Samples pointing outside the pool.** Versions of Microtone before 5.4.3 could leave a few junk instrument records in projects imported long ago, usually up at the top of the slot range, whose sample pointers land far outside the pool. They appear in the list looking like ordinary samples and they play nothing. [Housekeeping](#housekeeping) drops them.
- **Gaps.** Deleting a sample, or replacing one with something that no longer fits its old span, leaves a hole. A new sample is fitted into the first hole big enough for it, so holes are reused rather than wasted — but a pool full of small holes can refuse a large sample while showing plenty free, and the panel gives you the largest run so you can see that coming. **Defragment sample memory** in [Housekeeping](#housekeeping) closes them all up into one run at the top.
- **Leftover audio.** Freeing bytes does not always blank them, and bytes nothing points at still travel inside the project file. Housekeeping sweeps them.

### The map: the pool as one long waveform

**Map** in the toolbar swaps the one-line waveform for the pool drawn as a
waveform *wrapped across as many lines as it takes*, with the byte address of
each line down the left — a hex dump, with audio where the digits would be.
The sample-memory panel above answers *where are these bytes?*; the map answers
*what do they sound like, and what else is in there?*

- Each line is a fixed number of pool bytes. **−** and **+** change how many (Ctrl+wheel over the map does the same, keeping the byte under the pointer still); **Fit** picks a zoom that shows the whole thing at a readable length. The map fills the pane, so a taller window is more lines rather than empty space.
- Under each line runs a strip of **blocks**, one per sample, each with its number and name inside it and each starting a rule that runs up through the waveform where its audio begins. Blocks are **coloured by row number** through a five-colour cycle, so no two touching blocks ever share a colour and a sample keeps the same colour everywhere it appears — including across the several lines a long one spans. A **recording** loaded into memory is the band behind them, so the samples cut out of one are drawn inside it. The row the list is on wears the selection colour instead. Clicking a block selects that row in the list.
- The hairline follows the pointer and reads out the pool address, the byte's value, and which recording and sample the byte falls inside.
- While the song plays, a tick per sounding voice runs through the lines.

**Drag across the waveform to select a window of bytes.** *Cut instrument…*
then makes an instrument that plays exactly those bytes — see below.

**Hear it before you cut it.** ▶ auditions the selected window, or the sample
the list is on when nothing is selected; ↻ beside it repeats until stopped,
which is how a loop point gets judged. **Double-click anywhere on the map** to
hear a few seconds from that byte — the way to walk a long recording without
selecting anything first. A window inside a stereo recording is auditioned as
the pair it would be cut as, and everything plays at the rate the cut would
give it, so what you hear is what the instrument will play. The audition is
ordinary playback rather than the tracker engine: it works whether or not the
song is playing, adds no instrument and no voice, and stops when you leave the
view.

**Every project already has a recording to look at: the memory it is using.**
*All sample memory* is listed at the top of the Samples list in every project,
including every project made before any of this existed. Select it and the map
opens on everything the pool holds — every sample the song uses, end to end, in
the order they sit in memory. Nothing declares it, so there is nothing to
rename or delete; it is a view of what the rows below it already are. Cutting a
window out of it works exactly as it does out of a loaded recording, and the new
instrument takes the rate of whichever sample the window starts inside — so
lifting a syllable out of a vocal sample, or one hit out of a drum loop that
arrived with a module, needs nothing loaded first.

### Long recordings in memory

The ordinary way to fill a project is one sample per instrument: import a file,
it becomes an instrument. There is another way, and it is what the map is for.

An instrument's sample length is a **16-bit** field: 65535 bytes, about two
seconds at 32 kHz, is the most any single instrument can play. The pool is up to 256 MB.
So instead of importing sounds one at a time, you can load a handful of very
long recordings straight into memory — a whole breakbeat, a take of a solo, a
field recording — and cut every instrument you need out of them afterwards.

**Load recording…**, above the sample list, does the loading. It asks for a
rate (a lower one costs proportionally fewer pool bytes and is the pitch the
windows will play at), offers to fold a stereo file to mono, and tells you what
the recording will cost against the largest free run in the pool. There is no
length limit beyond the pool itself.

A loaded recording appears under **In memory**, beside *all sample memory*. It
is not a sample: nothing plays it, it has no loop points, and it takes no
instrument slot. What it does have is its bytes, reserved — no import,
duplicate or [Housekeeping](#housekeeping) sweep will write over them or free
them while it is there.

Selecting one shows the map, scoped to that recording. Then:

- **Drag out a window** and hit *Cut instrument…*. The new instrument plays those bytes at the recording's rate. **Nothing is copied** — the instrument reads the recording's own memory, so editing that audio later changes both, and a hundred windows onto one recording cost a hundred instrument records and no extra pool bytes at all. Windows longer than 65535 bytes are refused, which is the whole reason for the ceiling.
- A **stereo** recording cuts stereo instruments: the same window of both channels, as one Ixmp pair.
- **Rename** and **Export** do what they say; Export writes the whole recording out as a WAV.
- **Delete** frees the bytes — except the windows already cut out of them, which keep their audio and go on playing. Deleting a recording is not deleting the instruments made from it.

The windows are ordinary samples once cut: they appear in the list under
**Samples**, they can be edited, looped, chopped and deleted like any other. Two
things follow from their sharing bytes with the recording, and both are the
point rather than a catch — the memory panel's *overlapping samples* note will
mention them, and the Sample Lab will not *change the length* of one in place.

The **Instruments** view's *From the list* picker (under **Sample ptr**) lists
the recordings in memory alongside the samples: choosing one points the
instrument at the first 65535 bytes of that recording, and the spinners beside
it move the window from there.

## The Sample Lab

The Sample Lab is *the* sample editor — a tiny audio editor that opens whenever
audio enters the project from outside (**Sample…** for audio files,
**Record…** for the microphone) and whenever you edit a sample already
in the project (the Samples view's **Edit…** and **Chord…**). It works on a
high-resolution float copy of the take, so every edit here happens *before* the
8-bit, 65535-frame pool format is committed — the one place where cropping and
resampling are still reversible.

- **Waveform** — drag to select a range; mouse wheel scrolls, Ctrl+wheel zooms at the pointer, and the Zoom/Fit buttons do the same from the bar. Space plays the selection (or everything); Delete cuts it.
- **Tools** — Crop (keep only the selection), Cut, Silence, Fade in/out, Gain… (dB), Normalise, Reverse, Invert, Remove DC. Tools apply to the selection, or the whole take when nothing is selected. The Lab keeps its own undo/redo (Ctrl+Z / Ctrl+Y) separate from the project's.
- **EQ** — an eight-band parametric equaliser (high-pass, low shelf, five peaks, high shelf) with a live response graph. Playback previews the bands in real time; **Apply EQ** renders them into the sample at 2× oversampling, which keeps bell and shelf shapes honest near the top of the spectrum.
- **Chop** (transient splitting) — the **Chop** button detects transients and splits the take into chunks, one flag per hit. Click the waveform to add a split, click a flag to remove it, and use the **Threshold** slider + **Detect** to re-run detection. Each chunk appears as a pill under the waveform: click its number to select it (audition with Space), untick it to leave it out of the import.
  - **Merging chunks** — removing a split flag joins the two chunks around it, so clicking a flag merges that pair. To merge several consecutive chunks at once, drag a selection across them and press **Merge** — every split inside the selection is removed and the chunks collapse into one.
  - **Import N chunks** lands every kept chunk as its own sample + instrument, named `name 1…N`, in a single undo step.
- **Chord…** opens the [chord maker](#the-chord-maker) on the take.
- **Mono / Stereo** — a stereo file or recording opens as a stereo take: two lanes, and every tool applies to both channels (Normalise uses one shared factor, so the image survives; transient detection listens to the mono fold). The **→ Mono** button folds the take down to one channel, halving what it will cost in the pool; **→ Stereo** splits a mono take back into a pair. Both are ordinary Lab edits — Ctrl+Z undoes them.
- **Rate and the frame budget** — the info line always shows what will land in the pool: each chunk is resampled to the target rate (32 kHz ceiling — a sample can hold 65535 frames, and 32 kHz is also the rate the TSVM device plays the file back at) with a band-limited Kaiser-sinc resampler (the same kernel the compilers of imported songs use), and anything still longer than 65535 frames is squeezed to fit with the rate following, preserving pitch. Both steps are irreversible once imported, which is exactly why the Lab shows them first — crop or chop until the numbers read the way you want.
- **In the Samples view itself** — with Settings → User interface → **Sample Lab in the Samples view** on, the Lab IS the Samples view's picture of the selected sample, with no dialog around it. Its **Revert** drops the edits made there and puts the sample back as it is; **Replace** and **Import as new** commit as below, and the Lab starts again on what is there now.
- **Committing** — **Import as new** always mints new samples and instruments. **Replace** appears when the Lab was opened on a sample already in the project and writes the edit back over it, carrying every instrument bound to it along; see [Samples](#samples-f4) for what it will and will not do in place. When the Lab opened on a pooled sample, its loop region is shaded on the waveform and moves with your edits, so you can see where Replace will leave it.

### The chord maker

A tracker lane plays one note at a time, so the Amiga answer to "I want a
chord here" was to bake the chord into the sample itself. The **Chord…** button
does exactly that: it mixes up to six pitch-shifted copies of the working
buffer into one waveform. Reach it from the Samples view (**Chord…**, on a
sample in the project) or from inside the Lab, on anything you have just recorded,
imported or cropped.

Each of the six notes is a tick-box, a **mode**, one value, an octave and a
level — and the modes are independent, so note 1 can be a just fifth while
note 2 counts degrees of the song's tuning and note 3 is a number you typed:

- **Just** — a named just interval, chosen from a list that shows each one's ratio and its size in cents (a perfect fifth is `3:2 · +702¢`). Always available, whatever the song is tuned to.
- **Degrees** — a signed count of degrees of *the song's own pitch table*, so the choices multiply with the tuning: 4 degrees is a major third in 12-TET and a whole tone in 24-TET. Counts wrap into the next period, and negative counts go down. On a notation with an absolute table (ProTracker) the count clamps at the ends, because those ends are every note it can express.
- **Ratio ×** — a playback ratio typed as a decimal: `2.0` is an octave up, `1.9632` is whatever `1.9632` is. `3/2`, `3:2` and the monzo `[-1 1>` are worked out for you.
- **65536-TET** — a raw offset in 65536-TET steps, the steps the note column counts in; `65536` (or `$10000`) is an octave, so `$1000` is a sixteenth of one. Cents (`700c`), ratios (`3/2`) and monzos (`[-1 1>`) land on the nearest step.

**oct** shifts that note by whole octaves on top of its mode, and **dB** sets
its level in the mix.

Every row reads out what it will actually sound: the ratio, the offset in
cents, the note it lands on painted in the song's own notation, and — when the
note sits between two degrees — how many cents off that degree it is. A just
major third in 12-TET therefore shows up as `E-4` in the off-grid colour with
`off by −13 cents` beside it; the same third in 31-TET lands on a degree and says nothing.

- **Family** then **Chord** fill all six slots at once with a ready-made voicing. The vocabulary is far too long for one dropdown — a 31-TET project has 147 chords — so the family comes first and the chord menu holds one family at a time; changing family lands on that family's first chord and keeps your inversion, clamped to what the new chord has. The families are triads (major, minor, sus2, sus4, diminished, augmented), sevenths (including minor-major, half-diminished, diminished 7th and 7sus4), sixths and added notes (6, m6, add9, m(add9), add11, 6/9), the extended chords (major/dominant/minor 9ths, an 11th without its third and a 13th without its 11th) — or a spread: power, quartal, octaves, and **Detune (chorus)**, three near-unison copies that show what the manual ratio mode is for.
- **Higher-limit chords** appear in every equal tuning from 5- to 53-TET, and 96-TET, that plays a harmonic past 5 in tune. A harmonic counts when the nearest degree is within 8 cents of it and within a quarter of a step, and it gets an entry of its own (**Septimal (7)**, **Nonal (9)**, **Undecimal (11)** and so on up to 35) only when it is new, not merely the product of two lower ones. So 31-TET has septimal alone, since its 15 and 35 are just 3·5 and 5·7; 23-TET, whose 3, 5 and 7 are all out, has the nine the Xenharmonic Wiki lists for it (9, 13, 15, 17, 21, 23, 31, 33 and 35). The chords are harmonic-series chords in close position, written as ratios: `4:5:6:7` stacks harmonics, and `1/(4:5:6:7)` is the same chord turned upside down. Each limit offers its twelve simplest, and the menu groups them under one heading per limit. The heading gives that harmonic's error in the tuning (`Septimal (7) · −1.1 cents`), each chord gives its worst interval (`4:5:6:7 · max error 6.0 cents`), and resting the pointer on a chord lists every note's error from the bass.
- **Neutral chords** appear in every equal tuning from 11- to 53-TET, and 96-TET, that can spell a neutral third: 17-, 24-, 27-, 31-, 34-, 37-, 38-, 41-, 44-, 45-, 48-, 50- to 53- and 96-TET among the sizes. A neutral third is the exact centre of the third category — half the fifth, the point major and minor sit symmetrically either side of — which is why only a tuning that can spell that half is offered them, and why 12-TET is not: it halves its fifth at 350 cents and has no degree within 50 cents of it. The group runs neutral triad, neutral 7th, the neutral triad under the tuning's own minor or major 7th, a 6th, an add-9th, a 9th, and **Neutral chain**, which is the fifth halved and then the fifth above it halved again. 53-TET's fifth is an odd number of steps and cannot be halved exactly, so it offers both of the thirds that straddle the centre, labelled `11/9` for the flat one and `16/13` for the sharp one — the *artoneutral* and *tendoneutral* qualities. 50-TET does the same; 43-TET's two are 14 cents either side of the centre, too far out to count, so it has none. A tuning also needs a proper diatonic with distinct major and minor thirds, since neutral is the centre between them: 20-TET halves its fifth at 360 cents but has no diatonic, and 14- and 35-TET's 343 cents is their major and minor third at once.
- **Extraclassical chords** — *arto* and *tendo* — appear in every equal tuning from 11- to 53-TET that has a pair of them, which is all of them but 12- and 23-TET, and in 96-TET. An arto (inframinor) triad is a minor triad whose third has been pushed a further quarter tone down, a tendo (ultramajor) triad a major one whose third has been pushed up; both behave like the chords they came from, but sit far enough outside them to sound like neither. Their party trick is that they are *cross-tonal*: a major and a minor third clash over one root, whereas an arto and a tendo third are a whole tone apart and sound together happily, which is what **Cross-tonal**, **Cross-tonal 7th** and — where the arto third divides the fifth exactly three ways — **Slendric chain** are for. The family runs on from there: arto and tendo 7ths, a tendo dominant 7th and an arto-tendo 7th, 6ths, add-9ths and 9ths, plus arto-diminished and tendo-augmented triads in the tunings whose own notation can spell a quarter-tone alteration. 31-, 41-, 43- and 96-TET, and several other fine tunings, have more than one arto/tendo pair, so their entries name the just ratios each pair is nearest (`8/7·21/16` against `7/6·9/7`), or its size in cents where no just pair is close; and a tuning is only offered the chords it can voice, so 15-TET and 17-TET, whose tendo 7th would land on the octave, are not shown one. 22-TET arrives by a different road and needs no quarter tones: its fifth is sharp enough that its own minor and major thirds have already drifted out to arto and tendo (within 6 cents of 7/6 and 9/7), which is why its **Cross-tonal** chord is just its minor and its major third sounding over one root. 12-TET's thirds are nowhere near far enough out, so it is offered nothing.
- **These three families follow the tuning's size, not its name.** A 27-TET table you make with the Notation Maker gets 27-TET's higher-limit, neutral and arto/tendo chords, exactly as a built-in one would, and both 53-TET notations see the same chords.
- **Tetrachords** appear in the same menu when the song is in 17-TET, 22-TET or 31-TET, and only then: they are named in degrees of one tuning, so they mean nothing in any other. A tetrachord is the ancient Greeks' scale unit — four pitches spanning a perfect fourth, named by the three steps between them, `3-3-1` being the one the major scale is built from. The complete chart of each tuning is offered (15, 28 and 66 of them), with the names the Xenharmonic Wiki gives where it gives any: `3-3-1 · ionian (jins ʻAjam)` in 17-TET, `3-3-3 · diatonic · Porcupine, perfectly even` in 22-TET. Being a scale segment rather than a voicing, a tetrachord has no inversions — its order is the whole point of it.
- **Inversion** lifts the lowest notes an octave each, so the chord keeps its notes and sits on a different one: the 1st inversion of a major triad is built up from its third. Only the inversions a chord actually has are offered — two for a triad, five for a six-note chord — and a chord that already contains its own octave (power, octaves) lifts past it rather than doubling a note onto one it already has.
- **Length** — *longest note* lets a note below unison run past the end of the source (it plays slower, so it lasts longer) and keeps its whole tail; *source length* crops back to the original length, which is what you want if the result is going to loop; *shortest note* crops to where the FASTEST note runs out, so no note is ever left playing on alone and the chord holds its full stack for every frame it has.
- **Normalise result** scales the mix to full scale. Leave it on: six copies at unity peak far above what 8 bits can hold, and the info line tells you what the raw mix peaked at.

**Preview** auditions the mix; **Apply** hands it back to the Lab as the working
buffer (one Lab undo step), where you name it, set its rate and import it like
any other take. The result is a plain one-shot sample — the notes are at
irrational ratios to each other, so a loop point that suits all six at once is
not something the mixer can arrange for you.

### Recording from the microphone

**Record…** (Instruments view) captures raw PCM from the microphone —
no lossy codec touches the take. A level meter runs while you record (up to
120 s); **Edit in Sample Lab** then opens the take for cropping and chopping
before anything reaches the pool. Browsers only expose the microphone on
secure origins, and will ask for permission on first use.

## Instruments (F5)

The left list shows every defined instrument slot; rows light up while an
instrument plays. Above it:

Two rows of three: the top row fills a slot from outside the project, the bottom row makes something new inside it.

- **New…** — pick presets from the bundled GeneralUser-GS SoundFont and merge them in. A **Soundfont** dropdown at the top of the picker offers **Microtone Touch** beside it — the fifteen small instruments a new project starts with, and Microtone Touch plays — and every soundfont in your [soundfont library](#soundfonts), with the note you left on each; New… opens on the one you used last. The bundled soundfont and the library's are already converted, so their instruments come in at once, whole — each listed with the pool space it takes — and a library soundfont's round robins and random layers with them.
  - **Replace** (under the list) puts the one program you tick in place of an instrument of this project's: every note that played it plays the new one, in the same number, and a layered instrument or FM rack built on it keeps it. Only the zones and velocity layers the song's notes on that instrument can reach come in — from the library or the bundled soundfont the rest of the program is never even read, so a sampled piano of thousands of zones costs only the notes you use; an instrument nothing plays yet gets the whole program. The old instrument's samples, and the instruments it alone was layered from, go in the same step; its effect rack stays unless the new one brings its own. One undo puts the old instrument back. The same choice is on the soundfont picker of **Import…**.
- **Sample…** — build instruments from any audio file (`.wav`, `.mp3`, `.ogg`, `.flac`, …). The audio is decoded to mono and opens in the [Sample Lab](#the-sample-lab) for cropping, EQ and chopping before it is committed to the engine's 8-bit format.
- **Import…** — merge instruments (with their samples and patches) from a `.taud`, `.tsii`, `.sf2`, `.tsar` or `.bnk` file. A checkbox picker lets you choose which; SF2 drum kits are the bank-128 presets. An instrument or preset with a stereo sample wears an **ST** chip; a soundfont preset comes in stereo only with **Import stereo instruments in stereo** ticked, and is mixed to mono otherwise. The instruments a metainstrument is built from come along with it and land in `$100`–`$3FF`, out of the note column's way, whether or not you tick them; one ticked on its own, without its metainstrument, arrives as an ordinary instrument in `$01`–`$FF`. An AdLib `.bnk` needs no song alongside it — each patch you pick becomes an [OPL instrument](#opl-instruments), playable across the whole keyboard. The **▶** beside an instrument, preset or patch plays it — a C-4 held and let go, in this song's tuning — before anything is imported; a soundfont preset or a `.bnk` patch is converted the first time it is played, which takes a moment.
- **Record…** — record from the microphone; the take opens in the Sample Lab.
- **Paint…** — draw a waveform by hand and add it as an instrument.
- **Meta…** — build a **metainstrument**: one instrument made out of several of the project's instruments — or an **OPL** or **PSG instrument**, made out of nothing, or a **formant instrument**, made out of the pool's samples or sung from an OPL or PSG instrument. A chooser asks which first — **Layered**, where every child is heard and the mixer sums them, **FM Rack**, where the children modulate each other and only operator 0 is heard, **OPL instrument**, one channel of the sound chip that played AdLib and Sound Blaster music, **PSG instrument**, two 8-bit-style oscillators, **Formant instrument**, which sings a syllable, or **Lyric instrument**, a formant instrument that sings words, a syllable a note. All six are described below.

All imports are single undo steps.

Below the list, **Export…** saves instruments as a `.tsii` pack — a file of instruments and their samples with no songs, which **Import…** reads like a project and **Open…** loads as a project's whole instrument set. Every instrument starts ticked; untick the ones to leave out. A metainstrument takes the instruments it is built from even when they are unticked, the instruments keep their numbers so the pack still matches the project's patterns, and only the samples the chosen instruments use go with them. Recordings in memory go too unless you clear their box. The project itself is not changed.

The pack goes into the File view's [Instruments](#instrument-packs) tab under the **File** name you give it, and can be downloaded from there. It can also carry a **Pack name**, **Copyright** and **Message** of its own: they belong to the pack, not to this project, start empty, and never replace the strings of a project the pack is later loaded into. Fill them in when the pack is meant to be passed around.

**Format** chooses what the instruments go out as. **Sound archive (.tsar)** saves them into the File view's [Soundfonts](#soundfonts) library instead, as one archive under the **File** name you give it: each ticked instrument becomes one of its instruments, with the instruments it is layered from and its samples whole, and **New…** then offers them to any project, numbered from `$01`. Only sampled instruments, and layered ones built of them, can go into an archive; FM racks, OPL, PSG, formant and lyric instruments are greyed out. The archive's **Archive name**, **Copyright** and **Comment** are its own, and the song's composer and copyright go with it as the notes on what it was made from, which **About** shows.

### Metainstruments: the family, and its two kinds

A **metainstrument** is an instrument whose record holds a **table of other
instruments** where an ordinary one holds a sample. It sits in an ordinary
instrument slot, a pattern cell plays it like anything else, and what it sounds
is built from the instruments its table names.

*Metainstrument* is the family. Which kind a particular one is comes from its
record's type number, and there are two:

| Kind | Type | Its table is | What you hear |
|---|---|---|---|
| **Layered** | 0 | a list of **layers** | every layer the note falls inside, sounding **at once** — a voice each |
| **FM Rack** | 4 | an **operator rack** plus the algorithm that wires it | **one voice**: whatever the algorithm makes of them |

They share the table, byte for byte — the same sub-instrument, mix, detune and
pitch × velocity rectangle per row — and the editor gives each kind its own tab
over it (**Layers** and **FM**). What differs is what those entries *mean*: side
by side, or fed into one another.

**OPL and PSG instruments are sources for all of them.** A Layered
metainstrument, an FM Rack and a [formant instrument](#formant-instruments) each
accept an [OPL instrument](#opl-instruments) or a [PSG instrument](#psg-instruments)
as a source — a layer, an operator, or the voice a formant instrument sings
with — just as they accept an ordinary one.

### Building a Layered metainstrument

**Meta… → Layered** picks any number of ordinary instruments and stacks them
into a single new one. Each pick is **copied** into a sub-instrument slot
(`$100`+, a range pattern cells cannot address) and the copies become the
layers, so:

- the instruments you picked stay in the list, still selectable and jammable, and every pattern that already plays them keeps working;
- the copies share their sources' samples, so the stack costs no sample-pool space.

Each row of the picker has a **count**. Leave it at ×1 for an ordinary layer, or
raise it to stack the *same* instrument several times — the way a chorded or
unison instrument is built. A count above 1 makes **one** copy and points that
many **linked** layers at it, so the whole stack stays a single instrument you
edit once: retune or refilter it and every voice follows. The tally beside the
picker reads both limits that matter — the 25-layer table and how many voices a
note will now cost.

Every layer starts at unity mix (159 = 0 dB) across the whole note and velocity
range; spread and narrow them on the new instrument's **Layers** tab. A layer's
own editor — its General, envelope and Zones tabs — opens with **Edit…** on its
row; with Settings → User interface → **Lay layered instruments open**, every
layer's editor is laid out below the list instead, one after another, each
under its name (its **Effect rack…** opens the layer on its Effect rack tab, and
**Advanced Edit…** on its Zones tab fills the panel until **Back** returns to
the list).
Metainstruments of either kind are not offered as picks — the engine resolves a
layer directly to a sample, so metainstruments cannot be nested. OPL, PSG and
formant instruments are: they layer like any other.

### Building an FM Rack

**Meta… → FM Rack** takes the same picker and makes something quite different
out of it. The instruments you pick become **operators**, and instead of sounding
side by side they modulate each other: one operator's output bends where in the
waveform the next one is read, which is what turns two plain samples into a
sound neither of them contains. The whole rack is **one voice** however many
operators it has — the modulators are never heard directly, only what they did
to the carrier.

Order matters here in a way it does not for layers. The **first** instrument
picked becomes **operator 0**, the *principal*: it is the one that reaches the
lane, and its envelope, its fadeout and its sample ending are the note's. The
rack starts wired as a plain chain — the last operator modulates the one before
it, all the way down into operator 0 — and the **FM** tab is where that is
changed.

Everything about **how long the note lasts** is operator 0's too: its New Note
Action, its key lift and its Duplicate Check settings are the whole rack's, and
the other operators are never asked. So a rack of bells set to *Note Fade* rings
on over the next row exactly as a sampled bell would, whole — the modulators go
with the note they were shaping rather than being cut out from under it — and a
rack set to *Note Cut* stops dead. It is the one place a rack's operator 0
settings reach past its own oscillator, and it is why the principal is worth
picking first rather than reordering later.

An operator's **loop is its cycle**, and that is the one thing worth knowing
before picking instruments. A single-cycle looped waveform gives textbook FM,
with the operator's *level* reading as a modulation index: at 0 dB the modulator
sweeps a whole cycle either way, and every decibel above that is brighter. Point
an operator at a drum hit or a long sustained sample instead and it scrubs
through the whole thing — a much stranger noise, and a perfectly good one.

An OPL instrument can be an operator too, in either role: modulated, its
channel is bent the way the chip bends its own carriers; modulating, its output
bends the next operator like any other. So can a PSG instrument: modulated, both
of its oscillators are bent (its noises, which are not read by phase, are not). Metainstruments and formant instruments
are not offered as picks: an operator is a source, and they are made out of
one.

**Random phase**, on the rack's **Options** tab, starts every note a random
fraction of a period into the rack's sound instead of at the same point each
time. Notes that start identically reinforce or cancel each other the same way
wherever two of them, or the rack and another instrument, overlap at one pitch;
starting each somewhere else in its cycle evens that out, as a synthesiser's
random oscillator phase does. The whole patch moves together, so its timbre is
the same. Operators reading a loop move; a one-shot sample, or an OPL or PSG
operator, starts as it always does. A new rack has it on; a rack from an
earlier version keeps starting where it did until you switch it on.

### FM Easy Mode

An FM Rack can be worked in **Easy Mode**: the same rack, shown in the shape a
classic six-operator FM synth is played in. It is how **Meta… → FM Rack** starts
out — choose one of forty **presets**, give it a name, and the rack makes its own
operators, a sine each, without anything to pick. (Switch Easy Mode off in the
dialog to build one out of your own instruments instead.) An existing rack goes
into Easy Mode from its **Options** tab.

The **Easy** tab then sits in front of the FM tab. Both show the same rack: what
you change on one is there on the other.

- **Preset** rewires the rack to one of the forty: two of two operators, six of four, and the thirty-two six-operator algorithms. It can be changed at any time; the operators keep their levels, frequencies and envelopes, extra ones are dropped and missing ones are added.
- **Routing** draws the wiring and lets you change it by hand. Drag an operator onto another to make it modulate that one, onto itself for feedback, or onto **OUT** to hear it; drag the same way again to undo it. A connection that would close a loop becomes a feedback loop. The grid under the picture says the same thing — a row per operator, a column per place its output can go — and pressing a cell connects or disconnects it.
- Each **operator** has a **level**, a **multiplier**, a **detune** and a **phase**. The multiplier is the operator's frequency as a multiple of the key's: ×2 is an octave up, ×3 an octave and a fifth, ×1/2 an octave down. Every whole number from ×1 to ×31 is there, as on the DX7, and octaves reach from ×1/256 to ×256. Each one is within 0.002 cent of exact, so a ×3 modulator does not audibly drift against its carrier, and every kind of operator takes every multiplier, an OPL or PSG one included. The detune is a finer shift on top of it, of any size: one that reaches past halfway to the next multiplier is shown from that multiplier instead (×1 and 1000 cents reads as ×2 less 200 cents, which is the same pitch). **Fixed**, in front of the multiplier, is the DX7's fixed-frequency mode: the operator plays one note whatever the key, typed in place of the multiplier, and the FM tab's **Fixed** is the same switch. **Envelope** shows the operator's envelopes below the table, in the same editor as an instrument's, on a small tab each: volume, pan, pitch and filter. (An OPL or PSG operator has one envelope for pitch or filter, and one tab for it.) **Pan env** is the whole instrument's, whichever operator is open: the operators are mixed into one sound before it is panned, so an operator has no panning of its own.
- **Phase** is where in its cycle the operator starts every note, from 0 to just under 100 %. It is heard where operators meet: a modulator that starts at the top of its wave bends the attack differently from one that starts at zero, and two carriers at the same pitch add up at 0 % and cancel at 50 %. The FM tab has the same slider for every operator that is a looped single cycle.
- **Feedback** is counted as on those synths: 0 is none, then 1…7 doubles each step from π/16 up to 4π.
- **Output** is the whole instrument's level, and **Shared DSP…** opens the *principal* — the one part of the rack that is not an oscillator. Its volume and pan envelopes, filter, fadeout and New Note Action are the instrument's own, applied to the finished sound of all the operators together.

On the FM tab the Easy rack is an ordinary one: the principal is operator 0,
multiplying everything else (`… × 0` in the formula), the operators follow it, and
each feedback depth is one more operator, a constant. The multiplier and the
detune together are the operator's ratio there: ×3 is 1901.95 cents. A rack made by
an earlier version kept an odd factor such as ×3 in the operator's own waveform,
tuned three times as high; the FM tab marks such an operator **×3** beside its
ratio, and the next multiplier or detune you choose on the Easy tab moves the
factor into the ratio and puts the waveform back. Phase is the
waveform's own play start, so it is there on the waveform's instrument too. An edit there that the Easy
tab could not show — a ring modulation, say — is held with a note above it, until
you either undo it or choose **Apply and leave Easy Mode**. Turning Easy Mode off
in Options changes nothing but the tabs.

`S $Apsd` — *Instrument Sound Control* on an FM rack — gives operator `p` (as the
Easy tab numbers them) a vibrato of its own for the note: speed `s` and depth `d`,
each 0…F. On a modulator it is heard as the tone shimmering rather than the pitch
wobbling.

### The Timbre designer

**Design timbre…**, on the toolbar of an FM Rack's **FM** and **Easy** tabs, is a
small sound designer for additive sounds: you say how many partials, how bright,
how the note is shaped and where it should sound best, and it writes the rack — a
sine operator for every partial, all heard together, each with its own decay. A
rack not yet in Easy Mode is turned into one. Applying replaces the rack's
operators, and **Undo** brings them back.

What makes it more than a sound designer is that it knows the song's tuning. In a
tuning whose steps are all equal — 8-TET, 31-TET, Bohlen–Pierce and the rest — the
partials can be put **on its steps**. Two notes of such a sound, a step of the
tuning apart, then have overtones that meet instead of beating, and the tuning's
intervals become the smooth ones. That is how an 8-TET chord, rough on any
ordinary instrument, can be made to sound settled.

A tuning whose steps are **not** all one size — Pythagorean, the twelve lü, a just
scale or a temperament of your own from the Notation maker — works too, and so
does one whose period is not an octave. Its intervals are not the same from every
note, so the partials are put on its steps **above the root you design for** (the
note under **Best around**): chords on that note come out smooth, and on another
degree of the scale the same steps are other intervals. Only a notation with no
period at all — ProTracker's table of notes, raw pitches — leaves the partials
harmonic.

- **Partials**: 2 to 14. Each is an operator: a note of a 14-partial sound costs more to compute than one of 4, though either is one note against the polyphony limit.
- **Spectrum**: *Bright* (every harmonic, falling off as a sawtooth's do), *Soft*, *Mellow*, *Hollow* (odd harmonics only, as a clarinet's) and *Bell* (free to choose its partials and to move them further: glassy).
- **Placement**: *Harmonic* is the harmonic series as it is, what an ordinary instrument has. *On the grid* moves every harmonic to the nearest step of the tuning. *Smoothest* then moves a partial a step further wherever that makes the tuning's simple intervals smoother — but only where the gain is worth bending the sound for. The two are offered whenever the tuning has steps that repeat at a period.
- **Best around**: roughness depends on pitch, so a sound meant for the bass is designed with its partials further apart than one meant for a melody.
- **Shape**: *Held* rises over the attack and holds while the key is down; *Struck* dies away from the start, its upper partials faster by the **Brightness fall**; *Plucked* falls to its **Sustain** level and holds it. **Release** is how long the note fades for after the key is let go, at 125 BPM (it follows the tempo).
- **Attack bite** adds a real FM modulator on the fundamental for the first few milliseconds of every note, for a click or a bark.

The picture shows how rough two notes of the sound are, by the interval between
them, across one period: the designed sound in colour over the plain harmonic one
in grey, the tuning's steps ruled, and a mark under each step that came out as a
valley floor. Below it are the smoothest triad the sound makes in this tuning, and
every partial: the harmonic it stands for, its step, how far it is from that
harmonic in cents, and its level.

**Listen** writes the sound into the rack and plays it on the audition voices —
the root, then that triad. **Cancel** takes it back out; **Apply** keeps it.

### OPL instruments

**Meta… → OPL instrument** makes an instrument with **no sample at all**: one
channel of the Yamaha OPL2/OPL3 FM chip that played AdLib and Sound Blaster
music, which the engine runs the way the chip does — its sine operators and
their eight waveforms, its envelopes, its tremolo and vibrato, its rhythm
drums. It takes no pool space and costs **one voice**. A new one starts as a
plain two-operator tone and opens on its **OPL** tab, ready to be shaped.

In the file it is metainstrument type 8, but it holds no table of other
instruments: it is an ordinary instrument with the chip where its sample would
be. So it keeps everything an ordinary instrument has — volume, pan and
pitch/filter envelopes, fadeout, New Note Action, filter, panning — around the
chip's own sound. AdLib songs, AdLib `.bnk` banks, a Scream Tracker module's
AdLib instruments and OpenMPT's OPL instruments all arrive as OPL instruments
([Importing music](#adlib-songs)).

An OPL channel plays one note at a time. With **New Note Action** at *Note Cut*
— what every imported one uses — a new note keys the **same** channel on again,
its envelopes carrying on from where the last note left them, exactly as the
chip does when a note is retriggered; any other NNA lets the old note ring on
beside the new one, as a sampled instrument would.

An OPL instrument may be a **layer** of a Layered metainstrument, which is how
two chip patches are stacked into one sound, an **operator** of an FM Rack, and
the voice a **formant instrument** sings with.

**Convert to FM rack** (on the OPL tab, under the chip's switches) rewrites
the instrument, in its own slot, as an **FM Rack in Easy Mode** whose operators
are samples, so every note the song plays on it now plays the rack — and the
sound can be taken where the chip cannot go: other waveforms, more operators,
envelopes with more points, filters. Each chip operator becomes a rack operator
with the same waveform (drawn as one cycle), the same multiple, its level
(as a modulation depth for a modulator), its envelope (the chip's attack,
decay, sustain and release, measured and written as envelope points) and its
vibrato; the connection becomes the rack's wiring and the feedback a feedback
loop on operator 1. Everything else the instrument had — its own envelopes,
fadeout, filter, New Note Action, panning — moves onto the rack's shared
processing. One undo step brings the OPL instrument back.

The chip's key scale level and key scale rate are taken as they are at middle
C, so the rack keeps them for that note but not the way they change across the
keyboard, and its tremolo has nothing to become; a dialog after the conversion
lists any of these the instrument used. The three noise drums (snare, cymbal,
hi-hat) cannot be converted, and nor can an OPL instrument that another
instrument uses as a layer or an operator.

### PSG instruments

**Meta… → PSG instrument** makes another instrument with **no sample at all**:
two oscillators, **A** and **B**, in the style of the programmable sound
generators of 8-bit consoles and home computers. Each plays one of sixteen
waveforms — DC, seven pulse widths, a saw, a triangle, three 1-bit noises, a
4-bit saw and triangle like the Famicom's, and silence — under an envelope that
is the OPL chip's own, with its tremolo and vibrato. The two are **added** or
**multiplied**. It takes no pool space and costs **one
voice**. A new one starts as a square wave on A, with a triangle an octave down
on B, muted, ready on its **PSG** tab.

In the file it is metainstrument type 9: like an OPL instrument, an ordinary
instrument with the oscillators where its sample would be, so it keeps every
envelope, the fadeout, the New Note Action, the filter and the panning around
them.

**The waveforms.** Each oscillator is a 0-to-1-volt generator, the way a
chip's output is, and its volts are spread over the lane's whole range: 0 V is
the bottom, 1 V the top. Waveforms 1 to 7 are pulses whose low part is that
many eighths of the cycle, so 4 is the square. **Invert** turns a waveform over
within 0 to 1 V: inverted DC is $F, inverted $F is DC, and an inverted pulse is
the opposite width. DC and $F are steady levels at the top and the bottom, so
on their own you hear them only as the note starts and stops.

**Multiplying** happens in volts, before the spreading: a pulse on A times a
triangle on B lets the triangle through while the pulse is high and holds the
bottom while it is low, and B set to DC simply passes A through. The envelopes
act afterwards, so a note always starts and ends from silence. The three noises repeat after exactly
32767, 2047 and 127 steps: the long one is plain noise with a faint pitch, the
short one rings like metal. A noise follows the note it is played at.

**Auto-advance** walks the waveform through a **Pattern** by itself as the
note plays — the sweeping-pulse sound 8-bit music makes with a duty-cycle table.
Its speed is in quarter ticks: 4 takes a step every tick, 1 four steps a tick,
0 is off. The pattern counts from the waveform the oscillator is set to, 1
being that waveform and 7 six steps on, wrapping from pulse 7 round to pulse 1 —
DC is not a pulse width, so it is never stepped to. From pulse 4, the first
pattern plays 4 5 6 7 1 2 3 2 1 7 6 5:

- `1 2 3 4 5 6 7 6 5 4 3 2` — up six and back down, one step at a time
- `1 3 5 7 5 3` — the same sweep two steps at a time
- `1 4 7 4` — three steps at a time
- `1 4` — back and forth between two

Only the pulses (1 to 7) advance; DC and the other waveforms stay put. The
**Pattern** picker names each pattern by the waveforms it will actually play
from the oscillator's waveform — from pulse 4 the first one reads `456712321765`
— and follows when you change the waveform; for DC and the waveforms that do
not advance it shows the offsets above.

**Reset on trigger.** A real chip's oscillators keep counting between notes, and
so do these: a new note on the lane carries on from the last one's phase, noise
and auto-advance. Tick **Reset on trigger** on an oscillator to start it afresh
on every note instead, which is what you want for a sound that should begin the
same way each time.

**Muting** an oscillator leaves the other one exactly as it is, in either mix:
muting B of a multiplied pair gives you A alone, not silence.

**Changing it from a pattern.** `S $Axxx`, *Instrument Sound Control*, changes
an oscillator while the song plays: `S $A0xx` and `S $A8xx` set A's or B's auto-advance, `S $A1xx` and
`S $A9xx` (up to `$3F`) its level, and `S $AF00`…`S $AF03` the mutes — none,
A, B, both. The change belongs to the **instrument**, so every later note of it
keeps it, until the song is played again from the start. While the song plays
the PSG tab shows these changes in the accent colour: the level, auto-advance
and mute fields show what `S $Axxx` has set, and each oscillator's waveform
window shows the waveform the auto-advance has moved it to. They return to the
instrument's own settings when playback stops.

As with an OPL channel, a PSG instrument whose **New Note Action** is *Note Cut*
plays a new note on the same pair, its envelopes carrying on; any other NNA lets
the old note ring on beside the new one. It may be a **layer**, an **operator**
of an FM Rack, and the voice a **formant instrument** sings with.

### Formant instruments

**Meta… → Formant instrument** makes an instrument that **sings**. Its sample is
the buzz of the vocal folds, and a model of the vocal tract shapes it into a
vowel; before the vowel it can say up to two consonants and a glide — [j], [ɥ],
[ɰ] or [w], each starting on its vowel [i], [y], [ɯ] or [u] and sliding into the
syllable's — the vowel can be **r-coloured**, as in *heard*, or **nasalised**,
as in French *bon*, and after it comes one more consonant, spoken when the key
is let go. So every note is one syllable, like *sa*, *stra*, *kwan* or *sjɚn* —
or, with no vowel at all, a consonant held for as long as the key is: a hummed
*ŋ*, a long *ssss* or *chhh*, a rolled *rrr*. It costs **one voice**, and everything an ordinary instrument has
— envelopes, fadeout, New Note Action, filter, vibrato, panning — works around
the sound it sings.

It is built from the **pool** rather than from other instruments. You give it a
**range** of the sample pool, and what it needs comes from the samples inside
that range — and from any recording loaded into memory (the Samples tab's R00,
R01 …), of which it uses whatever part the range covers, cutting out a window
at a time: the **source** the vowel is sung with, and the hiss, pop or breath
of each consonant. The range is yours to choose; the source is **chosen for
you**, for the vowel: of everything in the range, the looped stretch that suits
that vowel best — a plain tone rich in overtones (a single-cycle sawtooth is
ideal), or a recording of somebody singing that very vowel. Move the vowel or
the range and it is chosen again.

The consonants have a **noise generator** of their own, which needs no sample
at all — white noise, which is what a consonant's hiss is modelled on, so it is
nearly always the best choice and comes first. A sample can still be used, and
earns its place by what white noise has not: a click for a *t* or a *k*, the
colour of a real breath. For every consonant the instrument works out
**recipes** — the generator, or which sample, from where, played how fast and
tinted how — scored by how far from the real thing each will sound: its
**badness**, where 0 is ideal, under 1 is good and over 2 will sound wrong. A
noise sample, a cymbal, a crash, a breath or the hiss of a recording all make
good consonants; a pitched sample makes a whistling one. Whichever you pick,
it is brought to the same level, so a recipe changes how a consonant sounds,
not how loud.

A new formant instrument takes every sample and recording in the pool as its range, picks
the source that suits [a] best, sings [a] and opens on its **Formant** tab.

**How a note sings.** A note says its onset consonants, then holds the vowel.
A **key-off** speaks the coda and ends the note; a syllable with no coda goes
on singing its vowel through the release, until the fadeout ends it. A **note
cut** stops it at once, and a **note fade** or **fast fade** fades the vowel
away without ever saying the coda.

**Each syllable gives way to the next.** A new formant instrument's New Note
Action is *Note Off*, and its **Duplicate Check** is *Lane → Key-off*: whenever
any note arrives on the lane — this instrument's, another formant
instrument's, or a plain sampled one — every syllable of it still singing its
vowel there is keyed off. Each speaks its coda while the lane starts the next
syllable, the way connected speech runs one word into the next, and a coda
already being spoken is left to finish. Words spelt out syllable by syllable,
an instrument each, run together this way.

A key-off also releases the envelopes and starts the fadeout as on any
instrument. A new formant instrument's fadeout is 256, four ticks — about 80 ms
at 125 BPM: a syllable with no coda fades away under the next one rather than
singing on beneath it. The fadeout is how long such a syllable lingers —
lengthen it to let syllables overlap, as a choir's would — and a fadeout
shorter than a coda cuts the coda short, so a long coda wants a longer one
(32 is about two-thirds of a second). A new formant instrument's volume
envelope rises from silence to full in 4 ms and holds there on its sustain, so
a syllable never starts with a click whatever its source does. For a quick crossfade
instead, the vowel ending the moment the next syllable starts and its coda
unsaid, set the Duplicate Check to *Sample → Cut*: for formant instruments
"the same sample" means **made from the same pool range**, so any syllable
made from that range ends the old one's vowel.

**The vowel follows the note.** A singer pitched higher has a smaller vocal
tract, so the vowel's formants rise a little with the pitch, and once a note climbs past the vowel's
first formant the instrument does what a soprano does: it opens the jaw to keep
that formant on the note, so a high [i] turns towards [ɛ] and a high [u]
towards [ɔ].

**Even loudness.** However loud or quiet its source — a plain tone or a stretch
of a recorded voice, whichever loop the vowel chose — the instrument first
brings it to one level, a full-scale sawtooth's. Then the vowel and the
consonants shape it without making it louder or quieter **to the ear**: an [i],
whose power lies low where hearing is dull, comes out as loud as an [a], not
merely as strong on a meter. Changing the vowel changes the timbre, not the
loudness; set the volume with the instrument's own controls as on any
instrument.

**Changing the vowel in a pattern.** `S $Afgr` — *Instrument Sound Control* on a
formant instrument — moves the vowel of the note on its lane: `$f` is how open it is, `$g` how front, `$r` how rounded, each 0…F.
`S $A0F0` is [i], `S $A0FF` is [y], `S $A00F` is [u], `S $AFF0` is [a];
the Formant tab shows the command for whatever vowel you set there. On the row
that starts the note it is that note's vowel from the start; later in the note
it glides there. The next note starts from the instrument's own vowel again, so
a sung text writes one on each syllable whose vowel differs. A note without one
sings the instrument's vowel as it stands — edit the vowel while a note holds
and you hear it move; a note given its own keeps it.

**Nasalising, r-colouring and the coda in a pattern.** `S $9xxx` — *Formant
control* — says the rest. `S $9002` nasalises the note's vowel, `S $9001`
r-colours it, `S $9003` does both and `S $9000` neither, whatever the
instrument says; like `S $Afgr`, on the note's first row it is the note's from
the start, and later it glides there. Add `$10` — `S $9010` to `S $9013` — and
the note moves into its coda **now**, with the key still held, and holds the
consonant until you let go: "nal" goes on singing its [l], "nan" hums its [n],
a [t] holds its closure. Letting go ends the consonant the way a coda ends —
the [l] fades, the [t] bursts. The bits are
set with it, so a nasal vowel running into its coda is `S $9012`.
`S $91xx` is how long this note's glides take, `$xx` steps of 2 ms, in place
of the instrument's **Vowel glide**. While the song plays, the Formant tab
shows what these commands gave a sounding note in the accent colour: on the
**Nasalised** and **R-colouring** buttons, in the **Vowel glide** field, and
as the commands themselves under the chart.

**It can sing with an OPL or PSG instrument instead of a sample.** Pick one
under **Sung from** on the Formant tab and the vowel is sung with that chip
patch, at its own tuning; the sample stays where it was, for when you switch
back. The chip instrument is copied in as part of the formant instrument, and
**Edit** beside it opens the copy.

**It needs no samples at all.** Pick *Nothing from the pool* as its **Pool
range** and it takes nothing from the pool: it sings from its OPL or PSG
instrument alone, and every consonant uses the noise generator. In a project
with no samples — a chiptune made only of OPL and PSG instruments — **Meta… →
Formant instrument** makes one that way, sung from the first OPL or PSG
instrument in the list; pick another under **Sung from**.

**A syllable with no vowel.** Set **Nucleus** to *no vowel* and the syllable's
last onset consonant is held where the vowel would be, for as long as the key
is down — a **syllabic consonant**: [ŋ̍] or [m̩] hummed, as in the drawn-out
nasals of many singing traditions, [n̩] or [ɴ̩], [s̩] or [t͡ʃ̩] hissed, [r̩] rolled,
[l̩], [h̩]. A nasal or an *l* is held as loud as a vowel; a hiss at its own level.
Put a consonant before it for [sn̩] or [pr̩], and a coda after it, said when the
key is let go. With no onset consonant the coda's consonant is the one held. The
vowel chart still says where the tongue rests — what an [h] is coloured by.

**Nasalised vowels.** Set **Nasalised** and the vowel is said with the velum
lowered, as French *on*, *an* and *un* or Portuguese *mãe* are: its first formant
rises a little and a nasal resonance beside it takes its strength. A consonant
before or after it opens or closes the nose on its way in or out, so *tõ* and
*mɐ̃n* run smoothly.

**Secondary articulations.** The onset's last consonant can carry a second
gesture: **ʲ palatalised** — the tongue raised as for [i] behind it, as Russian's
soft consonants — **ˠ/ˤ velarised or pharyngealised** — the back of the tongue
drawn back, dark, as Arabic's emphatic consonants or a dark *l* — and **ˀ
glottalised** — the glottis shut through it, no breath after it, the voice in at
once, as Korean's tense consonants ㄲ ㄸ ㅃ ㅆ ㅉ, or a sonorant said after a
catch in the throat. There is no labialised one: for a [kʷ], pick **[w]** as the
**Glide** and shorten **Consonant length** until the [w] stops sounding like a
syllable of its own and becomes a rounding of the [k].

**How the coda lets go.** A stop at the end of a syllable is **released** as
written — the closure opens with a small burst — or **unreleased**: the closure
is made and never opened, as every Korean final stop is (*국* [kuk̚]). A coda can
also be **velarised** — a dark [ɫ] — or **glottalised**: its voice stopped short
by a closure of the glottis instead of fading, and a stop then breathes no
aspiration.

**Velars are made where the vowel puts the tongue.** The back of the tongue meets
the palate further forward before [i] than before [u], so [k], [ɡ], [kʰ], [ŋ],
[x] and [ɣ] take their place from the vowel they meet — their burst high before
a front vowel and low before a back one — which is what tells them apart from a
[t].

A formant instrument may be a **layer** of a Layered metainstrument, but not an
operator of an FM Rack.

### Lyric instruments

**Meta… → Lyric instrument** makes a formant instrument that **sings words**:
you give it lyrics, and it sings them **one syllable a note**. Write a melody
with the instrument number on its first note only, and each note after it sings
the next syllable:

```
G-4 23 .....   de
E-4 .. G $0100   (the glide: still de)
E-4 .. .....   zi
C-4 .. .....   de
G-3 .. .....   zi
D-4 23 .....   de   (the number again: the lyrics start over)
```

- A note with the **instrument number** sings the **first** syllable; every note after it **without** one sings the next, and after the last the lyrics start over from the first.
- **Tone portamento** (`G`, `L`) does not move on — the note keeps singing its syllable as it slides, which is how a melisma is written — and nor does a **retrigger** (`Q`), which says the same syllable again.
- Each lane keeps its own place in the lyrics, and playing from the middle of the song finds every lane where it would have been.

- As a **layer** of a layered metainstrument it does **not** sing its lyrics. Each lane's place in them belongs to the lane's own instrument, so every note of a layer says one and the same syllable: the one the instrument had before it was given lyrics. To double a sung line, put the other instrument on a lane of its own.

When you type notes into a pattern with a lyric instrument selected, Microtone
leaves the instrument number out of every note but the first of the lane, so
that the lyrics carry on rather than starting over. Jamming one on the keyboard
sings its lyrics on, a syllable a key.

**The Lyrics tab** holds the words. Write them in **IPA** or in **X-SAMPA**
(which spells IPA with the letters on a keyboard), one syllable a note,
separated by spaces, full stops or hyphens: *de.zi.de.zi gim.mi*. Each syllable
is read as a formant instrument's syllable is — up to two consonants, a glide,
the vowel with its marks, one consonant after — and a syllable with no vowel
holds its consonant, so *n* is a hummed [n̩]. Under the box, an **IPA keyboard**
types the symbols your keyboard has not got. The lyrics are applied when you
leave the box or press **Ctrl+Enter**; until then the line below them counts
the syllables, or points at the first one that cannot be read. While the
instrument sounds, the syllables it is singing are marked in the lyrics and
under **Syllables**. Nothing is marked while it sounds as a layer, as a layer
does not sing the lyrics.

**Consonant length.** Every consonant is said at the base length set on the
Formant tab. Spoken, a [sta] takes far longer to reach its vowel than a [de];
sung, the vowels want to land on their notes alike. **Towards the median**
draws every syllable's way to its vowel towards the lyrics' median: at 0 each
syllable is as it is spoken, at 100 they all take the median — a [sta] squeezed
and an [a] after a lone [d] stretched — and natural singing lies somewhere
between, where your ear puts it. Under **Each consonant**, folded away, you can
make any one consonant longer or shorter wherever it is said.

**A length for some syllables.** Click a syllable under **Syllables** to pick
it, Shift+click another to pick the run between them, or select them in the
lyrics, and give the pick a length of its own: a line of English in a Korean
song, say, whose clusters want their own pace. Those syllables keep that length
however far the rest are drawn towards the median, and are left out of the
median themselves; **Clear their length** gives them back. A length stays on
its syllable when you edit the lyrics around it. Each syllable shows how many
milliseconds it takes to reach its vowel, outlined when the median moved it
(solid shortened, dashed lengthened) and green when it has a length of its own.

**The Formant tab** of a lyric instrument holds what every syllable shares: the
pool range and the source, how the voice follows pitch, the base consonant
length and the vowel glide. The noise each consonant hisses or pops with is
chosen from the range, as it is for any formant instrument, and chosen again
when the range changes. Any formant instrument can be given lyrics there, with
**Sing lyrics…**, starting from the syllable it says.

#### Jiva: gibberish lyrics

A lyric instrument can sing words that are not words. **Jiva** leaves a
syllable, or part of one, to be **drawn** rather than written, with three
marks (its notation, **Eri**):

| Written | Sings |
|---|---|
| `*` | a whole syllable drawn: onset, vowel and coda |
| `(` | a drawn onset and vowel (an open syllable) |
| `)` | a drawn vowel and coda, with no onset |
| `(a` | a drawn onset before your [a] |
| `(a)` | a drawn onset, your [a], a drawn coda |
| `a)` | your [a] and a drawn coda |
| `(ak` | a drawn onset before your [ak] |
| `ka)` | your [ka] and a drawn coda |

A bracket stands where the part it draws would be, so what is between the
brackets is a vowel with, at most, the part the brackets leave alone: `(pa`
is refused, as [p] and `(` both claim the onset. The marks mix freely with
written syllables, in IPA or in X-SAMPA: `a.(.(.*.( | *.(.).(`. They are on
the IPA keyboard, under **Drawn**. A new lyric instrument starts with three
lines of them, to sing until you give it words:

```
a.(.(.*.( | *.(.).(
d͡ʒɪ.va.ɛ.ɾɪ.ɸʊ
*.*.( | (.(.(.* | *.(
```

The drawn sounds come from these, the more common at the left; a cluster is
drawn about one onset in seven:

| Part | Drawn from |
|---|---|
| Onset | [t] [k] [m] [n] [l] [s] [d] [ɾ] [v] [p] [b] [ɡ] [f] [j] [r] [z] [θ] [ð] [x] [ʃ] [d͡ʒ] [t͡ʃ] [h] [w] [ɣ] [ʒ] [ɸ] [β], and the clusters [pɾ] [tɾ] [kɾ] [dɾ] [ɡɾ] [fɾ] [θɾ] [pl] [kl] [ɡl] [fl] [st] [sp] [sk] [sm] |
| Vowel | [a] [i] [o] [e] [u] [ɛ] [ɔ] [ɪ] [ʊ] |
| Coda | [n] [s] [m] [l] [ɾ] [k] [t] [ŋ] [r] |

**A draw is not a dice roll each time.** The same lyrics sing the same
syllables every time, on every computer, until you ask for others: while
the lyrics have a mark, **Draw** shows the number of the draw they sing
(0 to begin with) and **Draw again** draws every mark anew — undo brings the
last draw back, and typing a number you noted brings that one. Each syllable
is drawn on its own, by its place in the lyrics: editing one leaves the
others as they were (as long as they keep their places), and writing a vowel
into a `(` keeps the onset it drew. Under **Syllables**, a syllable with drawn
parts is underlined with dots, spelt as it is sung.

### Release instruments

An instrument can sound a second instrument as its note is **let go**: a
piano's dampers falling, a guitar string's fret squeak, the breath at the end
of a horn note. Pick it in the **Release** group at the bottom of the
instrument's General tab (a layered instrument or an FM rack: its Options tab):
**Release instrument** is any other instrument of the project, and **Edit**
opens it — or, with Settings → User interface → **Lay layered instruments
open**, its own editor is laid open below the group, as a layer's is. It then belongs to the instrument that uses it, as a layer does: the
instrument list leaves it out.

The release sounds once for each note, at the note's pitch and the volume it
was struck at, beside whatever the lane plays next — so a release instrument
with zones split by key and by volume answers both. It sounds when the note
is let go in any way:

- a key-off (`===`, or `K` and `S $Dxny`'s delayed ones), a note fade or a note cut (`^^^`, `S $Cx`);
- the next note on the lane, whatever the instrument's New Note Action does with the old one — except **Continue**, which keeps the note sounding (below);
- the sustain pedal coming up (`# $FF00`), for notes it was holding;
- a past-note action (`S $70`, `S $71`, `S $72`) on a note left sounding in the background, and a Duplicate Check that ends it;
- lifting a key you are auditioning it with.

Stopping, jumping to another row and the polyphony limit cutting a voice are
not musical, and sound no release.

- **On the key**: when the instrument's New Note Action is **Continue**, the old note keeps sounding after the next one starts, as under a sustain pedal. With this on, its release sounds then, as the key goes; off, it waits until the note itself is released — by `S $71` (past note off), `S $72` (past note fade) or `S $70` (past note cut).
- **Release velocity**: `^ $ddrr` on the key-off's row makes the release as loud as `rr` says instead of as loud as the note was.
- **Only while sounding**: no release for a note that has already died away by the time it is let go — its sample ended, or it faded out.
- **Decay**, in dB per second: the longer the note was held, the quieter its release, as the string it imitates has rung down. Held 2 seconds at 3 dB/s, the release starts 6 dB down; 0 dB/s, always at its own level. The time held follows the song's tempo, and does not run while playback is paused.

A release voice belongs to the note's lane: the lane's mute and fader reach
it, and so do its past-note actions. It counts towards the polyphony limit as a
note does. A release instrument cannot have a release of its own.

A release also bends with its lane, as a string goes on ringing under a bend
after the key is let go: pitch slides (`E`, `F`) and portamento (`G`, `L`) on
the lane after the key-off move the release too, until the lane strikes its
next note. The released note sounds on through its release: a `G` with a note
and no instrument number bends the release even when the instrument itself has
gone quiet, and plays nothing new. With an instrument number it strikes a new
note — the instrument from its start, with a release of its own when it is let
go — and the earlier release rings on where it was.

The release goes wherever its instrument goes: a duplicate gets its own copy,
a renumber moves either end, an import from a bank or a sound archive brings it
along, and **Clean up** keeps it while its instrument is kept. Renaming either
instrument here keeps the pairing; a project saved by an older Microtone that
renamed one of them loses it, rather than sounding the wrong instrument.

SFZ instruments added to the soundfont library (File → Soundfonts) bring their
release samples (`trigger=release`) this way, as an instrument named after the
program with "(release)".

### Duplicating an instrument

The **Duplicate** button beside an instrument's name copies it into the lowest
free number in `$01`–`$FF` and selects the copy, ready to edit. This is how you
build a variant — a shorter fadeout, a different filter or envelope, another
zone map — without importing the same sound twice.

The copy **shares its source's samples**: only the instrument record and its
Ixmp patches are copied, so a duplicate costs one instrument number and no
sample-pool space at all. Editing the copy's *settings* never touches the
original, but editing the *sample* (in the Sample Lab, or by dragging its loop
markers) changes what both play, because it is one sample.

Duplicating a metainstrument of either kind copies its sub-instruments too — a
stack's layers, a rack's operators — into fresh `$100`+ slots, so they can be
retuned or refiltered without moving the original. Entries that shared one
sub-instrument still share one copy — the *linked ×n* relationship survives. The copy is named after its source with a
`(2)` (then `(3)`, …) suffix; rename it in the name box. One undo step.

### Renumbering an instrument

The **Renumber…** button beside an instrument's name moves it to another number
in `$01`–`$FF`. A number that is already taken is refused (free it first). Its
patches, its name and any metainstrument layer that uses it always follow the
move — that is internal wiring. Its **pattern cells** are a musical decision, so
they only follow if you tick *Point those pattern cells at the new number*;
left unticked, the notes keep naming the old (now empty) number. One undo step
either way.

### Working on several instruments at once

**Select**, at the foot of the instrument list, lets you pick several
instruments and duplicate, renumber or delete them together. While it is on, a
click on a row picks it or lets it go, and **Shift**+click picks every row from
the last one you clicked; **All** and **None** do what they say. Picking never
changes the instrument the panel is editing. **Ctrl**+click (**⌘**+click on a
Mac) or **Shift**+click on a row starts picking straight away, with the
instrument you were editing already picked. **Done** puts the list back as it
was.

- **Duplicate** copies every picked instrument, as the Duplicate button does one, and picks the copies instead, so a renumber can follow straight away.
- **Renumber…** moves every picked number by the same amount, typed in hex: `+10` moves `$03`–`$07` to `$13`–`$17`, and `-2` moves them down to `$01`–`$05`. The run may land on itself, as `+1` does, since every instrument moves at once. A number taken by an instrument that is not moving is refused, and so is a move past `$01` or `$FF`. The pattern cells follow only if you tick the box, as for one instrument.
- **Delete…** deletes them all in one dialog, which adds up what the single delete would say for each of them: the notes that play them (which can move to one other instrument), the metainstruments to rewire, the sub-instruments that go with them, and the samples nothing else uses.

Each of the three is one undo step, however many instruments it moves.

### Editing an instrument

- **General** — hover over any label to see what that setting does to the sound. Global volume, volume swing, fadeout; default pan (which becomes **default azimuth**, and on a spatial song **default elevation**, once the song has a surround model — see [Surround panning](#surround-panning)), pan swing, pitch-pan separation and centre; wide-range detune (with hex-word and cents readouts); **New Note Action** (cut / continue / off / fade / release), Duplicate Check Type (never / note / sample / instrument / **lane** — any note arriving on the lane, whatever plays it) and Action (cut / off / fade); **On Retrigger (effect Q)** — *Note cut*, the default, starts the sample again in place and lets the note's envelopes, key-off and fade go on; *Follow NNA* treats every retrigger as a new note, so the sound being restarted rings on, releases or fades as the New Note Action says (with Note Cut as the action, each retrigger crossfades instead of restarting abruptly); filter mode (**ImpulseTracker** or **SoundFont2**) with cutoff and resonance shown in Hz/dB for SF2 mode. The Sample section binds the sample and opens the **play/loop/sustain marker editor** — draggable play-start, loop-start and loop-end markers, loop mode (off / forward / ping-pong / one-shot) and sustain, affecting this instrument slot only. Play start, loop start and loop end are all spinners here too, so a number read off the waveform's hairline can simply be typed in. **Auto loop** searches the sample for a loop region that plays without an audible click and writes the two markers for you: pick *cleanest*, *balanced* or *longest* (how much of a tick you will accept in exchange for keeping more of the sample) and it reports how long the loop is and how loud its seam is, in dB below the sound carrying it. It searches for whichever loop mode is set — forward and ping-pong click in different ways and want different loop points — and it only ever writes when you ask, so the numbers stay yours to adjust afterwards.
  - **From the list**, under *Sample ptr*, is the same binding as a list rather than an address: every sample in the pool, plus the [recordings loaded into memory](#long-recordings-in-memory) in a group of their own. Choosing one writes its pointer, length, rate and loop into this record in a single undo step; choosing a recording points the instrument at its first 65535 bytes, which the spinners then move. It is a copy, not a link — the list is *derived* from what the instruments point at, so a row can appear or disappear as you use it, and the row shown is always the one this record's own pointer lands on.
- **Vol env / Pan env / Pitch / Filter** — envelope graphs. Drag nodes vertically for values, horizontally for timing; the **Log timescale** button switches to a logarithmic timescale. The pitch/filter tab follows the instrument's envelope role. Every envelope reads 0–255: on Vol env that is the same scale as the volume column, 255 being full volume.
  - **Volume envelopes from older projects** were 0–63. An instrument that comes in with one, in a project you open or one you import from a bank, a soundfont or another tracker's file, has its volume envelopes (and those of its Advanced Edit patches) converted to 0–255 as it arrives; it sounds the same, within a tenth of a decibel. MOD and Impulse Tracker export convert them back, exactly.
  - **Dragging a node sideways** moves it between its neighbours: the nodes after it stay where they are, so the envelope keeps its length. Hold **Shift** to take the nodes after it along instead, as changing the **Seg** of the node before it does. The last node lengthens or shortens the envelope by exactly as far as you drag it — the graph's scale holds still until you let go, and the empty strip on the right is room to drag it into. A node stops one step short of its neighbour, since a segment of zero would end the envelope there.
  - **The mouse wheel zooms** the time axis about the pointer, and on a touch screen **two fingers pinch** it, zooming about the fingers and scrolling as they slide (a pinch that comes close to the whole envelope snaps to it). **Shift+wheel**, a sideways wheel, or dragging empty graph scrolls it, and a **double-click** on empty graph shows the whole envelope again. Zooming back out stops once on the whole envelope, then goes further out — room to drag the last node a long way. While zoomed, a thin bar along the top shows which part you are looking at.
  - Segment lengths are stored in steps: 1/256 s (about 4 ms) up to an eighth of a second, and twice as long with each doubling of length after that. A dragged node moves in its segment's steps, and the segments either side of it cannot always add up to exactly what they did, so the graph keeps the next node still unless that would put the dragged one more than a few pixels from the pointer. Zoomed in, the dragged node goes exactly where you put it, and the next one gives way by less than half a step.
  - An **OPL**, **PSG** or **formant** instrument has room for only one pitch-or-filter envelope, so it shows a single **Pitch/Filter** tab, with an **Envelope role** switch — **Pitch** or **Filter** — at its top. Switching keeps the nodes and reads them the other way.
  - **＋ Add node** and **－ Remove node** act on the node the spinners point at: adding splits the segment after it, or extends the envelope when that node is the last one, and removing merges its segment into the one before it so the timing after stays put. Node 0 is anchored at t=0 and cannot be removed; removing the last node shortens the envelope.
  - **From a pattern**, `/ $vvpp` moves the note that is sounding to node `vv` of its volume envelope and node `pp` of its panning envelope; a `: $ccff` beside it does the same for the pitch and the filter envelope. The numbers are the ones the **Node** field shows, in hexadecimal: node 10 is `0A`. `FF`, drawn dim, leaves an envelope alone, and a number past the last node means the last. An instrument with only one of the pitch and filter envelopes uses `cc`, or `ff` when `cc` is `FF`.
  - **Copy** and **Paste** (or **Ctrl+C** and **Ctrl+V** while an envelope is on screen) carry a whole envelope — its nodes with its Sustain, Loop and Carry settings — onto any other envelope: another tab of the same instrument, another instrument, a patch envelope in **Advanced Edit**, or a project open in another tab or window. Paste replaces the envelope you are looking at and switches it on, in one undo step; it leaves alone what belongs to the tab rather than to the shape (Pan env's *use default pan*, the Pitch or Filter role). A copy made by an older version, from a 0–63 volume envelope, is rescaled when it is pasted, so the shape comes across top to top.
  - **Envelope present** is what makes the envelope sound at all: switch it off and the nodes are kept but ignored — on the Vol env tab the instrument then plays at full level, on Pan env at the lane's own pan. Editing a node switches it back on if it was off, in the same undo step: adding a node, dragging one, or typing its value or segment length — an envelope you are shaping is one you mean to hear. On the Pitch and Filter tabs switching it on is also what claims the record's shared slot for that role. The patch envelopes in **Advanced Edit** work the same way.
  - Switching it on the first time switches **Sustain** on with it and carries its start and end to the new last node, so an envelope you are building arrives holding its final level until key-off rather than needing two more buttons found before any of it is audible. Switch either off and it stays off — the pair is only ever set by the click that brings the envelope into existence.
  - A **Sustain** point sitting on the last node follows it when you add another, so an envelope that holds its final level until key-off keeps doing that instead of turning into a hold halfway through. Sustain and loop points left pointing past the end are pulled back in when the envelope gets shorter.
  - **Carry** (beside *Envelope present*) makes a new note **continue** this envelope instead of restarting it: the playhead stays where the last note left it, so a slow pan sweep or a filter opening can run across a whole phrase of repeated notes rather than resetting on each one. Each envelope carries — or does not — on its own. A note that has been let go still hands its envelopes on, for as long as it can be heard; a note that changes instrument starts afresh. This is also what makes a run of notes tied by `G` sound the same whether or not each row names its instrument.
  - **Fadeout at the end** (on the volume envelope) makes the instrument's fadeout wait: a note let go plays the envelope to its last node first and fades only there, as in Impulse Tracker, so a long release is heard to its end. A note still held when its envelope ends above 0 fades there too. With it off, the fadeout begins at the key-off. Instruments from an `.it` file come with it on.
- **Effect rack** — the instrument's [effect rack](#effect-racks): its own harmonic filter, equalisers, dynamics, expander or gate, transient shaper, unison, saturator, delay, reverb and limiter, with four monitors. Every kind of instrument has this tab.
- **Zones** — the Ixmp key/velocity zone map with a live trigger overlay: a dot stands at the pitch and velocity each note was struck at, and every zone made from the sample it plays is lit, so one note lights several zones where they share a sample ([Advanced Edit](#advanced-edit-ixmp-patches) says more). Drag the grip under the map to make it taller or shorter; a double-click on the grip puts the usual height back. The **Advanced Edit…** button opens the full patch editor (below).
- **Formant** (formant instruments) — the vocal tract. A formant instrument has the General tab (where its sample is the source) and the envelope tabs as well, but no Zones: one source sings every key.
  - **Material**: the **Pool range** — pick one sample, one recording in memory, *All samples and recordings*, or *Nothing from the pool* (an OPL or PSG source and the noise generator alone; the addresses and the Source are then hidden, and every consonant's sample is handed to the generator) from the list, or type the two pool **Addresses** below it. Then the **Source**, which the instrument chooses itself: the looped stretch of the range that suits the vowel best, shown with where it comes from (a window of a recording reads *R00 @ 12.34 s*), its loop, the vowel it was chosen for and its badness. A sample that does not loop is given a loop, and so is one whose own loop sits in its faded tail (a quiet loop costs: it is lifted, noise and all, to the instrument's level); the source is tuned so that the instrument's middle C is middle C, and a note plays from the loop — not from whatever comes before it in the sample. An instrument that does start ahead of its loop is held to its level by the louder of the two; **Choose again** brings it up to date. It is chosen again in the same undo step whenever you change the range or the vowel; **Choose again** does it on demand, after editing the samples, say. Moving the vowel with `S $Afgr` in a pattern does not change the source. **Sung from**, above it, is what the vowel is sung with: *Its sample* — the Source — or one of the project's OPL or PSG instruments, copied in as part of this one; **Edit** opens the copy, and the Source then waits, unused, until you switch back.
  - **Vowel**: the vowel chart, drawn as Geoff Lindsey draws it — the first formant down the side, the second across, high on the left — with every IPA vowel marked where it sounds. The ring is the **tongue**: drag it to move the vowel, and the shaded region is everywhere the tongue can go. **Roundness** is the **lips**: rounding them lowers every formant — a little for [i] → [y], a great deal for [ɯ] → [u] — so the region and the ring move back and down as you round, and you hear it. Vowels that need the other lip setting are faded; click any symbol to take that vowel, lips included. Below them, **Nucleus** — *vowel*, or *no vowel*: the syllable's last onset consonant held in its place — and **Nasalised**, then the vowel's formants and the `S $Afgr` that sets it in a pattern. A note already sounding follows every edit. While the song plays, a note of this instrument that `S $Afgr` has given a vowel of its own shows on the chart as a dot in the accent colour — with a dashed line to where it is gliding — and the vowel and its command are named beneath the readout; it keeps that vowel until the note is triggered again.
  - **Syllable**: **Onset**, **Onset, second**, **Secondary articulation**, **Glide**, **R-colouring**, **Coda** and **Coda release** — consonant, consonant, its second gesture (— ʲ ˠ/ˤ ˀ), glide, vowel, r, consonant, how it lets go (— ◌̚ ˠ/ˤ ˀ). With no vowel, Glide and R-colouring do nothing and are dimmed. **Glide** picks the semivowel said between the onset and the vowel, or none; **R-colouring** colours the vowel with an r the whole note through — its third formant falls to that of the [ɝ] in *heard*, and a front vowel is drawn back under it ([ə] becomes [ɚ]); the readout shows the result. For **Onset** and **Coda**, click one to pick its consonant from an IPA chart, each symbol coloured by how well it can be made — green good, amber fair, red poor — or **No consonant**. A consonant that hisses or pops takes its best recipe, usually the **noise generator**, and the list beside it offers the others, best first: the generator, or a sample with where in it the noise starts (@), how fast it is played (×) and whether it is brightened or darkened. Every one is brought to the same level. Nasals, *l*, *r*, *w*, *j* and the like are made from the voice alone and need no sample. The chart's **Aspirated** row keeps the breathy-voiced stops beside the aspirated ones — [bʱ] beside [pʰ], released with a murmur of breath into the vowel, as Hindi says them — and **Aspirated fricative** holds [sʰ], Korean's ㅅ, its hiss followed by breath; among the affricates are [c͡ç], [t͡θ], [ɡ͡ɣ] and the glottal [ʔ͡h], a catch of the throat released into [h].
  - **Pitch and timing**: **Size follows pitch** (how far the formants rise with the note — 64 is what research on singers points to, 0 keeps one size), the **Reference note** at which the chart's formants hold exactly (C3, a man's speaking pitch; with no vowel it is fixed at C3 and dimmed), **Consonant length** (×2 is twice as slow) and **Vowel glide**, how long `S $Afgr` takes to move the vowel and `S $90kx` to nasalise it or r-colour it.
- **OPL** (OPL instruments) — the chip's own controls, laid out as the chip lays them out. An OPL instrument has the General tab and the envelope tabs as well, but no Zones: one chip channel plays every key.
  - **Kind** is what the channel is: a **2-op** or **4-op** melodic channel, or one of the five rhythm drums — **Bass drum**, **Snare**, **Tom**, **Cymbal** and **Hi-hat**. Switching kinds keeps the operators a kind does not show, so a trip to another kind and back loses nothing; the first switch to 4-op starts the second pair as a copy of the first.
  - **Deep tremolo** and **Deep vibrato** widen the chip's tremolo from 1 to 4.8 dB and its vibrato from 7 to 14 cents. **Note select (NTS)** moves which bit of the pitch Key scale rate follows. **Low F-number range** picks the chip's octave block the way the Korean OPL3 tracker did; Key scale rate and Key scale level read the block, so an imported `.sop` keeps the brightness and envelope speeds it had there. On the real chip all four are shared by every channel; here each instrument keeps its own.
  - **Algorithm** draws the operators as the chip's data sheet draws them, the signal running left to right into OUT — a wire into a box is modulation, wires that meet are heard together — beside the channel's two controls. **Feedback** bends operator 1's phase by its own output, 0 none to 7 the most; operator 1 is the only one the chip feeds back, and the curl over its box is dashed while Feedback is 0. **Connection** joins the operators: on a 2-op channel and the bass drum, *FM* (operator 1 bends operator 2, and only 2 is heard) or *Additive* (both are heard); on a 4-op channel, one of the chip's four connections, written as the diagram draws them — *1 → 2 → 3 → 4*, *1 → 2 + 3 → 4*, *1 + 2 → 3 → 4* and *1 + 2 → 3 + 4*, an arrow where one operator bends the next and a plus where two are heard side by side. The snare, tom, cymbal and hi-hat are one operator each, drawn going straight out, with neither control.
  - One group per **operator**, its envelope sketched at the top: **Attack**, **Decay**, **Sustain level** and **Release** (each 0…15, the sketch drawn on the chip's own doubling time scale), **Level** (0 the loudest, 0.75 dB a step), **Key scale level**, **Multiple**, **Waveform** (0…3 the OPL2's, 4…7 the OPL3's), and the **Tremolo**, **Vibrato**, **Sustain** and **Key scale rate** switches. Hover a field for what it does.
  - The **Snare**, **Cymbal** and **Hi-hat** mix their operator with the chip's noise and with a **partner** operator's phase, on the channel beside them: the partner's **Multiple**, and — for the cymbal and the hi-hat, whose partner sits on another channel — its **pitch** in cents from the drum's own.
  - Every field is one undo step per gesture — holding a spinner's + is one step, not twenty — and a voice already sounding the instrument hears an edit at once, as a chip channel does when its registers are rewritten.
- **PSG** (PSG instruments) — the two oscillators, laid out as the OPL tab lays out its operators. A PSG instrument has the General tab and the envelope tabs as well, but no Zones.
  - One group per **oscillator**: a small window drawing its **Waveform**, the envelope sketched below it, then the waveform picker, **Attack**, **Decay**, **Sustain level**, **Release**, **Level**, **Key scale level** and **Multiple**, the **Sustain** and **Key scale rate** switches — every one the OPL operator's, with the same meaning — and the PSG's own: **Invert**, **Reset on trigger**, **Tremolo** (off, 1 dB or 4.8 dB), **Vibrato** (off, 7 or 14 cents), **Auto-advance** (in quarter ticks) and its **Pattern**.
  - The **Mixer** group: **Mix**, *Additive* or *Multiplicative*, and **Mute A** and **Mute B**.
  - During playback, what `S $Axxx` and the auto-advance have changed is shown in the accent colour — the level, auto-advance and mute fields, and the waveform window — and put back when playback stops. Edits work as on the OPL tab: one undo step per gesture, heard at once.
- **Layers** (the Layered kind) — a Layered metainstrument plays several sub-instruments at once, and this table is the whole editor for that stack. Each row carries an editable **mix** (0–255, 159 = 0 dB, live dB readout), a **detune** in cents with ◂ ▸ buttons that step a whole degree of the song's own notation, and the **pitch** and **velocity** bounds that decide when the layer sounds at all, both ends included (velocity is the note's volume, 0–255). The ▸ beside row 0 marks the foreground layer: the first layer covering a trigger plays on the lane itself and the rest spawn background voices, so the order here is priority — **drag a row by the handle in its # column** to change it. The handle is a button as well as a grip: focus it and ↑ ↓ move the row without a pointer. Where the pane is too narrow for a row in one line, it goes on two, with the name over both, **mix** above **velocity** and **detune** above **pitch range**; in a narrow pane each field has its name above it.
  - **Add layers…** brings in more instruments (the same picker, counts and all), **Duplicate** makes another voice of the layer's own sub-instrument ready to detune, and **Chord…** does a whole chord or unison spread in one action, using the same just intervals, chords and inversions as the [chord maker](#the-chord-maker). **Preview** there sounds the stack before you commit to it — the layer's own instrument at every pitch the panel lists — and stops on a second press, after a couple of seconds, or as soon as you pick a different chord. The layer you start from is the voice nearest unison and stays where it is, so an inversion decides which note of the chord that layer plays and the rest are placed around it.
  - Duplicated layers are **linked**: they share one sub-instrument, badged *linked ×n*, so editing it moves every voice of the stack together. When one voice needs to differ, **Unlink** gives that layer its own copy.
  - **Fixed**, in front of the detune, makes the layer **non-melodic**: it sounds one note whatever key is played, and the field beside the button stops being a detune and becomes that note — an absolute pitch, typed as a word (`$5000`) or a name (`C-4`), with ◂ ▸ still stepping degrees of the song's notation. This is how a layer that is a *sound* rather than a *pitch* is written: the click of a hammer, a breath, a bar of noise under the low keys. The pitch bounds still decide which keys reach the layer — the flag only fixes what it plays when one does — and everything else about it, mix and velocity bounds included, works as before. Switching it on or off keeps the note the row was showing, so nothing jumps.
  - Each row's **Edit…** button opens that layer instrument in its own editor, with the same General / envelope / Zones tabs any instrument gets (its Advanced Edit lives on the Zones tab, as usual) — this is how you reach the sub-instruments of MIDI-imported instruments, whose layers are not listed on the left. A breadcrumb above the name walks back to the metainstrument that owns it.
  - The last layer cannot be removed (a metainstrument with no entries in its table is not one); delete the whole instrument instead.
- **FM** (the FM Rack kind) — the operator table above, the algorithm below. It is the same table as the Layers tab's, because a rack is the same record read another way, with two columns renamed for what they mean here: **level** is the operator's output level, which doubles as its modulation index when it modulates something, and **ratio** is its detune from the played note — an octave up is a 2:1 modulator, a twelfth is the inharmonic one that makes bells. The pitch and velocity bounds still gate: an operator whose bounds exclude the note falls silent for it, which is how a patch gets brighter as you play harder.
  - The ▸ beside row 0 marks the **principal** operator, whose envelope is the note's own. **Drag an operator by its handle** (↑ ↓ with the handle focused) and the algorithm is renumbered with it — the patch sounds exactly the same, but this is how the principal is chosen. The algorithm's own words reorder the same way.
  - The meter in the toolbar is the real limit. The operator table and the algorithm share 250 bytes of the record — 10 bytes an operator, 2 a word — so more operators means less room for wiring, and the bar shows both at once.
  - **Algorithm** is the wiring, shown three ways. The line beside the heading is the patch as an expression: `0[1[2]] + 3` reads "operator 2 modulates 1 modulates 0, and 3 is a second carrier beside it". Under it is the **diagram** — the picture an FM chip's manual prints, turned on its side so the signal runs left to right into OUT. A box is an operator, a wire into one is modulation, a curl over one is an operator modulating itself, and wires that meet are summed; a ring modulation or an inversion gets a mark of its own. Below that is the same patch as an editable list, one word a row.
  - The diagram only appears while the algorithm verifies — there is no picture of a patch that does not resolve, and half a picture would read as a working one.
- **Options** (both metainstrument kinds) — the record's own flag byte, which describes the whole instrument rather than any one entry in its table. It is quoted in hex beside the description, because that is what the file holds and what a bug report has to say.
  - **Percussion** stops **Transpose** and **Retune** from moving this instrument's notes, and gives it a stem of its own on export. Playback is unaffected — the engine ignores the flag, exactly as it does the same flag on an ordinary instrument.
  - **Strict layering** (Layered records only; greyed out on a rack, which has no layers to drop) changes what happens when a trigger falls inside a layer's rectangle but outside that layer instrument's own zones. Normally the layer sounds anyway and, matching no zone, falls through to the instrument's base sample — which is how a closed hi-hat ends up ringing under an open one. With strict layering the engine drops the layer for that note instead. Producers of Layered kits set it *and* give each layer instrument its own canonical zone, so that "no zone matches" unambiguously means "this layer has nothing to say about this note".
  - **An edit that does not verify is held in the editor, not written into the song.** Half-finished algorithms are normal — you cannot rewire a rack without passing through states that do not add up — so the words stay on screen and editable, marked in red under a banner, while the rack in the song goes on playing the last algorithm that worked. Repair the highlighted row and the whole held edit is applied as one undo step. Leave the FM tab and it is dropped, and the working rack is what you come back to.
  - A rack **already in the song** whose algorithm does not verify — a file from an older build, or from another tool — plays nothing, and says so under the same banner. Its operators are listed as usual; only the algorithm has to be written again.
  - Each word says what it does and what it does it to. **read** sounds an operator on its own; **read ×FM** sounds it modulated by whatever the words before it produced; **feedback** taps what an operator produced one sample ago, which is how a rack modulates itself; **combine** adds, ring-modulates, inverts, duplicates or swaps what is on the stack. The **≡** figure beside each row is how many values are stacked up after it — a finished algorithm ends on exactly one, and that value is the sound.
  - An operator no word names is badged *unwired*: it costs its bytes and makes no sound. That is also the only kind that can be removed — an operator the algorithm still names is guarded, because deleting it would leave words pointing at nothing.
  - **Fixed**, in front of the ratio, makes a **fixed-frequency** operator, the *FIXED* mode of a Yamaha DX7: it sounds one note whatever key is played, and the field beside the button stops being a ratio and becomes that note — a word (`$5000`) or a name (`C-4`), with ◂ ▸ stepping degrees of the song's notation. A fixed modulator puts the same formant, resonance or noise band on every key, which is what makes a struck metal plate or a vocal-sounding patch stay put while the melody moves under it. The pitch bounds still decide which keys reach the operator. Switching it on or off keeps the note the row was showing, so nothing jumps. A fixed operator 0 makes the whole rack one pitch, like a drum.
  - **Duplicate** on an operator's row puts a copy right below it, **linked** to the same sub-instrument (badged *linked ×n*, and **Unlink** separates them, as on the Layers tab), at the same level and ratio. The algorithm is renumbered around it, so the patch sounds unchanged; the copy starts *unwired*, ready for you to give it words. It greys out when the rack has no room left for another operator.
  - If the algorithm does not add up, the expression line says why and the offending row is highlighted. A rack whose algorithm does not verify is silent rather than unpredictable.

### Advanced Edit (Ixmp patches)

An instrument may carry a list of **Ixmp patches**: per-zone sample bindings over a pitch × velocity rectangle, each optionally overriding envelopes, fadeout, filter and more. A note plays a patch whose rectangle contains it — which one, where several do, is the instrument's **Overlapping zones** setting — and when none does, the base instrument's sample plays. Advanced Edit is a whole-panel editor for this list:

- **Overlapping zones** (above the list) — what a note does where several patches contain it:
  - **First match** (where every instrument starts) — the first of them in the list plays, every time; a patch that earlier ones cover entirely is never heard.
  - **Round robin** — they take turns in list order: the first snare hit plays the first sample, the second hit the second, and so on round. Each key keeps its own turn however the notes interleave, and every playback starts again from the first.
  - **Random** — they take turns at random, never the same one twice in a row.
  - Round robin and Random are for several recordings of one sound — the hits of a drum, the bows of a string — so that repeated notes do not repeat one recording exactly. Patches that overlap are always *alternatives*, one sounding per note; to sound samples **together**, use a Layered metainstrument. A stereo instrument's own sample, kept as a hidden patch covering the whole keyboard, plays only where no zone does, in every mode.
- **Patch list** (left) — one row per patch plus the *base* fallback row. In First match a ⚠ marks a patch whose rectangle overlaps an earlier one, so it is not heard where they overlap; in Round robin and Random a ⇄ marks the patches that take turns. **＋ Add**, **Duplicate**, **Delete** and **▲/▼** (match-order reorder) sit in the header; every action is one undo step.
- **Sort by** (above the list) — **Number** is the match order, which **▲/▼** change. **Pitch**, **Velocity** and **Sample** (by the sample's name) only show the same patches in another order: every patch keeps its number, and the instrument plays as before. The choice is remembered.
- **Zone map** — the patches as rectangles over pitch (x) × velocity (y). Click a rectangle to select its patch.
  - **What sounds** — the zones made from the **sample** a note plays are lit. Several zones are often made from one sample, each with a pan, a tuning or an envelope of its own, and then one note lights them all. This is normal: only one of them plays, and the dot lies in it.
  - **The dot** — one for each sounding note, at the pitch and velocity it was **struck** at. It stays there while the note slides, fades or decays, and goes when the note ends. A retrigger (`Q`) strikes the note again with the sample it has, so its dot moves to the new volume and may leave the zone that plays.
  - **Zoom** — the wheel or a two-finger pinch zooms in pitch, about the pointer or the fingers; Shift+wheel or a drag scrolls, and a double-click shows every zone again. While it is zoomed, a bar along the top shows which part of the zones is in view, and picking a patch in the list scrolls the map to it.
  - **Height** — drag the grip under the map to make it taller or shorter; a double-click on the grip puts the usual height back. The height is remembered.
- **Detail form** — the selected patch's rectangle (its velocities are note volumes, 0–255, both ends included: one zone may end at 182 and the next begin at 183), sample binding (pick any pooled sample — rate and loop follow), play/loop points, rate, detune, loop mode/sustain; pan / note-volume / auto-vibrato overrides (unchecked = inherit from the base instrument, and *Auto-vibrato override* covers all five of its fields at once — a zone with the box clear plays the instrument's own vibrato); and the *extra block*: per-patch fadeout, filter cutoff/resonance (IT or SF2 units) and SF2 initial attenuation.
  - **Pan** — the override is a *note* pan, so a bank whose zones pan apart keeps its spread wherever the lane is pointed, and `S $80xx` rotates the lot ([note vs lane panning](#note-volume-vs-lane-volume-note-pan-vs-lane-pan)).
  - **Stereo** — makes the patch play a [stereo pair](#stereo-samples): **Ch 2** picks the pooled sample that supplies the second channel (only same-length samples can pair up, since one set of loop points serves both), and **Mode** chooses `L/R` (the channels *are* left and right) or `M/S` (mid/side, decoded to L = M+S, R = M−S at mix time). Binding the patch to a stereo sample sets all of this for you.
- **Vol / Pan / Filter / Pitch** sub-tabs — per-patch envelope overrides. Ticking *Patch overrides the … envelope* copies the base instrument's envelope as a starting point; the graph then edits exactly like the base envelope tabs (drag nodes, wheel or pinch zoom, add/remove, copy/paste, sustain/loop ranges, log timescale). **Wave** shows the bound sample with live play positions.

Jamming on the piano keys while the panel is open auditions the instrument live; the map, list and envelope graphs all follow the sounding voices. **‹ Back** returns to the normal tabs.

### Effect racks

Every instrument can have an **effect rack**: its notes sum into a bus of their own, the rack processes that bus, and the result joins the song. It is the per-track insert rack of a desk, saved in the file — anything that plays the `.taud` correctly plays it through the same racks. The **Effect rack** tab, the last tab of every kind of instrument, is where it is built.

**The rack is a numbered block, and instruments name it.** *New rack* gives the instrument an empty rack under the next free number (up to 255 in a project); *Use rack…* puts it on any other rack of the project, listed by number and name with the instruments already on it. The field at the left of the rack's bar is its **name**: type one and press Enter, and the lists show it beside the number; leave it empty and the rack is simply *Rack 3*. Instruments on one rack **share every setting** — moving a control moves it for all of them, and the tab lists who else is on it. *Make independent* copies the rack to a new number for this instrument alone; *Remove rack* takes the instrument off it. A rack no instrument uses is kept for the rest of the session — it stays in *Use rack…*, marked unused, so you can put the instrument back and find it as you left it — and dropped from the file the next time you save. A duplicated instrument starts on its original's rack.

**Separate mode or bus mode.** Two pushbuttons beside the rack's switch decide what the instruments on a rack share besides the settings. In **Separate mode** (where every rack starts) each instrument runs its **own copy** of the rack, so a compressor on the kick never ducks the snare and one instrument's echoes never feed another's. In **Bus mode** their notes are **summed into one bus** and the rack runs once over the sum — a group bus, as on a desk: put the drums on one rack in bus mode and its compressor glues the kit together, the kick pushing the snare down with it, and they share one reverb. A rack with only one instrument on it sounds the same in either mode. The monitors show the bus the instrument is on, so in bus mode every instrument on the rack shows the same group.

**Fifteen pieces of equipment, in a fixed order:**

| Equipment | What it does |
|---|---|
| **Harmonic filter** | takes chosen harmonics out of every note, or lifts them, by that note's own pitch — before the rack, so the notes of a chord never cut each other's harmonics (below) |
| **Input trim** | gain into the rack, with a meter of the level before it and after it |
| **Expander / gate** | turns down what is quieter than its threshold by a ratio, as a downward expander, and shuts what is quieter than its floor all the way, as a noise gate — with hold, hysteresis and a key filter |
| **Equaliser 1** | up to eight bands: high-pass, low shelf, bell, high shelf, low-pass, notch; the cuts at 12 to 48 dB/octave |
| **Dynamic EQ 1** | a low shelf, a high shelf and four bells, each moving only when the signal crosses its threshold — cutting or boosting — and, with *Use sidechain*, listening to a different range from the one it changes |
| **Transient shaper** | lifts or lowers the start of every note (*Attack*) and what rings on after it (*Sustain*), however loud the note — one band, or up to six with crossovers between them |
| **Compressor** | one band, or up to six with crossovers between them, feed-forward or feedback |
| **Equaliser 2**, **Dynamic EQ 2** | a second pair, after the compressor |
| **Unison** | two to eight copies, detuned and — in a stereo song — spread across the width. Detune and width each have an LFO for how far apart the copies are and another for the centre they sit either side of; each can follow the tempo and restart on every note, and its waveform is picked with pushbuttons that draw it |
| **Saturator** | tape, soft clip, hard clip, tube or wavefolder, with drive, bias and trims — and the Mix tool's *Remove DC* built in, so neither the bias, a lopsided curve nor a lopsided input leaves the sound off-centre for a limiter further down to clamp on |
| **Tape delay** | in milliseconds, or in quarter ticks so it follows the tempo — a tempo change bends the echoes as tape would — with feedback through a high and a low cut, wow and flutter, drive, and ping-pong starting from either the left or the right |
| **Reverb** | size, pre-delay and decay, the decay split into up to four bands that each ring for a time of their own, and a damping at each end |
| **Limiter** | a look-ahead brickwall, the Mastering tab's, with an input gain |
| **Mix tool** | gain, stereo width (*Surround width* in a surround song), swap, polarity and *Remove DC* — a gentle 3 Hz high-pass, the one the Opus codec uses, that takes out any constant offset (a lopsided sample, say) before the rest |

The only choice of order is whether the tape delay feeds the reverb or the reverb feeds the delay (the selector beside the rack's switch). The harmonic filter always comes first.

**Switching a piece on inserts it, and from then on it stays.** Each piece has a **flip switch** at the right end of its titlebar, filled with the theme's colour while the piece is in circuit and empty while it is out; each equaliser band has one too. A piece you have never touched is not in the rack at all, but its settings are still there to look at, at their starting values; switch it on and it is inserted, or change one of its settings first and it is inserted switched *off*, keeping what you set. Switching a piece off *bypasses* it — its settings are kept, and it costs nothing while it is out. The equalisers start flat, the dynamic EQ with every band off and the transient shaper at 0 dB, so inserting them changes nothing until you move a control. Where a piece has a **Mix** slider in its titlebar — the expander, the transient shaper, compressor, unison, saturator, delay and reverb — it sets how much of the processed sound replaces the dry one; the delay and the reverb start mostly dry, as effects added to the sound. A multiband compressor's or transient shaper's dry signal is its bands recombined untouched, so a parallel mix does not hollow out the crossovers.

**Every unit folds** to its titlebar with the arrow at its left end (or a click on its name); the switch and the Mix slider stay usable while it is folded. Which units are folded is saved with the rack, so the project reopens as you left it and every instrument on the rack shows it the same way; folding is not an edit to the sound, so it never takes an undo step (it does count as an unsaved change). A piece that is not in the rack yet starts folded, and is saved the way it was shown once it goes in.

**The units draw what they do.** Each equaliser, dynamic EQ, the transient shaper and the compressor has a graph of the sound **going into it** (a line) and **coming out** (filled, in the Mastering tab's band colours), with its response over them on a ±24 dB scale. A dynamic EQ draws its resting response dotted and its response at this moment solid, the gap between them shaded — that shading is the EQ working — with a mark on each band and, for a band whose sidechain listens elsewhere, that range along the foot. The compressor draws its crossovers, each band's reduction above it, and the response its bands add up to right now; the transient shaper the same, each band's lift or cut above it. The saturator draws its **transfer curve** — input across, output up, against the straight line — with drive, bias, trims and Mix all in it. The unison shows where its copies sit across the stereo field and how far each is detuned, moving with the LFOs while the song plays, with a line at the centre they sit either side of. The reverb draws its tail (below).

**A dynamic-EQ band is a sidechain and an actor.** The **sidechain** is what listens: a filter at the *sidechain frequency* and *sidechain Q* — below it for the low shelf, above it for the high shelf, around it for a bell — whose level is compared with the band's *threshold*. The **actor** is what moves: the shelf or bell itself, at the *actor frequency* and *actor Q*. Ordinarily the sidechain listens exactly where the actor acts; *Use sidechain* gives it a range of its own, so a band can duck the lows whenever the highs get loud. The actor's gain is made of two parts. The **static gain** is the band as a plain equaliser — where it rests when nothing is over the threshold. The **dynamic** part is what the sidechain drives: above the threshold it grows by the ratio, toward a cut or a boost (*Cut* / *Boost*), never further than the *range*, with the attack and release a compressor has. The **actor gain** multiplies that dynamic part: at 0 dB the band moves exactly as computed, at +6 dB every movement is twice as deep, at −6 dB half. So a static gain of +2 dB, a dynamic cut of 4 dB and an actor gain of +6 dB put the band at +2 − 4 × 2 = −6 dB.

**Oversampling** is a setting of every equaliser here, the dynamic ones and the Mastering tab's too: *Off*, *2×*, *4×* or *8×*. A digital equaliser squeezes a bell or a shelf as it nears the top of the range: a broad boost at 14 kHz comes out narrower than it is set, and lopsided. The graph always shows the curve you get, so you can see it. Run at a higher rate, the same settings come out closer to the analogue shape: 2× takes most of the difference away, and at 8× there is next to none left. Below a few kilohertz it changes nothing worth hearing. It takes more computing power the higher it is: an equaliser at 8× about twenty times what it takes without, a dynamic EQ about four times.

**Bands are picked with pushbuttons.** A compressor, the transient shaper and a dynamic EQ show one band's controls at a time: the row of buttons above them (the compressor's and the shaper's bands by number, the dynamic EQ's *LS*, *B1*…*B4*, *HS* low to high) picks which, each button's lamp lit green while its band is on, and the **On** button beside the row switches the band you have picked in or out. Raising the compressor's or the shaper's **Bands** count splits its top band at a new crossover above the others (or, with no room left below 20 kHz, its widest band), and lowering it takes the top bands away: the crossovers you have set stay where they are either way. Clicking a row of the threshold strip picks that band too.

**The harmonic filter** works on each **note**, not on the instrument's summed sound: every note is filtered by its own pitch on its way into the rack, so the harmonics you pick come out of every note alike, wherever it slides or bends, and two notes of a chord never cut each other's (a C's fifth harmonic is almost an E's fourth: filtering the sum would take both). Say which harmonics with **Harmonics** and how much with **Level**: each row has presets — every harmonic, odd, even, every third, primes, octaves, all but the root; remove, −6, −12 or −24 dB, −6 dB per octave, +6 dB — and a field where either can be written as a **Motif expression** in `n`, the harmonic's number. Harmonics take true or false (`n % 2 == 0` the even ones, `contains([3, 5, 7], n)` a list, `prime(n)`, `power_of_two(n)`); Level takes decibels (`-inf` removes, `-6 * log2(n)` a slope, `n * 2` a rising boost), up to +24 dB. **Up to** is the highest harmonic they are worked out for (at most 128). An expression that does not work is named under the rows, and changes nothing. The plot shows the levels as bars from 0 dB, a removed harmonic reaching under the floor; **drag across the bars to draw them** instead (below the floor removes a harmonic, Shift leaves it alone), which replaces the expressions with your drawing — one undo step per drag. While the song plays, the plot also shows the instrument's sound into the filter (shaded) and out of it (a line), laid out so that each column is a harmonic of the newest note, whose pitch it names.

Each harmonic is caught by a narrow filter that follows the note: **Width** sets how narrow (1 is a twentieth of the note's pitch); a narrower filter cuts deeper but takes longer to close at the start of a note. A recording is rarely exactly in tune with the note it plays, so each harmonic also **finds** the partial it is after, as far as half its width away: a sample a few cents out of tune is filtered as deeply as one that is spot on, and a wider filter reaches further. **Stretch** moves the harmonics up onto a piano string's or a bell's partials, which sit sharp of the exact multiples, more so the higher they go. **Root offset** moves the pitch the harmonics are counted from — an octave down (−1200 ¢) puts filters on the half-harmonics too. **Mix** puts some of the unfiltered sound back. Every harmonic the filter works on costs a little computing power for every note that sounds, so the tab counts them; a harmonic left at 0 dB costs nothing.

**The expander / gate** acts on what is QUIETER than its **Threshold**, the opposite of the compressor, and it is both pieces at once. Between its **Floor** and the threshold it is a downward expander: it pushes the sound down by its **Ratio** (written 1:2 — every dB under the threshold becomes two), never further than its **Range**, so hiss, spill and long tails sink away while the notes go through. Under the floor it is a gate: it shuts, all the way to the range, and stays shut until the level climbs the **Hysteresis** back above the floor, so a level hovering at the floor does not make it chatter. Switch **Gate below floor** off and the floor is at minus infinity, a pure expander; set the floor at the threshold and it is a pure gate. The floor never sits above the threshold: drag the threshold below the floor and the floor comes down with it, raise the floor past the threshold and the threshold goes up with it. **Attack** is how fast it opens, **Release** how fast it closes, and **Hold** keeps it open that long after the level drops, so the end of a note is not clipped off. The **detector** listens by peak or by RMS; its peak is held over 25 ms, so a steady low note reads as steady rather than flickering with its own waves. With **Key filter** on, it listens through a low cut and a high cut of its own — a hi-hat's gate keyed above 300 Hz cannot be opened by the kick bleeding into it — while the sound itself passes unfiltered. It has a threshold strip like the compressor's, on a scale down to −80 dB, with both markers to drag (a drag takes the nearer): the threshold's tab at the top, the floor's at the foot with the shut region under it shaded. The bar turns the accent colour while the level is under the threshold, and a dotted mark shows where the expander has turned the sound down by its whole range.

**What is switched off is greyed, not hidden**: the floor and its hysteresis, the key filter's two cuts, the sidechain's range and the reverb's dampings stay where they are, so you can see what a switch would bring in.

**The compressor's mode** says what its detector listens to. **Feed-forward** hears what goes in, and the attack and the release are the times you set. **Feedback** hears what comes out, as many early hardware compressors did. It settles on the same curve — threshold, ratio and knee mean what they say — but gets there sooner the higher the ratio, as many times as the ratio says while the sound is over the threshold, and lets go at the release time once it is under it. For the same feel, give it a longer attack. In this mode the threshold strip shows the level coming out.

**The reverb** rings for as long as its **Decay** says, times a multiplier in each of its **Bands**. With four bands, as it is inserted, **Crossover 1** to **3** say where they part and **Band 1 time** to **Band 4 time** how long each rings, from a fifth of the decay to five times it: let the highs go first, as in a room with curtains, or the lows, to keep a mix clear, or only the middle. The graph is the tail itself: frequency across, time upwards, and the stronger the colour, the louder it still is, with a line where it has fallen by 60 dB. **Drag a band up or down** to set its time, and **a crossover sideways** to move it; point anywhere to read how long the reverb rings at that frequency. With one band the whole tail fades at the decay, and dragging sets that. **High damping** and **Low damping** take a little more off the top or the bottom at every pass through the reverb; they start switched off, as the bands usually sound more natural. A reverb from an older project sounds as it did: one band, with its damping on.

**The transient shaper** follows each note's level, not its loudness: one envelope finds where a note starts, another where it falls away, so a soft note and a loud one are shaped alike and a steady sound passes untouched. **Attack** lifts (or, below 0 dB, softens) a note's first moments, and **Attack time** is how long they count as its start — short for a click, longer to take in a whole drum hit. **Sustain** lifts or lowers what rings on as the note decays, and **Sustain time** how far into that tail it reaches. **Output** evens out the band's level afterwards. With several bands each works on its own range, so a kick's thump can be sharpened while its boom is cut short.

**Thresholds.** Under its graph, the compressor has a row for each band and a dynamic EQ for each band that is switched on (low shelf first, high shelf last), on the threshold's own scale of −60 to 0 dB. The bar is what that band's detector hears — a multiband compressor's band, or a dynamic-EQ band's sidechain — green up to the threshold and in the accent colour above it: that part is what the band is acting on. The marker is the threshold; **drag along a row** to set it (one undo step per drag). A compressor's row shades its knee; a dynamic EQ's marks, dotted, the level at which the band has moved its full range and moves no further.

**Point at any spectrum** for a hairline cursor that reads the axes where you point: the frequency, the level on the spectrum's scale and, where a response is drawn, the gain on its ±24 dB scale. It reads the graph's axes, not the curve or the spectrum under the pointer.

**Where it sits.** The rack is fed the instrument's notes with everything that shapes them — note and lane volume, the envelopes, the lane's fader and mute, the panning — and comes before the song's global volume (`V` and `W`) and the Mastering tab. A layered instrument's notes go through each **layer's** own rack first, then through the layered instrument's, so you can shape every layer on its own and the whole sound together; either rack may be left empty. A layer used by two layered instruments keeps a separate copy of its rack for each. A note left ringing by its New Note Action goes through the racks of the instrument it was. The limiter's look-ahead delays its instrument by 2 ms; an oversampled equaliser delays it by up to a tenth of a millisecond; nothing else in the rack moves an instrument in time.

**In a surround song** the rack runs over the instrument's whole sound field, so its positioning survives: the filters act alike on every channel and the dynamics hear all of them together. The mix tool's width becomes **surround width**: on an ambisonic scene (an AmbiX export, the binaural monitor) it scales every direction against the scene's omnidirectional part, exactly as stereo width scales the side against the middle; a speaker layout leaves it out. The swap, the unison's spread and the delay's ping-pong mean nothing there and are skipped; the tab says so.

**The monitors**, on the right, meter this instrument's bus while the tab is open: **Levels** (with *Pre* and *Post* — into the rack and out of it), **Gain reduction** for the expander, every transient-shaper band and dynamic-EQ band (a lift reads to the right), every compressor band and the limiter — both ruled inside the bar every 6 dB, every 12 dB more firmly, as the Mastering tab's are — the **Spectrum** (after the rack in the Mastering tab's band colours, before it as a line, a held peak, and the rack's equaliser curve over it on a ±24 dB scale, tilted +3 dB/octave like the Mastering tab's; levels ruled every 12 dB on the left, the curve's gain on the right), and a **Goniometer** — its dots in yellow — with its correlation in green under it — mono stands up the middle, a left-heavy sound leans left, and out-of-phase material lies flat, with the bar going red. The goniometer magnifies a quiet instrument to fill its square; the factor (×1.00 is life size) is in its bottom corner.

A project made by a newer version may hold equipment this one does not know; it says so once as the project opens, keeps that equipment and saves it back unchanged, and plays the rack without it.

## Mastering (F6)

Everything else in Microtone is about writing the music. This tab is about
delivering it: how loud the song ends up, whether it clips, how much of the
8-bit code space it actually uses, and what the chain did to get there.

The chain is part of the SONG, not of the editor. It is saved in the file, and
anything that plays that file correctly plays it through the same chain — so
what you hear here is what everyone hears. Each song in a multi-song project
carries its own.

**The tab makes no judgements.** Nothing here looks at your music and decides
anything about it. Every stage is a textbook block with the control it says on
the tin, in a fixed order; in exchange you get an unusual number of meters, so
that if the tool will not tell you what is wrong you can see it yourself.

### The rack

Seven stages, in signal order. Four of them — high-pass, equaliser, compressor
and limiter — have a flip switch at the right end of their titlebar that
bypasses them, and the **On** button at the top switches the chain as a whole.
With everything off the chain is not merely transparent — it
is absent, and the song renders exactly as it did before you opened the tab.

1. **Input trim** — level going into everything below. Set it once so the compressor threshold means the same thing from song to song. Its meter shows the level before the trim and after it, in red where it is over full scale.
2. **High-pass** — removes rumble and DC offset below the corner, at 12 or 24 dB/octave. Nothing musical lives down there, and what does live there eats headroom.
3. **Equaliser** — four bands with the response curve drawn above them, over a live spectrum of the music. All four start switched on at 0 dB, where an EQ band is exactly the identity, so turning the equaliser on and reaching for a gain slider does what it looks like it should. Band 1 can be a low shelf or a bell, band 4 a high shelf or a bell; the middle two are always bells. **Oversampling** runs it at 2, 4 or 8 times the sample rate, which brings a bell or a shelf at the very top closer to the analogue shape (see [Effect racks](#effect-racks)).
4. **Compressor** — one band, with a soft knee. The detector is *linked* across the pair, so the stereo image stays where the mixer put it. **Peak** follows transients; **RMS** follows programme level over a 10 ms window and is the slower, gentler reading. **Mode** picks feed-forward, where the detector listens to what goes in, or feedback, where it listens to what comes out and answers faster the higher the ratio. Its graph shows the spectrum going in (a line) and coming out (in colour), with the gain it stands at on a ±24 dB scale and what it is taking off shaded. Under it, the detector's level runs against the threshold, which you can **drag along the row**, and the gain reduction below that.
5. **Stereo width** — scales the side signal against the middle. 100% leaves the mix exactly as it was; 0% is mono; above 100% pushes it wider, and the Levels meters will show you what that costs the mono sum. In a surround song it is called **Surround width**: the pair still gets the stereo width, and an ambisonic export gets the same law across its whole scene (see *multichannel master* below).
6. **Limiter** — a look-ahead brickwall. The ceiling is a promise, not a target: it is arranged so that nothing can overshoot it, on any material. Switch on **True-peak ceiling** and it holds that promise against the 4× oversampled peak instead of the sample peak, so the file is still under the ceiling after a resample or a lossy encode. The limiter costs 2 ms of latency while it is on.
7. **Output gain** — the last thing in the chain, which means it sits *after* the limiter and can push the signal back over the ceiling. That is deliberate: it is the control the measure-and-set buttons write, and the meters will tell you if you have gone too far.

Every control is one undo step per gesture — a whole slider drag is one Ctrl+Z.

### Pre and post

The **pre / post** switch at the top decides which side of the chain the meters
read. *Post* is the master: what the file will hold. *Pre* is the mix arriving
at the chain — the untouched sum of your lanes — so the two together are a
proper A/B of what the mastering did.

Both are measured every block, so switching is instant and the two readings
always describe the same moment. The input trim is inside the chain, so the pre
reading does not move with it.

### The spectrum behind the curve

The equaliser's graph draws the live spectrum of whichever side of the chain the
pre / post switch is on, filled from the bottom, with the response curve over
it. It is coloured **by band**, in the same five inks the Radiation and Cloud
scopes use — salmon, yellow, green, cyan, violet, low to high — so the same
frequencies wear the same colour wherever in the app you meet them.

Each column shows the loudest bin that falls in it, snaps up and falls away
slowly, which is what makes a spectrum readable rather than a flicker.

The graph is ruled as the Effect rack tab's are: levels every 12 dB, labelled at the
left, and the response curve's gain (±18 dB) at the right. Point at it for a
hairline cursor that reads the frequency, the level and the gain where you point
— the axes, not the curve or the spectrum under the pointer.

**It is tilted +3 dB per octave**, pivoting at 1 kHz. Real music is not flat —
its energy falls away with frequency at close to that rate — so an untilted
analyser hands most of its height to the bass and the top octaves, where a good
deal of what you are EQ-ing lives, never get to say anything. Tilting by the
slope the music already has makes a balanced mix read as roughly level, and
pink noise come out flat, which is what makes 3 dB/octave the standard choice.
The **spectral distribution** in the offline analysis is tilted the same way and
says so in its key. Nothing that is *measured* is tilted: the loudness, the
levels, the crest and the bit usage are all untouched by it.

### The instruments

- **Loudness** — ITU-R BS.1770 / EBU R 128. **M** is the 400 ms momentary reading, **S** the 3 s short-term one, **I** the gated integrated loudness of the current playback (it restarts with the transport). **LRA** is the loudness range in LU: how far the quiet and loud passages sit apart. **PLR** is the headroom the peaks keep above the integrated level, and it falls as a master is squashed. **Crest** is peak over RMS with both halves measured over the same 100 ms window, so it is a figure about the music rather than about whichever sixteen milliseconds the meter last caught; the smaller red figure beside it is the **allpassed crest** of that same window — the same measurement after an all-pass cascade that scatters the phases and leaves the spectrum alone, which turns flattened tops back into peaks, so the further it runs above the plain reading the more peak the chain is eating. The faint ribbon along the top of the cell is the recent windows, which is how you see the numbers settling, climbing or collapsing rather than only where they are, and the red tip on the end of each of its bars is that window's gap between the two — invisible on clean material, a third of the bar on something hard-clipped. The bar draws the short-term reading with the momentary one as an amber tick over it, and the blue band lying across it is the loudness range itself — its two ends are the quiet and the loud passages on the same LUFS axis, so you can see that a mix with 9 LU of range is sitting at −20 rather than at −11. LRA is only the width of that band. Hover the LRA readout for both ends as figures.
- **Levels** — each bar carries **two RMS readings at once**. The bright **body** is the slow one, the same 300 ms window the Timeline's master strip has always shown; the dimmer **rails** above and below it are the fast one. On steady material they sit flush and the bar reads as one block; otherwise one overhangs the other and that step is the crest of the moment — rails past the body on a transient, body past the rails through a decay. Confining the fast reading to the rails is also what stops the whole bar shimmering, which is what it did when the fast reading was all there was. The three marks over them are statistics rather than one reading chasing itself. The **two amber lines** are the 5th and 95th percentile of the last three seconds: the level the programme is actually working at, and the distance between them is its short-term dynamic range. The **blue line** is the true peak — it holds for three seconds, then falls away at 20 dB per 1.7 s, and any peak taller than where it has fallen to takes it back up and starts the hold again. Two clip indicators, and they answer different questions: the **channel letter lights up** while clipping is actually happening and goes out again a moment later, and the **red tip past 0 dBFS** latches — once this take has clipped at all it stays lit until the transport starts another, because a clip thirty seconds ago is still in the file. **Click a lit red tip to clear it**, once you have seen it and dealt with it. One click clears every channel, and both sides of the chain — the gesture means "noted", not "noted, on this one bar". Behind the marks, each bar is ruled every 6 dB across the bar itself, every 12 dB more firmly.
- **Gain reduction** — how hard the compressor and the limiter are working. The bars grow leftward, because they are eating into the signal. Like the Levels bars, they are ruled every 6 dB inside the bar, every 12 dB more firmly, so a level can be read off the bar without looking up at the scale.
- **Goniometer** — beside Bit usage, the stereo pair on the side of the chain *Pre*/*Post* picks, drawn by the same beam as the master strip's: mono stands up the middle (*M*), the left channel leans left, out-of-phase material lies flat, and the trace burns brightest where the sound dwells. It is magnified to fill its dial, and shows the factor once it is. Under it, the **correlation**: +1 is mono, 0 two unrelated sides, and below 0 — the bar turning red — material that cancels when the pair is folded to mono.
- **Bit usage** — which output codes the delivered file actually touches. A mix that peaks 12 dB down throws two of its bits away before any dither gets a say, and shows up here as a narrow spike instead of a spread. The centre line is digital silence. **Effective bits** is the span the signal swings over; **entropy bits** is how many bits the distribution is really carrying, and is always the smaller of the two. Two choosers sit in its header: which delivery you mean (**16-bit · clean WAV** or **8-bit · device, gritty WAV**), and how much of the take you are asking about. **Whole take** is cumulative — the figure you would quote for the file, but one that is dominated within seconds by the loudest passage so far and never comes back down. **Last 3 s** and **Last 400 ms** are rolling windows over the same census, so *Codes used* rises and falls with the music and tells you what you are listening to right now is actually using. They are deliberately the same two windows the loudness readings use — 3 s is a passage, like short-term; 400 ms is a hit, like momentary — so every figure on the screen describes the same stretch. Switching between all three is instant; every span is kept running whichever one is on screen.
  - The chooser in the panel's header picks **which delivery you mean**. *16-bit · clean WAV* is the default and describes the clean stereo WAV: that export takes the mix bus to 16 bits with a light dither of its own, and the census draws the same dither, so an analysis from the start of the song counts the very codes the file will hold. *8-bit · device, gritty WAV* describes what a conforming player delivers instead, dither and all — which is what a gritty export writes — and at that depth the census is taken from the dithered output itself rather than by re-quantising the bus, because at eight bits the dither is most of the point.
  - At 16 bits, **codes used** against the **code span** is a second reading: a dense span is a signal that has really been worked at that depth, and a gappy one is a coarser source blown up to fit.

### Offline analysis

Live meters tell you what is happening *now*. **Analyse song** renders the whole
song as fast as the machine can and measures it every 100 ms, on both sides of
the chain at once, so a sag in the middle eight or a limiter working three times
as hard in the last chorus becomes something you can point at.

The summary lines give the whole-song figures for pre and post; the plot below
draws one measurement over the song's time axis, **dashed for pre and solid for
post**:

- **Loudness** — short-term LUFS through the song.
- **True peak** — the highest inter-sample peak in each 100 ms.
- **Crest** — peak over RMS, in dB, drawn as a **pair of lines with the difference shaded between them**. The plain reading is the lower of the two on anything that has been squashed: low crest means a dense, flat waveform. The other is the **allpassed crest**, the same measurement after the signal has been run through an all-pass cascade that scatters its phases while leaving its spectrum alone. A clipped waveform has flat tops, and a flat top has an artificially *low* crest; all-passing it turns those tops back into peaks. So the shaded band is a direct measure of how much peak the processing has eaten — a sliver on clean material, a thick stripe on something that has been hard-clipped, and nothing at all where the two agree. The summary prints its average width for each side as the **crest gap**. The band is drawn only where the allpassed reading runs *above* the plain one; where it runs below, which happens on very peaky material the cascade smears out, the lines simply cross.
- **Spectral distribution** — where the energy was sitting, through the song. One column per 100 ms, the five bands stacked as their *share* of that column's energy, in the same colours as the spectrum behind the EQ curve and with the same +3 dB/octave tilt (its key says so). A bass-heavy passage is a tall salmon band, a bright one a tall violet one, and a mix that changes character halfway through says so. It is a distribution rather than a level, so a quiet passage reads the same as a loud one with the same balance — the column's opacity carries the level instead, and a silent tail fades out rather than showing the shape of its own noise floor. This one draws the side the pre / post switch is on rather than a pre/post pair.

The analysis stops at the length cap beside the button and says so when it does,
and it is thrown away when you switch song or open another project — it
described that music, not this.

### Measure and set

Three buttons under the plot read the analysis and write one number each:

- **Set make-up from peak** — moves the compressor's make-up so the render's true peak lands on your target in dBTP.
- **Set make-up from loudness** — moves the compressor's make-up so the integrated loudness lands on your target in LUFS.
- **Set input trim** — moves the input trim so the mix reaches the EQ and the compressor at the target loudness. This is how one threshold setting comes to mean the same thing on every song.

They are arithmetic, not advice: each one reads a measurement, does a
subtraction, and lands as an ordinary undoable edit you can see and change.
Nothing here decides whether the target was right for the song.

**Why make-up and not the output gain.** Make-up is where a master's level is
actually found: it drives the limiter, which is what holds the ceiling. The
output gain is the last thing in the chain and stays yours — nothing writes it
for you.

**Clicking twice does nothing.** Each button works out a whole make-up value
rather than a nudge: it takes the make-up the *analysis* was rendered at, adds
the distance that render missed your target by, and writes the result. Whatever
is in the box at the time is simply overwritten, so a second click computes the
same number and changes nothing at all. The buttons stay available.

**One click may not be enough, though.** Make-up sits before the compressor's
own curve and before the limiter, so moving it does not move the master by its
own decibels — the limiter eats some of it, and how much depends on the music.
One click gets you most of the way; if the target matters to the decimal, run
the analysis again and click again, and it converges. The panel marks the
figures as behind as soon as any edit lands, which is your cue.

Any other edit *does* retire the two make-up buttons until you re-run the
analysis, and that is the honest answer rather than a limitation: the numbers
were measured through a chain that no longer exists, and no arithmetic can
carry them across a threshold change. The **Set input trim** button is never
retired — the pre reading it works from sits upstream of the whole chain, so no
chain edit can invalidate it. The make-up buttons also need the compressor to be
switched on, since writing make-up into a bypassed stage would do nothing.

### What the chain reaches

The chain is part of the song, not editor state, so it reaches every delivery:
playback, the stereo WAV export, the multichannel and ambisonic exports, and
anything that plays your `.taud` correctly. What it acts *on* differs — the
stereo pair for the first three, the sound field's own channels for the fourth
— and the rest of this section is that difference.

The two deliveries are not the same depth. A **clean stereo WAV export is
16-bit**: it takes the finished mix bus and writes it out with a light dither of
its own, so the engine's 8-bit stage — and its noise-shaped dither — never enter
into it. A **gritty** export is that 8-bit stage, written to the file. The
`.taud` file itself plays at 8 bits, because that is what the format's own
player produces. The Bit usage panel can describe either.

A **multichannel or ambisonic export** gets the chain too, but as a
*multichannel master*, because those files are written from the sound field
rather than from the pair. Same parameters, one chain as wide as the file:
the trim, the high-pass, the EQ and the output gain go on every channel with
exactly the same settings, the compressor and the limiter each run **one**
detector reading all the channels at once, and the width becomes **surround
width**. On an ambisonic file it scales every direction against the scene's
omnidirectional part — the same thing stereo width does to the side against the
middle, and exactly what it does to the stereo decode of the scene. On a speaker
layout it is skipped: mid/side has no meaning across six speaker feeds, and
forcing it would swing the sound field about rather than widen it.

One consequence is worth knowing before you trust a meter. The linked detectors
mean the compressor and the limiter are looking at a different signal from the
one the Mastering tab shows you: the tab meters the stereo pair, and the
multichannel file's dynamics react to its loudest channel. The filters, the
trim and the gain do carry over exactly — those are the same numbers whichever
way the song is folded — but a limiter that never moves on the stereo master
can still be working on the 5.1 one. The limiter's ceiling holds on every
channel of the file it writes; it is not a promise about what somebody's
decoder does with those channels afterwards.

Stems are per-lane and by definition pre-master — and pre-chain: a stem holds the notes before any instrument's [effect rack](#effect-racks).

## Project (F7)

In a wide pane the tab has two sides: what belongs to the **project** on the
left, and what belongs to the **song** you are on, whose number heads it, on the
right. The songs are listed across the foot. In a narrow pane one follows the
other.

The project's side opens with its own three strings — **Project name**,
**Author** and **Copyright** — followed by a **Message** box for whatever the
project wants to say to whoever opens it: liner notes, greetings, a track list.
The message travels with the file, and importing an ImpulseTracker module brings
its song message in here. All four are written as you type — the file reads as
unsaved straight away, and switching tabs or clicking into the other pane cannot
take a half-typed message with it — while a whole burst of typing is still one
Ctrl+Z. These describe the whole project; each song has its own name, composer
and copyright, which the songs table at the bottom edits.

**Lanes** — 32 or 64 — is the project's too: it changes every song at once, and
Ctrl+Z changes it back. Going to 64 adds 32 empty lanes and moves nothing; a
64-lane cue sheet holds 4096 cues rather than 8192, so a song that runs past cue
4096 has to be shortened first. Going back to 32 needs lanes 33–64 empty in
every song, and the tab says which of the two is in the way.

The song's side has the per-song properties, applied live to playback:

- **BPM** (25–1048) and **Speed** (ticks per row, 1–127).
- **Rows per beat**, **Rows per bar** and **Rows per sub-beat** — the row highlighting the grids are banded with (display only). Also on the Timeline trough's right-click menu, see [The row trough](#the-row-trough).
- **Global volume** and **Mixing volume** (0–255).
- **Tone-slide mode** — Linear pitch (slides in note words), Amiga period, or Linear frequency.
- **Interpolation** — Hermite (smooth, a little bright, the default), None (ZOH), Amiga 500, Amiga 1200, SNES gaussian, NES DPCM.
- **Panning model** — Stereo, Planar (360°) or Spatial (sphere); see [Surround panning](#surround-panning).
- **Notation** — the display pitch table. Changing it only relabels notes; use **Retune…** to actually move them (see [Microtonality in depth](#microtonality-in-depth)).
- **Tuning** — the concert pitch the whole song is played at (see below).

Below, the songs table lists every song in the project with its name, composer
and copyright; **Edit…** changes all three, **Delete** removes the song, and
**Add song** appends a fresh one. The top-bar selector switches between them.
Names, composers and copyrights — the project's and each song's alike — are
stored with `\uHHHH` escapes for non-ASCII and shown decoded; only the project
message is stored as plain text.

### Surround panning

The **panning model** decides what the pan commands mean, so it belongs to the
song rather than to playback:

- **Stereo** — the classic left/right pan. Nothing changes.
- **Planar (360°)** — sources pan all the way round you, on the horizon.
- **Spatial (sphere)** — sources can also go above and below.

In a surround song `S $8xxx` carries a **9-bit angle** instead of a pan byte:
`$000` left, `$080` front, `$100` right, `$180` behind, running clockwise as
seen from above. The low byte is the pan value you already know, so every
ordinary pan lands on the front half of the circle and a song that uses nothing
but ordinary pan sounds exactly as it did. Pan slides (P and the pan column)
wrap round the circle instead of stopping at the ends.

Three commands are yours only in a surround song. `X` writes the very same
**lane axis** `S $8xxx` does — not a third register — so it places the
*part*, exactly like `S $80xx` in a stereo song; a zone-panned instrument's
spread still rotates under it rather than collapsing to one point (see
[note pan vs lane pan](#note-volume-vs-lane-volume-note-pan-vs-lane-pan)).
It only trades the single byte for a sphere:

| Command | Meaning |
|---|---|
| **X** `$eeaa` | Place the source: `$aa` azimuth over the full turn (`$00` left, `$40` front, `$80` right, `$C0` behind), `$ee` signed elevation (`$00` ear level, `$40` = +45°, `$C0` = −45°). |
| **4** `$eeaa` | Aim: where a slide should travel to, same argument format. It stays set until you change it. |
| **Z** `$0xxx` | Slide there at `$xxx`/16 azimuth units per tick, along the shortest way round. Like every other slide it runs on the row that carries it, so repeat it while you want the source moving; `Z $0000` recalls the last speed. |

A **stereo sample** in a surround song is placed as a pair of sources 30° either
side of where the lane points — the ITU listening triangle — and the pair turns
with the lane instead of being nailed to the speakers.

**Where an instrument starts.** The Instruments view's *Default pan* becomes
**Default azimuth** in a surround song — the full circle, not just the front
half, so an instrument can sit behind you without a single command in the
pattern — and a spatial song adds **Default elevation** beside it. Both apply on
a note that carries an instrument number, and only when the instrument's *Enable
default pan* is on. They are stored in bits that older files leave
clear, so nothing you already have changes, and a stereo song ignores them
entirely. An instrument's Ixmp zones can still override the azimuth (they carry
their own pan) but not the height, and a zone's pan applies whether or not it
is on — the switch gates the instrument's own default, not the zones'.

**The panner.** Rather than working the angles out by hand, press **Panner…**
on the Timeline or Patterns toolbox (a stereo song gets a half-circle instead;
see [Note volume vs lane volume, note pan vs lane pan](#note-volume-vs-lane-volume-note-pan-vs-lane-pan)).
In a planar or spatial song it draws the circle from above — plus a side view for elevation on a
spatial song — with a dot for every lane that is sounding, drawn where the
engine actually has it, so a Z slide is visible while it runs. Drag the handle
or type the numbers, then press one button to write the command into the cell
under the cursor: **Place** writes X, **Target** writes 4, **Slide** writes Z at
the speed in the box. Each button shows the exact command it will write, and
each write is a normal undo step.

**Watching it from the Timeline.** In a surround song each lane header's pan
strip shows the source's *shadow* on the left–right line — height and depth
collapse onto it, so a hard-left source 60° above you reads half-left, and one
directly behind reads centre. Press **Radar** in the toolbox and every header
expands into a small dial seen from above: the source goes round the circle by
azimuth, elevation pulls it toward the middle (straight overhead is dead
centre), a spatial song adds a height bar at the right, and a tick on the
horizon line marks the same shadow the strip is showing. Press it again to
collapse.

On a **spatial** song the dots carry their height with them, in the panner and
in the headers alike: a source grows as it rises above ear level and shrinks as
it sinks below, and it casts a shadow from an imaginary light high up in front
of you — pressed against the dot and sharp when the source is low, drifting
below it and softening as it climbs. A dial drawn from above cannot otherwise
tell you whether a source is over your head or under your feet.

**Hearing it: the head model.** A surround song is monitored through a
**binaural** head model by default — the **Binaural** toggle sits next to
**Master** in the toolbox. It gives each ear its own arrival time and its own shading of
the sound, so on headphones a source behind you sounds behind you and one above
you sounds above you, which is the only way to compose a position you can hear.
The filters are *measured* — the SADIE project's set, recorded from a real head
for Google's VR work — rather than a model fitted by ear, so what you hear is
what a head does with a sound coming from there, down to the notch your own
outer ear puts in a sound from above. Some directions are a little quieter than
others because a real head makes them so: behind you loses a few decibels, and
under your feet more, which is part of how you know where they are.

It costs some CPU (roughly a doubling of what a surround song costs to play),
and it is meant for headphones; switch it off to hear the plain **stereo fold**
everyone gets who never touches the surround controls. The fold mirrors what is
behind you onto the front (two speakers cannot do front and back), leaves left
and right where they are, and pulls height toward the centre.

**Getting it out.** **Export audio…** on the Files tab (F9) offers the whole
range — stereo, quadraphonic, 5.1, 7.1 and ambisonic B-format — with a picture
of each channel layout; see [Import and export](#import-and-export).

The panner's **This lane only** box hides every other lane's dot, for when
a busy song makes the dial hard to read.

### The pattern cell

Every pattern cell has room for a fine note, an 8-bit volume, a panning column
as wide as the song needs and two effects. Stereo, planar and spatial only
choose how the panning column reads.

- **An 8-bit volume column.** Volumes run 00–FF, and the column's own slides can move by a single unit per tick. Effect-column volume slides (`D`, `K`, `L`, `N`) move four units for each step of their argument, the pace a tracker's step of 1 in 64 had.
- **A fine note.** 65536 steps per octave (see [The pitch system](#the-pitch-system-65536-tet)).
- **A panning column as wide as the song needs.** In a stereo song it is two digits, `00` left to `FF` right. In a planar song it is the **angle**, three digits: `000` left, `080` front, `100` right, `180` behind. In a spatial song it carries the **height** (two digits, signed: `00` ear level, `40` = +45°, `C0` = −45°) followed by the **angle** (three digits: `000` left, `080` front, `100` right, `180` behind). The height is drawn in its own colour so the two numbers never read as one, and in a **spatial** song a placed source states its height even when it is `00` — on the sphere, ear level is a position you chose, not an absent value (a planar song has no height to state, and a slide leaves the field unused, so both show dots there). A `Z` slide on the same row turns the column into that slide's *target*, so the source travels there instead of jumping.
- **A second effect column.** Every cell carries two effect slots, and the second runs straight after the first on every row and every tick — so two commands that would fight over one column can both be written. The compilers of imported songs use it so nothing from a source file has to be discarded; you can write it yourself the same way you write the first one.

#### Showing the second effect

The second effect column is **hidden by default**: most songs never write one, and it is six more characters in the widest column on the screen. Three ways to bring it out only:

- **2nd FX** in the toolbar shows or hides it on *every* lane and every pattern column at once.
- **Right-click a lane header** in the Timeline for that one lane — the menu's second row carries **2nd effect** beside the mute controls.
- **The E2 button** at the top of a Patterns column, for that column alone.

A lane that is *hiding* second effects it actually contains says so: an amber **E2** appears beside the lane number in the Timeline header, and the Patterns column's E2 button is outlined in the same colour. Hiding the column never changes what plays, and never changes what is in the file — a hidden second effect survives copy, paste and delete untouched, because a selection only ever reaches the columns you can see.

Once it is showing, it edits exactly like the first effect: the same opcode letters, the same four argument digits, the same command palette at the foot of the screen, and the same right-click quick-effect cells.

**The two effect columns swap freely.** Select one of them, copy, put the caret in the other and paste — the command moves across. The caret is what picks the slot, so the same copied effect can go to the first column in one place and the second in another, and the slot you are not pasting into keeps whatever it had. A block covering *both* effect columns (or a whole cell) is not ambiguous, so it always lands in the columns it came from. A second effect will also paste into a version-2 project's effect column, since there is nothing in one that an ordinary effect column cannot hold.

The **Panner…** dialog gains a **Column** button in such a project: it writes the
position into the panning column and leaves the effect slot free.

Everything else works as before — the same keys, the same symbol cell, the same
`Del` to clear a column.

#### Projects in the legacy format

A project saved by an older version of Microtone may be in the **legacy
format**, whose pattern cells are half as wide: volumes 00–3F, notes on whole
note words, a panning column of six bits and one effect column. It is
converted as it opens — one short notice says so — and its notes move onto the
exact pitches of the song's tuning system (at most 0.15 cent away); the file
itself is unchanged until you save.

### Tuning

Tuning declares **what frequency one named note actually sounds at**, and the
engine plays the whole song at that reference. It is a property of the song, not
of the notes: it slides every voice together, leaving the written music and the
notation untouched. Two controls plus a preset list express it:

- **Tuning** — a tracker by name (FastTracker 2 and Impulse Tracker, ScreamTracker 3, ProTracker on a PAL or an NTSC Amiga), or a standard: A4 @ 440 Hz (ISO), A4 @ 435 Hz (French, 1859), A4 @ 452 Hz (Old Philharmonic), C4 @ 256 Hz (power of two), C4 @ 262 Hz (Chinese *a-ak*), C4 @ 311 Hz (Korean *hyang-ak*). The last entry, C9 @ 8363 Hz, is the tuning of modules imported before version 5.5.0.
- **Base note** and **Frequency (Hz)** — pick any reference yourself. The pair is redundant, so A4 @ 440 and C4 @ 261.6256 describe the same tuning; use whichever you think in.

The line underneath always reports what the song *sounds* like — the resulting
A4 in Hz, and how far that is from concert pitch in cents.

**An imported module is tuned as its tracker plays it.** That is concert pitch
for `.xm`, `.it` and `.s3m`. A `.mod` plays as on a PAL Amiga, whose clock puts
A4 at about **436.01 Hz, 15.8 cents flat of 440**; choose *ProTracker, NTSC
Amiga* for a module made on one of those. MIDI imports are at A4 @ 440 Hz.

Modules imported before version 5.5.0 say C9 @ 8363 Hz, 1.87 cents flat of
concert pitch. They sound as they always did. To hear one at its tracker's own
pitch, pick that tracker here.

Tuning and **Retune…** solve different problems, and it is worth keeping them
apart:

| | Tuning | Retune… |
|---|---|---|
| Moves | the whole song, as one | each note, individually |
| Changes the written notes | no | yes |
| Use it for | "this piece is at A = 412" | "re-express this piece in another pitch table" |

*Note:* tuning retunes playback; it does not re-tune the samples themselves. If
a sample was recorded off-pitch, correct it with the instrument's detune rather
than by bending the whole song around it.

### Housekeeping

Five clean-up operations, each a single undo step:

- **Cleanup patterns** — drop the patterns no cue references, renumber the survivors and rewrite the cues to match.
- **Renumber patterns** — number the patterns **lane by lane**: lane 1's patterns in cue order take `0000`, `0001`, …, and each next lane starts from a round number — the next multiple of `0010` after a lane of up to 16 patterns, of `0100` after a longer one (so lane 1 ending at `009F` puts lane 2 at `0100`) — so a pattern's number tells you its lane. If the numbers would run out, every lane rounds to `0010` instead, and failing that nothing is rounded. A pattern in two lanes keeps the number its first lane gave it; patterns no cue plays come last.
  - **Blank patterns leave the cues**: where a cue played one, that lane now plays nothing (`7FFF`), and the pattern goes — its name with it, if it had one. The one exception is a blank that is doing something — a blank row still ends an effect the lane's previous row left running, such as a vibrato or a slide, where an empty slot would let it run on — and those stay, so the song sounds exactly as it did.
- **Cleanup instruments & samples** — remove instruments no pattern plays (a used metainstrument keeps its sub-instruments, layers or operators) and free the sample data only they referenced. [Recordings loaded into memory](#long-recordings-in-memory) are never touched: nothing claims them by design, and they are source material rather than leftovers.
- **Cleanup instrument patches** — remove [Ixmp patches](#advanced-edit-ixmp-patches) that can never be triggered: patches belonging to no instrument, patches with an empty rectangle or no sample, and patches lying entirely under a higher-priority one (remember the *first* matching patch wins, so a fully covered patch is dead weight).
- **Defragment sample memory** — slide every sample down against the start of the pool, closing the [gaps](#sample-memory) that deleting and replacing samples leave behind. The other four free memory; this one is the only one that moves any. What it buys is the free space as **one run** instead of a dozen pieces too small to import into, and the confirmation says how big that run becomes before you commit. Every instrument, patch and recording that pointed into the moved memory is repointed with it, so nothing about the music changes — a defragmented project renders identically. Samples that overlap each other travel together, and a sample pointing *outside* the pool stops it: run **Cleanup instruments & samples** first, which drops the junk records that claim those addresses.

### Global Operations

Miscellaneous edit functions that affect **every pattern of the current song**,
each a single undo step. They stop at the song's edge: the other songs of a
multi-song project are never touched — switch songs and run the operation again
if you want them changed too.

- **Transpose** — the [Patterns](#patterns-f3) tab's Transpose applied song-wide: the same notation-aware fine/coarse units, and the same skipping of sentinels and percussion instruments. In *Harmonic* mode the whole song is the passage. The song's first note is the one that moves by the interval you enter, and the key is followed through every modulation.
- **Change instrument** — changes every note referencing one instrument to another.
- **Lengthen song… / Shorten song…** — the Patterns tab's Lengthen and Shorten, song-wide, closing the gaps: Shorten keeps every *Factor*-th row and folds the rows between into it, merging cues as it goes. Its **Tempo** choice says how the song keeps its tempo. *Speed × Factor* multiplies every speed, so what lay between the kept rows happens on its own tick, or on the 15th where that is later: at speed 6 the last of four rows would start on tick 18. *Speed, then BPM*, the default, does the same while the speeds fit, every BPM stays within 32–255 and no note comes later in its row than a note delay reaches, which is 15 ticks. Otherwise it also scales every speed and every BPM of the song by one ratio until they do, choosing the ratio that keeps the song's own ticks best, even if a row comes out up to half a percent long for it: a song at 256 BPM shortened by 2 comes out at 255 BPM with every note delay where it was, and one at 800 BPM shortened by 4 at 200 BPM and the speed it had, rather than four times the speed. *Leave it alone* keeps the speed, and the song plays faster.
  - With either of the first two, every merged row lasts as long as the rows in it did. Most do at the new speed. One that does not gets an `A` of its own, on any lane with room, and the row after it an `A` that sets the speed back: the last row of a cue the factor does not divide (64 rows shortened by 3 leave one over), a row with a change of speed inside it, as a song in swing has on every row, and one with a change of tempo or a pattern delay (`S $Ex00`) inside it. Where a cue is reached at different speeds, because the song comes back to it after an `A`, its rows are left at the speed in force.
  - A pattern loop (`S $Bx00`) goes round the rows it went round before, however many they are. A merged row begins where the loop does, and another after its end, and the rows of the loop are counted off from the place in it that puts the most notes on kept rows. So a loop that starts or ends between the kept rows makes its cue a row or two longer than the factor alone would, and so does a row between them that a `B` or a `C` leads to. Where a loop's own lane has no room for its commands, both go to another.
  - Lengthen spaces out what a row does at its end as well: a jump and the end of a pattern loop wait for the blank rows after their row, and a pattern delay is on every one of them, so every row lasts *Factor* times as long. A cue that becomes several is not cut inside a pattern loop. Only a loop of more than 64 rows afterwards cannot be kept: it is left out, and a message says so.
  - A lane plays one note a row, so a busy lane can have more notes in a merged row than it can keep. **Play the notes a lane cannot keep on free lanes**, ticked by default, plays them on lanes the song leaves empty, the nearest ones: each on its own tick, at the volume and in the place its lane had (the free lane copies its lane's lane volume and panning commands), ending where it ended before. The song's lane count grows to take those lanes in. Where there are fewer empty lanes than busy ones, a free lane takes turns: once a note on it is over, it can play one for another lane, whose volume and panning it then takes on. A lane whose volume or panning slides shares with no other. Where 32 lanes are too few even so, the whole project is switched to 64, in the same undo step, and a message says so. It also says how many notes found no place even then. Muting or soloing a lane in the mixer does not reach the notes it spilled.
  - Unticked, or where no lane is free, the note that sounds longer stays (a grace note gives way to the note it leads into), and a key-off on the kept row gives way to the note after it.
  - Glides are rescaled to the merged rows. A pitch slide (`E`, `F`) moves its amount on every tick but the first of its row, so in a row with more ticks it would go further than it did: Shorten works out how far the rows it merged slid and writes one slide that goes as far over the new row. Volume, lane volume, lane panning and global volume slides (`D`, `N`, `P`, `W`) are fitted the same way; one too short for the longer row becomes a fine slide, a single step of the same size. A tone portamento (`G`, and the one `L` continues) stops at its note, so it keeps its speed where it reached the note, and goes as far as it went where it did not. A portamento after a note the row strikes becomes a slide (a `G` beside the note would make it the portamento's target, and the note would not be struck); one that jumped there in a tick is left out, as before. A `$0000` that recalls a slide or a portamento is written out with the value it recalled.
  - A note that comes part-way into a merged row is written with a note delay, `S $Dx00`, which holds back everything else in its cell. So a speed, tempo or global volume that stood on the row kept moves to another lane with room, a key-off meeting other effects becomes the note's own action (`S $D0ny`), and what the kept row did to the note before it (an arpeggio, a slide) is left out rather than given to the new note.
  - Both keep the song's jumps and its editor marks with the music. A `B` (jump to a cue) or `C` (break to a row of the next cue) is pointed at the cue and row its music is in now, and given the other where it needs it: a `C` whose music no longer starts the next cue gets a `B` beside it, on any lane with room. A jump out of the song still leaves it. The row highlights, the song's own and each cue's, are multiplied or divided by the factor, and the marker stays on its row's music. All of it is undone with the rest.

## File (F9)

The File view works even before anything is loaded (**F9** from the empty
screen). It has three tabs: **Projects** (everything below, up to Import and
export), **[Soundfonts](#soundfonts)** and **[Instruments](#instrument-packs)**.

### Browser storage (OPFS)

Projects are saved into the browser's **origin-private file system** — private
storage owned by the site, never uploaded anywhere. The table lists your saved
projects with size and modification time. **Click a project's name to open it**
— it underlines under the pointer — or use the buttons beside it: **Open**
loads, **✎ Rename** changes the file name (renaming the currently-open project
keeps it current, so a later Save targets the new name), **⬇** downloads a copy,
and **✕** deletes.
In private-browsing mode OPFS may be unavailable — a warning appears, and you
should use **Export** to keep your work.

### Folders

The list shows one folder at a time: its folders first, each with a folder
icon, then its projects. The path above the table (**Projects › Album ›
Demos**) shows where you are; click any step of it to go back up, or use the
**..** row at the top of the table. The File view remembers the last folder you
were in.

- **New folder…** (right of the path) makes a folder inside the one on show.
- **Click a folder's name** (or **Open**) to go into it. **✎** renames it, **⬇** downloads it as one ZIP (the folder and everything in it, folders inside included), and **✕** deletes it *with everything in it* — the question says how many projects that is. A folder's size column counts its projects, and its date is that of the newest one.
- **Save As…**, **Import Taud/Module…** and **Import MIDI…** put the new project into the folder on show; **Save** keeps a project in the folder it came from.
- Names cannot contain `/` or `\`.

### Moving projects

**Select** (beside **New folder…**) puts a tick box at the start of every
project's row; tick the ones you want, or use the box in the heading for every
project in the folder. **Done** puts the boxes away again and forgets what was
ticked. While the boxes are out, a bar above the table counts what is ticked and
offers:

- **Move to folder…** — move the selected projects into another folder (or up to the top). A project whose name is already taken there stays where it is, and the app tells you which.
- **Move online** — while you are signed in to [online projects](#online-projects): upload each selected project as an online project, then delete it from the browser. It needs a free slot for each, and only `.taud` projects go online. The open project goes with it: from then on, Save saves it online.
- **✕ Delete** — delete the selected projects, after one question that names them.

A move always puts the new copy in place before it deletes the old one, so an
interrupted move leaves two copies, never none.

The buttons above the table come in four groups: the open project (**Save**,
**Save As…**), bringing one in (**Import Taud/Module…**, **Import MIDI…**,
**Demo songs…**), sending it out (**Export**, **Bounce…**, stems, MOD, IT, the
Music Hub), and — at the far end — what this browser keeps.

**Download all** at the end of the button bar puts *every* project in this
browser into one dated ZIP — the backup browser storage does not otherwise give
you, and worth taking before you clear site data. It archives what is on the
virtual disk, so save the project you are working on first if you want the
current state of it.

### Saving and autosave

- **Save** (**Ctrl+S**) writes the current project into OPFS — or, for an [online project](#online-projects), back online; **Save As…** writes it into OPFS under a new name, in the folder on show.
- While a project has **unsaved changes**, a dot sits after its name in the status bar. During a save, that dot becomes a **progress bar**; the project is compressed in the background, so you can keep working, and anything you change while the bar is up stays unsaved — the dot comes back — until you save again.
- The app **autosaves** 45 seconds after your last edit. If the browser closes with unsaved work, the next visit offers to recover it; declining discards the autosave. A clean save removes its autosave.
- Every project and instrument pack you save records the version of Microtone that saved it. If a file will not open and a newer version than yours saved it, the error says so and names both versions: update Microtone, then open it again.

### Online projects

Under the browser's own list, **Online projects** keeps the few songs you are
working on with your [SceneID](https://id.scene.org/) account, so you can pick
one up again in another browser or on another computer. It is a desk, not an
archive: there are **8 slots** of up to **20 MB** each — far more than a
project needs — and finished songs belong on your own disk as well. Online
projects are associated with your SceneID account and remain available while
your account remains active.

- **Sign in with SceneID** opens a small window where you sign in at SceneID; the first time, SceneID asks you to allow Microtone. The window closes itself when you are done, and the project you have open is not touched. If the browser blocks the window, allow pop-ups for the site. Microtone keeps only your SceneID number and display name.
- **Save online…** puts the open project into a free slot, under a name you choose. From then on the project *belongs* online: the status bar marks it **(online)**, and **Save** (**Ctrl+S**) saves it back there.
- **Click a name** (or **Open**) to open an online project. **✎** renames it, **⬇** downloads a copy to your computer, and **✕** deletes it.
- **Move to this browser** — **Select** in the online bar brings out tick boxes there too; tick online projects and move them into the folder the browser's list is showing: each is downloaded there, then deleted online, which frees its slot. **✕ Delete** in the same bar deletes the ticked ones. The open project goes with it, and Save then keeps it in the browser. (Sketches from Touch are not ticked: open one, then save it.)
- **A save never quietly replaces a newer one.** If the project was saved from another browser after you opened it here, Save asks first — **Replace it** keeps what is open here and discards the other version.
- **Save As…** always makes a copy in this browser, and the project then belongs to the browser again.
- If a save cannot reach the server, nothing is lost: the project stays open and unsaved, and **Save As…** keeps a copy in the browser meanwhile.
- **Sign out** ends the session in this browser only.
- **Delete account…**, under the list, deletes the account itself: every online project and every sketch from Touch, and the sign-ins on all your devices. It asks first and names what goes, but there is no way back, so download what you want to keep. What is in this browser stays, and so does your SceneID, which belongs to [scene.org](https://id.scene.org/privacy-policy/). If you sign in with it again, you start with an empty account.

### Import and export

- **Import Taud/Module…** — bring a file from your real disk into OPFS, in the folder on show.
- **Import MIDI…** — compile a MIDI file and save the result straight into OPFS, in the folder on show.
- **Demo songs…** — open one of the bundled projects; see [Demo songs](#demo-songs).
- **Export ⬇** — download the project as a `.taud` file.
- **Export audio…** — render the current song offline through the same engine. Pick a target from the pictures and a sample rate. A song that ends with a HALT is rendered to its end. For one that never does, the dialog also asks for the **Length**, in minutes and seconds, and starts it at the time in which everything has played once: the intro and one time round the loop. A WAV file holds 4 GB at most, so a surround file at a high sample rate may have to be shorter; the dialog says so. A song that neither loops nor has a HALT plays on in silence once it is over: the dialog warns you of it, and names the cue that wants a HALT. Every target is the same song re-rendered, not a downmix stage bolted on the end:
  - **Stereo** — the ordinary file, in one of two **Bit depths**. **Clean** (the default) is 16-bit with a light dither, so a quiet fade stays smooth instead of breaking into steps. **Gritty** is 8-bit through the Taud device's own noise-shaped dither — the sound the format's player makes, and at 48 kHz the very same bytes. For a surround song you also choose how it comes down to two channels: **Fold** (the safe choice for speakers) or **Binaural** (keeps height and front/back, for headphones).
  - **Quadraphonic / 5.1 / 7.1** — 24-bit speaker feeds at ITU angles, with the channel mask and ADM metadata a DAW needs to know which channel is which. The LFE is left silent; there is no bass management here, and a mastering engineer will want to do that themselves.
  - **Ambisonic 1st / 2nd / 3rd order** — 24-bit AmbiX B-format (ACN order, SN3D normalisation) with ADM HOA metadata, saved as `<name>.ambix.wav`. This is the only export that keeps the full sphere: the listener's own decoder places it on whatever they have, headphones included. Higher orders are sharper and larger — third order is sixteen channels.
  - Your [mastering chain](#mastering-f6) comes with every one of these. Stereo gets the master you hear; a multichannel target gets a *multichannel master* instead — identical filtering and gain on every channel, one compressor and one limiter linked across all of them, and the width as surround width on an ambisonic file (skipped for speaker layouts). The dialog says so when the song has a chain.
  - Height only survives into B-format. A speaker layout spreads an overhead source evenly around the ring (it has nowhere else to go), and stereo folds it toward the centre. A stereo song can still be exported to any of these; it is simply promoted to the planar model first, which sounds the same for ordinary panning.
- **Export stems…** — render the song into one 24-bit 48 kHz mono WAV per track, delivered as a single ZIP. A filename prefix is required; tracks come out as `<prefix>_01_<name>.wav`. The dialog asks for a **Length** only where **Export audio…** does. Choose how they are arranged:
  - **Per instrument** (default) — one track per instrument as it appears in the pattern. A percussion instrument is split further, one track per kit piece, so kicks, snares and hats arrive separately; a drum layered from several sub-instruments stays on one track.
  - **Per lane** — one track per lane. Note-off ghosts and layered notes follow the lane that spawned them.
- Stem tracks are **dry**: every volume is baked in (note and lane volume, envelopes, fadeout, instrument volume, song global/mixing/master volume) but panning is not, so a hard-panned part arrives at full level and you re-pan it in your DAW. Because panning is left out, the tracks do not sum back to the stereo mix, and the Amiga post-mix filter (a mix-stage effect) is not applied to them. Nothing is dithered — 24 bits sit well below the engine's own noise floor.
- **Export .MOD…** — save every song as a four-channel ProTracker module, one `.mod` each (zipped together when the project has more than one song). A module you imported comes back out as the same music, and a song written here does too, as long as it keeps to what a module can hold. ProTracker's speeds end at 31 and its tempos run from 32 to 255 BPM; a song past either is written at a speed and BPM that make its rows as long as they were, or, at a speed too low for that, with rows folded together as **Shorten song…** does it. Notes that then have no room in the four channels are left out, and counted for you. ProTracker follows jumps, breaks and pattern loops by rules of its own; a song they would lead astray is written out row by row in the order it plays, and may need more orders than it has cues. When something is in the way, or will not come across exactly, a dialog says so before anything is saved; an export with nothing to report saves straight away.
  - **What stops it**: more than four lanes with music on them, a tone-slide mode other than *Amiga period* (Project tab), a starting speed outside 1–31 or tempo outside 32–255 BPM, a tuning that is neither ProTracker's nor within 3 cents of A4 @ 440 Hz, more than 128 cues or 31 instruments, the surround file format, a layered metainstrument, FM rack or formant instrument, or an effect ProTracker has no word for — lane volume `M`, global volume `V`, sample modifications, filters and the like. The dialog names each one, and for an effect the first place it is used.
  - **Instruments**: each becomes one sample with its default volume and finetune. OPL and PSG instruments are played once through the engine and saved as samples, looped where they sustain. An instrument with a key map keeps the one sample its middle note plays; envelopes, filters and effect racks are left out. A sample pitched too high, or too long, for ProTracker is resampled by whole octaves.
  - **One command per row**: a module cell has room for one effect. A volume slide beside a tone portamento or a vibrato becomes `5 $xy` or `6 $xy`; any other volume- or panning-column command that shares a row with an effect is left out, and the dialog counts them. A tone portamento goes on by itself here and not in a module, so its command is written on every row it moves on. Cue lengths and jumps are written as pattern breaks and position jumps, and the song's starting speed and tempo as `F $xx` on its first row.
  - **Lanes and panning**: lanes 1 to 4 stay where they are, and music on later lanes moves into the free channels. Panning does not survive: a module's channels sit left, right, right, left.
  - **Microtonal songs** are written as raw Amiga periods, the nearest the Amiga can get to each note. ProTracker plays them, but its editor shows those notes wrongly and other trackers that read `.mod` files may not accept them, so the dialog warns you. A 12-tone song uses ProTracker's own period table.
- **Export .IT…** — save every song as an Impulse Tracker module, one `.it` each (zipped together when the project has more than one song). Impulse Tracker's instruments are close to Microtone's own, so far more comes across than in a `.mod`: up to 64 lanes, envelopes, New Note Actions, filters, key maps, every lane's panning and most effects. A module you imported comes back out as the same music. Impulse Tracker's tempos end at 255, so a faster song is written at a lower speed and BPM that make its rows as long as they were, or, at a speed too low for that, with rows folded together as **Shorten song…** does it. A song whose jumps and pattern loops Impulse Tracker would follow another way is written out in the order it plays, as for `.mod`. A cue shorter than 32 rows becomes a pattern of 32 with a break where it ends, because Impulse Tracker itself can crash on shorter patterns; imported again, it is a cue of 32 rows with that break. As with `.mod`, a dialog lists anything that will not come across exactly before saving.
  - **What stops it**: only the surround file format, and the *Linear frequency* tone-slide mode (Impulse Tracker slides in linear pitch or Amiga periods; the Project tab sets which, and the module keeps it).
  - **Microtones** are kept. Impulse Tracker writes every note as a whole semitone, so each note is written as the nearest key, and what is left over goes into a copy of the sample tuned by that much. One instrument can hold a different microtone on every key, so a tuning with twelve notes to the octave needs no extra instruments; only a key the song plays at two different pitches turns the instrument into two. A tuning other than standard pitch tunes every sample to match.
  - **Volume layers**: an instrument whose key map picks a different sample by volume becomes one instrument per layer the song uses, and each note plays the layer its volume chooses — when there is room; otherwise each instrument plays its loudest layer.
  - **Release and envelopes**: Impulse Tracker does not have the New Note Action **Release**. A note let go while its volume envelope is still on the way to the sustain point fades out there instead, over about the time its release takes here. It also keeps one volume envelope and one fadeout per instrument, so an instrument whose notes need several becomes several. They share their samples, and the added ones say *short*, *long* or *e2* after the name.
  - **Metainstruments** (layered, FM rack and formant instruments) and OPL and PSG instruments are played through the engine and saved as samples: once per octave the song plays them in, once per key for a drum kit, looped where they sustain.
  - **SoundFont instruments**: their filters are converted to Impulse Tracker's by the frequencies they mean, and where a SoundFont gives each zone its own pan, pitch or filter envelope or filter, the zone the song plays most speaks for the whole instrument.
  - **Left out**: effect racks, the mastering chain, sample modifications, bitcrushers, overdrive and the spatial commands. A row with a volume, a pan and an effect keeps two of them; the dialog counts the rest.
  - **Too many samples**: a module numbers its samples and instruments up to 255. A song that needs more first leaves out the instruments it never plays, then plays every volume layer at its loudest, then rounds its microtones in steps, and the dialog says how far.
- **Send to Music Hub…** — put the open project on the Microtone Music Hub, music.microtone.cc, where anyone can listen to it, download it and open it in Microtone. The Hub shows what the file says about itself, so give the project a title and an author (and, if you like, a message) on the Project tab first. The dialog asks whether the song is your own or a cover (and of what), a genre, and a note for the person who listens to it before it goes up. Two things have to be agreed to: anyone may download, change and remix the song, its samples and instruments included; and once it is up it cannot be changed or taken down, because the Hub keeps nothing about who sent it. A cover can be taken down if the rights holder of the original asks.

### Soundfonts

The **Soundfonts** tab is a library of soundfonts kept in this browser, beside
your projects. **Add soundfont…** takes one or more `.sf2` files and converts
each one, **in the background**, into a **sound archive** (`.tsar`): every
instrument of the soundfont built as the tracker plays it — the 32 kHz, 8-bit
samples, stereo pairs kept together — so that **New…** and **Import MIDI…**
take the instruments they need from it at once, without converting anything.
Carry on working meanwhile: a notice at the bottom right says when it is done
(**Show** comes back here) or why it could not be. A row with a bar stands for
a conversion still going, and says what it is doing — which instrument, and
which of its samples it is reading, then writing the archive; its **✕** stops
it, and leaving the page asks first while one is running.

- A sample recorded well below full scale is brought up to full scale before it is stored in 8 bits, and the instruments that play it are turned down by as much: they sound as loud as their source, with all eight bits of detail.
- An instrument brought into a project from the library comes in at the level of its source, but with that level on the one control you turn: its **Global volume** on the General tab — or, for a layered instrument, the **mix** of its layers on the Layers tab — while its samples and zones play as loud as they can. A quietly recorded library therefore arrives with a low Global volume (a piano recorded 22 dB down comes in at about 20), and turning that one control up makes every zone louder together, however many zones the instrument has.
- Each soundfont has a **note** of your own — what it is good for, where it came from. Click the field, type, and press **Enter** or click away to keep it (**Esc** puts it back). The note shows in **New…** when you pick that soundfont.
- **About** shows what the archive was made from — the file or folder it was converted from — with the copyright and licence notes that came with it, as they came: the read-me and licence files of an SFZ library, a SoundFont's own copyright and comments.
- **⬇** downloads the archive (`.tsar`), and **✕** deletes it. A downloaded archive can be added again — in another browser, say — and goes straight in without converting again.
- **Minify…** makes an archive much smaller, for a library that takes too much room: every sample becomes 8-bit — what an instrument plays once it is in a project anyway, brought up to full scale first as an added soundfont's are — and a sample longer than 65535 frames (about a second and a half at 44.1 kHz) is cut there, after its loop if the loop lies close enough, else with a loop made near the cut that fades out over ten seconds, as bringing it into a project would. The instruments, their settings and the notes that came with the archive stay. The archive in the library is **replaced**, and what was cut cannot be got back, so the dialog asks first — download the archive beforehand to keep the original. An archive that minifying would not make smaller (one already 8-bit, such as a converted `.sf2`) is left as it was.
- Instruments from your projects can go into the library too: **Export…** in the Instruments view saves them as a sound archive when you choose that format ([Instruments](#instruments-f5)).
- **Add soundfont…** also takes an instrument bank (`.tsii`) and makes it an archive at once, each of its instruments one of the archive's, named as in the bank; layered instruments bring the instruments they are built of. Only sampled instruments, and layered ones built of them, can go in: what the bank has besides — FM racks, OPL, PSG, formant and lyric instruments — is left out and named under **About**.
- Every archive Microtone writes carries the specifications of its format inside it, so that whoever finds the file can read how it is made.
- A soundfont added before archives is marked *(older format)*. It still works everywhere it did.
- **Add SFZ folder…** takes a folder of **SFZ instruments** — `.sfz` files and the samples they name — and makes it one sound archive, named after the folder: each `.sfz` in it becomes a preset named by its path there (`Brass/trumpet-SOLO-sustain`), and a sample several instruments share is kept once. Pick the folder the library unpacked into — the whole of it, not one section: many libraries keep their samples in a folder of their own beside the instruments (Virtual Playing Orchestra's `libs`), and a section picked alone has none of them, which the notice then says. Its samples can be WAV, AIFF, FLAC or Ogg Vorbis files.
  - An instrument holds one articulation: a keyswitched instrument becomes one for each switch (`Piano (Soft)`, `Piano (Loud)`). Release samples come along as a [release instrument](#release-instruments), and sounds that need a pedal or another controller are kept too, for **New…** to bring in ([Pedals, the wheel and aftertouch](#pedals-the-wheel-and-aftertouch)). **Round robins** and **random layers** are kept: the instrument takes its samples in turn, or at random, as the SFZ asked (the overlap modes of [Advanced Edit](#advanced-edit-ixmp-patches)) — a turn with no sample stays silent, and a random layer's wider ranges come up more often, the sample listed several times over. Crossfades between velocity layers are kept, cut into steps. A random volume or pan (`amp_random`, `pan_random`) becomes the instrument's volume and pan swing, and a vibrato (`pitchlfo_*`) its auto-vibrato.
  - A whole orchestra goes into one archive, however large; the licence and read-me files in the folder go with it, and **About** shows them.
  - Picking a single `.sfz` with **Add soundfont…** points you here instead: its samples are separate files, and only the folder brings them along.
- **Add EXS folder…** does the same for a folder of **EXS24 instruments** — the `.exs` files of Logic's sampler. Logic Pro's own **Sampler** (which replaced EXS24 in Logic Pro 10.5) keeps the same instruments in the same files, so one button serves both: each `.exs` becomes a preset named by its path in the folder. An `.exs` remembers where its samples were on its author's Mac, which means nothing here, so they are looked for by name anywhere in the folder you pick: pick the folder that holds the instruments and their samples both. Some EXS24 libraries come without their samples; the notice then says none were found, and names the folders they were kept in.
  - Zones, groups, round robins, key switches, release-trigger groups, loops and their crossfades, levels, pan and tuning come across, as does the sound's shape: the amplifier envelope (its sustain, decay and release as Logic plays them), the low-pass filter with its cutoff and resonance, the second envelope on the filter and on the pitch, and the two LFOs on pitch, volume and cutoff. So do the modulation-matrix routings of velocity and key into the cutoff, the pitch, the volume and the envelope's times. What a SoundFont has no place for is left out and listed under **About** for each archive: glide, random pitch, the other filter types. The mod wheel, aftertouch and the pedals work through [their own commands](#pedals-the-wheel-and-aftertouch).
  - Picking a single `.exs` with **Add soundfont…** points you here instead.
- **sfArk** files (`.sfArk`) are compressed soundfonts Microtone cannot unpack. Unpack one into an `.sf2` with an sfArk extractor (such as `sfarkxtc`) first, and add that.
- **Add soundfont…** also takes a `.tsar` file as it is — one downloaded from here, or made on a computer — and so does dropping one onto the window or opening it with **Open…**: it goes into the library, and this tab opens.
- Very large soundfonts (around a gigabyte) are more than a browser can convert; the [desktop app](#the-desktop-app) takes them as they are. For the browser, `sf2taudify.py`, linked under the table, does the heavy part of the conversion on a computer (it needs Python 3 and numpy); add the `.taud.sf2.gz` it makes here, and the browser builds the archive from it.
- Like your projects, the library lives in this browser only: clearing the browser's data takes it with it, notes and all.

### Instrument packs

The **Instruments** tab keeps the packs **Export…** in the Instruments view
saved, beside your projects. **Add pack…** puts `.tsii` files from your disk in
with them.

- The table shows each pack's file, the **pack** name it carries (point at it for the copyright), and a **note** of your own, kept the same way as a soundfont's.
- **Import** opens the same picker as Instruments → **Import…** on that pack, for the open project; the instruments you choose land there and the Instruments view shows the first.
- **⬇** downloads the `.tsii` to share, and **✕** deletes it.
- In a browser the packs live in this browser only, like your projects; the desktop app keeps them as files in `~/Microtone/Instruments`.

### Moving to the desktop app

In a browser, **For the desktop app…** on the Projects tab downloads everything
the browser keeps — projects (folders and all), soundfonts, keymaps and
instrument packs, with their notes — as one ZIP, laid out the way the [desktop
app](#the-desktop-app) keeps them. Nothing is removed from the browser. To move
it over:

1. Start the desktop app once, so it makes its `Microtone` folder in your home folder, then quit it.
2. Unzip the download. Inside it is a folder called `Microtone`.
3. Move what is in it — `Projects`, `Soundfonts`, `Keymaps` and `Instruments` — into the `Microtone` folder in your home folder (`~/Microtone` on macOS and Linux, `%USERPROFILE%\Microtone` on Windows), merging the folders. A file with the same name as one already there replaces it; `index.json` in `Soundfonts` and `Instruments` holds the notes on them, so keep the desktop's own if you have already left notes there.
4. Start the desktop app: it is all in the File view.

The same steps are in a text file inside the ZIP. Autosave copies stay behind.

## Articulations (Shift+F5)

An **articulation** is an effect command of your own. It has a letter, `a` to `z`, and it plays the note it stands beside: as a chord, an arpeggio, a phrase you wrote, two rhythms at once or a run of echoes. Or it bends the note, as far as its argument says.

Put the letter in a note's effect column (**Shift** and the letter) and the note is played through it until the note ends. A note without the letter plays plain, so there is nothing to switch off. The lane's other effects still work: a slide moves the whole arpeggio, vibrato shakes all of it, a key-off lets it go.

**New…** makes one from a starting point: an arpeggio, a strummed chord, a polyrhythm, a gated chord, a delay throw, a pitch drop and others. The piano keys play through the articulation on show with the instrument you have selected, and **Hold the key** keeps one down while you turn knobs. An articulation belongs to the project and is saved with it. **Keep** puts a copy in your library, for any project, and **Export…** makes a file of it.

### The one rule

An articulation's steps are a table, and three hands write it:

- **The knobs** write every cell. These are dim.
- **The dice**, if they are on, move what the knobs wrote.
- **You** type over any cell you like. These are bright, and nothing else moves them.

With nothing typed, it is an arpeggiator. With everything typed, it is a small tracker inside the tracker. Anything between works too: let the knobs run an arpeggio, and type the two steps that should be different. **Delete** gives a cell back to the knobs, **Clear what is typed** gives them all back, and **Type it all in** fixes the table just as it stands.

### Chord

One key, several notes. Choose a chord from the library by family, chord and inversion, as in the [chord maker](#the-chord-maker), or type your own: up to six notes, each `3/2` (a ratio), `702c` (cents) or a plain number, which counts degrees of the tuning system. **Keep to the tuning** rounds every note to a degree.

A chord is for **every key**, for **this degree, every octave**, or for **this key only**, and the most particular one is played. Give D, E and A a minor chord of their own over a major one for every key, and the white keys play the chords of C major. A bar under a key on the strip marks one that has its own.

**Strum** starts each note a few ticks after the one below it.

### Steps

**Order** says which note of the chord comes next. The number in the table's **Note** column is a note *of the chord*, 1 being the lowest, so the same steps work under any chord. A number past the last is the same note an octave up: 4 on a triad is 1 an octave higher.

| In the Note column | Is |
|---|---|
| **1**–**9** | that note of the chord |
| **A** | all of them |
| **−** | a rest |
| **=** | hold: the note goes on, and nothing is struck |

**Oct**, **Deg** and **Cents** move the step by octaves, degrees and cents, **Late** makes it late (or early, below 0) by a per cent of its length, and **Gate** is how much of its length it sounds. A step can write its **Volume** and **Pan** without striking anything: use a hold, or the order **Held**, which strikes the chord once and lets the steps shape it. That makes a gated or an auto-panned chord.

The two pictures under the knobs are the same table. Draw in the first to place notes and in the second to write whichever column is chosen under it; right-click gives a cell back to the knobs.

A step's length is a number or a fraction, `1/2` or `3`, of a row, a tick or a millisecond. In rows it keeps step with the pattern; in milliseconds it runs at its own speed. Steps need not fall on ticks. **Whole ticks** makes them, for the sound of an old tracker.

### Polyrhythm

The clock **Polyrhythm** divides one cycle several ways at once. Type a **ratio**: `3:2`, `5:4:3`. `3/8` is three hits spread evenly over eight beats, so `3/8:4` is a tresillo over four. Each layer has its own row of settings:

- **Beats**, **Hits** and **Turn** set the rhythm. Click a beat on the lines below to strike or drop that one.
- **Plays** is a note of the chord, all of them, or the order: **Next in order** shares one order among the layers, **Its own order** gives the layer one to itself.
- **Swing** and **Late** are the layer's own, so one can swing while another stays straight.
- **Drift** lets a layer fall a little further behind every time round, until it has gone all the way. Two copies of one pattern, one of them drifting, make phase music.

### Echo

A delay made of notes. **Throw every note** sends that much of each one on; at 0, only steps with a number in their **Throw** column are echoed, which is a delay throw: type 70 on the last step of a phrase, and only that note rings on. Each repeat can be quieter, higher and on the other side. Echoes go on after the key is let go.

### Dice

Each column has a **±**, how far a throw may move it, and **A step sounds** is the chance that a step is played at all. **Scatter** throws every step by itself; **Wander** has each go on from about where the last one was. **A new throw each time round** changes the phrase every time it comes by; without it, one throw is played over and over, and **Throw** makes another.

When you hear one you like, let the key go and press **Type it all in**: the table still shows the last one you heard.

The dice give the same result every time a song is played, so what you hear is what is exported.

### Argument

The command's four hex digits can move up to four things. **Digits** shares them out: `$AAAA` is one control with four digits, `$AABB` two with two each, `$ABCD` four with one each. For each control, choose what it moves, and from what to what: the pitch, the volume, the pan or the filter of the whole note, or a knob of the articulation, such as its speed, gate or inversion. A knob the argument moves has the control's letter beside it.

`a $0000` is every control at its *from*, and `a $FFFF` at its *to*. A cell with the letter and no note gives the sounding note a new argument, so a phrase can open up as it plays. Write the first and the last, and [Interpolate](#interpolate) fills in the rows between.

Under **Curve and fade** are two graphs. Both show the argument you are trying, and both can be drawn on:

- **Curve** is what the digits make of it, from `0` at the left to `F` at the right. Drag an end sideways to choose the digits it runs between, so that everything below `40` might do nothing, and drag the middle up or down to bend it.
- **Fade** is how much of it is left as time goes by, with a line at each row of the pattern. Drag the first point to make it hold, and the last to say how long it then takes to wear off. Left at the right-hand edge, it never does.

The starting point **Pitch drop** is made of a fade: the note begins up to four octaves high and falls to its own pitch.

### In another tuning, or another program

An articulation remembers the tuning system it was written in, so that it plays the same in another project. Where the song's differs, **Use the song's** at the top takes the song's over.

An export to MOD or IT leaves articulations out, since those formats have no such thing, and says so.

### Written as a program

A [Motif](#motif-shift-f7) program can write articulations too: `articulation ARP { chord: "min7", steps: { octaves: 2, rows: 1/2 } }`. The options have this tab's names, everything here can be written, and what a build makes opens in this tab like any other. A change made here to a project Motif built lasts only until the next build.

## Calculator (Shift+F6)

A calculator for numbers, intervals and tuning systems, open beside the song. It needs no project, changes nothing in one, and keeps what you type in it for your next visit.

The tab shows as many **panels** side by side as there is room for, up to six. The buttons at the top of a panel turn it into any of six tools: **Calculate**, **Chain**, **Chords**, **Vals**, **Temper** and **Compare**. Two panels can be the same tool, each with work of its own. A panel that no longer fits when the window gets narrower comes back as it was when there is room again.

At the top, **Listen with** chooses what the **Listen** buttons sound. The first three are plain tones at the exact frequencies:

- **Rich tone** is full of harmonics, and the best one for hearing beats: a mistuned interval wavers, a pure one stands still.
- **Sine** has no harmonics at all. It beats only against a note very close to it.
- **Triangle** is a soft tone with only the odd harmonics. Ratios of odd numbers, such as 5/3 and 9/7, beat when they are out of tune; 3/2 and 5/4 hardly do.
- **The instrument** is the project's current instrument.

**1/1 is** sets the note that everything is counted from.

### Calculate

Type a sum, or press it on the keypad; the answer is worked out as you type. **Enter** or **=** puts it on the tape above, and the next sign carries on from it (**Ans**). Click a line of the tape to bring it back, or its answer to use the answer.

**C** (or **Esc**) clears the line. Once the line is empty the key turns to **AC**, which clears the last answer (**Ans**) too. The tape stays until you press **Clear the tape** under it.

- **Fractions stay fractions**: `3/2 × 5/4` is `15/8`. A sum with a decimal point in it answers in decimals. **Fraction**, **Decimal** and **Factors** under the answer write it the other way: `81/80` in factors is 3⁴ ÷ (2⁴ × 5).
- `/` is a fraction's bar and binds tighter than `×` and `÷`: `15/8 ÷ 5/4` is `3/2`. A ratio with a colon binds tighter still: `3:2^12` is (3/2)^12, where `3/2^12` is 3/(2^12).
- **An interval is its ratio**, so intervals are stacked with `×` and taken away with `÷`. Write one as a ratio, in cents (`702¢` or `702c`), as steps of an equal tuning (`7\12`, or `1\13<3>` of the tritave), or as a monzo (`[-1 1>`, or `|-1 1>`, which is the same). Tempered intervals are exact too: `(5^(1/4))^4` is 5, and `7\12 × 5\12` is 2.
- The answer is shown in decimal, in hexadecimal, in cents, as a ratio, as a monzo, in the pitch steps that the tracker's own fields take, and as the nearest note of the song's tuning system. Click any of them to copy it. `≈` marks a ratio that only stands for the number, to within half a thousandth of a cent; **Near** lists simpler ones.
- The keypad's left half has three pages: **Science** (angles in degrees or radians, logarithms, roots), **Tuning** and **Hex**. `$1F.8` is a hexadecimal number.
- Functions can be typed as well: `cents(3/2)`, `reduce(3^5)` (into the octave), `invert(5/4)` (what is left of it), `gcd`, `lcm`, `mod`, `round`, `floor`, `dec`, `frac` and `factor`.
- **Chain it** and **To vals** take the answer to those tools.

### Chain

One interval stacked on itself and brought back into the octave each time: the tuning system that a single interval makes. Type the interval, choose whether each link goes **Up** or **Down** by it, and say how many **Notes** the chain has; or pick a known chain at **Start from**. **Period** is what the notes are brought back into, `2` being the octave and `3` the tritave, and **Before 1/1** puts some of the notes before the first.

- **Down** runs the same spiral the other way. The answer then names the single interval that makes the same notes when it is stacked upwards: fifths down are fourths up, so for 3/2 down it says 4/3. An interval typed below 1/1 goes down by itself.
- The answer says how nearly the circle closes, and by what: twelve fifths of 3/2 run over by 23.460 ¢, 531441/524288, the Pythagorean comma.
- Below that is **the equal tuning that closes it**, and what that does to your interval: 12-EDO, 1.955 ¢ flat.
- Last comes **the equal tuning that keeps your interval exact**, which is seldom a whole number: 11.96658-EDO, whose twelve steps make an octave of 1203.351 ¢.
- The circle shows the notes, 1/1 at the top, with the gap in the accent colour. The marks outside are the tuning system chosen at **Held against**.
- The table lists the lengths worth stopping at, those with only two sizes of step (the moments of symmetry, 5L 2s among them). `★` marks one that comes nearer to closing than any shorter chain. Press one to take it.
- **Held against** compares the chain with the song's tuning system or any other, your own notations among them: how many steps the interval is there, how far off, and whether its chain reaches every note or falls into separate rings. In 14-TET the fifths make two rings of seven.
- **Listen** plays the notes as a scale from 1/1 up, however the list below is ordered.
- **As a notation…** opens the Notation Maker with the chain's notes in it, to write songs in.

**Two by turns**, at **Stack**, stacks two intervals one after the other, each with its own **Up** and **Down**: `3/2` up **then** `4/3` down is up a fifth, down a fourth, up a fifth again.

- **The twelve lü** at **Start from** are made this way, by the old Chinese method called *sanfen sunyi*: take a third of a string's length away and it sounds 3/2 higher, add a third and it sounds 4/3 lower. The list then follows the chain from 黃 on, with each note under its own name.
- **Step** is the move that was really made to each note. Where a turn would leave the octave, the note is brought back in, and the step is the other way round: the lü go down twice running, from 應 to 蕤 and on to 大.
- **String** is the length that sounds each note, when 1/1 is as long as you say at **1/1 is a string of**. From 81 the first five are 81, 54, 72, 48 and 64. Type `3^11`, which is 177147, and all twelve are whole numbers.
- 3/2 up and 4/3 down reach the same notes, an octave apart, so the twelve lü are also a plain chain of fifths, and the answer says so: a single interval stacked upwards, 3/2. Wherever there is such an interval it is named. Other pairs make tuning systems of their own: **Thirds by turns**, 5/4 and 6/5, gives a just major scale with seven notes. Such a pair closes no single equal tuning, and its table lists the lengths with up to three sizes of step, `L`, `m` and `s`.

### Chords

Put in some notes and the tool says what chord they are; or pick a chord and hear it.

- **Notes** takes steps of the song's tuning system (`0 4 7`), ratios (`1/1 5/4 3/2`), cents (`0c 386c 702c`) or harmonics (`4:5:6`), mixed as you like. The keys below it are the tuning system's notes: press them to add and take away. A dashed key is the nearest to a note that lies between two.
- **Hold a chord on the piano keys or a MIDI keyboard** while this panel is the one you last clicked, and it is named.
- **From the cursor** takes the notes that sound in the song at the cursor's row, leaving drums out.
- The names come from the same library as the chord maker's, for the song's tuning system. Each says which note is its root, whether it is inverted, and how far the notes are from it. A chord short of one note is recognised as well: `0 4 10` is a dominant seventh without its fifth.
- **Together** and **One by one** play the notes as they are, and the button beside them plays the same on the nearest notes of the song's tuning system. **Move to it** puts them there.
- **From the library** at the bottom puts in any chord, in any inversion, and plays it.

### Vals

What an equal tuning makes of just intervals. A **val** says how many steps each prime is counted as: 12 equal steps take the octave as 12, 3/1 as 19 and 5/1 as 28, written `⟨12 19 28]`. A **monzo** is an interval as powers of the same primes. Multiply the two number by number and add, and you have the interval's steps; where that is 0, the tuning **tempers it out**.

- **Primes** is the list to work in: `2.3.5.7`, a limit such as `7`, or a selection such as `2.3.7` or `2.3.13/5`.
- **Val** takes a number of steps (`12`, every prime at its nearest: the patent val), one with a prime moved (`17c`; the letters are the primes in order, a letter twice moves it further), `17[^5]`, a number between two (`16.9`), or a val written out (`<12 19 28]`). `−` and `+` walk through the vals in order, and the menu lists all those of this many steps with their errors.
- **Monzo** takes any interval the calculator does. Its menu has the commas that have names.
- Every number in the table can be typed over.
- Below it stand the steps, the interval's size before and after, how good the val is over these primes and the octave that would suit it best, and the odd limit to which the tuning is consistent.
- The two lists at the bottom are the commas this val tempers out, and the equal tunings that temper out this interval. Press one to take it.
- **Just** and **Tempered** play the interval both ways. **Temper it out** takes the interval to the Temper tool, as a comma.

### Temper

A **temperament**: what becomes of just intonation when some small intervals, its **commas**, are made unisons. Say it either way round. Type the commas, and **Vals** fills with equal tunings that share the temperament; type the vals, and **Commas** fills with what they all temper out. With **Primes** at `2.3.5`, `81/80` gives `7 & 12`, and `12 & 19` gives `81/80`: they are one temperament, meantone.

- **Commas** takes as many as you like, with commas or spaces between them, and **Add a comma** has those with names. One that needs other primes than the list at **Primes** is left out until they are there. **Vals** takes whatever the Vals tool does, joined with `&`.
- The large figure is the **generator**, the interval that everything is stacked from, at its best size: 696.651 ¢ for meantone's fifth. A `~` marks a tempered ratio.
- The table says how each prime is made: in meantone 5/1 is four fifths and no octaves. Under it are the primes' sizes and how far off they are, with the octave kept pure.
- The **picture** sets the ratios of two primes out on a plane: 3 goes across, and the one chosen at **Upward** goes up. Octaves are left out. Each cell has the name of its note, the simplest ratio that is the same note: a cell is solid where it is that ratio itself, and pale where the note comes again. An arrow is a comma, from 1/1 to where 1/1 comes again. One comma leaves a strip of solid cells, and two close it to a tile: `81/80` and `128/125` leave the twelve notes of 12-TET.
- **Press a cell** to hear it and to put it in **Interval**; the arrow keys go on from there. The interval's note is lit wherever it stands, even if the interval has other primes in it: with `81/80, 126/125`, 7/4 lights 225/128, for there they are one note.
- The **rank** is how many intervals it is built from. Rank 1 is an equal tuning, rank 2 has a period (the octave, or an equal part of it) and one generator, and just intonation has one for every prime.
- For rank 2 it says how many notes a chain needs before every prime is in it, and **Chain it** opens that chain in the Chain tool. There you find its scales, and **As a notation…** makes a tuning system of one.
- **Interval** shows what becomes of any interval: how many generators it is and how far from just, or, where it is tempered out, which commas make it.
- The lists at the bottom are the simplest commas that all the others are made of, others with names, and the equal tunings that are tunings of the temperament. Press a comma to look at it, or a tuning to open it in Vals.
- You are told when a comma adds nothing to the others: `648/625` beside `81/80` and `128/125` is only the two of them stacked.

Two lists of commas that make the same temperament end in the same simplest commas and the same vals. That is how you find out whether they do.

### Compare

Intervals held against each other. Type two or more, and press one in the first table to hold the others against it.

- **Limit** is the interval's largest prime, and **Factors** how many primes are multiplied in it. **Height** says how complex it is, a large prime counting for more than a small one: 2.58 for 3/2, 12.66 for 81/80. **Length** is the same in a straight line.
- The second table has two distances, and they seldom agree. 5/4 and 81/64 are 21.506 ¢ apart **in pitch**, almost the same note, but as ratios they are a whole syntonic comma apart, a height of 12.66. The two lines under it name the pair that is nearest by each.
- **Cosine** says whether two intervals lie the same way from 1/1 among the primes: 1 is the same way, 0 is no prime in common, −1 is opposite ways. 3/2 and 4/3 come to −0.943, for a fourth is a fifth downward and an octave up.
- An interval that is no ratio, such as `702c` or `7\12`, has a size but none of the rest.
- Below are other ratios within 35 ¢ of the chosen interval, the simplest first. Press one to add it.
- The last table is the **equal tunings that suit all the intervals together**, each better than any with fewer steps. `✓` means that the steps add up as the intervals do. Press a number to open that tuning in Vals.
- **Listen** plays the intervals one after another, all above the same 1/1.

## Keymap (Shift+F9)

The letter keys play notes. By default they are laid out as two pianos, one
above the other, which is what most people want and what trackers have long
done — but a piano has twelve keys to the octave and 41-TET has forty-one, so on a fine tuning that
layout can only reach a fraction of the notes the song can hold. The Keymap tab
is where you change what the keys play.

A **keymap** is a lattice: pick how far one key to the right moves, and how far
one row up moves, and every key follows from those two numbers. Move the same
shape anywhere on the board and it is the same interval — which is what makes a
chord one hand shape in every key, and what a Lumatone or a Wicki–Hayden
concertina gives you. Microtone does it on the keyboard you already own.

A keymap belongs to **you**, not to the song: it survives opening a different
piece, and you can carry one between machines as a **`.taudkey`** file — a small
text file you can also just read and edit. A *project* may carry one too, when
the piece needs a particular keyboard to be editable at all; see
[Sending a layout with the song](#sending-a-layout-with-the-song).

### The board

The middle of the tab is your keyboard drawn as hexagons, bottom row nearest
you. Each key shows the note it plays **in the song's own notation** — Kite
arrows on 41-TET, the CJK names on Shi'er lü — with its cents offset underneath
when it lands between the marked degrees, and a colour per degree so the
repeating pattern of the layout is visible at a glance.

A layout that is a **piano** — both **Double-Deck Pianos**, **Moment of
Symmetry**, and the ones **Keymap Maker…** makes — is drawn as one instead: a
keyboard of white and black keys for each pair of rows, so one keyboard on two
rows and two on four, one above the other. The key to press is written large and
the note it plays below it, and a bar marks the keys where the scale begins. A
key that would be a black one where a piano has none, such as **A** or **F** on
the Double-Deck Pianos, plays nothing and is not drawn. When the scale has more
than ten notes, more than a row has keys, it starts at the bottom left and
carries on from the left end of the upper keyboard, and an arrow at the end of
the lower keyboard and another at the start of the upper one show the turn.

- **Press a key** to hear it and pick it out; **`−`** and **`=`**, or the wheel over a key, nudge that one key a degree either way, and **Delete** puts it back.
- **Alt+↑** and **Alt+↓** shift the whole board an octave and **Shift+Alt+←/→** transpose it a step, as they do everywhere else; **Shift+Alt+↑/↓** move to the previous or next layout in the list.
- **Ortholinear keyboard** in the settings squares the picture up: keys in true columns and rectangular caps, for the boards whose keys really are in columns rather than typewriter-staggered. Like the **`'`** key it describes your hardware, so it belongs to the app rather than to any one layout.

### Seeing it while you work

The Keymap tab is where a layout is built, but the place you need it is the
grid you are typing into. **Keys** in the toolbox (above the Timeline and
Patterns) puts the same board along the bottom of the view, a third of the
height and without the editing furniture.

- It shows the active layout in the song's notation, and **keys light up as they sound** — whatever played them, the letter keys or a click on the board itself.
- Clicking a key on the strip plays it, so it is a small instrument as well as a reminder. In **record mode** it also enters the note at the cursor, exactly as typing that key would — the current instrument with it, and the cursor stepping on by the input step — so a tablet with no keyboard can write a whole part. A click always writes the **note** column, whichever column the cursor is in; a key the layout leaves silent writes nothing.
- The **+** and **−** buttons at either end move the whole board: on the left, **Transp.** transposes it a step (a degree of the tuning, or a semitone on the piano layouts); on the right, **Oct** shifts it an octave. They do what **Shift+Alt+←/→** and **Alt+↑/↓** do, for when there is no keyboard to press them on, such as on a tablet. A button greys out at the end of its range.
- It is off until you ask for it, stays off until you do, and is only on screen where the letter keys are notes — the Timeline and Patterns.

### Choosing a layout

Nine come with Microtone, and they are read-only — **Duplicate** one to get a
copy you can change, which is also the only way to rename or delete one of them.
Your own layouts can be renamed, deleted and exported freely; a saved layout may
take a built-in's name, and then it is the one you get.

| Layout | Sideways | Up a row | Good for |
|---|---|---|---|
| Double-Deck Piano 12 | — | — | The default, and the classic tracker keyboard: a piano on the bottom two rows and another an octave up on the top two |
| Double-Deck Piano 24 | — | — | Two pianos a quarter tone apart, the upper one on the top two rows; comes up with 24-TET |
| Moment of Symmetry | — | — | One or two pianos of the tuning's own natural notes, whatever the tuning calls them; made for MOS notations |
| Bosanquet–Wilson | whole tone | chromatic semitone | The classic generalised keyboard |
| Wicki–Hayden | whole tone | fourth | Fifths and fourths under one hand |
| Harmonic Table | minor third | major third | Triads as a single shape |
| Octave rows | one degree | one octave | 5-, 7- and other small tunings |
| Chromatic run | one degree | ten degrees | Reaching *every* degree of a big tuning |
| Shi'er lü (十二律) | — | — | Placed by hand for that tuning; comes up with it |

The two-row **Piano** layout of earlier versions is gone: if it was the one you
had chosen, the keyboard now comes up on Double-Deck Piano 12.

**Bosanquet–Wilson, Wicki–Hayden and the Harmonic Table follow the tuning.**
They are written as intervals, not as numbers of keys, so each is worked out
again from the song's own tuning whenever it changes: a whole tone is two steps
of 12-TET, five of 31-TET and nine of 53-TET, and the layout under your fingers
is the same keyboard in all three. The panel shows the numbers for the tuning
you are in. All three take four rows, the bottom one included (see
[The bottom row](#the-bottom-row)).

- **Where the tuning has no such keyboard of its own**, the layout does the next best thing. On 24-TET the fifth is 12-TET's, so the lattice alone would only ever play 12-TET's notes; there the top two rows play a quarter tone above the bottom two, and between them the hands reach every note. On the smallest tunings (2- and 4-TET), where the fifth gives no whole tone at all, the layout falls back on **Octave rows**.
- **A Duplicate keeps the numbers of the tuning you made it in.** Your copy is a layout of your own, and a different tuning does not rewrite it.

The panel on the right is where a layout is built, and the readout below it is
the part worth reading:

- **Degrees reached** — how many of the tuning's notes the board can play. `12 of 12` is a layout you can write anything in; `9 of 12` means three notes you cannot type at all. A layout whose **Step unit** is *Semitones (12-EDO), exact pitch* plays its own pitches rather than the tuning's notes, so it shows how many different notes it plays instead.
- **Span** — the lowest and highest note on the board.
- **Sideways** and **Between rows** — what each axis is worth, in cents and as the nearest plain interval, so a layout can be thought about as fifths and thirds rather than degree counts.
- **Between hands** — the same measurement for the split, and only shown once there is one. See [Two hands, two registers](#two-hands-two-registers).
- **Doubled keys** — keys that repeat a note another key already plays. Wasteful on a small board; on a big one it is the thing that lets you play the same chord in several hand positions.

**Use for** ties a layout to one tuning. Open a song written in that tuning and
the layout comes up by itself, so the 41-TET song brings the 41-TET keyboard
without you going to fetch it. The shipped **Shi'er lü** layout works that way:
it is placed by hand across four rows for that tuning's twelve unequal degrees,
with the keys it has nothing to put under left silent. **Double-Deck Piano 24**
is bound the same way, to 24-TET, so a 24-TET song comes up on it. Leave that
tuning and the keyboard goes back to the
layout you chose — a layout only volunteers for its own songs, and never
displaces a choice you made.

The Double-Deck pianos work in any tuning: they are laid out as a piano, so
each key plays the tuning's note nearest to where it sits on a piano, and the keyboard you play is the same in 31-TET as
in 12-TET. Both decks of Double-Deck Piano 24 are quarter tones apart in any
tuning, and land on real notes wherever the tuning has quarter tones.

**Moment of Symmetry** is a piano too, but made from the notation rather than
from 12-TET: its white keys are the notes the notation writes as plain letters,
and a black key, the sharp of the white key below it, stands in each of the
larger steps between them. In 12-, 17-, 19- or 31-TET that is the piano you know,
C to C; in Bohlen–Pierce it has nine white keys to the tritave; and in the
notation of a MOS scale ([its own](#a-mos-scale-s-own-notation)) the scale is on
the white keys, five of them or nineteen (12L 7s's, whose notation has seven
natural notes, goes by the mode in its name). It is worked out again whenever the
song's notation changes. Where the natural notes are not such a scale (16-TET),
or there are too few of them (13-TET), it stays the piano of 12-TET.

### Making a layout from a scale

A generalised keyboard puts every note of the tuning under your hands, which is more than a tune in one key needs: on 31-TET a lattice gives you thirty-one pitch classes, and most of them are not in C major. **Keymap Maker…**, at the top of the layout list, makes the other kind of keyboard, built from a **scale**, in one of two ways (**Keys**):

- **Piano** lays the scale out the way a piano lays out C major. The scale runs along a row of white keys, and on the row above, a black key sits in each of the scale's large steps, between the two white keys it falls between, with nothing over the small steps. The rows pair up from the lowest one you use, white below and black above, so with all four rows you get two pianos, one above the other, as in Double-Deck Piano 12; the major scale made this way in **Any tuning system** is exactly that layout. Any scale with large and small steps works, MOS scales included; one whose steps are all the same size, like 5-TET's pentatonic, has nowhere to put a black key, and is laid out **Scale only**. The layout is drawn as a piano, on the board and on the strip under the grid.
- **Scale only** puts a note of the scale on every key: each row runs up the scale one key at a time, and the notes outside the scale are not on the board at all, so you cannot play a wrong one.


- **Made for** decides what the layout is written in. Choose the **song's own tuning system** and the layout is written in its degrees, so it is exact; only the scales that tuning system really has are on offer, and the rest are greyed out rather than hidden, so you can see what it lacks. 13-TET, for instance, has no pentatonic or heptatonic scale, and Bohlen–Pierce, which repeats at the tritave rather than the octave, has only MOS scales. Choose **Any tuning system** and the layout is written in semitones and plays exactly those pitches, whatever the song's tuning system: 5L 2s at 3:1 plays 17-TET in a 12-TET song, and the major scale plays 12-TET's major scale in a 31-TET song. A key that falls between two of the song's notes sounds between them, and the note it writes into a pattern is shown as lying off the song's grid.
- **Pentatonic** and **Heptatonic** are built on the tuning system's own fifths, so D Dorian in 31-TET is the meantone Dorian and in 17-TET the much brighter one that 17-TET's fifths give. Pentatonic comes as major or minor. Heptatonic comes in all seven modes: Ionian (major), Dorian, Phrygian, Lydian, Mixolydian, Aeolian (minor) and Locrian.
- **MOS** (moment of symmetry) scales are any number of large and small steps, spread as evenly as they will go: the major scale is the MOS with five large steps and two small ones, *5L 2s*. Pick the pattern, then how wide the two steps are. In a tuning system the sizes have to fill its octave exactly, so the list shows just the sizes that do: 5L 2s in 31-TET is 5 and 3 degrees, and nothing else. In any tuning system you pick a ratio instead, and every ratio makes an equal tuning of its own: 5L 2s at 2:1 is 12-TET, at 3:1 17-TET, at 3:2 19-TET. **Mode** says which note of the pattern the scale starts on: the first mode has its large steps first, the last its small steps first. The modes are numbered, and only 5L 2s in the octave has names for them, Lydian to Locrian. When the two counts share a factor, the pattern repeats within the octave: 4L 2s is two runs of LLs, each half an octave, and in 12-TET 3L 3s at 3:1 is the augmented scale and 4L 4s at 2:1 the octatonic (diminished) scale. The list marks these with how many times they repeat. Such a scale has only as many modes as one repeat has notes. The patterns run from four notes to twelve, and one larger: **12L 7s**, nineteen notes to the octave, a chain of fifths long enough to give every natural note, sharp and flat a place of its own; at 2:1 it is 31-TET.
- **Equave** is the interval a MOS scale repeats at. It is usually the octave, but a MOS can just as well repeat at the **tritave** (3/1, the interval Bohlen–Pierce repeats at) or the **fifth** (3/2); the Xenharmonic Wiki writes these as 6L 3s⟨3/1⟩, and the layout's name as 6L 3s<3/1>. In a tuning system the equave is the nearest whole number of its degrees, and the list says how far that is from the true interval: in 12-TET the tritave is 19 degrees, 2.0 ¢ flat, while in Bohlen–Pierce it is exactly 13, and the tritave is where the dialog starts. A tuning system that repeats at some other interval also offers its own period. In any tuning system a ratio makes an equal division of the equave rather than of the octave: 6L 3s⟨3/1⟩ at 2:1 is 15-EDT, fifteen equal steps of the tritave. The rows of the layout are an equave apart, unless you set **Up a row** otherwise.
- **Black keys** appears when the sharp and the flat in a large step are different notes. A large step is a small step plus a *chroma*, so its black key can be a chroma above the white key below (a sharp) or a chroma below the white key above (a flat). In 12-TET those are the same key; in 31-TET C♯ is two degrees above C and D♭ three, so you choose **Sharps** or **Flats**.
- **Tonic** is the note the scale starts on, in the keyboard's current octave. For a piano the lowest white row starts on it; with **Scale only**, the A row. **Up a deck** (for a piano) or **Up a row** is how many notes of the scale each white row, or each row, starts above the one below it. The default is a whole octave, so every row starts on the tonic; a piano whose octave takes more than the ten white keys of a row carries on from one keyboard to the next instead. Set it to 10 and each row carries on where the one below ends, so no note is doubled. **Rows** picks the rows the layout uses, the bottom one included.
- The picture shows the board as it will play, in the song's notation. Click a key to hear it, or play it on your keyboard: while the dialog is open, the keys play the layout in the picture rather than the one in use, so you can try a scale before you make it (except while you type a name or a number). Below the picture are the scale's notes, its steps, and how many degrees the board reaches.

**Make layout** saves the result as a new layout of your own, named after its scale, and puts it on the keyboard. It is an ordinary layout from then on: nudge single keys, rename it, export it or embed it in the project like any other. A layout made in the song's own tuning system is named after that tuning system too, since its degrees mean something only there; you can tie it to that tuning system with **Use for**.

**Make layout and notation**, offered for a MOS scale in **Any tuning system** while a song is open, also writes out the equal tuning the scale makes as a notation of the project and makes it the song's (see [A MOS scale's own notation](#a-mos-scale-s-own-notation)). The layout is then written in that notation's degrees, so every key lands on a note the notation names, and the tonic moves to the notation's note nearest the one you picked: D, in 17-TET, is three steps above C rather than 200 ¢. Undo gives the song its old notation back. Only how the notes are spelled changes: notes already in the song keep their pitch.

#### A MOS scale's own notation

A MOS scale made for any tuning system is an equal tuning of its own, and its notation names that tuning's steps from the scale. The scale's notes are the natural notes. 5L 2s in the octave is the diatonic scale and keeps standard notation, C D E F G A B, whichever mode you picked, as the Xenharmonic Wiki writes it; its 17-, 19- and 31-step notations are exactly the built-in 17-TET, 19-TET and 31-TET. 12L 7s is the diatonic scale's own chain of fifths carried on to nineteen notes, so it keeps standard notation too: at 2:1 its notation is the built-in 31-TET, and at any ratio a sharp is one large step. Its nineteen notes have more names than the seven natural notes, and the mode says which of them the scale takes; the second is its Ionian, the one with every natural note in it from C, and the one the dialog starts on. Any other pattern is lettered from A, following the mode you picked: 4L 3s in its first mode, LLsLsLs, names its notes A B C D E F G.

The steps between two natural notes are named by sharps and flats, each worth one *chroma*, the difference between the two sizes of step the natural notes make: at 3:1 a sharp is two steps and a flat lowers by two, so in 17-TET D♭ sits one step above C and C♯ two. Where no number of chromas lands on a step, Kite's up and down ticks add single steps, at most two either way (27-TET, 5:1, has a ♭ with an up tick, and a ♯ with a down one); in standard notation, where C♯ lies below D♭ and is an even number of steps, the quarter-tone signs name the step halfway to it, as 31-TET does. Names never reach past the period, but for 31-TET's C demiflat: the steps above its top natural note are named up from it. The notation is called after its scale, ratio and size, for instance *5L 2s 3:1, 17-EDO*, or *6L 3s<3/1> 2:1 mode 1, 15-EDT* for one that repeats at the tritave.

### Unequal temperaments

A lattice is the right way to describe a keyboard for an **equal** tuning: one
step sideways is worth the same interval wherever you are, so two numbers
describe the whole board. An unequal temperament — Shi'er lü, a Pythagorean
tuning, anything imported from a Scala file with steps of different sizes —
breaks that. "Up two degrees" is a different interval in each part of the scale,
so no pair of steps gives a board worth playing, and the layout has to be placed
note by note by someone who knows which notes they want under which fingers.

**Set every key…** opens the whole board as one number per key, laid out the way
the keyboard is, each showing the note it would play **in that tuning's own
notation**. It starts from the layout you already have — build a plain run or a
lattice first, then hand-tune it — and saving replaces all thirty keys (forty
with the bottom row) and clears the generator, since once every key is placed
there is no lattice left for it to describe.

**Clear a field to leave that key silent.** The key keeps its place on the board
— it is still a physical key — but plays nothing at all. That is what you want
when a scale has fewer notes than the board has keys, or where a gap under the
fingers is part of the shape you are playing: better a bare key than an
arbitrary note under it.

### Two hands, two registers

Four rows of a plain lattice are four rows of the *same* lattice, and on a small
tuning that is a waste of twenty keys: nine degrees to the octave over four rows
of ten puts your left hand and your right hand in nearly the same register,
playing nearly the same notes.

**Upper rows, extra** splits the board in two. The top two rows — the numbers
and **Q…P** on a four-row layout — play that many degrees above the bottom two,
so each hand gets a keyboard of its own and the two together run through twice
the range. Set it to the number of degrees the lower pair already covers and the
board becomes one continuous run across all forty keys; set it to a period and
the right hand plays the octave above the left.

The rows keep their lattice: every interval inside a hand is exactly what
**Sideways** and **Between rows** say it is, and only the step *between* the two
hands is the extra one. **Between hands** in the readout names what that step is
worth, in cents and as the nearest plain interval, exactly as the two axes are
named.

It needs at least three rows to mean anything — on a two-row layout the top two
rows *are* the whole board, and moving the whole board is what **Origin value**
already does — so the field only appears once there are three, and the layout
remembers the number if you switch a row off and back on.

A layout using the split is written as a version-2 `.taudkey`, and one in exact
semitones (what **Keymap Maker…** makes for any tuning system) as version 3;
everything else still writes version 1, so a file only becomes unreadable to an
older build when it actually uses something that build has no word for.

### Sending a layout with the song

A keymap is a performer preference, and usually that is the end of it. But a
piece written in a nine-note unequal temperament on a split four-row board
cannot really be *edited* on whatever keyboard the person opening it happens to
have — so the project is allowed to carry its own.

**Embed in project** puts a copy of the layout in hand into the `.taud`. Open
that file anywhere and the layout is there in the list, marked **In project**,
already on the keyboard — and it outranks both the layout you chose and any
layout bound to the tuning, because it is the more specific statement of the
three. Close the project and your own layout comes back.

- It is a **copy**, taken when you press the button. Go on editing the layout afterwards and the song keeps the version it was given, which is why the button reads **Embed in project** again as soon as the two differ — press it once more to bring the song's copy up to date.
- It is a **document edit**, so it is one **Ctrl+Z**, and the file is unsaved until you save it. **Remove from project** takes it back out, and that undoes too.
- The embedded layout is read-only in the list: **Duplicate** it to get one you can change, exactly as with the built-ins.
- Nothing about playback changes. A player ignores it completely, and so does the TSVM device — a keymap decides which key on *your* keyboard types which degree, and it cannot reach the sound.

### The bottom row

The bottom row — **z x c v b** and the keys beside it — is where the note
column keeps its own keys: key-off, cut, fade, fast fade and the interrupt
marker. Tick **Z…/** and a layout takes that row for notes too, which buys ten
more keys: four full rows is forty keys, near enough a whole period of 41-TET
under both hands at once. Both Double-Deck pianos (the default among them),
Bosanquet–Wilson, Wicki–Hayden, the Harmonic Table and Shi'er lü come with it
ticked; Octave rows and Chromatic run leave it free.

What it costs is spelled out on the panel when you tick it: key-off, cut, fade
and the interrupt move to **Shift** plus the same letter, and so do **mute** and
**solo**. **Delete** still clears a cell; **.** becomes a note on the note
column.

### The `'` key

The **`'`** key sits just past the end of the letter rows, where no layout can
claim it, so it always does the same thing no matter which keyboard you are on.
Set it to whichever of key-off, note cut, note fade, fast fade or *clear the
cell* you reach for most — it is under your little finger and it never moves.
**Shift+`'`** — the `"` on most keyboards — has a setting of its own, from the
same list: out of the box `'` is a note cut and `"` a key-off, the two you are
likeliest to want in a hurry. Both are in the Keymap view's app settings, as
**The `'` writes** and **The `"` writes**.

Both settings belong to the app rather than to a layout: they stay put when you
switch keymaps, and they are not written into an exported `.taudkey`.

## Motif (Shift+F7)

Motif writes a song as a **program** rather than note by note. A Motif program, in the **Taud Motif Language** (a `.tml` file), says what the song is — its tuning, tempo and length, its instruments and lanes, its melodies and chords — and the rules that make the rest: functions, chance, transformations. **Build** runs the program and makes a whole project from it: the patterns and cues, an instrument bank from a soundfont, the mix and the mastering chain. The [language reference](docs.html#motif) has every word of the language; this chapter is about the view.

```
tml 2
song { title: "Rain", tuning: "22-TET", tempo: 90, bars: 8, bar_rows: 16, seed: 4 }
instrument BELL { bank: 0, program: 14 }
lane drops { inst: BELL }

let scale = notes("C5 D5 E5 F5 G5 A5 B5")
for row in 0..<128 by 2 if chance(0.35, "drop", row) {
  hit(drops, row, choose(scale, "note", row), random_int(20, 50, "loud", row))
}
```

Every program begins with `tml 2`, then says what the song is: a `song` block, its instruments and lanes, and its music. Pitches are counted in steps of the song's tuning and written as the Timeline writes them (`'Cp4'` is C half-flat in octave 4 of 31-TET); rows are counted from the start of the song, and `at(bar, row)` finds the row of a bar.

A program is **declarative**: it describes the song rather than giving orders in sequence. Every line on its own is part of the music; a name can be used anywhere in the block that defines it, even above its own line; and nothing, once named, changes. So the parts of a program can be written in any order. Music is a value: a melody can be named once, then moved, repeated, transposed, played backwards, stretched to half or double speed, or played on another lane. Some music fits round the rest of the song, such as a ride that plays `under` the crashes, or a vibrato that steps round the effects on its lane; the build places it last, once everything else is known. Programs written for the first version of the language (`tml 1`, one statement after another) still build exactly as they did.

### The editor

- The editor shows **the program the open project was built from**, when the project was built by Motif — the project carries it. Any other time it holds **your draft**, which stays in this browser between visits. The line above the editor says which one you are looking at, and whether you have changed it since it was built.
- **Build** (Ctrl+Enter) runs the program and opens what it makes as the project, unsaved; save it from the File tab. Building again replaces the open project — the app asks first when that project has unsaved changes — so a change by hand to a Motif project lasts only until the next build.
- **Cancel** stops a build. The program runs apart from the page, so even one that loops forever cannot freeze the app (it would stop by itself after fifty million steps).
- **Open .tml…** loads a program from a file without building it, and **Save .tml…** downloads the one in the editor. **Example** starts again from a short example song.
- Tab indents by two spaces (Shift+Tab takes them away); press Esc first to move on to the next control with Tab.
- The program is coloured as you type: keywords, declarations, numbers, strings, pitches, comments, calls and fields each have their own colour, and the line the caret is on is lit. The light themes use the Syntello scheme on a white page, the dark ones Dimtello on a grey one.
- Names are coloured by what they refer to, wherever they are used: a function's parameters in maroon, lanes, instruments, chains and articulations in magenta italics, and the variables a function, a loop or a block declares for itself underlined. A name you are still typing takes its colour as soon as the program reads correctly again.

### Finding your way around a program

- **The uses of a name.** Put the caret in a name and every other place the program uses it is marked; the places that set it (its definition) are marked in a second colour. The selection is drawn under the text, so the colours stay readable inside it.
- **Right-click a name or a call** for its menu: **Rename…**, **Declaration**, **Call hierarchy** and **Preview**. The keys are the ones most code editors use: Shift+F6 renames, Ctrl+B goes to the declaration, Ctrl+Alt+H shows the call hierarchy, and the menu key or Shift+F10 opens the menu at the caret.
- **Rename** changes a name everywhere it means the same thing, and nowhere else: not a field that happens to be spelt the same, not a different variable of the same name in another function. A `{ name }` shorthand keeps its field and becomes `{ name: new_name }`. When the new name would change what the program does (it would clash with another name, hide a builtin, or be taken for a closer variable), nothing is renamed and the message names the line where it would happen. One undo takes the whole rename back. A lane, a waveform or a metainstrument with no `label` or `name` of its own is called by its name in the project, so renaming one renames it there too at the next build.
- **The side panel** on the right folds away to a strip of tabs at the edge: click the open tab, or the arrow, to fold it, and a tab to bring it back. On a narrow screen it opens over the program. **Structure** is always there: the song, its sections, effect racks, articulations, instruments, lanes, functions and variables, each a click away from its declaration. While the program has a mistake in it, Structure keeps the outline it had before and says so.
- **Call hierarchy** lists what calls a function (**Callers**) or what it calls (**Callees**), each with how many times. Expand a row to follow the chain further; click it to go to the call, and again for the next one. It follows the program as you edit it.
- **Preview** plays what one call makes, without building the song: a `melody(…)`, a `hit(…)`, or a function of your own, every time the program makes that call, as the song plays it. It lists the cells and plays them through the open project's instruments and the program's own [articulations](#articulations-shift-f5), just as they are written, so an articulation can be tuned by ear without building. It works when the open project was built from this program, or opened with it, as the demo song is, when its instruments all come from the soundfont. Otherwise, build first. Esc stops it.

### When a build goes wrong

A mistake stops the build and is listed under the editor with its line and column — click the position to go there; the line number is marked in the margin. A mistake inside a function also lists the calls that led to it. The messages say what to change: two different notes on one row name the lane, the bar and both notes; a misspelt option suggests the one you probably meant. Anything the program `print`s appears in the same list.

### Instruments and soundfonts

An `instrument` comes from one of eight places:

- **A soundfont preset**, by bank and program number, built into the project by the MIDI compiler **Import MIDI…** uses. A song plays from the bundled GeneralUser GS unless it names another `soundfont` (an `.sf2` or a `.tsar`); then the app asks for that file the first time it is needed in a session.
- **An instrument pack** — a `.tsii` bank, or a whole project — by its slot number there or its name. The app asks for the file the first time a build needs it. This is how a song plays instruments a program cannot make: samples you processed yourself, presets from several soundfonts, anything you built in the Instruments view.
- **A waveform**: one cycle of a sine, a triangle, a saw, a square, noise or one of OPL's eight, looped and tuned, with an envelope if you give it one.
- **An OPL chip**: one channel of the YM3812 / YMF262, written field for field as the Instruments view's OPL tab shows it — the kind (two or four operators, or one of the chip's five drums), the connection, the feedback, and each operator's multiple, level, envelope and waveform.
- **A PSG chip**: two oscillators, added or multiplied, each with its waveform (pulses, saw, triangle, the noises, the 4-bit saw and triangle), envelope, tremolo, vibrato and auto-advance, as the PSG tab shows them.
- **A sung syllable**: a [formant instrument](#formant-instruments), its syllable written as text — in the IPA (`syl_ipa: "kʰa"`, `"tɔ̃k̚"`, a hummed `"ŋ̍"`) or in X-SAMPA (`syl_sampa: "k_ha"`) — or field by field in the Formant tab's words: the onset and coda consonants, the vowel (a chart symbol, or its frontness, openness and roundness), the glide, nasalised, r-coloured, the articulations, consonant length, size follows pitch and the reference note. It sings from one cycle of a waveform (a saw unless you say otherwise) or from an OPL or PSG instrument of the program's.
- **Layers** of other instruments: a layered metainstrument, each layer with its own level, detune, key range and volume range, or a fixed pitch.
- **An FM rack**: operators reading other instruments (waveforms, usually, or the chips), each with its frequency ratio and level, wired by an algorithm written as the FM tab reads one back — `0[1]` is operator 0 modulated by operator 1. A build keeps only the zones the song plays, and with `retune: true` in the song it also measures every zone the song plays and corrects its tuning onto the grid — soundfont samples are tuned for twelve-tone music, and a few cents off is a fifth of a step in 31-TET.

Any instrument can also have an **effect rack**, as the Instruments view's [Effect rack tab](#effect-racks) builds one; a program calls it a `chain`: `chain ROOM { mode: "bus", reverb: { size: 0.7, mix: 0.3 }, compressor: { threshold: -20, ratio: 4 } }` declares one that instruments share by naming it (`chain: ROOM`), and a record given straight to an instrument's `chain` is a chain of its own. Each piece of equipment is named as the tab names it — `harmonic_filter`, `input_trim`, `expander`, `equaliser_1`, `dynamic_eq_1`, `transient_shaper_1`, `compressor`, `equaliser_2`, `dynamic_eq_2`, `unison`, `saturator`, `tape_delay`, `reverb`, `limiter`, `mix_tool` — and only the pieces you write are put in the chain. The harmonic filter is `harmonic_filter: { harmonics: "n % 2 == 0", level: -12 }`, in the tab's own expressions, or `gains: [0, none, -6]` for levels drawn by hand. The Motif Language reference lists every setting.

A program can have **articulations**, the song's own effect commands, as the [Articulations tab](#articulations-shift-f5) makes them: `articulation ARP { chord: "min7", steps: { order: "up_and_down", octaves: 2, rows: 1/2 } }`. A note names one as it names any effect, `hit(lead, 0, 'C4', 200, fx: ARP, arg: $4000)`, and `through(ARP, melody(…))` plays a whole line through it. The build gives each its letter, unless it asks for one (`letter: "s"`). The chord, the steps and their table, polyrhythms, dice, the echo and what the argument moves are all there, in the tab's own words; the reference lists them.

**Drums** are written by name, whatever the song's tuning: `hit(drums, 0, 'Kick1')`, or a whole bar as a line, `melody(drums, 0, "Kick1:4 HHCls:4 Snar1:4 HHOpn:4")`. The names are the ones the Timeline spells a drum kit with ([General MIDI drums](#pitch-table-presets)). An instrument or a lane can also have a **notation** of its own, as in the rest of Microtone: `instrument GONG { wave: "triangle", notation: "Bohlen-Pierce" }` reads the melodies on its lanes in that notation, and the built project shows them in it.

The same program always builds the same project. Every random choice is keyed to the song's `seed` and to what it is for (`chance(0.35, "drop", row)`), so changing one part of a program never reshuffles another; change the seed to hear another roll of the dice.

## Importing music

Songs in other formats are not copied across cell by cell: they are
**compiled**. The compiler for a module plays it through as its own tracker
would, follows every jump, break and pattern loop, and writes the Taud song that
comes nearest to what it hears; a MIDI file or an AdLib song, which has events
instead of rows, is given a row grid first. The [Conversion Notes](TAUD_CONVERSION_NOTES.md) say
what each format brings and what it leaves behind, and
[Tracker Quirks](TRACKER_QUIRKS.md) what the old trackers really do with their
modules, which is not always what their manuals say.

It all runs **inside your browser**: the compilers are scripts that execute
under a bundled Python runtime. The first import boots the runtime (a few
seconds); a progress popup streams the compiler's log.

### MIDI

MIDI needs a SoundFont for its instruments. Use **Import MIDI…** and choose
the **bundled GeneralUser-GS** bank, one from your [soundfont library](#soundfonts),
or pick your own `.sf2` or `.tsar`. The result loads as an unsaved project.

The bundled bank and the library's soundfonts are sound archives: the song
takes each instrument it plays whole, built as **New…** builds it, at the
song's tempo. The conversion is quick, and the instruments stay playable across
the keyboard as you go on writing. The song can sound a shade different from a
conversion through an `.sf2` itself, which shapes each instrument around the
notes the song plays. With **Trim unused patches** each instrument keeps only
the zones the song plays — and that happens by itself, with a line in the log,
when the instruments whole would not fit the 256 MB pool. A song whose
instruments do not fit even then has to come in through an `.sf2`, which
shrinks the samples to fit.

A few options shape the conversion:

- **Rows/beat** — pins the pattern grid. *Auto* picks it from the time signatures and note onsets.
- **Realign tempo grid** (*Off* by default) — for a MIDI whose declared tempo has nothing to do with the music inside it. These files play at the right speed but are written on the wrong grid: a beat comes out 1.2 or 1.35 quarter notes long, so bar lines land mid-phrase, the row highlighting bands against nothing, and no rows-per-beat setting can rescue it. Turning this on rescales the whole timeline onto the real tempo. Nothing plays faster or slower and no note moves against another — only the grid underneath them changes, so the imported song ends up with bars and beats where the music has bars and beats. *Detect it from the note timing* works the beat out from where the notes actually fall, and the import log says which tempo it settled on and what the other readings of the same grid were; a file already on its own grid is left completely untouched, and one whose notes sit on no grid at all is refused rather than guessed at. **…or the real tempo** takes a number instead and wins over the detector — that is the box to use when you know what the piece is really at, and it is the only thing that helps when the timing is fine and the tempo *number* alone is wrong, since that mistake leaves no trace in the notes for anything to find. If the grid is right but the playing is sloppy, that is **Quantise timing** below; the two work together, in that order.
- **Keep duplicate patterns** (off by default) — the compiler normally stores one copy of each distinct pattern and points every cue that repeats it at that same copy, so a song that plays the same bar eight times spends one pattern on it (and a column that is silent all the way through costs exactly one for the whole song). That is compact, but it also means editing such a pattern in one cue changes it in every cue that shares it — the [Patterns](#patterns-f3) view names the cues that would follow along. Tick this box and each cue gets its own private patterns, so the import behaves like something you tracked by hand. The music is note-for-note identical either way; only the pattern count differs, and duplicates cost almost nothing on disk because they compress away.
- **Quantise timing** (*Off* by default) — snaps every note onset onto a beat grid. A MIDI that was **played** rather than stepped in carries its performance in the sub-row note delays the compiler writes, and quantising throws those away: swing, flams, grace notes and any deliberate push or drag go with the mistakes. That is why it is off. When a sloppy take is what you have, *Auto* snaps to the subdivision the piece already uses, *Tracker rows* snaps to the pattern grid itself (after which no note needs a delay at all), and the fractions snap to a fixed beat division. Both ends of every note are snapped, the onset and the release, so a quantised note lasts a whole number of grid steps rather than keeping the ragged release it was played with. Notes shorter than half a step stay as short as the grid can hold them, so a drum hit or a grace note is not fattened into a sixteenth; where that leaves two strikes of the same key on one grid point, they become the one strike they now are.
- **Import stereo instruments in stereo** (off by default) — SoundFont instruments built from a stereo sample pair normally arrive mixed down to mono. Tick this to keep both channels as a [stereo sample](#stereo-samples); it doubles what each such instrument costs in the pool, so a big bank makes a bigger project. The same option appears on the **Import MIDI…** dialog and on the SoundFont preset picker (Instruments → Import…).
- **Trim unused patches** (off by default) — each SoundFont preset is imported with its **whole** key/velocity zone map, so an imported instrument stays playable across the entire keyboard, not just at the notes this particular song happens to use. The extra zones are inert: the song sounds exactly the same either way. Tick the box to keep only the zones the song triggers, which makes the bank considerably smaller. You can always trim later with **Project → Housekeeping → Cleanup instrument patches**.

  One caveat worth knowing, through an `.sf2`: the compiler's sample pool is capped at 256 MB, and
  when a bank overflows it, *every* sample is resampled down to fit — costing
  audio quality across the whole song. Almost every MIDI stays well under the cap
  untrimmed; trimming still makes the project much smaller.
  If the import log reports `sample pool overflow`, re-import with **Trim
  unused patches** ticked.

### Tracker modules

`.mod`, `.s3m`, `.xm`, `.it` and `.mon` files compile directly — just open or
drop them. An `.it` whose samples are stereo keeps them as
[stereo samples](#stereo-samples) — the other formats have no stereo samples to
begin with.

A `.mod` or `.s3m` is played through as ProTracker or Scream Tracker 3 would
play it, and what you get is what is heard: a parameter of `00` is written out as
the value it recalls, and a slide or glide gets the numbers that reach the same
pitch on the same tick. Where the module's pattern loops, breaks and row delays
would play in another order here, its rows are laid out in the original's, so
such a song can have more cues than the module has orders.

When something in the module could not be brought over, a message lists it as soon
as the song is open: samples missing or damaged in the file, commands with no
equivalent here, and commands left out because their row had no free effect slot,
with how often each happened (`×3`). Click anywhere to put it away. AdLib songs and
MIDI files say so in the same way, and a song that came across whole says nothing.

A Scream Tracker `.s3m` may play **AdLib** instruments beside its samples, and
OpenMPT saves its own OPL instruments into `.it` files; both arrive as
[OPL instruments](#opl-instruments), at the pitch and level the program that
saved the file plays them at. ST3's AdLib **drums** come too, as ST3 plays them:
struck for a single tick, whatever the note's length or volume. A snare, a cymbal
or a bass drum then rings on as a plain tone, which makes it a
[layered instrument](#building-a-layered-metainstrument) of two parts.

### AdLib songs

`.ims` files — **Iyagi Music Sound**, the music format of the Korean BBS
terminal *Iyagi*, played on an AdLib card — open the same way, and arrive as
[OPL instruments](#opl-instruments): every instrument the song names is the
chip's own patch, played as the chip played it and editable operator by
operator on the OPL tab. Rhythm-mode songs keep their five drums as the chip's
own drums.

These songs **name** their instruments instead of storing them, so they need a
bank file. Drop the song and its `.bnk` together — or select both in **Open…** —
and they are matched up; without one, the general AdLib bank that ships with
Microtone resolves nearly every patch name in circulation.

`.sop` files — the song format of a Korean **OPL3** sequencer of the mid-to-late
1990s, found in the same collections — open the same way and need **no bank at
all**: a `.sop` stores its instruments rather than naming them, so one file is
the whole song. Being an OPL3 format it brings three things an `.ims` cannot:
twenty parts rather than eleven, **stereo panning** per part, and instruments
that may be **four operators** rather than two — all of which survive, because a
Taud lane count, panning axis and OPL instrument are each wide enough to take
them. Its
scrolling credits arrive as the **project message** on the Project tab.

A handful of `.sop` files are **version 0.2**, the music of the game *개미맨*:
four more parts that play **recorded samples** — explosions and effects carried
inside the song — beside the twenty FM ones. They arrive as four more lanes
playing ordinary sample instruments, as the game played them: the note C-1 sounds
the recording as it was made, a sample stops when its note ends, and selecting an
instrument that is not a sample silences the part until one is selected again.

`.imac` files come from **[The IMS Archive](https://imsarchive.curioustorvald.com/)**, where one file is one song with
every variant of it that was found — a revision, a slightly different copy,
another person's arrangement — each with the bank and lyrics it travelled with.
Open one and Microtone lists the `.ims` and `.sop` songs inside; pick one and it
is compiled as above, with its own variant's bank. A variant that holds only a
`.rol`, `.kis` or `.ong` is not offered, as there is nothing to compile it with.

The conversion sets its own tempo and speed: the row grid comes from the song's
own timing, and the tick is made as short as the tempo register allows, because
the tick is what the envelope resolution is. A compiled song therefore shows a
much higher BPM and a much larger speed than a tracker module would — 480 BPM at
speed 8 is one row every 62 ms, exactly as before.

What you are handed is an ordinary **A4 = 440 Hz, 12-TET** song, and its cues are
a whole number of **bars** rather than a flat 64 rows — a song at 12 rows to the
beat gets 48-row cues, one bar each, instead of cues that straddle the bar line.

## Microtonality in depth

### Pitch-table presets

The available notations (the preset also defines the note symbols used in the
grid):

| Preset | Notes per period | Period |
|---|---|---|
| Raw format | — (raw hex pitches) | octave |
| Amiga periods | — (raw Amiga periods, `%HHH`) | octave |
| ProTracker Temperament | 12 | **none** — every note listed (see below) |
| Octave only | 1 | octave |
| 2- to 11-TET | 2–11 | octave |
| 12-TET | 12 | octave |
| 13-, 14-, 15-, 16-, 17-, 18-, 19-, 22-, 23-, 24-, 26-, 31-TET | as named | octave |
| 36-, 41-, 43-, 53-TET (Kite)  | 36 / 41 / 43 / 53, Kite up/down tick notation | octave |
| 53-TET (Pythagorean) | 53, letters with stacked sharps/flats | octave |
| 72-, 96-TET (Kite) | 72 / 96 | octave |
| Pythagorean dim. 5th / aug. 4th | 12, just fifths | octave |
| Shi'er lü | 12, 十二律 CJK names | octave |
| General MIDI drums | 12, drums by name (`Kick1`, `HHCls`, `Snar2`) | **none** — every MIDI key listed (see below) |
| Carlos Alpha / Beta / Gamma (stretched-octave) | 16 / 19 / 35, steps of 78.0 / 63.8 / 35.1 cents | **stretched octave** (1248 / 1212.2 / 1228.5 cents) |
| Equal-Tempered Bohlen-Pierce | 13 | **tritave** (3:1) |

**ProTracker Temperament** is the tuning of Amiga `.mod` files, and imported `.mod`s
select it automatically. ProTracker does not tune by 12-TET: it plays from a
table of integer Amiga timer periods, leaving most notes up to about 6 cents
away from the 12-TET grid — which is why a `.mod` read as 12-TET shows most of
its notes yellow. The table is not even exactly octave-repeating (ProTracker's
E-3 is period 170, where a strict octave below E-2 would be 169.5, leaving it
5 cents flat), so this preset has **no period at all**: it simply lists every
note ProTracker can play — the original three-octave ProTracker table together
with the two extra octaves adopted by later trackers. Notes therefore step by
semitones as usual, but stepping stops at the ends of the table, because that
is the whole range the tuning can express.

**Amiga periods** shows every note as the Amiga timer period that plays it — `%1AC` is period 428, C4 — rather than as a name: the numbers a ProTracker module actually stores, for writing the Amiga's pitches directly. Type the period in hex in the note column (three digits, each one moving in from the right; the `%` is written for you), and Ctrl+←/→ or the mouse wheel step it one period at a time. A pitch that falls between two whole periods — a vibrato, a tone portamento under way, an octave above an odd period — shows yellow, as an off-grid note does. Exporting a song in this notation to `.mod` writes its periods exactly as written, not snapped to ProTracker's table.

**General MIDI drums** is 12-TET in which the keys General MIDI puts a drum on are written as that drum's name, five characters at most across the whole note column: `Kick1` for Bass Drum 1 (MIDI key 36, C2), `Snar1`, `HHCls`, `HHPed`, `HHOpn`, `Crsh1`, `Ride1`, `HiTom`, the Latin percussion up to `OTri` (Open Triangle), and Roland GS's extra keys from `HighQ` to `OSurd`. The other keys keep their 12-TET names. Typing, stepping and transposing work as in 12-TET. A drum kit gets this notation by itself (next section), so it is rarely chosen by hand.

`.mod` files imported before this notation existed still carry 12-TET and will
look out of tune. To fix one, open the Project view and **Retune…** it to
ProTracker Temperament with the *Nearest pitch* method.

Note display uses proper microtonal accidentals — sharps, flats, demisharps,
demiflats, double/triple/quadruple accidentals, Kite tick marks — and degree
octave labels where letters run out. Notes more than 32 steps (about 0.6 cent)
off the active grid render snapped-but-**yellow**; the **Raw** toolbox toggle
shows the exact hex pitch instead.

### Retuning

**Retune…** (toolbox or Project view) remaps every pattern note onto a new
pitch table, as one undo step. Percussion instruments are skipped. Four
methods:

- **Nearest pitch** — snap each note to the closest new-table degree.
- **Nearest delta** — preserve the melody's shape: each note keeps the interval from the previous note as closely as possible.
- **Nearest cadence** — like delta, but scores candidates by how well they reproduce the original's rise and fall of tonal tension.
- **Cadence-aware harmonic** — delta plus a pull toward just-intonation intervals, weighted by note duration (held notes pull harder).

For non-destructive experiments remember **Ctrl+Z** restores the previous
tuning exactly.

### A lane's or an instrument's own notation

The song's notation is for the whole song, but a lane or an instrument can have one of its own, so a song can have each part in a different tuning system, or keep one 12-TET part in a 31-TET song.

- **A lane**: right-click its header in the Timeline and choose **Notation…**. The menu then shows the lane's notation by name; choose *The song's* to go back.
- **An instrument**: the **Notation** group at the bottom of its General tab (a layered instrument or an FM rack: its Options tab). An instrument's notation goes wherever it plays, ahead of its lane's.
- **Drum kits** need nothing: a percussion instrument split over many key zones, as every kit from a soundfont or a MIDI file is, is written in **General MIDI drums**. This works on projects you already have, as soon as you open them. Choose *The lane's or the song's* on the kit's Notation group to turn it off.

A note is written in its instrument's notation, else its lane's, else the song's. The instrument is the one the note names, or the last one named above it on its lane. The same notation is used to type the note, so the keyboard plays that lane's or that instrument's degrees, and Ctrl+←/→ steps them. **Transpose** moves each note by the degrees of its own notation, so +2 is a whole tone on a 12-TET part in a 31-TET song. **Retune…** moves only the notes written in the song's notation: lanes and instruments with a notation of their own keep their notes. As with the song's notation, none of this changes the sound.

The Patterns view shows a pattern in the notation of the first lane the cue sheet plays it on.

Older versions of Microtone open these projects and show every note in the song's notation. They keep the settings when they save. If an older version renames an instrument or moves it to another slot, that instrument goes back to its lane's or the song's notation when the project is opened here again.

### The Notation Maker (custom notations)

When no preset fits — a Scala scale, a temperament of your own, a non-octave
system — open the **Notation Maker…** from the Project view's notation row.
A project holds up to **16 custom notations**; each definition is saved inside
the project file (the `nota` section) and appears in the notation selector and
the Retune target list like any built-in preset. Custom notations are
display-and-entry only: they change how notes are written and stepped, never
how anything sounds.

Four ways to fill a slot:

- **MOS…** — make a notation from a MOS scale, in the same dialog as the Keymap's [Making a layout from a scale](#making-a-layout-from-a-scale), without the choices of what the layout is for and which kind of scale: here it is always a MOS, in a tuning of its own. Pick the pattern, the equave and the two step sizes, and the notation is the equal tuning they make (5L 2s at 3:1 is 17 equal steps of the octave), named from the scale; see [A MOS scale's own notation](#a-mos-scale-s-own-notation). Try it on the board, then **Make notation** puts it in the first free slot, to edit and save like any other.
- **Import .scl…** — load a [Scala scale file](https://www.huygens-fokker.org/scala/scl_format.html). The scale's last pitch becomes the period (octave, tritave, anything), the other pitches become the degrees, and every degree gets an automatic name.
- **Click an empty slot** — start from a 12-equal seed and reshape it by hand.
- **Import .taudnot…** — load a definition exported from another project.

The editor shows one row per degree: its pitch in **cents** (and the exact
65536-TET step in hex), plus a symbol built from three parts — a **tick** (Kite-style
dot/arrows), a **letter** A–Z and an **accidental** (♮ ♯ ♭ demi, sesqui (1½), double,
triple, quadruple) — with a live preview drawn by the same glyph engine as the
grids. **Equal divisions…** refills the table with N equal steps of the
period; the two **Auto-name** tools assign symbols by nearest quarter-tone or
as a plain letter sequence. Where the nearest quarter-tone would name two
degrees alike — as it does in 31, 41 or 53 equal steps, or any scale that
crowds two degrees near one quarter-tone — the whole scale is named Kite's way
instead: each 12-TET name goes to the degree nearest it, with the dot, and the
degrees between are counted off from those with up and down ticks, two at most
either way. A scale too dense for that (over five degrees to a semitone) is
counted off from the quarter-tone names instead, as the 96-TET (Kite) preset
is. The letter sequence spreads the degrees over all 26 letters and tells the
ones sharing a letter apart by a variant ladder:
ticks while a letter carries up to five degrees, then accidentals (♭♭♭ … 𝄪𝄪),
then both crossed — enough for a unique symbol per degree up to 1300 of them.
Degree 0 is always the base note — **Middle C
($5000)** unless the notation declares its own (below) — and this anchor is
what keeps non-octave systems well-defined.

**Notations without a period.** Most tunings repeat at some interval, but a
few don't — ProTracker Temperament, for instance, is a hardware table that is only
*approximately* octave-periodic. For these, pick the **No interval** chip: the
table then lists **every note the notation can express**, absolutely, and two
things change. A **Base note** field appears — the absolute pitch degree 0
sits on (hex, C4 = `$5000`; set it lower to reach notes below Middle C, e.g.
ProTracker's shape would use `$3000`). And **Equal divisions…** asks for
*steps per octave* × *octaves spanned*, since there is no period to divide.
Stepping and transposing in such a notation clamps at the ends of the table —
the table **is** the tuning's whole range.

**Spelled names.** A notation with no period can also name its notes outright. Light **Spelled names** and the letter, accidental and tick pickers are replaced by a text field per degree: up to five characters (ASCII), shown as typed across the whole note column, with no octave number — `Kick`, `Rim`, `Gong`. Leave a field empty and that note gets its nearest 12-TET name. **General MIDI drum names** fills in every degree that sits on a General MIDI drum key, which is a quick start for a kit of your own whose notes are mostly where General MIDI puts them. To use the result for a kit, choose it on the kit's Notation group.

**Save** stores the definitions as one undo step; with **Use for this song**
lit the current song's notation switches to the edited slot immediately.
**Export .taudnot** shares a definition as a small standalone file.

## Effect commands

A quick digest — the full specification with per-tick semantics, memory
behaviour and worked examples is the **Note Effects** reference in the
sidebar (also at [Note Effects](#effects)).

| Op | Name | Argument |
|---|---|---|
| a … z | Articulation | the project's own command: play the note as the [articulation](#articulations-shift-f5) says; the digits move what it names |
| 1 | Global flags | `$ff00` — tone-slide mode and interpolation bits |
| 2 | Sample mod (outside) | `$sexy` — as 3, but `se` is the region left alone |
| 3 | Sample mod (region) | `$sexy` — region (of the loop), operation, step period in ticks |
| 4 | Spatial slide target | `$eeaa` — elevation, azimuth |
| 5 | Filter cutoff | IT: `$xx00` · SF2: `$xxxx` absolute cents · `$FFFF` reset |
| 6 | Filter resonance | IT: `$xx00` · SF2: `$xxxx` centibels · `$FFFF` reset |
| 7 | Pattern ditto | `$llrr` — repeat the last `ll` rows `rr` times |
| 8 | Bitcrusher | `$xyzz` — clip mode, bit depth, sample-skip |
| 9 | Overdrive | `$x0zz` — clip mode, gain (16+zz)/16 |
| A | Set tick rate | `$xx00` — ticks per row |
| B | Jump to cue | `$xxxx` — order jump |
| C | Pattern break | `$00xx` — next cue at row xx |
| D | Volume slide | `$xy00` — up/down per tick; `F` nibble = fine |
| E | Pitch slide down | `$xxxx` units/tick · `$Fxxx` fine |
| F | Pitch slide up | `$xxxx` units/tick · `$Fxxx` fine |
| G | Tone portamento | `$xxxx` — slide toward the row's note. It goes on by itself until it gets there, so the rows after it are free for other effects; a `G` without a note changes its speed on the way |
| H | Vibrato | `$xy00` — speed, depth |
| I | Tremor | `$xy00` — x+1 ticks on, y+1 off |
| J | Arpeggio | `$xxyy` — offsets for notes 2/3, each unit `$1000` steps |
| K | Vibrato + vol slide | `$xy00` |
| L | Portamento + vol slide | `$xy00` |
| M | Lane volume | `$xx00` (00–FF) |
| N | Lane vol slide | `$xy00` |
| O | Sample offset | `$xxxx` — start at byte offset |
| P | Pan slide | `$xy00` — left/right |
| Q | Retrigger | `$xy00` — every y ticks, x = volume modifier |
| R | Tremolo | `$xy00` — speed, depth |
| S | Special | delays, cuts, loops, waveforms, NNA overrides, invert loop… · `$9xxx` formant control: `$90kx` a formant note's nasalisation n and r-colouring r (`x` = `00nr`), k = 1 into its coda now, held while the key is; `$91xx` its glide time · `$Axxx` instrument sound control: `$Afgr` a formant instrument's vowel, a PSG instrument's registers, `$Apsd` operator p's auto-vibrato speed s and depth d on an FM rack |
| T | Tempo | `$xx00` set · `$FFxx` … `$FCxx` extended (xx non-zero; up to 1048 BPM) · `$000y/$001y` slide |
| U | Fine vibrato | `$xy00` |
| V | Global volume | `$xx00` (00–FF) |
| W | Global vol slide | `$xy00` |
| X | Spatial panning | `$eeaa` — elevation, azimuth |
| Y | Panbrello | `$xxyy` — speed, depth |
| Z | Special 2 | `$0xxx` spatial slide · `$Dxyz` plumbing, which imported songs use: `$D000` pauses a tone portamento until the next `G`, `$D100` changes the instrument without striking the note, `$D111` makes the lane's instrument numbers without a note wait for the end of the sample's loop, as in a MOD (`$D110` off), `$DFxx` places the envelopes for FastTracker 2 songs and is not for new ones · `$Exxx` the sounding note's fadeout · `$Ffxx` funk repeat: hop the loop through the sample, `$f` = the hop |
| ! | Modulation + aftertouch | `$mmaa` — 00–7F each; `FF` leaves that one alone |
| @ | Modulation + breath | `$mmbb` — the same |
| # | Modulation + sustain pedal | `$mmss` — the same; the pedal is down from 40 up |
| $ | Aftertouch + foot pedal | `$aapp` — the same |
| % | Breath + foot pedal | `$bbpp` — the same |
| ^ | Key-off delay + release velocity | `$ddrr` — ticks into the row; how fast the key comes up |
| / | Envelope position | `$vvpp` — moves the sounding note's volume envelope to node `vv` and its panning envelope to node `pp`, counted from 00 in hex; `FF` leaves that one alone; with `: $ccff` beside it, the pitch envelope to node `cc` and the filter envelope to node `ff` |
| : | Interrupt argument / argument extension | `$xxxx` — the number an interrupt marker on the same row hands the player; on any other row, extra argument for the second effect beside it |

### Pedals, the wheel and aftertouch

A recorded piano often has two sets of samples: one with the dampers down and
one with the pedal pressed and the strings free to ring together. A string
library swells with the modulation wheel. Six commands in the effect columns
play those controls, one lane at a time:

| Command | Sets |
|---|---|
| `! $mmaa` | modulation wheel `mm`, aftertouch `aa` |
| `@ $mmbb` | modulation wheel `mm`, breath `bb` |
| `# $mmss` | modulation wheel `mm`, sustain pedal `ss` |
| `$ $aapp` | aftertouch `aa`, foot pedal `pp` |
| `% $bbpp` | breath `bb`, foot pedal `pp` |
| `^ $ddrr` | on a key-off: `dd` ticks of delay, and how fast the key comes up, `rr` |

- Every value runs `00`–`7F`. **`FF` leaves that one as it is** and is drawn dim: `# $FF7F` presses the sustain pedal, `# $FF00` lets it up, and neither touches the wheel. `80`–`FE` mean nothing; they are drawn in red, and the player ignores them.
- `:` in the second effect column gives `!` and `@` two more: `: $ppss` sets the foot pedal and the sustain pedal on the same row.
- A value stays until you change it, through new notes and new patterns, as the lane volume does.
- Type the symbol itself on the effect column, or pick it from the palette at the bottom.
- **The sustain pedal works on any sampled instrument.** From `40` up it is down, and a key-off no longer stops the note: it rings until the pedal comes up. Note cuts and note fades still act at once.
- Everything else is up to the instrument. A program from a sound archive brings it along when **Bring in what pedals, wheel, breath and aftertouch do** is ticked in **New…** (it is, unless you untick it):
  - Samples the library keeps for a pedal or a controller come in as extra layers, and each note plays the right set for where the pedal is when it is struck. The Layers tab shows them, named after the values they sound at: `Piano (CC 64 64…127)`.
  - Noises a pedal makes sound as it moves.
  - The wheel, aftertouch and the others move the vibrato, pitch, volume, pan and filter as the soundfont, SFZ or EXS24 instrument asked. Most soundfont instruments answer the wheel and aftertouch with vibrato.
- The extra samples take room in the sample pool: a piano with a pedal set needs about twice as much. Untick the option for an instrument that sounds as if every control were at rest.
- OPL, PSG, formant and FM instruments do not answer these commands.

**Interpolate** draws a swell of the wheel like any other ramp. Each half of the
argument has a curve of its own, and an `FF` in it stays an `FF`.

An archive made from an SFZ or EXS24 folder before version 5.4.0 does not hold
the extra samples; add the folder again to get them. **About** says so where some
were left out: it lists sounds *held off by a controller* or *triggered by a
controller*.

### Ditto ghosts

Effect 7 repeats earlier rows without copying them, so the repeated rows look
empty even though they play. The Timeline and Patterns grids therefore paint
the **would-be-repeated values in grey** on every row a ditto covers — the note,
instrument, volume, pan or effect that will actually sound, taken from the row
being repeated.

Grey means "not really here": ghosts only ever fill sub-columns the row leaves
blank, and anything you type wins immediately and returns to its own colour.
The row carrying the `7 $llrr` command keeps showing that command, even though
the engine plays the repeated row's effect there instead.

The command works in either effect column. The two columns repeat separately, so
an effect you type in one leaves the other's ghost playing. Only a pair with a
`:` in it, such as a long arpeggio, repeats whole or not at all.

To say "**nothing** happens here" and stop a ghosted effect reaching a row, put
effect `0` on it with any non-zero argument. Effect 0 does nothing whatever its
argument, but the cell is no longer blank, so the ditto has nothing to fill —
and because no part of the argument is read, the grids draw all four digits
dim, which is how an explicit blank tells itself apart from a command.

Starting playback **from a ghost row** sounds it: seeking into the middle of a
ditto region rebuilds the repeat so the note you see in grey is the note you
hear, exactly as if you had played through the arming row.

The **Ghosts** button in the toolbox turns the grey off, here and for the bend
trails below.

### Bend ghosts

A slide never writes down where it gets to. `G $0080` under one note bends
toward the next across rows that look empty, `D $0400` fades over rows that
say nothing about volume, and `P $0400` walks the panning away from wherever
the lane was sitting. The Timeline and Patterns grids therefore paint, on
every row a bend has MOVED something, **the value that row starts on** — in the
same grey the ditto ghosts use, in whichever of the note, volume and panning
columns the row leaves blank.

Read a grey value as "this is what the cell would have to say to sound the same
here". The pitch is a note you could type, the volume and the panning are plain
SET values in the column's own units.

**Ghosts** in the toolbox switches the grey off — both kinds of it, the bend
trails and the ditto repeats, since both are saying the same thing. It starts
on, and it is a view setting: it changes nothing in the song and is not saved
with it.

The trail only shows movement. It starts on the first row the bend has actually
shifted something — never on the row carrying the command, because a coarse
slide moves on the ticks *after* the first — and it ends on the row where the
value settles, which is how a portamento shows you exactly where it landed and
on which row. A one-shot fine slide (`E $Fxxx`, `D $FX00`, `S $2x`)
does its work at tick zero, so its ghost sits on its own row.

Things worth knowing about what the grey does NOT say:

- **It fills blanks only.** A portamento row shows the TARGET note you typed, in
  its own colour; the pitch the lane is actually passing through sits on the
  rows below it.
- **On the Timeline it follows the song, cue by cue.** A bend does not stop at
  a pattern boundary and neither does the trail: a portamento still travelling
  when a cue ends goes on ghosting into the next one, and the volume and
  panning a lane is holding cross the join with it.
- **In the Patterns view each pattern starts from silence.** A pattern there
  belongs to no cue in particular — it can sit in any number of them — so
  there is no "the pattern before this one" to carry a bend in from, and the
  two views can disagree about a pattern's first rows. The Timeline is the one
  that knows.
- **Vibrato, tremolo, panbrello, tremor and the envelopes are not bends.** They
  swing around the value the cell reports and return to it, so the number stays
  true with them running.
- **Where a value cannot be known it is not guessed.** A retrigger's volume
  modifier (`Q`) and a metainstrument's per-layer volume and placement are not
  predicted: the column simply stays quiet until something states a value again.

### The pitch plot

**Pitch** in the toolbox draws the shape of each lane's melody behind its note
and instrument cells. It changes nothing in the song — it is a reading aid. It
starts on, and unlike the other drawing toggles your choice is **remembered**
by this browser, so once it is off it stays off.

Every sounding note gets a **tick** on a horizontal scale running across those
cells, and consecutive ticks are **joined into a contour**, so a part reads as a
line going down the column instead of as a stack of letters. A run of notes at
one pitch draws one straight vertical line; a rising phrase leans right.

**It plots what sounds, not what is typed.** A row a [pattern
ditto](#ditto-ghosts) repeats gets its tick like any other, and so does
every row a slide or a portamento is travelling through — so `G $0080` between
two written notes draws the curve you actually hear rather than a straight line
between its ends. A note written under `G` is where the portamento is going,
not where it is, so its tick stays on the pitch still sounding and the curve
climbs from there; a fine slide on the note's own row (`F` `$Fxxx`, `S` `$2x`)
is plotted where it lands. This does not depend on the **Ghosts** switch: that one
decides whether the grey values are printed in the cells, and the shape of the
part is true either way.

**An arpeggio draws all three of its pitches.** `J $xxyy` sweeps one voice
through three pitches within the row, so such a row gets a short bar spanning
them with a mark at each, and the contour runs through the one the row is
rooted on. A row playing a chord should not look like a row playing a note.

The scale spans **one octave either side** of the register the part is sitting
in — one *period* either side, in a tuning whose period is not an octave, so in
Bohlen-Pierce it is a tritave wide. Ordinary melodic motion lives well inside
that, which is why the contour is a shape and not a series of jumps to the edge.

The **coloured tab** beside a note names the register the scale is currently
centred on, along a spectrum running the way a spectrum runs: **red** at the
bottom of the keyboard, through orange, yellow and green, to **blue** at the
top. The shades are spaced by how far apart the eye can actually tell them, not
by dividing the spectrum evenly, so two registers a step apart look a step apart
wherever on the ramp they sit.

It marks the **rows that sound**, and nothing else: a rest, a key-off or a cut
carries no tab, so the lane's own dividing rule shows between the notes. The
register itself is in force the whole time — the faint centre line goes on
drawing it — but a colour that strong held down every row would read as
decoration and bury the one place it changes.

It changes colour only when the music really moves register — stepping from B
up to C does not, a leap out of the scale does, and that is also where the
contour breaks, because the scale underneath it has moved. A long rest breaks it
too.

**Where the scale moves to is read from what comes next.** When a note leaves
the scale, the new one is placed to show the notes that follow it, as far ahead
as two octaves of range allow, and the break goes at the widest leap just
before — where the part changed register, not wherever it happened to cross the
edge. So a figure that repeats is drawn the same way every time round, unbroken
even when it sweeps a full two octaves, and a phrase that comes back after a
rest is drawn the same wherever it appears in the song: after a long rest each
phrase is placed by its own notes alone. The centre line usually sits on a C
(the first degree of the tuning's period); only a passage no such scale can
hold is centred on its own middle instead.

The ticks and their contour are drawn in **rose**, a colour nothing else in
those cells wears, so the plot reads as something laid over the notation rather
than as part of it. The faint grey line down the middle of each cell is the
centre of the scale.

## MIDI keyboards

A MIDI keyboard plays the notes the computer keyboard's piano keys play. Click the **MIDI** badge in the top bar and, under **Keyboards**, tick each keyboard to use — as many as you like at once. Every change takes effect as you make it, so the dialog has only **Close**. A browser asks once for access to MIDI: Chromium-based browsers ask directly, Firefox installs a site permission first, and Safari has no MIDI at all. The desktop app opens the ports itself and asks nothing, and has the same settings in its Settings tab (**Ctrl+,**), under **MIDI**. The choice is remembered, and a keyboard is opened again whenever it is plugged in.

- **Out of record mode**, and in every view where notes are not entered, a key auditions the current instrument, and a chord sounds as a chord.
- **In record mode**, on the Timeline or the Patterns view, a key enters its note into the cursor's cell with the current instrument and moves the cursor down by the input step, as a piano key of the computer keyboard does: one note at a time, whichever column the cursor is on.
- **The sustain pedal** writes `# $FF7F` into the cursor's cell when it goes down and `# $FF00` when it comes up ([Pedals, the wheel and aftertouch](#pedals-the-wheel-and-aftertouch)), in record mode, and holds the notes you were auditioning until it comes up.
  - It joins a pedal or wheel command the cell already has, so that nothing you wrote is lost: `! $30FF` becomes `# $307F`, and in `! $3040` `: $20FF` the `:` becomes `: $207F`.
  - Otherwise it goes into a free effect column. With none free, it takes the place of a `!` or an `@`, keeping its wheel value, or else of the first effect.
- **Record velocity**, when ticked, writes how hard each key was struck into the volume column as a volume set: the hardest, 127, is 255. Untick it and no volume is written, as typing writes none.
- A keyboard's All Notes Off lets go of every key it holds, and so does unplugging it.
- **Reconnect**, under a ticked keyboard (and under the control surface), closes the device's ports and opens them again — for a device that has stopped answering, without unplugging it.

### Which note a key plays

Without a mapping, every key is one step of the note's notation, and key 60 (middle C) plays the first step of the octave shown as **Oct** in the top bar: in 12-TET at **Oct 4**, key 60 is C-4 and the keyboard plays as a piano does; in 31-TET each key is the next of the 31 steps. **Alt+↑** and **Alt+↓** move a MIDI keyboard's octave with the computer keyboard's; the transposition (**Shift+Alt+←** / **→**) is the computer keyboard's alone. The steps are counted in the note's own notation — its instrument's, else its lane's, else the song's.

A **key mapping** says which step each key plays, and each keyboard has its own: under a ticked keyboard, press **Load .kbm…** beside **Key mapping** and choose a Scala keyboard mapping. The mapping is a pattern of keys that repeats up and down the keyboard. Each entry names the step its key plays, or `x` for a key that stays silent, and each repeat of the pattern moves by the mapping's *formal octave*, a number of steps. Its *middle key* plays the pattern's first entry, in the top bar's octave, and only the keys from its first to its last sound. A mapping counts steps, so it works with any notation: a twelve-key pattern of seven entries and five `x`s plays a seven-step notation from the white keys alone. The mapping's reference key and frequency are not used — a song's pitch comes from its own tuning. **Use none** goes back to a key a step.

## Control surface (Mackie Control)

A Mackie Control surface works as a second keyboard: a Behringer X-Touch One, a Mackie MCU, or anything else that speaks the protocol in its Mackie mode. Click the **MIDI** badge in the top bar and, under **Control surface**, choose the surface's input (its output is found from the name, or choose it as well); in the desktop app it is also in Settings, under **MIDI**. There is one surface at a time, and a port that is a keyboard is not offered for it. A browser asks once for access to MIDI: Chromium-based browsers ask directly, Firefox installs a site permission first, and Safari has no MIDI at all. The desktop app opens the ports itself and asks nothing. The choice is remembered, and the surface is opened again whenever it is plugged in; choose **Off** to let it go.

Mackie Control groups its faders in banks of eight strips. Microtone does not: **every strip acts on the lane the cursor is in**, and every strip's lamps show that lane. The knob and the fader write into the cursor's cell, so, as with the keyboard, they write only in record mode.

| Control | What it does |
|---|---|
| Knob | The lane's position, written into the cursor's cell: `S $80xx` in a stereo song, `S $8xxx` in a planar one, `X $eeaa` in a spatial one. It starts from the cell's own command, else from where the lane is. A quick turn goes further, and one turn is one undo step. |
| Knob push | In a spatial song, switches the knob between azimuth and elevation. |
| Level meter | The lane's level as it reaches the mix, in decibels of full scale: about −60 dB at the bottom, 0 dB at the top. The top light means the lane went over full scale, and stays on for a second so you see it. |
| Fader | The lane's volume, `M $xx00`. One touch, from the moment you put a finger on it to the moment you let go, is one undo step. While nothing is under your hand the motor shows the lane's volume as it plays; stopped, the volume at the cursor's row — the cell's own `M $xx00` if it has one, else what the song has left the lane at by then — and it brings the fader back there after you let go of it. The knob's ring does the same for the lane's position. |
| Master fader | In record mode, `V $xx00` into the cursor's cell; otherwise the project's own global volume, as the master strip's fader sets it. Either way one touch is one undo step. On the X-Touch One the **Master** button switches its one fader between the lane and the master. |
| Select | The lane's menu, as a right-click on its header opens it. While a menu (or any dialog) is open, the knob and the jog wheel walk it, **Enter** (or **Zoom**) takes the highlighted item, and Select or **Cancel** closes it. |
| Mute, Solo | Mute or solo the lane. |
| Rec | Show or hide the lane's second effect column. |
| BPM/Time | The display reads cue · row · speed · BPM (cue, row and speed in hex, as the grids write them), or bar · beat · subdivision, counted from the row highlights. The top bar's readout switches with it, and it with the top bar's. |
| Cycle | Steps the Timeline's cell width, as the toolbox's **Cells** button: full → two slots → one slot → mini → full. |
| Global View | Switches the Timeline to mini cells, and back to the width it had before. |
| Replace | Walks the side panels: none → the instrument list → both → the master strip → none. |
| Drop | The toolbox's **Raw** toggle: notes as hex pitches, or in the notation. |
| F1–F7, F8 | The tabs, as the F1–F7 keys; F8 splits the view. |
| Marker | Marks the cursor's row, shown as a notch in the Timeline's trough; on the marked row, clears it, as **Ctrl+B** does. There is one marker per song, saved with it. |
| Nudge | To the marker (and plays from there if playing). |
| Click | Moves to the next pane, round and round. |
| Solo (transport) | Splits the view, or closes the pane you are in. |
| Rewind, Fast forward | To the start of the previous and the next cue; Rewind from inside a cue goes to its own start first. While playing, playback follows. |
| Stop | Stops playback. Pressed while stopped, it forgets where playback stopped (the position goes to the cursor) and brings the view back to the cursor; pressed again, the cursor goes to the top of the song. |
| Play, Record | Play from the cursor; record mode on or off. |
| Footswitch | Play or stop. |
| Bank ◀ ▶ | Four lanes at a time; in Patterns, the previous or next pattern. |
| Channel ◀ ▶ | One lane; in Patterns, the next column. |
| Arrows | The arrow keys; held, they repeat. |
| Zoom | Selection mode, as the backtick key. |
| Scrub | [Scrub mode](#scrub-mode) on or off, lit while it is on: the jog wheel plays the rows it moves through. |
| Undo | Undo (on a surface that has the button). |
| Save | Saves the project, as **Ctrl+S**: a project with no name yet asks for one, and Enter then saves it under the name typed. It works with a menu or dialog open, as Ctrl+S does. |
| Enter, Cancel | In an open menu or dialog, Enter takes the highlighted item (from a text field, the dialog's main button) and Cancel closes it. With nothing open they do nothing. |
| Jog wheel | Moves the cursor a row a step when it turns slowly, further the faster it turns. As the arrow keys, it grows a block in selection mode, and in scrub mode it plays the rows it passes. |

The lamps follow the app: Play and Stop, Record, Zoom while selection mode is on, Scrub while scrub mode is, Marker while there is one, the transport's Solo while the view is split, the F key of the tab in front, and each strip's Mute, Solo and Rec for the lane. The display shows the position, the two-digit display the lane's number, and a scribble strip, where the surface has one, the lane and the last value written.

A one-fader surface such as the X-Touch One steps through the eight strips by itself when its Channel ◀ ▶ are pressed, and says so with the next strip's Select. Microtone keeps it on the fourth strip (its Select lamp stays lit) and takes each step as a lane. The X-Touch One's jog wheel sends only a few steps per turn and at most about twenty a second, so Microtone reads how quickly the steps come and moves further for a quick turn; turning back brings the cursor back to where it began.

## Keyboard reference

The keys of the preset **Microtone Default**. **Settings → Shortcuts** changes them, or has you start from another tracker's: see [Keyboard shortcuts](#keyboard-shortcuts). The help popup (**?**) lists the ones you have.

### Global and navigation

| Keys | Action |
|---|---|
| Enter | Play from cursor / stop |
| Shift+Enter | Play from start |
| F1…F7 · F9 · Shift+F5 · Shift+F6 · Shift+F7 · Shift+F9 | Switch views (Shift+F5 is the Articulations tab, Shift+F6 the Calculator, Shift+F7 the Motif tab, Shift+F9 the Keymap tab) |
| F8 · Shift+F8 · Ctrl+Shift+F8 | Split the view in two / close the pane · the next pane · split this pane's half across |
| Space | Record mode on/off |
| [ ] | Input step down / up (0–16 rows) |
| Alt+← / Alt+→ | Previous / next instrument |
| Alt+↑ / Alt+↓ | Keyboard octave up / down |
| Shift+Alt+← / → | Transpose the keyboard down / up a step (a degree, or a semitone) |
| Shift+Alt+↑ / ↓ | Previous / next keyboard layout |
| Shift+Ctrl+← / → | Previous / next lane (Patterns: column); add Alt for four |
| Shift+Ctrl+↑ / ↓ | Previous / next beat; add Alt for the previous / next cue (Patterns: pattern) |
| Shift+M / Shift+N | Mute / solo the cursor lane (navigate mode; plain M / N on a layout that leaves the bottom row free) |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+S | Save to browser storage |
| Ctrl+G | Go to cue:row |
| Ctrl+B · Ctrl+J | Set or clear the marker on the cursor's row · go to the marker |
| Ctrl+` | Scrub mode on / off |
| Alt+Enter | Play this row alone, and go to the next |
| Ctrl+A | Select the whole column (Timeline / Cues: one lane, or one command word; Patterns: the pattern) |
| Ctrl+← / Ctrl+→ | Cues: widen (or narrow) that column selection by one lane — on a command column, to the other command word |
| Shift+arrows · drag | Extend a block selection |
| ` | Selection mode on / off — the arrows and Shift+Ctrl(+Alt)+arrows extend the block |
| Ctrl+C / X / V | Copy / cut / paste the block |
| Shift+Ctrl+V | Porous paste — the block's empty cells leave what is under them alone |
| Ctrl+P | Paste, and push what is there down to make room |
| Ctrl+M | Paste into empty cells only; again, into empty columns |
| Ctrl+D | Duplicate the selection straight after itself, and push what follows down |
| Esc · Delete / Backspace | Clear the selection · blank the block |
| `\` · menu key · Shift+F10 | Context menu at the cursor — arrows walk it, Enter picks ([more](#opening-it-without-a-right-button)) |
| ? | Keyboard help popup |

### Editing keys

| Keys | Action |
|---|---|
| z x c v b n m , . / | Piano white keys (C D E F G A B C D E), on the default layout |
| s d · g h j · l ; | Piano black keys |
| q…p · 2 3 · 5 6 7 · 9 0 | The same piano an octave up (other layouts: see [Keymap](#keymap-shift-f9)) |
| Shift+z x c v | Key-off `===` · cut `^^^` · fade `~~~` · fast-fade `~^~` |
| z x c v b | The same, and the interrupt marker, without Shift on a layout that leaves the bottom row free |
| ' | Whichever sentinel you set it to on the Keymap tab |
| Shift+b | Interrupt marker `I·0` — Ctrl+← → or the wheel pick its number |
| 0–9 A–F | Hex entry (instrument / volume / pan / fx argument) |
| 1–Z | Effect opcode (base-36) |
| ^ v / u d | Volume symbol cell: slide up / down |
| > < / r l | Panning symbol cell: slide right / left |
| + = / - | Symbol cell: fine slide up / down (right / left) |
| Delete / Backspace / . | Clear the field — on a symbol cell, plain set (on the note column, . is a piano key on the default layout) |
| ← → / Tab | Sub-column / next lane |
| wheel · Shift+wheel | Scroll rows · lanes |
| wheel on cursor cell | Step the hovered column (notes by one table degree) |
| Ctrl+↓ / Ctrl+↑ | Selection, or the cursor column in record mode: notes down / up a period, numbers by 16 |
| Ctrl+← / Ctrl+→ | The same by a degree (a semitone), numbers by 1 |

## Tips

- **No sound?** Click anywhere or press a key — browsers keep audio suspended until a user gesture. The top-bar badge shows the running sample rate.
- **Interface language and theme** — in [Settings](#settings) → User interface; both persist. Ember is the theme Microtone starts with until you choose another, and `?theme=dark` / `?theme=dim` / `?theme=light` / `?theme=ember` / `?theme=airy` in the URL forces one.
- **Deep links** — `index.html?load=<url>` opens a `.taud` from a URL, and `player.html?load=<url>` plays one in the stand-alone player.
- **The player** — `player.html` shows the song's title, author, tuning system, tempo and message, and its rows marching past the playhead, a column per lane with each lane's level and pan above it. Drop several songs on it and it becomes a radio, going on from song to song at random. A song that comes round to its start plays round again, as written, until it has played 2 minutes 50 seconds; the first time it comes round after that, it plays four more bars while fading out, and on the bar line that ends them the next song begins at full volume. A song that fades out — by global volume, lane volume or the volume column — is over where it fades, and the next one starts there. A song that stops by itself is followed by the next one. Every song plays at its own tempo. The Radio switch turns all of this off, and a looping song then plays as written. Click **Cue** and **Row** under the transport to count in bars and beats instead, as in the tracker's top bar: a song first counts the way it was saved, and once you have chosen, your choice holds for every song.
- **On a phone** — the tracker wants a keyboard and a wide screen, so a phone opens the stand-alone player instead, carrying the query string across. The player's **Open the tracker** link overrides that and the choice is remembered, and `index.html?tracker=1` does the same from a link; tablets are never redirected.
- **The player turned sideways** — in landscape the player splits into two equal halves, the song's details and controls on the left and its rows on the right, so on a folding screen the crease falls between them rather than through either; a screen that reports its hinge gets the gap put there.
- **Everything is local.** Clearing the browser's site data deletes your OPFS projects — export `.taud` files of anything you care about.

## About

Microtone is free software, distributed under the terms of the GNU General Public License
version 3. When it first starts it also shows an agreement about the rest: the price, updates,
refunds, online projects and the name. There is one for the [browser](docs.html#eula-web), one
for the [desktop app](docs.html#eula-desktop) and one for [Touch](docs.html#eula-touch), each in
English and Korean. Accept it once,
and you are asked again only when its text changes. The desktop app notes that in `config.toml`,
the website in a cookie: clearing the site's data brings the question back, and some browsers,
Safari among them, may forget it after a week without a visit. **About** links to the agreement
at any time, and to the [privacy policy](docs.html#privacy), which says what the websites and apps
learn about you, why, and how to delete it. Source, issues and discussion:
[github.com/Microtone-Project/Microtone](https://github.com/Microtone-Project/Microtone)
— you can support development via
[Ko-fi](https://ko-fi.com/curioustorvald), [PayPal](https://paypal.me/curioustorvald) or
[GitHub Sponsors](https://github.com/sponsors/curioustorvald).
