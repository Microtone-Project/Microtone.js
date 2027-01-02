# Patch Notes

Every entry below is one version of Microtone, newest first, with the date it was released; the website follows the newest one, and the desktop app picks each version up in its own updates. Entries from before version 2.0.0 are dated batches of work, as the versions were not yet numbered then. Not every version has an entry: one that changed nothing a user sees is left out, and the versions released on one day share the entry of the day's last.

Bug reports and suggestions are welcome on [GitHub](https://github.com/Microtone-Project/Microtone).

## Version 6.1.1 (2027-01-03)

**The Mixing tab is the Effect rack now, and its reverb rings for a time of its own in every band**: let the highs fade first, or the lows, or only the middle.

- The reverb's decay is split into up to four bands, each with a multiplier from ×0.2 to ×5 and a crossover you can move. There is a low damping beside the high one, and both can be switched off.
- **Its graph is the tail itself**: frequency across, time upwards, and the stronger the colour, the louder. Drag a band up or down to set how long it rings, and a crossover sideways to move it.
- What was called a mixing chain is an **effect rack** everywhere. Your projects open and sound as they did, and a Motif program still calls it `chain`.
- The **unison** has two more LFOs, which move the centre its copies sit either side of: one takes the whole set sharp and flat, the other takes it from side to side.
- The **expander / gate** no longer hides its floor, hysteresis and key filter while they are off: they are greyed. So is a dynamic EQ's sidechain, which was called a sensor; **Use sidechain** switches it on.

**Every equaliser can be oversampled, 2×, 4× or 8×**, in the effect rack, its dynamic EQs and the Mastering tab, so that a bell or a shelf at the top of the range keeps the shape you set.

- The graph shows the curve you get at the rate you picked. Without oversampling a boost at 14 kHz comes out narrower than it is set, and you can see it.
- It is off until you switch it on, as it takes more computing power the higher it is.

**The compressors can work in feedback**, where the detector listens to what comes out rather than what goes in, as many early hardware compressors did. It is the **Mode** of the one in the rack and of the one in Mastering.

- It settles on the same curve as feed-forward, and answers faster the higher the ratio.

**The Mastering tab's compressor shows what it is doing**, as the one in the rack does: the spectrum going in and coming out, the level against the threshold, which you can drag, and the gain reduction.

- Both **Input trims** have a meter of the level before them and after them.
- Fixed: the Mastering tab's gain reduction could miss a short dip, as it read only the last moment before each picture.
- An older Microtone plays a project that uses these, but for two pieces: it leaves out a unison whose centre moves and a reverb in bands, and keeps them in the file.

**Microtone has a new look, Ember**: black stage gear, where whatever is switched on is lit like a neon lamp. It is the theme Microtone starts in from now on.

- **If you have used Microtone before, nothing changes until you ask for it**: you keep the theme you had. Ember is in Settings → User interface → **Theme** → **Fancy**, beside Airy. The manual and the player follow it.
- **The theme button of the manual opens a list of all five themes**, where it used to go round Dark, Dim and Light. So does the translation workbench's.
- The panels are grainy charcoal with cream lettering, and the position display glows like a row of Nixie tubes. Lamps, chosen buttons and the open tab give off light, so what is on can be told from what is off at a glance.
- Instruments are still blue in the grids, volumes green and panning violet. The effect letters are rose, which keeps them apart from the orange.

**With Alt as the key held to select, every arrow key selects**: the shortcuts that were on **Alt** and an arrow make room for it.

- Choose **Alt** at **Hold to select** in Settings → Shortcuts, and the octave goes to **Shift+↑ ↓** and the instrument to **Shift+← →**. Before, they kept **Alt**, and only the other movement keys selected.
- The list of shortcuts shows the keys as they are then, and so do the **?** popup, the tooltips and the status bar.
- It goes for every preset and for the shortcuts you have set yourself, and back again with **Shift**: FastTracker II's **Shift+↑ ↓** for the instrument becomes **Alt+↑ ↓**.
- **Shift+Alt** and an arrow, and **Shift** with a letter, such as the key-off on **Shift+Z**, stay where they are.

**Effectors are called articulations now**, so that they are not taken for the effects of mixing and mastering. Only the name is new: the commands `a` to `z` play as they did, and your projects open as they were.

- The **Articulations** tab is where the Effectors tab was, still on **Shift+F5**.
- **In Motif** you declare one with `articulation ARP { … }`. Programs that say `effector` still build.
- What you have kept in the library is still there, and a shortcut you gave the tab stays with it. In the desktop app, the folder **Effectors** in your Microtone folder becomes **Articulations** the next time the app starts.
- Fixed: in a narrower window long tab names such as **Instruments** lost their last letter, and **Settings** ran off the end. The tabs are as narrow as their names now where there is no room for more.

## Version 6.1.0 (2027-01-02)

**Every keyboard shortcut can be changed, and the keys of five other trackers and three workstations are there to start from**: Settings has a new category, **Shortcuts**.

- **Presets** for Impulse Tracker, FastTracker II, OpenMPT, MilkyTracker and Renoise, and for Cubase, Logic Pro and Studio One, beside Microtone's own. Each has that program's keys for everything Microtone can do too; what it has no key for keeps Microtone's.
- Press a command's key and then the new one to change it, or **Add** to give it another. A key that belonged to another command is taken from it, and the list says from which.
- **Export…** and **Import…** carry your shortcuts to another computer or another person, as a text file.
- The desktop app keeps them in a file of their own, `shortcuts.toml`, in your Microtone folder. Every command is in it, for anyone who would rather edit it by hand.
- The **?** popup, the tooltips and the hints in the status bar name the keys you have.
- The piano keys are not touched by any of this: they are on the **Keymap** tab, as before.
- The manual has tables of the presets side by side.

**Two more ways to paste, which write over nothing**, on the Timeline, in Patterns and on the cue sheet.

- **Ctrl+P** pastes and pushes what is there down to make room, in the block's own lanes. Impulse Tracker has it on Alt+P.
- **Ctrl+M** pastes into empty cells only. Pressed again straight away, it goes on to the empty columns of the rest, and keeps what they hold. It is Impulse Tracker's Alt+M.
- Ctrl+P no longer opens the browser's print dialog there.

**Ctrl+D duplicates what is selected**: a copy goes in straight after it, and what follows moves down to make room.

- The copy is selected then, so pressing it again adds another. What you had copied before is still there to paste.
- It works by lanes and by columns, on the Timeline, in Patterns and on the cue sheet. With nothing selected it copies the cursor's cell, in record mode.
- It is on Cubase's Ctrl+D, Logic Pro's ⌘R and Studio One's Alt+D in their presets.

**Alt+Enter plays one row and goes to the next**, so you can step through a song by ear, a chord at a time.

- Every lane is heard as the song has it there, and the notes ring on, echoes and reverb included, until the next row takes their lanes. Hold the key to go on.
- In Patterns it plays the row of that pattern alone.
- The presets have it where the trackers do: **8** in Impulse Tracker's, **Ctrl+Enter** in OpenMPT's, **Shift+Space** in MilkyTracker's, **Enter** in Renoise's.
- Fixed: a short note played on the piano lost the echo or reverb of its instrument's mixing chain, as the sound stopped with the note.
- Fixed: after Stop, the next note on the piano could bring back what was left of the last sound's echo.

**New commands for the keyboard**, most of them used by the presets. In Microtone's own they have no key until you give them one.

- Insert an empty row at the cursor, or take a row out and pull the rest up, in one lane or in every lane. With a block selected it is as many rows as the block has.
- Stop; record mode by itself; and play from the cursor, the cue or the start even while the song plays.
- Open a file, and save under another name.
- Select the cursor's lane, or every lane, in this cue alone.
- Interpolate the volumes of a block, or its effect arguments, whichever column the block is in.
- Go to the first or last row of the cue, a quarter of it, the first or last lane, or a lane by its number.
- Choose an octave or an input step by its number.
- Move only the notes of a block up or down, give a block the instrument in hand, and take the instrument of the cell under the cursor.
- Open the tools of the right-click menu, Transpose and Interpolate among them, on the block or the cell.
- **Home** and **End** work on the Cues view: its first and last cue.
- The Settings tab, the Keymap tab and the list of shortcuts can be opened by their keys before a song is.
- Fixed: **Ctrl+Shift+Z** did nothing, though the manual has always called it Redo.
- Fixed: the **?** popup had the two kinds of Ctrl+arrow the wrong way round. **Ctrl+↑ ↓** moves notes a whole period and numbers by 16, **Ctrl+← →** a degree and 1.

**Layers and FM operators fit the pane they are in**: a row too long for it goes on two lines, where you had to scroll sideways for the rest of its fields.

- The name stands over both lines, and what belongs together is in one column: the mix above the velocity, the detune above the pitch range. **Fixed** stands in front of the field it changes, as on the Easy tab.
- In a narrow pane, such as half of a split view, every field has its name above it. The **Easy** tab's operators do the same.
- A row still moves as one, by its handle.

**The Easy tab of an FM Rack shows all of an operator's envelopes**, on small tabs below the table: volume, pitch and filter, where there was the volume alone.

- **Pan env** is there too. Operators are mixed into one sound before it is panned, so that one is the whole instrument's, whichever operator is open.

**The Project tab uses the whole width of its pane**, where it kept to a strip at the left.

- What belongs to the project stands beside what belongs to the song you are on, and the songs are listed across the foot. The song's side says which song it is.
- In a narrow pane everything is in one column.
- Fixed: the **Notation Maker…** button and the longer settings were cut off.

**On the website, a right click no longer opens the browser's menu** where Microtone has none of its own, a little beside a lane or a button for instance. Text boxes and selected text keep it, for Copy and Paste.

## Version 6.0.4 (2027-01-02)

**The calculator's Chain tool stacks downwards too, and two intervals by turns**, one up and one down, the way the twelve lü are made.

- Every interval has **Up** and **Down**. The answer names the single interval that makes the same notes when it is stacked upwards: 4/3 for fifths of 3/2 down.
- **Two by turns**, at **Stack**, takes a second interval: `3/2` up then `4/3` down is up a fifth, down a fourth, and so on. That comes to 3/2 stacked upwards, and the answer says so.
- **The twelve lü** are at **Start from**, by the old method of taking a third of a string away and adding a third. They are listed in the order they are made in, each under its own name.
- The list shows the step that led to each note, and how long a string sounds it. Give the first string any length: 81 is the usual one, and `3^11` makes all twelve whole numbers.
- **Thirds by turns**, 5/4 and 6/5, is there too: seven notes of it are a just major scale.
- **Listen** always plays the notes as a scale from 1/1 up, even while the list is in the chain's order.
- **Below 1/1** is now called **Before 1/1**, because in a chain that goes down those notes are above it.

## Version 6.0.3 (2027-01-01)

**Notes end when they should in exported Impulse Tracker modules**: in an `.it` made from a song that came from a MIDI file, a soundfont or game music, many notes rang on for far too long.

- Fixed: a note let go while its volume envelope was still falling played the whole fall in the module, for seconds where Microtone is silent at once. Its instrument's New Note Action is **Release**, which Impulse Tracker does not have. Such a note now fades out there, over about the time its release takes here.
- Fixed: notes that should die away while they are held rang on at full volume, in instruments whose key ranges have volume envelopes of their own. Impulse Tracker keeps one envelope per instrument, and the export often picked one from a range the song hardly plays.
- An instrument may become several in the module, where its notes need different envelopes or fadeouts. They share their samples, and the added ones have *short*, *long* or *e2* after the name.
- Fixed: a key-off in the middle of a row (`S $D00y`) waited for the next row. Where the note has no release to hear, it is now cut on the very tick (`SCy`).
- Fixed: a delayed key-off (`^ $dd00`) came at the start of its row. It is now a note-off with `SDd`.
- Fixed: a single delayed key-off stopped **Export .MOD…** altogether. It is now a cut on its tick (`ECx`), as ProTracker has no key-off.
- Fixed: a key-off, cut or fade beside another effect, such as a volume slide or a vibrato, was left out of a `.mod`, and the note rang on. ProTracker ends a note with an effect of its own, and has room for one a row, so the note's end now takes it. A speed, tempo or jump beside it goes to another channel.
- Fixed: **Export .MOD…** missed a speed change (`A`) in the second effect column when it worked out the slides after it.
- Fixed: **Shorten song…** with **Speed, then BPM** left delayed key-offs at their old tick, so a note could end late, or ring on. They now move with the other delays, and go along when their row is folded into another.
- Modules you exported before stay as they are: export the song again.

**Scream Tracker 3's AdLib drums play**, and its global volume and vibratos do what they do there: imported `.s3m` songs are closer to the tracker, checked against Scream Tracker 3.21 itself.

- The snare, tom, cymbal and hi-hat used to be silent. They sound as Scream Tracker plays them, struck for a single tick; a snare and a cymbal then ring on as a plain tone. A melody instrument on the first drum channel is the bass drum.
- Drums that share a channel of the AdLib chip work on each other as they do there: a hi-hat retunes a ringing snare and brightens it, a ringing cymbal ticks along with every other drum, and a snare cuts the melody on its channel.
- Fixed: `V` faded AdLib lanes and held notes. In Scream Tracker it never reaches AdLib, and a held note only when its own volume is next set or slid. The song now has an `M` on each sample lane where it had the `V`.
- Fixed: a pitch slide after a vibrato started from the note, and an `S $2x` put the note back. Scream Tracker goes on from where the vibrato had bent it.
- Fixed: the volume came back after a tremolo (`R`) or a tremor (`I`). Scream Tracker leaves it where the effect ended, and a tremor starts with its silent ticks.
- Fixed: a note beside an `L $2F` or the like was struck. In Scream Tracker it is only where the next glide goes.
- Fixed: `SCx` cut AdLib notes, which Scream Tracker lets ring, and an `S $2x` on an AdLib lane did nothing to the notes after it.
- An instrument on a channel of the other kind, a sample on an AdLib channel or an AdLib instrument on a sample channel, is now silent, as it is in Scream Tracker.
- Songs you imported before stay as they are: import the `.s3m` again.

**FastTracker 2's tremolo and tremor leave the volume where they end**, in imported `.xm` songs as in FastTracker 2 itself.

- Fixed: the volume came back after a `7xy` or a `Txy`. In FastTracker 2 it hangs where the effect left it, until something sets the volume, and a tremor that ends shut is silence.
- Fixed: a tremor drifted off FastTracker 2's ticks, which pauses it on the first tick of every row.
- Fixed: a retrigger (`Rxy`) beside a slide in the volume column could leave the note at a slightly wrong volume.

**Velocity zones are as fine as a note's volume**: each of the 255 volumes, where a zone could only begin and end at every fourth.

- A zone in **Advanced Edit**, a layer on the **Layers** tab and an operator on the **FM** tab keep the very velocity you type: 130 stays 130, where it became 128.
- **SoundFont, SFZ and EXS24 instruments are cut where their makers cut them.** In the bundled GeneralUser GS, about one key and velocity in two hundred took a neighbouring velocity's sample, in its pianos most often; now none does.
- **Soft notes of a soundfont are as soft as it plays them.** The softest velocities, 1 to 19 on the standard curve, all played at one level (−36 dB). They go down to −48 dB now, and brightness and level follow the velocity in even steps.
- An instrument you imported before stays as it is, and so does a converted MIDI: import it again for the finer zones. A soundfont in your library keeps its own until you add it again.
- A project plays as it did, and is saved as it was unless one of its zones needs the finer volumes. Such a zone is read wrongly by an older Microtone.
- Fixed: an instrument with a default volume and velocity zones could play the zone below the one that volume belongs to.

**Advanced Edit is easier to read with many zones**: the patch list sorts, and the zone map zooms and grows.

- **Sort by** above the patch list shows the patches by number, pitch, velocity or sample name. Only the list changes: every patch keeps its number, and the instrument plays as before.
- The zone map **zooms in pitch**, as the envelope graphs do in time: the wheel or a two-finger pinch zooms, Shift+wheel or a drag scrolls, and a double-click shows every zone again. Picking a patch in the list scrolls a zoomed map to it.
- **Drag the grip under the zone map** to make it taller. The height is remembered, and a double-click on the grip puts the usual one back.
- The map marks the notes along its lower edge, where it used to name only the two ends.
- A zone is now selected as the mouse button comes up, since a drag scrolls the map.

**The Zones tab shows what plays**, on the layers of a layered instrument too, and its map can be made taller.

- A dot stands at the pitch and velocity every sounding note was struck at, as in Advanced Edit.
- **Drag the grip under the map** to make it taller. With **Lay layered instruments open** on, every layer's map follows.
- Fixed: a layer's Zones tab never lit the zones that played. It looked for notes of the layer, and the song's notes name the layered instrument.
- Fixed: with **Lay layered instruments open** on, nothing in the laid-open layers followed the sound: not the zones, nor the envelopes' playheads, nor what an effect gives a sounding note. Only the instrument's own tabs were kept up to date.
- Fixed: both zone maps drew a gap between zones that follow each other in velocity, such as 176–183 and 184–255. Each zone stopped short of its loudest four volumes, and a note's dot could stand below the zone it played.
- Fixed: in Advanced Edit, a note's dot sank while the note decayed and moved with its slides, as it followed what sounded. It now marks where the note was struck, and moves only when the note is struck again.

## Version 6.0.2 (2026-12-31)

**The desktop app runs on ARM64 Linux**: Macs with Apple silicon and Asahi Linux, and other 64-bit ARM computers.

- It comes as an AppImage, a `.deb` and an `.rpm`, as the app for x86-64 does, and updates itself the same way.
- It needs a recent system: Ubuntu 24.04, Debian 13, Fedora 39, or anything newer.
- Your songs play exactly as they do on any other computer.

**The calculator's clear key works as a real calculator's does**: it says **C** or **AC**, whichever it would do now.

- **C** clears the line. Once the line is empty the key turns to **AC**, which clears the last answer (**Ans**) too.
- **Esc** does the same as the key. Held down, it only clears the line.
- The tape stays through both: **Clear the tape** under it is still the way to empty it.

**The calculator works out temperaments, and compares intervals**: two new tools stand beside Vals.

- **Temper** takes several commas and shows the temperament they make: its generator at the best size, how each prime is made of it, and the equal tunings that share it. `81/80, 126/125` gives a fifth of 696.656 ¢, and 12, 19, 31, 43 and 50 among its tunings.
- It works the other way too. Type equal tunings, `12 & 19`, and it finds the commas they all temper out, the simplest first.
- Type any interval to see what becomes of it there. If it is tempered out, you see which commas make it.
- A **picture** shows the ratios on a plane, fifths across and thirds up, with the commas as arrows. You see which ratios have become one note, and how `81/80` and `128/125` leave just twelve. Press a cell to hear it.
- **Chain it** takes the generator to the Chain tool, for its scales and from there a tuning system to write songs in.
- **Compare** holds a list of intervals against each other, in pitch and as ratios: 5/4 and 81/64 are 21.506 ¢ apart, but far from each other as ratios. It also lists simple ratios close by.
- Compare finds the equal tunings that suit all your intervals at once, each better than any with fewer steps.
- **Temper it out** in Vals takes its interval to Temper.

**The calculator can play a sine or a triangle**: they stand under **Listen with**, beside the tone it had, which is now called **Rich tone**.

- **Sine** has no harmonics, so you hear an interval's size and next to none of its beating.
- **Triangle** has only the odd harmonics: soft, and good for tunings built on odd ratios such as 5/3 and 9/7.
- **Rich tone** is still the one to hear beats with. Your choice is kept for the next visit.

**Swung songs can have their off-beats marked in the grids**: a third row highlight, fainter than the beat's and the bar's, bands the rows inside a beat.

- Set **Rows per sub-beat** in **Row highlights** (right-click the row numbers) or on the Project tab. It is counted from the start of each beat: with 12 rows to a beat, 8 marks a swung off-beat, 4 the triplets and 6 the straight half.
- A cue can have a sub-beat of its own, in **Cue highlights**.
- It starts at 0, none, so your songs look as they did until you set it.

**Every effect works in the second effect column**: three that did not, or not wholly, now do.

- Fixed: `7 $llrr` (pattern ditto) did nothing in the second effect column. The first column of its row is then free for another effect.
- Fixed: a note beside a `G $xxxx` or an `L $xx00` in the second effect column was struck again. It glides, as it does from the first.
- Fixed: a ditto left out what a repeated row had in its second effect column, unless the first held an effect too. Each column now repeats by itself, and the grids show both in grey.
- Fixed: `0 $xxxx` on a row a ditto covers did not keep the repeated effect out, though the grids showed it so. That effect column now does nothing on the row, and the rest of the row is repeated as before.

**Korean messages use the right particle**: a name, a number or a file now gets 을 or 를 by how it is read, instead of `을(를)`.

- `Kick을 삭제할까요?`, `Snare를 삭제할까요?`, `81/80은`, `속도 2로`: Hangul, numbers, fractions, units, abbreviations and loanwords are each read their own way. Only what has no reading, such as a name in Chinese characters, still shows both.
- Fixed: some Korean messages had one particle whatever came before it, as in "속도 2으로".
- In Find and change, "이(가)" and "이(가) 아님" are now **같음** and **다름**.
- **For translators**: write the forms in braces, `{name}{을/를}`, in any order, and the app shows the one that fits. The [translation workbench](https://microtone.cc/translation/) has buttons for them, shows how the string reads with different words, and points at forms written out by hand. Finnish has a rule too (`{ssa/ssä}`), ready for a translation.

## Version 6.0.1 (2026-12-30)

**Scream Tracker 3 modules sound closer to the original**: the import of `.s3m` files was checked again against Scream Tracker 3.21 itself, and six differences are gone.

- Fixed: `S $2x` (finetune) in files from before Scream Tracker 3.20 changed the pitch of the note it stands beside. It counts from the next note without an instrument number, as in the original.
- Fixed: after a `^^^` and an instrument number alone, a `G $xx` did nothing. It slides down, as Scream Tracker 3 has it.
- Fixed: AdLib instruments with a C2SPD between 1 and 999 played three octaves too low.
- AdLib instruments play 12 cents lower than the samples, as Scream Tracker 3 tunes the chip, and their volumes are its own to the step.
- Fixed: a `G $xx` beside a new note on an AdLib channel glided in files from before 3.03. The new note comes in with the next row that has no command.

## Version 6.0.0 (2026-12-29)

**A sampled piano can now be played with its pedal**: six new effect commands set a lane's modulation wheel, breath, aftertouch, foot pedal and sustain pedal, and soundfont instruments answer them.

- The commands are `! $mmaa` (modulation, aftertouch), `@ $mmbb` (modulation, breath), `# $mmss` (modulation, sustain pedal), `$ $aapp` (aftertouch, foot pedal) and `% $bbpp` (breath, foot pedal). Values run from `00` to `7F`, and `FF` leaves that one as it is. A `:` beside `!` or `@` sets the foot and the sustain pedal too.
- While the sustain pedal is down, key-offs wait until it comes up. This works with every sampled instrument.
- `^ $ddrr` on a key-off delays it by `dd` ticks and says how fast the key comes up, which sets how loud the release sound is.
- Instruments → **New…** from an SFZ or EXS24 library in your soundfont library brings in the sounds it plays only under a controller: pedal-down piano samples, pedal noises, layers the wheel brings in. Archives made since version 5.4.0 hold them already; add the folder again for an older one.
- The wheel, aftertouch and the rest also move an instrument's vibrato, pitch, volume, pan and filter as its soundfont asks. For most soundfonts the wheel and aftertouch bring in vibrato.
- The new option **Bring in what pedals, wheel, breath and aftertouch do** is on to begin with; untick it to save room in the sample pool.
- A MIDI keyboard's sustain pedal now records `# $FF7F` and `# $FF00` instead of `S $7200` and `S $7100`. It joins a command the cell already has where it can: `! $30FF` becomes `# $307F`.
- **Interpolate** ramps each controller on its own, and leaves every `FF` an `FF`.
- Fixed: a new project made from an instrument bank lost the bank's release sounds, fine tunings, loop lists and lyrics.

**Make effect commands of your own**: an effector, on the new Effectors tab (**Shift+F5**), plays its note as a chord, an arpeggio, a rhythm or a run of echoes, and answers to a letter, `a` to `z`.

- Type **Shift** and the letter in a note's effect column, and the note is played through it. Slides, vibrato, volume and key-offs on the lane work on everything it plays.
- **One table of steps, and no choosing between knobs and typing**: the knobs write the table, and any cell you type stays as you typed it. Leave it all to the knobs for an arpeggiator, or type every step.
- Chords come from the chord library, or are typed as ratios, cents or degrees, in any tuning. A degree or a single key can have a chord of its own.
- **Polyrhythms**: type `3:2`, `5:4:3` or `3/8:4`. Each layer has its own notes, swing, lateness, volume and pan, and can drift against the others.
- Steps can write volume and pan without striking a note, for gated and auto-panned chords.
- **Dice** move pitch, timing, volume, pan and more by chance, and decide whether a step sounds at all. **Type it all in** keeps a throw you like. A song still plays the same every time.
- **Echo** repeats every note, or only the steps you choose, as a delay throw.
- The command's four digits can move up to four things at once, such as pitch, filter, speed or gate, along a curve and fading back.
- Nine starting points, a library for your own, and import and export as `.taudfx` files.
- **Motif programs can write them**: `effector ARP { chord: "min7", steps: { octaves: 2 } }` declares one with every setting the tab has, a note takes it as `fx: ARP`, and `through(ARP, melody(…))` plays a whole line through it. **Preview** plays them as they are written, before any build.

**A calculator for tuning systems**, on the new Calculator tab (**Shift+F6**), with as many panels side by side as your window has room for.

- **Calculate** is a scientific calculator with keys large enough for a finger. Fractions stay fractions and decimals stay decimals, and every answer is also shown in hexadecimal, in cents, as a ratio, as a monzo and as the nearest note of your song. It takes `702¢`, `7\12` and `[-1 1>` as readily as `3/2`.
- **Chain** stacks an interval of your choice: how nearly its circle closes and by which comma, the equal tuning that closes it, the exact one that is no whole number, and the scales on the way. Compare it with any tuning system, or turn it into a notation of your own.
- **Chords** names the chord you type, press, hold on a keyboard or have under the cursor in the song, and plays any chord of the library, just or in your song's tuning system.
- **Vals** multiplies a val with a monzo, and lists the commas an equal tuning tempers out and the other tunings that temper out the same one. The patent val and every other val of a number of steps are worked out for the primes you choose.
- It works with no project open, and keeps what you typed for your next visit.

**The top bar is laid out like a music workstation's**: the transport in one row of buttons, and beside it a lit display with the position, the tempo and the speed.

- The transport is |◀, ■, ▼, ▶ and ●. **▶** plays from the cursor, as **Enter** does, and is green while the song plays; **|◀** takes the cursor to the start of the song, and a playing song plays on from there; **▼** plays from the start of the cue; **●** is record mode, red while it is on.
- The display shows the position as `$001A:3F` (cue and row) or, after a click on it, `012.03.02` (bar, beat and row). It has a lamp each for selection mode and scrub mode, and a click on a lamp switches the mode.
- The mouse wheel over **BPM** changes the tempo while you listen, as it does the speed over **Spd**. The song itself keeps its own, and the next Play starts from that.
- The name of the current instrument is shown with its number.
- In a narrow window the bar becomes two lines instead of wrapping wherever it runs out of room.
- The audio badge shows the sample rate and, in the desktop app, the buffer size. The MIDI badge shows whether a keyboard (**Kbd**), a control surface (**Ctr**) or both are connected.
- **Language** and **UI scale** have moved from the top bar to Settings → User interface, where the theme already was, and the theme button is gone. The desktop app now keeps both in `config.toml` with your other settings.
- A project with several songs is switched between them on the Project tab: press **Open** on a song, or click its row. The status bar says which one is open.

**A note can jump to any point of its envelopes**: the new effect `/ $vvpp` moves the sounding note to node `vv` of its volume envelope and node `pp` of its panning envelope.

- A `: $ccff` in the other effect column does the same for the pitch and the filter envelope. An instrument with only one of the two uses `cc`, or `ff` when `cc` is `FF`.
- Nodes are counted from `00`, in hexadecimal. `FF` leaves an envelope where it is and is drawn dim; a number past the last node means the last one.
- Beside a new note it chooses where the note begins: `/ $02FF` skips the attack of an envelope whose attack ends at node 2. Under a held note the volume glides to its new place within a tick, so it does not click.

**A keyboard made as a piano now looks like one**: white and black keys instead of hexagons, on the Keymap tab, in the Keymap Maker and on the strip under a grid.

- Two rows of keys are drawn as one piano and four rows as two, one above the other. The key to press is written larger than the note it plays, and a bar marks where the scale begins.
- **Double-Deck Piano 12**, the layout Microtone starts on, and **Double-Deck Piano 24** are drawn this way too. Every key plays the note it always did; the ones that play nothing, such as `A` and `F`, are no longer drawn. A copy of either that you made earlier keeps its hexagons; duplicate the built-in again for the new look.
- New layout **Moment of Symmetry**: a piano of the song's own natural notes, whatever its notation. It is the ordinary piano in 12-TET, nine white keys to the tritave in Bohlen–Pierce, and the scale itself in a notation made from a MOS scale; it follows the song when the notation changes.
- A scale of more than ten notes starts at the bottom left and carries on along the upper keyboard, with an arrow at each end of the turn.
- The MOS patterns gain **12L 7s**, nineteen notes to the octave. It keeps standard note names, and at 2:1 its notation is 31-TET's, with the scale's nineteen notes on the white keys. The dialog starts it on mode 2, the one that has every natural note, as Ionian does.
- 5L 2s at 5:3, the other scale that makes 31 equal steps, is now named as 31-TET is too: C demisharp and D demiflat instead of double flats and double sharps. A notation already in a project keeps its names.
- **MOS…** in the Notation Maker no longer shows **Made for** and **Scale**, which had only one choice each and could not be changed.
- Fixed: **Start from** a Double-Deck Piano or Shi'er lü on the Keymap tab gave every key the same note.

**Microtone Touch gains a piano, and any moment-of-symmetry scale to play on it.**

- **Piano** in the layout picker stacks keyboards one above another, each an octave above the last. In a finer tuning such as 31-TET the black keys are split across, so every note still has a key.
- **Temperament… → Moment of symmetry…** builds a scale from its large and small steps, their sizes, the mode and the interval it repeats at: the octave, the tritave or the fifth. Notes already written move to the nearest step.
- A sketch in such a scale keeps its notation when you save it, and opens with it in the tracker.
- Fixed: on a phone in Spanish, the start screen said **Loading…** in English.

**The desktop app converts soundfonts, instrument libraries and imported songs many times faster**: it now does this work with native code of its own instead of the web page's.

- A soundfont of 150 MB is in your library about two seconds after you pick it, instead of half a minute. One of 1.8 GB, which used to be too much for many computers, takes about 15 seconds.
- A folder of SFZ or EXS24 instruments takes about as long as your disk needs to read it. A piano of 3520 FLAC recordings, half an hour before, took under two and a half minutes from a hard disk.
- Big `.it` and `.xm` files open in a second or two, instead of up to half a minute.
- A conversion runs at a low priority, to keep out of the way of a playing song, and **✕** stops it at once.
- Fixed: with Settings → Soundfonts → **Minify every soundfont added** switched on, the desktop app left the archives of SFZ and EXS folders as they were.
- The app is some 25 MB more to download.

**Imports and soundfonts convert about twice as fast in a browser too**, with the same result.

- The gain is in the slow ones: modules with many long samples, and large soundfonts. Small files were quick already.
- Fixed: some `.sop` songs never finished importing. The converter went on for ever trying to bend a note by less than the smallest step there is.

**The desktop app saves and opens big projects several times faster**: it now compresses with native code instead of the web page's.

- Saving a project with 256 MiB of samples takes about a second instead of three and a half, exports and autosaves included.
- A project saved by this version of the desktop app opens in about half the time, and the window no longer freezes while its samples unpack. Older projects, and ones saved in a browser, open as before until you save them again.
- Importing MIDI files and soundfonts finishes sooner when they bring many samples.

**Free downloads of the desktop app end on 1 February 2027**; the website stays free, with every feature.

- From that day the desktop app is for sale only. Until then it is US$9.90 on [itch.io](https://curioustorvald.itch.io/microtone), before the price goes up, or free from GitHub.
- A copy you already have keeps working. It also goes on getting updates if it is version 5.4.1 or later by that day, so start an older one before then and let it update.
- The welcome screen says what the desktop app adds and where to buy it, right under your recent projects, and its **Get the desktop app** link now opens the About page.
- The [About page](https://microtone.cc/about/#desktop) has the details.

**Microtone now has a licence agreement and a privacy policy**; the browser edition, the desktop app and Microtone Touch each ask you to accept an agreement of their own when they start.

- It puts in writing what we have been saying: the browser edition is free for as long as the site runs, the desktop app is paid for once and is never locked from a distance, updates come with it for as long as they are technically feasible, and what you make is yours.
- It takes away nothing the GNU GPL gives you.
- You are asked once, and again only when the text changes. The desktop app notes your answer in `config.toml`, the website in a cookie, so clearing the site's data brings the question back.
- It is in English and Korean, with a summary in plain words at the top. Read it at any time from **About**, or here: [Desktop](docs.html#eula-desktop), [Web](docs.html#eula-web), [Touch](docs.html#eula-touch).
- The [privacy policy](docs.html#privacy), at microtone.cc/privacy, says what stays on your device, what our servers and those of others see, which cookies there are, and how to delete your account.

**You can delete your online account yourself**: **Delete account…**, at the end of the File tab's **Online projects** and of Touch's online files, removes it with every project and sketch in it, and signs you out on every device.

- It happens at once and cannot be undone. The question before it names what goes. Files on your device stay, and so does your SceneID, which belongs to scene.org.

**Bounce… and Export stems… know how long your song is**: a song that ends by itself is rendered to its end, and you are no longer asked for a maximum length.

- For a song that loops, or has no HALT, the dialog offers the time in which everything has played once: the intro and one time round the loop. Type another **Length** if you want more of it, as `3:07`, `1:02:03` or plain seconds.
- A file can now be as long as a WAV can hold, 4 GB: over six hours of 16-bit stereo at 48000 Hz. The limit used to be one hour. The dialog says when a target cannot hold the whole song.
- A song that neither loops nor has a HALT plays on in silence once it is over. **Bounce…**, **Export stems…** and **Send to Music Hub…** now warn you of that, and name the cue to add a HALT to on the Cues tab.
- **Export stems…** no longer keeps every track in memory until it is done, so long songs with many tracks come out where they could run out of it.
- Fixed: a song longer than five minutes was cut off there, in a bounce as in its stems, unless you raised **Max seconds**.
- Fixed: stems of more than 4 GB together came out as a ZIP that could not be opened.
- Fixed: a file could run up to a hundredth of a second past the length you asked for, into the first note of the next time round.
- Fixed: playing from the cursor could start with the wrong volumes, panning and speed, in a song that comes back to the same cue at another speed and goes on somewhere else from there.

**Advanced Edit… works on layers laid open**: with Settings → **Lay layered instruments open** on, a layer's zones open in the patch editor, as they should.

- Fixed: with that setting on, **Advanced Edit…** on a layer's Zones tab opened the layer's ordinary editor instead of the patch editor. A release instrument laid open below its Release group had the same fault.
- **Back** in the patch editor returns to the laid-open list, scrolled to the layer you came from.
- Fixed: with that setting on, editing a layer could scroll the panel back to the top, away from what you were editing, and so could undoing the edit. Changing a layer's tab no longer moves the panel either.
- Fixed: in the Notation Maker every edit moved the table of degrees on by about a row, and an edit near the end of the patch editor moved that up a little. Both now stay where they were.

**A bent note keeps its sample.** Guitars and basses from a soundfont no longer change their tone in the middle of a bend.

- Fixed: when a note had slid into the keys of the instrument's next sample, writing its instrument number again, alone or beside `G`, switched it to that sample while it sounded. It now stays on the sample it was struck with. Songs with such bends sound different from before, projects you already have included.
- An instrument number on a sounding note also puts back the volume of that same sample.

**Songs in the Amiga periods notation no longer look out of tune while they play.**

- Fixed: the note above each Timeline lane turned yellow for many notes that were exactly on their period, because the display dropped the finest part of the pitch. Yellow now means what it says: a vibrato, an arpeggio or a tone portamento has taken the pitch between two periods.
- Fixed: with **Raw** on, the note above each Timeline lane showed four digits where the grid shows five, for the same reason.
- Fixed: long `E` and `F` slides went slightly out of tune in songs whose tone mode is **Amiga period** or linear frequency, by up to about a cent, because every row rounded the pitch. They now go from period to period exactly, as on an Amiga, so songs that use them sound very slightly different.

**Slides, arpeggios and retriggers now land exactly on the beat**: they used to be heard one tick, 20 ms at the usual tempo, after every tracker they come from.

- Volume, pitch and panning slides, tone portamento, arpeggio and the tempo slide take their first step on a row's second tick, as in ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker. All songs sound slightly tighter for it.
- Where those four disagree about a row's first tick, Taud keeps **Impulse Tracker's** rule: vibrato, tremolo, panbrello, tremor and `Q` run on it too, and so does a volume slide by 15 (`D $F000`, `D $0F00`). The [Note Effects](docs.html#effects) reference has the whole table.
- `Q` counts as Impulse Tracker's does, starting from the note beside it, and no longer adds a strike at the end of a row. It also starts a sample again that has already run out, the one place where it departs from Impulse Tracker on purpose; an imported `.it` file leaves such a `Q` out.
- Fixed: `Q` started the note's envelopes over at every strike and undid a key-off, so a note let go under a roll never ended. It now starts the sample alone again and the envelopes go on, as in Impulse Tracker. For the old sound, set the instrument's **On Retrigger** to **Follow NNA**.
- A note delay, `S $Dx00`, now delays everything its lane does on that row: the volume and panning columns and the effect in the other slot wait for the tick too, as in Impulse Tracker. Before, they acted at once on the note still sounding, so songs from MIDI files with notes between the rows dipped just before them. A speed or a tempo beside a note delay waits as well; put it on another lane if it must act at once.
- **Shorten song…** follows this: a speed or tempo that would have to wait for a late note moves to a lane with room, and a late note no longer takes on the slide or the arpeggio of the note before it.
- Fixed: a note let go past its envelope's loop ran on to the envelope's end instead of going back into the loop.
- Fixed: two lanes playing the same sample together could start a hair apart, which thinned the sound.
- New: `S $3x40` makes a lane's vibrato **four times as wide**, up to 6 semitones each way, until the next `S $3x00`. MOD and XM imports use it for vibratos too deep for `H`, which used to be cut short.
- Fixed: samples with a short ping-pong loop played flat, by up to 20 cents for the shortest. Projects that use them sound in tune now.
- New: `Z $D000` pauses a tone portamento where it stands, and the next `G $0000` goes on with it. Taud's glides run on by themselves, where other trackers' stop with their command, so imported songs hold one wherever the original's stops.
- New, for imported songs only: `Z $D100` changes to the row's instrument without striking the note, for `.it` files, and `Z $DFxx` places a note's envelopes the way FastTracker 2 does. Do not use `Z $DFxx` in new songs.
- New: `Z $D111` makes a lane's instrument numbers without a note wait until the sample has finished its loop, and then change over without a gap, as on an Amiga. `Z $D110` switches back. It suits chiptunes that step through short waves.
- MOD: songs that change samples under a held note now do it at the very moment ProTracker does, where the note used to be struck again, and the pattern shows the sample numbers as they were written. **Export .MOD…** writes them back the same; such songs used to come back with many cells changed.
- `S $7700`, `S $7900` and `S $7B00` stop an envelope where it stands, as in Impulse Tracker, and `S $7800`, `S $7A00` and `S $7C00` let it go on from there. They used to switch it off, which could make the note jump to full volume.
- Panbrello `Y` leaves the sound where it last swung it until the next note or panning command, as in Impulse Tracker. It used to jump back at the end of the row.
- `S $5x00` also starts the panbrello over from the middle, as Impulse Tracker's `S5x` does; with 4 added to `x` it keeps its place. An imported `.it` that uses `S5x` now swings as it should.
- With the random shape, `S $5300`, the speed of `Y` now says for how many ticks each value is held, as in Impulse Tracker: `Y $0F80` jumps every 15 ticks. It used to jump on every tick, whatever the speed.
- An instrument's **Swing** no longer makes a note louder than the instrument at full volume, as in Impulse Tracker; it used to reach double. Lower the instrument's volume to give the swing room above. SFZ files with `amp_random` keep their level and range when you add their folder again; archives made before play them a little quieter.
- Fixed: `X $00` in an imported `.it`, hard left, was taken for a repeat of the last `X`.
- Fixed: in an imported `.it`, a note without an instrument number after an `X`, `S $8x` or `P` stayed at that pan. Impulse Tracker takes it back to the default pan of its sample or instrument.
- Fixed: where an `.it` gives both a sample and its instrument a default pan, the instrument's was used. Impulse Tracker uses the sample's.
- Fixed: an instrument number beside a note-off, a cut or a fade in an `.it` set the wrong volume where instruments and samples are numbered differently.
- Fixed: notes without an instrument number could land at another pan in Impulse Tracker after **Export .IT…**, because it moves them to the instrument's default.
- Fixed: in an imported `.it`, notes after an instrument number that does not exist, or that has no sample for that key, played with the instrument before. Impulse Tracker plays nothing there.
- Fixed: a note on an instrument with a filter played its first tick unfiltered, which was heard as a click or a flash of brightness.
- Fixed: with a pattern delay, `S $Ex00`, a volume in the volume column was set again on every repeat, so a slide beside it started over each time.
- Fixed: a pattern loop, `S $Bx00`, never ended if any lane had a pattern delay, `S $Ex00`, on the same row, because the repeats of that row started it over. The row and its repeats now count as one, and the loop goes round as often as it says.
- Fixed: a note without an instrument number, after a note of a Layered metainstrument or an FM Rack, played its first layer or operator alone and at the wrong pitch. It now plays the whole instrument, at the volume and pan the lane has come to.
- Fixed: after an instrument number without a note, the next note without a number went through the mixing chain of the instrument before, and was let go with that one's release sound.
- An instrument number beside a key-off, a cut or a fade now counts: the next note without a number plays that instrument, and the note volume goes back to its default. It used to be ignored.
- The manual has a new section on [notes with and without an instrument number](docs.html#manual/notes-with-and-without-an-instrument-number), and [Tracker Quirks](docs.html#quirks/7-3-a-note-without-an-instrument-number) compares what ProTracker, Scream Tracker 3, FastTracker 2, Impulse Tracker and Taud make of them.
- A project imported from a MOD or XM file by an earlier version may play its slides by 15 a little lower than before. Import the file again to put it right.

**Quick glides sound like new notes again, not like swoops**: a tone portamento that gets most of the way in one tick is now there at once.

- Old modules use `G` at a high speed (`3xx` in a MOD or XM) to change a note without striking it. Microtone drew each of those out into a bend of two ticks or more, which stood out in songs such as Purple Motion's *2nd PM*.
- An imported S3M, MOD, IT or XM with Amiga slides now glides in the steps its own tracker takes: a leap, then the little that is left. Import a module again to hear it; projects you already have keep the speeds they were given.
- In your own songs, a `G` whose speed covers two thirds of the way or more in its first tick is a new note, and anything slower is still one smooth bend. Bends from MIDI files stay as smooth as they were.
- Each step of an arpeggio (`J`) or a glissando (`S $1100`) settles in about a thousandth of a second, up to four times sooner than before, and still does not click.

**XM and IT imports are closer to FastTracker 2 and Impulse Tracker**, and MODs play at the pitch of a PAL Amiga.

- Fixed: samples recorded above 65535 Hz, which many `.it` files and some SFZ libraries have, played flat when imported: by one or two octaves for the highest.
- Fixed: every imported module played 1.87 cents flat of the tracker it was made in. It is now tuned exactly as that tracker plays it.
- Project tab: **Tuning** names each tracker instead of one "Tracker default": FastTracker 2 and Impulse Tracker, ScreamTracker 3, and ProTracker on a PAL or an NTSC Amiga. Projects you already have keep the tuning they were saved with (C9 @ 8363 Hz, last in the list); pick a tracker there to correct one.
- MOD: imported songs are 16 cents lower, the pitch most players and most Amigas give them. **Export .MOD…** takes either.
- Fixed: XM arpeggios played their two notes in the wrong order, and both formats' were up to a quarter of a semitone out of tune. One that falls below its note, as FastTracker 2's does after a slide or at the top of its range, now does so.
- Fixed: vibrato in an imported `.it` was one and a half times too deep, tremolo twice, and panbrello twice as deep and four times too fast. In an `.xm` vibrato was too shallow and a little too fast.
- Fixed: in an imported `.it`, every new note started a tremolo over. It now runs on across notes, as in Impulse Tracker: the `S $4400` beside each `R` says so.
- Fixed: a note whose filter envelope starts at the top, on an instrument without resonance, was dulled above 5 kHz. It now plays with the filter open, as in Impulse Tracker, and keeps its last filter if the envelope comes back up. Songs already imported sound right too, some of them much brighter.
- Fixed: in an imported `.it`, random panning moved notes on a surround channel.
- Fixed: the pan slide `Pxy` in an imported `.it` moved at a quarter of its speed, and in an `.xm` the pan stuck at the edge after sliding there.
- Fixed: songs that fade out with a global volume slide faded at half the speed in an imported `.it` and at a quarter in an `.xm`, so many ended abruptly and far too loud. **Export .IT…** writes them at the right speed too.
- Fixed: in an imported `.it`, notes let go by the next note on their channel lost most of their release: a tail of two seconds lasted a fifth of one. Other notes, whose volume envelope ends above silence, rang on for ever where they should have faded out. Import the file again to hear both put right.
- New: **Fadeout at the end**, a switch on an instrument's volume envelope. With it on, the fadeout waits until the envelope has been played to its end, as in Impulse Tracker. Instruments from an `.it` file come with it on, and **Export .IT…** writes either kind so that Impulse Tracker plays it as you hear it.
- **Carry** on an envelope now works after a key-off too, as in Impulse Tracker, while the last note can still be heard.
- IT: `Lxx` on a channel that has had no pitch slide yet does what it does in Impulse Tracker: it jumps up to a higher note, and never reaches a lower one.
- Fixed: in an imported `.it`, vibrato in the volume column and in the effect column together was half as fast and half as deep as it should be, and `K` after `U` four times too deep.
- Fixed: in an imported `.it` or `.xm`, a pattern break inside the first 64 rows of a longer pattern jumped to that pattern's second half instead of the next pattern. Pattern loops across row 64, loops and breaks tangled together and, in an `.it`, jumps to a `+++` marker now lead where the original tracker's do too.
- XM: the pattern after an `E6x` loop starts at the row the loop began at, as FastTracker 2 plays it. This is its well-known `E60` bug, and a `D00` on the last row undoes it, as it does there.
- The manual and the specifications now call what opens modules, MIDI files and AdLib songs a **compiler**, which is what it has become: it follows a song's jumps, breaks and loops as its tracker does, and writes a loop out in full where Microtone would go round it differently.
- Fixed: a module could be split into two songs at a pattern that is left by a break but has a jump on its last row.
- Fixed: in an imported `.mod`, `.s3m`, `.xm` or `.it` whose jumps, breaks, pattern loops and pattern delays run into each other, patterns could play in another order than in the original. The order is now exactly the tracker's, checked against ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker themselves; a loop that never ends there never ends here either.
- MOD and XM: `F00` ends the song on its row, as in ProTracker and FastTracker 2. A `.mod` with more than four channels now follows FastTracker 2's rules for jumps and loops, its restart position too.
- S3M: a break to a row past 63 is ignored and `BFF` ends the song, as in Scream Tracker 3.
- Fixed: in an imported `.it`, the speed, tempo, global volume and jumps written on a muted channel were lost with its notes. Impulse Tracker mutes the notes alone.
- Fixed: an order that names a pattern the `.s3m`, `.xm` or `.it` file does not contain was left out. It now plays 64 empty rows, as in the original, so a last note can ring out.
- XM: a note without an instrument number no longer starts the volume and panning envelopes over, and one after a key-off goes on fading, as in FastTracker 2. An instrument number alone starts them over, and `Lxx` (set envelope position) works.
- Fixed: looping envelopes in an imported `.xm` ran slow, by a tick each time round: an 8-tick wobble took 9. Loops with a sustain point on their end, or behind it, now play as in FastTracker 2 too.
- XM and IT: every envelope point now comes on its own tick. About half of them used to come one tick late.
- Fixed: in an imported `.it`, `Oxx` could start too far into a sample of more than 65535 frames, or not far enough, when its instrument has several samples.
- XM: an instrument with several samples now comes in as one instrument with a keyboard map, as `.it` files do, and every instrument keeps the number it has in FastTracker 2. Each sample used to become an instrument of its own.
- Fixed: in an imported `.xm`, a note without an instrument number played the sample of the note before it, even where its own key has another one.
- Fixed: instruments of an imported `.xm` could carry each other's names, because an instrument without a sample, or with several, moved the numbers of all that follow.
- Fixed: in an imported `.xm` or `.mod`, an instrument number beside `1xx`, `2xx`, `E1x`, `E2x` or `3xx` struck the last note again. It now only puts back the volume, and in an `.xm` the pan and the envelopes, as in FastTracker 2 and ProTracker.
- Fixed: in an imported `.mod`, a fast `1xx` or `2xx` that runs into ProTracker's highest or lowest note took the whole row to get there. It now gets there as fast as in ProTracker and stops, and **Export .MOD…** writes it as `1xx` or `2xx` again.
- Fixed: **Export .MOD…** and **Export .IT…** lost the fine half of slides that an imported `.s3m` has in both effect columns.
- Fixed: in an imported `.mod`, a `3xx` whose note the channel had already slid past crept back to it. It now jumps there at once, as in ProTracker.
- XM: a tone portamento no longer starts a note on a silent lane, a sample offset past the end stops the sound, and notes FastTracker 2 cannot play are left out.
- Fixed: with Old Effects or Compatible Gxx on, an instrument number in an imported `.it` did not start its envelopes over.
- IT: a sample offset without a note, or after a note-off, no longer jumps in the sound that plays, and slides in the volume column wait for a note delay beside them.
- Export .IT leaves out sample offsets on rows without a note, which Impulse Tracker ignores, and tells you how many.
- Rows held by a pattern delay slide as far as in the original tracker, and `E9x` and `Rxy` strike on its ticks wherever `Q` can.
- Fixed: in an imported `.xm` or `.s3m`, a retrigger that changes the volume (`Rxy`, `Qxy`) could leave the note louder or quieter than the original tracker does, until the next volume command. The row after it now says the right volume.
- Fixed: in an imported `.xm`, `Rxy` beside a volume in the volume column changed the volume. FastTracker 2 puts that volume back at every strike.
- Fixed: in an imported `.xm`, notes with a volume command in the volume column and another in the effect column could play at the wrong volume, some of them four times too loud, because only one of the two was kept. Both now count, as in FastTracker 2: `Cxx`, `EAx`, `EBx` and the volume slides beside anything the volume column does to the volume.
- Fixed: in an imported `.xm`, a key-off with an instrument number forgot the volume that number brings back when a volume slide stood beside it.
- Fixed: `Qx0` did nothing in an imported `.it`. In Impulse Tracker it strikes on every tick.
- [Tracker Quirks](docs.html#quirks) compares what each digit of a retrigger means in ProTracker, ScreamTracker 3, FastTracker 2, Impulse Tracker and MilkyTracker. In FastTracker 2 `R0y` repeats the last volume change; in Taud, `Q $0y00` never changes the volume.
- **Export .IT…** writes vibrato, tremolo, panbrello and panning to match, so a song that goes out and comes back is unchanged.
- Fixed: **Shorten song…** left out notes from busy lanes even with free lanes to spare: in a run with a note on every row, every fourth one. It now uses them all, switches the project to 64 lanes where 32 are too few, and says how many notes it had to leave out if any.
- Fixed: **Shorten song…** played notes too early where a shortened row came out longer than 16 ticks, the furthest a note delay reaches. Its default tempo choice is now **Speed, then BPM**, which picks a speed that keeps them on time.
- Fixed: a cue whose rows the factor does not divide ended in a full-length row, so **Shorten song…** left a short wait there: with a factor of 3, in most songs. Such a row now gets an `A` that makes it as short as it should be, and the row after it one that sets the speed back.
- Fixed: **Shorten song…** put songs in swing (`A $0700` and `A $0500` in turn), and songs with tempo changes or pattern delays between the kept rows, out of time. Every merged row now lasts as long as the rows in it did.
- **Shorten song…** keeps many more notes: a free lane now plays for several busy ones in turn, as soon as each note on it is over. Shortening by 8 leaves out less than a third of the notes it used to, and fewer projects have to be switched to 64 lanes.
- Fixed: **Shorten song…** could lose a jump, `B` or `C`, in a crowded row, so the song skipped a part or went on in the wrong place.
- Fixed: after **Shorten song…**, pattern loops (`S $Bx00`) that began or ended between the kept rows repeated too many rows, and one back to the top of its cue could repeat the cue before it as well. Loops now go round just the rows they did.
- Fixed: **Shorten song…** let notes it moved to a free lane ring on after their key-off, where the next note on their own lane used to end them.
- Fixed: **Lengthen song…** cut the row of every jump and pattern loop short, and broke loops in cues that became several.
- Fixed: **Shorten song…** could move a note to the wrong side when the notes before it on its lane had a panning of their own but its instrument sets one itself.
- Fixed: **Shorten song…** made volume and panning slides go too far, twice as far for a slide on one of two merged rows. It fits them to the longer rows now, as it already did for pitch slides.
- Fixed: **Export .IT…** and **Export .MOD…** left out a command in the second effect column even where the first was empty. That is where songs made from MIDI files keep their note delays, so they lost most of their timing.
- Fixed: **Export .IT…** slowed songs faster than 255 BPM down to that, Impulse Tracker's limit. They now keep their tempo: speed and BPM are lowered together, or, where the speed is too low for that, every two or more rows become one. Notes between the rows stay on time as note delays.
- **Export .MOD…** takes songs faster than 255 BPM, slower than 32 or at a speed over 31, which it used to refuse. They keep their tempo, in the same way; notes that no longer fit in the four channels are counted before you save.
- Fixed: **Export .MOD…** and **Export .IT…** could leave out a speed, a tempo, a jump, a pattern delay or a pattern loop that stood beside another effect. It now goes on another channel; in a `.mod` with no channel free, a lesser effect makes room for it.
- Fixed: songs saved with **Export .MOD…** or **Export .IT…** could play their patterns in another order in ProTracker or Impulse Tracker, because those follow jumps, breaks, pattern loops and row delays by other rules. A pattern loop with no start of its own (`S $B000`) was the usual cause. The export now adds what the tracker needs, or writes the rows out in the order they play and tells you so.
- Fixed: an `.it` from a song with very short cues could crash Impulse Tracker itself, whose play screen cannot show patterns that short. A cue of fewer than 32 rows is now a pattern of 32 with a break where it ends, and is imported again as that.
- Fixed: a song that changes its speed or BPM and then goes back to its start fell back to the starting ones in a `.mod`. It now goes on at the speed it has come to, as it does in Microtone.
- Fixed: **Export .MOD…** left out delayed key-offs and cuts, so notes rang on, and played a note early when its delay stood beside another effect.
- Fixed: **Export .IT…** and **Export .MOD…** stopped a tone portamento after the row with its `G`. It is now written on every row it moves on, beside volume slides and, in an `.it`, beside any other effect.
- Fixed: **Export .MOD…** wrote pitch slides, tone portamentos and vibratos too fast or too slow for samples not recorded at 8363 Hz, for rendered instruments and wherever it moved a sample by octaves.
- Fixed: in an `.it` that uses Amiga slides, pitch slides, tone portamentos and vibratos went too far or not far enough, by how much depending on the rate each sample was recorded at. **Export .IT…** had the same fault for projects in Amiga period mode.
- Fixed: in an imported `.it` or `.xm`, a tone portamento the song breaks off part-way ran on to its note.
- Fixed: in an imported `.it` with linear slides, long runs of `Exx` and `Fxx` ended out of tune, by up to half a semitone on low notes, because every step was rounded and Impulse Tracker's own rounding was not followed. They now end where Impulse Tracker's do.
- Fixed: in an imported `.it`, a tone portamento in the volume column beside a volume slide `Dxx` ran at the speed of an earlier portamento, or not at all.
- Fixed: `EE0` and `FF0`, which do nothing in Impulse Tracker, threw the note several octaves away in an imported `.it`.
- Fixed: every instrument with a pitch envelope played 6 cents sharp while the envelope stood at its centre, imported or not. `80` now changes nothing, and each step from there is an eighth of a semitone. In a song imported from an `.it` or with a soundfont before this, envelopes that bend up now stop short, by 12 cents or a little more; import it again to put them right.
- The built-in GeneralUser GS soundfont is rebuilt: its quiet recordings keep more detail and hiss less, at the same loudness, and its pitch envelopes bend as far as the soundfont says. It is 2 MB more to download. Instruments already in your projects stay as they are.
- Fixed: with a pitch slide (`E`, `F`) and a volume slide (`D`) in the two effect columns of one cell, only the one in the second column worked.
- Fixed: in most imported `.it` files, `E00`, `F00` and `G00` recalled the wrong slide when a song mixed them. With Old Effects on, `E00`, `F00` and `J00` did nothing at all.
- Fixed: in an imported `.it`, `Z7F` beside a note left the filter on, so notes meant to be bright stayed dull. It now switches the filter off, and notes on a channel that `Zxx` has filtered keep its filter.
- Fixed: in an imported `.it`, a tone portamento beside an instrument number did not bring the note back to full volume, so it stayed as quiet as the last volume slide had left it.
- Fixed: in an imported `.it`, a tone portamento to a key with another sample struck the note. It now glides on, on the new sample where the row has an instrument number and on the old one where it has none, as in Impulse Tracker.
- XM: samples are tuned in FastTracker 2's own steps of a sixteenth of a semitone, which lowers most of them by 3 cents, and long runs of `1xx`, `2xx`, `E1x` and `E2x` no longer drift out of tune.
- XM: a note whose volume envelope has run out goes on unheard, and an instrument number brings it back where it has got to, as in FastTracker 2.
- XM: `E5x` tunes its note, arpeggios after a slide start from the nearest note, `300` goes back to the last target, a key-off with a note delay starts the envelopes over, and panning envelopes reach as far as they should.
- XM: tone portamento and vibrato in files with Amiga frequencies move as far as in FastTracker 2 at every pitch.

**MOD and S3M imports play much closer to ProTracker and Scream Tracker 3**, quirks included, measured against OpenMPT's own test modules.

- Fixed: the invert loop, a MOD's `EFx` and Microtone's `S $F0xx`, ran too fast, by a fifth at speed 6 and by half at speed 3, and went back to the start of its loop at every note, so songs built on it sounded wrong. It now goes on through notes that have no instrument number and keeps ProTracker's pace. Songs of your own that use `S $F0xx` will sound different, and need no new import.
- Fixed: funk repeat, `Z $Ffxx`, hopped on the first tick of every row too, where ProTracker 1.0 and 1.1A rest, so it ran a fifth too fast at speed 6 and twice too fast at speed 2. Songs of your own that use it will sound different; write the command on every row for a hop on every tick.
- Tone portamento and vibrato in both formats now have their real speed and depth at every pitch. Low notes used to glide too fast and high notes too slowly, and the vibrato was as wide at the bottom of the keyboard as at the top.
- Arpeggios are in tune: each note is within a third of a cent of its semitone, where it could be 25 cents out. Monotone's `.mon` files gain the same.
- MOD: an arpeggio on a very high note drops to low notes, as in ProTracker, whose arpeggios run off the top of its note table and come in again at the bottom. Some songs have a snare or a zap made that way. After a slide, an arpeggio plays the notes nearest to where the slide ended.
- S3M: an arpeggio's notes stop at Scream Tracker 3's highest and lowest pitch. That is heard in songs that ask for the Amiga's limits.
- MOD: sample offsets, retriggers, sample changes without a note, finetune commands and notes delayed past their row now do what ProTracker does with them, and slides stop at the top and bottom of its range.
- MOD: a new tempo counts from the tick after the row that sets it, as on the Amiga, and a song begins at 125 BPM, ProTracker's own starting tempo, so that is what the Project tab shows. Such a tempo stands beside `S $D100`, on a channel with nothing else on that row.
- Fixed: at one tick a row, an imported MOD lost some of its tempo changes.
- Fixed: a sample changed in the middle of a volume slide came in at the volume the slide ends at, and slid on from there.
- Fixed: in an imported `.s3m`, `.xm` or `.it`, a looped sample could click each time its loop came round, because the sound was smoothed into whatever the file holds behind the loop's end. Import the file again to put it right.
- Fixed: in an imported `.s3m`, and in an `.it` that uses Amiga slides, fast pitch slides (`Exx`, `Fxx`) on high notes could end 10 to 40 cents beside the pitch they should reach, because each tick's step was rounded. Import the file again to put it right.
- S3M: a vibrato with a depth of 0 (`H40`) is no vibrato, as in Scream Tracker 3; OpenMPT's and Schism Tracker's files keep the last depth, as those do.
- S3M: any command's parameter is remembered for a later `00`, as in Scream Tracker 3, so songs that lean on that memory play the right thing. Slides after an arpeggio, retriggers after a cut, and sample offsets past the end of a sample are Scream Tracker 3's as well.
- S3M: the header's master volume, global volume, mono switch and panning table are read, and files saved by OpenMPT or Schism Tracker are told from Scream Tracker 3's own where the two differ.
- Songs with tangled pattern loops, breaks and row delays play their rows in the original order. One whose last pattern breaks into the middle of the first repeats from there, instead of ending.
- Fixed: in an S3M, `S8x` and `X` panned a note to the wrong place, because the channel's own position was added to it.
- Fixed: tremolo in an S3M was twice as deep as it should be.
- Fixed: the ramp-shaped tremolo (`E71`) of a MOD or an XM ran the wrong way for half of its cycle, and every tremolo in both was a little too deep.
- **Export .MOD…** reads all of this back, so an imported module still comes out as it went in. Exact arpeggios also export to `.it`.
- Fixed: an arpeggio near the top of ProTracker's range came out of **Export .MOD…** with notes that ProTracker plays far too low. Its instrument is now moved down an octave to make room, like one with notes out of range.
- Fixed: after a pitch slide on a finetuned sample, **Export .MOD…** could add a portamento to the wrong note.
- A module you have already imported keeps its old conversion; import it again to hear the difference.

**An import now tells you what it could not bring over**: when a module, an AdLib song or a MIDI file loses something on the way in, a message lists it once the song is open.

- It names samples that are missing or damaged in the file, commands with no equivalent in Microtone, and what was left out because its row had no free effect slot, with how often each happened.
- It also says when a song had too many channels or was too long, when the sample pool was full, and when an `.ims` song asks for an instrument that is in no bank.
- For a MIDI file it names the instruments your soundfont does not have, and counts the notes let go early because more than 64 sounded at once, and the tempo changes, bends and volume changes that found no room.
- Click anywhere to put it away. A song that came across whole shows nothing.
- The log shown during an import no longer says that `Lxx` of an `.xm` and `SFx` of an `.it` were dropped. They never were.

**Soundfont instruments whose keys are less than a semitone apart now play in tune**: Taiko, Wood Block, Melodic Tom, Synth Drum, Seashore and most of the other sound effects of the built-in soundfont were right on one key only, and could be more than an octave out on others.

- This holds for MIDI files, for **New…** on the Instruments tab, and for soundfonts, SFZ folders and EXS24 instruments you add to the library.
- **What you made before keeps its old pitches.** Import the MIDI file or the instrument again to correct a project, and add a soundfont of your own to the library again to correct that; the built-in one is already new.
- Such an instrument now has a zone for every key, so the Zones tab shows it as many narrow stripes.
- SFZ instruments whose pitch goes down as you play up the keyboard (a negative `pitch_keytrack`) do so now. They used to sound one pitch on every key.
- Fixed: adding an instrument with thousands of zones on one long sample could freeze the app.

**Soundfont instruments fade as their soundfont says**: notes let go in MIDI imports and imported instruments used to stay too loud and then stop short.

- Organs, strings, winds and other sounds that hold now fall evenly to silence after the key-off, over the release time in the soundfont. The release is drawn in the instrument's volume envelope, after the sustain point, and its **New Note Action** is **Release**.
- Pianos, guitars, bells and other sounds that die away fade a little sooner than they did, from wherever the note has got to.
- Fixed: sounds that die away were up to 7 dB too loud on their way down, as their long decays were drawn with only three to eight straight lines.
- Fixed: a sound that is held before it dies away began to fall at once.
- Fixed: basses, guitars and electric pianos died away as fast on low keys as on middle ones, where the soundfont lets low notes ring longer. In the built-in soundfont this changes 77 of 287 presets, *Acoustic Bass* most of all.
- This holds for MIDI files, for **New…** on the Instruments tab, and for soundfonts, SFZ folders and EXS24 instruments you add to the library.
- What you made before keeps its old fades. Import the MIDI file or the instrument again to change a project, and add a soundfont of your own to the library again to change that; the built-in one is already new.
- **Export .MOD…** writes a cut for a key-off that such a release would end, as it does for a fadeout.

**Looping MIDI files loop cleanly**: what sounds at the end of the loop no longer spills into its start.

- Fixed: a note that ended exactly where the song jumps back was never let go, and sounded on until its lane's next note. One held across the jump now goes on for the rest of its length.
- Fixed: a lane whose volume the loop changes, and a song whose tempo it changes, kept the last value in every pass after the first.
- Fixed: a song on a single lane could loop to the start of a cue instead of the row its loop marker names.
- This holds for MIDI files with loop markers. Import the file again to correct a project.

**MIDI files play closer to what they say**: short notes are short, every drum sits where its kit puts it, and a bent drum is still the same drum.

- Fixed: a note shorter than a row rang on to the start of the next one. It is now let go inside its row, by an `S $D0` command beside it.
- Fixed: a MIDI file that sets a pan on a channel put every sound of the instrument in one spot. A drum kit keeps its spread now, and a piano its low notes on the left and its high ones on the right.
- Fixed: a sound its soundfont puts hard right played in the middle, and a kit's main drum played wherever the note before it had been.
- Fixed: a pan that moves while a note is held was ignored.
- Fixed: a drum struck while the channel was bent by more than half a semitone could play the drum on the next key.
- Fixed: a volume change that comes together with an off-beat note came a row late, so the note began at the old volume.
- Fixed: where every effect column of a row was taken, a tempo change was left out. It now comes a row later.
- Fixed: a looping song that comes back to a rest at its start came round too soon.
- **Quantise timing** leaves a very short note the length it was played with, instead of making it as short as can be.
- Import the MIDI file again to correct a project. The pan of an instrument's main sound is also put right in instruments brought in with **New…**; a soundfont of your own needs adding to the library again for that.

**MIDI files keep notes that used to go missing**, most of all where several tracks share a channel.

- Fixed: when a key was struck again just as its last note ended, the new note could be left out: the end of the old note was taken for its own. It now lasts as long as the file says.
- Fixed: a note switched on and off at the same instant was left out. It now sounds, as briefly as it can, and a drum rings out in full.

**A new document, [Tracker Quirks](docs.html#quirks), collects the obscure things old trackers do with their modules**: loops that never end, commands that remember somebody else's number, and files that crash the program they were made for.

- It covers ProTracker, Scream Tracker 3, FastTracker 2 and Impulse Tracker, and says of each oddity how it is known; most were found by asking the original programs.
- The largest part is about jumps, breaks, pattern loops and pattern delays: ten small tangles are shown as each tracker plays them, and as Taud does.
- It lists where the trackers' own manuals, and the players of today, have it wrong.
- The [Conversion Notes](docs.html#conversion) are shorter for it, and keep to what an import writes.

**Motif writes drums by name, and tunes each instrument its own way.**

- `'Kick1'`, `'Snar1'`, `'HHCls'` and the other General MIDI drums are pitches in any tuning: `hit(drums, 0, 'Kick1')`, or a whole bar as `"Kick1:4 HHCls:4 Snar1:4 HHOpn:4"`. Each plays exactly its own key. `midi(37)` gives the nearest step instead, which in 8-TET plays the snare where the side stick was asked for.
- Transposing or inverting music leaves its drums alone, and `drum(36)` names a drum by its MIDI key.
- An instrument or a lane takes a `notation` of its own. Its melodies are read in that notation, and the built project shows and types them in it.
- `note("E4", GONG)` is a pitch of that instrument's notation, and adding to it moves by that notation's steps. `'E4'` stays the song's own E on every lane.
- A layer can answer one drum's key (`notes: 'Kick1'`), so a drum kit can be made of any instruments, a layer for each drum.
- Fixed: the same program built in two browsers could give files that differed in a few envelope points, because each browser rounds the last digit of a logarithm its own way.

**The Music Hub streams its songs**, so they start sooner, ask little of a phone and play on with the screen locked.

- A song on the [Music Hub](https://music.microtone.cc/) now plays from a recording made by Microtone's own engine, instead of being fetched whole and synthesised as you listen. Songs with large samples or many FM voices play as easily as any other.
- The marching rows and the lanes' levels follow the recording's own clock, so they are right again the moment you unlock your phone or the network comes back.
- When the network drops out, the player says **Waiting for the network…** and goes on from the same place by itself.
- The next song of the radio is fetched while the current one plays, and your phone's lock screen shows the title and has the buttons.
- With **Radio** off a looping song still plays round for ever, synthesised as before. **Download** still gives you the project itself.

**The player counts in bars and beats too, and says what it is loading.**

- Click **Cue** and **Row** in the player to count in **Bar** and **Beat** instead, as in the tracker's top bar. A song first counts the way it was saved; once you have chosen, your choice holds for every song.
- A cue with a metre of its own is counted in it, and the marching rows are banded to match.
- The Music Hub's player bar shows **Loading player…** and then **Loading song…** where it used to stay blank, and says so when one of them cannot be loaded.
- Fixed: on a phone, the Music Hub's **Song** and **Expand** buttons were pushed off the bottom of the screen, so the full player could not be opened.

**FM racks share their helper instrument again**, so a project with many of them stays small.

- Fixed: every FM rack made on the **Easy** tab with a feedback depth, or with **Convert to FM rack**, added one more `FM const` sub-instrument, because the one already in the project was not recognised. Copies a project already has do no harm.

**Tempo commands no longer need working out**: right-click an effect cell, pick **Set BPM…** and type any tempo from 26 to 1048 BPM.

- It writes the `T` that sets the tempo, `T $FF64` for 380 BPM, and shows the command as you type.
- On a cell that sets a tempo already, the box starts from that one, so it also tells you what a `T` means.
- Fixed: **Shorten song…** left some tempo commands at their old tempo, because it did not take a `T` such as `T $6405` for one; the last two digits say nothing there, and it is 125 BPM.

**Arpeggios can be typed as chords, and can go down**: right-click an effect cell or a block, pick **Arpeggio…** and say how far from the note the other two notes are.

- Each box takes steps of the note's own tuning (`7`), cents (`386c`) or a ratio (`5/4`), and shows in cents what will really play.
- A minus sign goes down: `-5` and `-12`, `-386c`, or `4/5`. In the long form of the command, `J $xxxx` with `: $yyyy`, a number from `$8000` up now counts down from the note: `$F000` is an octave below.
- It writes `J $0555` with `: $0955` for `4` and `7` in 12-TET, and the one-column `J $0509` for steps of 1-, 2-, 4-, 8- and 16-TET.
- On a block it fills every cell, across lanes and patterns, and says how many other commands it would replace. In a scale with unequal steps each cell is worked out from its own note.
- It warns when an interrupt in the block would send a different argument, since that argument is a `:` too.
- On a cell that has an arpeggio already, the boxes start from its intervals, so it also tells you what a `J` means.

**Intervals can be typed as monzos**: `[-1 1>` is 3/2 and `[-2 0 1>` is 5/4, in every box that takes a ratio.

- The numbers are the powers of the primes 2, 3, 5, 7, 11 and so on, in that order, so `[0 0 -1 1>` is 7/5. Zeros at the end can be left out.
- That is an instrument's or a layer's detune, an FM operator's ratio, the Notation Maker's cents, **Arpeggio…**, the raw steps of **Transpose…**, and the Chord Maker's **Ratio ×** and **65536-TET**.
- A minus sign in front goes down, as with a ratio. Commas between the numbers and a closing `⟩` are fine too, so one copied from the Xenharmonic Wiki can be pasted as it is.
- Fixed: on a phone, the detune boxes and the Chord Maker's **Ratio ×** brought up a number pad with no `/` on it, so a ratio could not be typed.

**14-TET joins the tunings**, in the tracker and in Microtone Touch: 7-TET with one more note halfway between each two.

- The plain letters are 7-TET's seven notes, and a sharp is the step between two of them, `E#` and `B#` included.
- The chord maker has arto and tendo chords for it, and two chords on its 29th harmonic.
- The **Moment of Symmetry** keyboard, and **Piano** in Microtone Touch, give it seven white keys to the octave with a black key after each one.
- Touch's hexagonal layouts all play it as a run of steps, as they do 24-TET: its fifth is 7-TET's, so the others would reach only every second note.

**Very short cues can be read in the picture of the cue sheet**: in the Cues view's picture no cue is lower than a line of text any more.

- A cue of one to thirteen rows used to be a sliver a few pixels high, with no cue number, commands or pattern numbers, and was hard to click. It now shows all of them, and its rows are drawn taller to fill the space.
- Longer cues look as they did, one pixel for each row.

**A fancy theme, Airy**: the blue glass and glossy buttons of mid-2000s desktops, with the window you are working in lit gold along its edges.

- Choose it in Settings → User interface → **Theme**, under the new fourth button, **Fancy**. The manual follows it, as it does the others.
- The manual's own theme button still goes through dark, dim and light only. Pressing it while Airy is on goes to dark.

**The Cues view starts the way your settings say, whatever you did last**: switching between picture and text while you work no longer changes the setting.

- Settings → User interface → **Cues view at the start** chooses the picture or the text for the next start and for every project you open or make. It used to change the sheet on screen as well.
- The switch in the corner of the Cues view changes the sheet for the project in hand. The browser no longer remembers it.
- If you had switched to text before, the setting says text now.
- Fixed: **New…** did not show the second effect column with **Second effect at the start** on, because only opening a file looked at that setting.
- Fixed: lanes muted in one project stayed muted in the project you made next with **New…**.

**Note names are easier to read**: letters, accidentals and octave numbers are drawn 20% wider in the grids, and columns are as wide as they were.

- The dash of a natural note, as in `C-4`, is shorter and thinner now, so the letter and the octave stand out.
- The new letters are used wherever a note is named: Timeline, Patterns, the keymap, the Chord Maker and Notation Maker, the Instruments tab and the Microtone Player. Every notation has them, Shi'er lü included.
- Key-offs, cuts, fades, raw pitches, Amiga periods and drum names look as they did.

**The interface zoom has two more steps, 120% and 133%.**

- **UI scale** in Settings now goes 110%, 120%, 125%, 133%, 150%.
- Fixed: at a large zoom or in a short window, the text of the About box, which opens from the Microtone name in the top bar, was cut off by a blank band beside **Close**.

**A new button in the Welcome page's Sites we like row: Calcophony.**

- [Calcophony](https://calcophony.com/) is a scientific calculator for composers, for tempo modulation, polyrhythms, just-intonation ratios, the harmonic series and tuning.

## Version 5.4.2 (2026-12-22)

**Every layer of a layered instrument has a mixing chain that works**: a chain on a layer is now heard, ahead of the layered instrument's own chain, as its Mixing tab always suggested.

- Fixed: a mixing chain on one of a layered instrument's layers did nothing, and its Mixing tab showed no signal coming in; only the layered instrument's own chain was heard.
- A layer's notes go through the layer's chain first, then through the layered instrument's, so each layer can be shaped on its own and the whole sound together. Either chain may be left empty.
- A layer used by two layered instruments keeps a separate copy of its chain for each.
- A harmonic filter on the layered instrument now filters each layer's notes too, after the layer's own.
- Fixed: the notes of a layered release instrument went through its layers' chains instead of the release instrument's own.
- A song that already has chains on its layers sounds different from before: it now sounds the way those chains say.

**Keymap Maker layouts for any tuning system now play their exact pitches**: a MOS scale's step sizes are heard as the tuning they make, whatever the song is written in.

- Fixed: a MOS layout made for any tuning system played the song's nearest notes, so in a 12-TET song every choice of large and small steps sounded the same 12-TET scale. Each choice now plays its own equal tuning (5L 2s at 3:1 is 17-TET, at 3:2 19-TET) in any song, and a key between two of the song's notes sounds between them.
- The same holds for the pentatonic and heptatonic scales made for any tuning system: they play 12-TET's scales whatever the song's tuning system. A layout made for the song's own tuning system is unchanged.
- Such layouts save as a newer kind of `.taudkey` file that earlier versions do not open; a song carrying one opens in them with your own layout instead.
- Fixed: the upper deck of Double-Deck Piano 24 played 12-TET notes in a 12-TET song instead of the quarter tones between them.

**A MOS scale's own notation, in two clicks**: the Keymap Maker and the Notation Maker can write out the equal tuning a MOS scale makes as a notation, named from the scale.

- **Make layout and notation**, beside Make layout for a MOS scale made for any tuning system, adds the scale's equal tuning to the project as a notation, makes it the song's, and writes the layout in its steps, so every key plays a note the notation names. One undo takes it all back.
- The Notation Maker has a new **MOS…** button: the same dialog, with only any tuning system and MOS scales to choose, that makes the notation alone, ready to edit and save.
- 5L 2s keeps standard note names (its 17- and 19-step notations are the built-in 17-TET and 19-TET); other scales are lettered from A along the mode you picked. The steps between are named with sharps and flats worth the scale's chroma, and with up and down ticks where those cannot reach.

## Version 5.4.1 (2026-12-18)

**A harmonic filter for every instrument's mixing chain**: the Mixing tab has a new first piece of equipment that takes chosen harmonics out of every note, or lifts them, following each note's own pitch.

- Pick which harmonics (every one, odd, even, every third, primes, octaves, all but the root) and how much (remove, −6, −12 or −24 dB, a −6 dB per octave slope, +6 dB), or write either as a Motif expression in `n`, the harmonic's number: `n % 2 == 0` for the even ones, `contains([3, 5, 7], n)` for a list, `-6 * log2(n)` for a slope. Up to 128 harmonics.
- Or draw the levels by hand on the plot: drag across the bars, and below the floor to remove a harmonic.
- Each note is filtered by its own pitch before it joins the chain, so the two notes of an interval never cut each other's harmonics, and the filter follows a note through slides, vibrato and pitch envelopes.
- Real recordings are rarely exactly in tune with their notes: each harmonic finds its partial within half the filter's width, so a sample a few cents out of tune is filtered as deeply as one that is spot on. **Width** widens that reach; **Stretch** moves the harmonics onto a piano's or a bell's stretched partials; **Root offset** moves the root itself.
- While the song plays, the plot shows the instrument's sound before and after the filter, laid out by the harmonics of its newest note.
- Each filtered harmonic costs a little computing power for every note that sounds; the tab says how many filters a note takes.
- Motif chains take it too, as `harmonic_filter`.
- A song saved with a harmonic filter plays in earlier versions without it.

**Soundfont conversions say what they are doing**: a soundfont being added to the library, or minified, now shows which instrument it is on and how many of its samples are done, instead of a percentage that could sit still for many minutes.

- The bar moves with every sample, so a library of a few large instruments (a multisampled piano of a thousand recordings) no longer looks frozen halfway.
- The row also says when it is starting the converter, reading the instrument files, writing the archive and putting it in the library.
- Fixed: an SFZ instrument whose random layers missed each other by a hair (one ending at 0.500, the next starting at 0.501) went silent on about one note in seventeen, and one whose layers overlapped by as little played two samples at once as often; such slips are now taken as the layers meeting. Add the SFZ folder again to rebuild its archive.

**The desktop app updates from Microtone's own servers**: new versions now come from cdn.microtone.cc, with build.microtone.cc as a second source, instead of GitHub's releases page.

- A copy that cannot reach one of them asks the next, and a download that fails or does not pass its signature check is fetched again from the other.
- This is the last version published on GitHub's releases page: older copies update to it first, and it then offers whatever is newer. Update before 1 February 2027 — copies older than 5.4.1 are not offered updates after that day.

## Version 5.4.0 (2026-12-17)

**Two gigabits of sample memory**: a project's sample memory now grows from 8 MB up to 256 MB as you fill it, so big multisampled instruments, whole soundfont banks and long recordings fit without being squeezed down.

- A new project still starts with 8 MB. When an import, a recording, a copy or a conversion needs more room, the memory doubles — 16, 32, 64, 128, then 256 MB — and everything already in it stays where it was; undo gives the room back, and so do Housekeeping and **Defragment sample memory** when they empty the top of it.
- Modules, MIDI files and soundfont programs are no longer resampled to fit 8 MB: their samples keep their full quality until the 256 MB are full.
- The Samples view's **Memory** panel shows the memory the project has now and how far it can grow, with a gridline at every eighth.
- A project that never needs more than 8 MB is saved exactly as before and opens in every earlier version; a bigger one needs this version or later.
- A formant instrument, and the lyrics it sings, are still made from samples in the first 16 MB of the memory; the formant editor only offers those, and new material for it is placed there.
- Online projects can now be up to 20 MB each, up from 10.

**Replace an instrument with a soundfont program, bringing only what the song plays**: Instruments → **New…** (and **Import…** of a soundfont) has a **Replace** choice that puts the program you pick in place of one of the project's instruments.

- Every note that played the old instrument plays the new one, in the same number; layered instruments and FM racks built on it keep it.
- Only the zones and velocity layers those notes can reach come in, and from the soundfont library the rest of the program is never even read — so a sampled piano with thousands of zones costs only the notes the song uses. If nothing plays the instrument yet, the whole program comes in.
- The old instrument's samples are freed in the same step, and its mixing chain stays unless the new instrument brings its own. One undo puts the old instrument back.

**Logic's EXS24 instruments can go into the soundfont library**: a new **Add EXS folder…** in File → Soundfonts makes a folder of `.exs` instruments and their samples into one sound archive, as **Add SFZ folder…** does for SFZ.

- Each `.exs` becomes an instrument with its zones, velocity layers, round robins, key switches, release-trigger groups, amplifier envelope, levels and tuning.
- The samples are found by name anywhere in the folder you pick, since an `.exs` only remembers where they were on its author's Mac; when none is there, the notice says so and names the folders they were kept in.
- Logic's own scales were measured, so the low-pass filter (its cutoff, resonance and the 6, 12, 18 and 24 dB models), key, velocity and envelope 2 into the cutoff, Level via Vel with its velocity curve and offset, volume key scaling, the envelopes' times and shapes (the sustain level, how the decay reaches it, velocity into the amplifier envelope's delay, attack, hold, decay and release times), the LFOs' rate scale on the pitch, the pitch envelope, velocity and key into the pitch, velocity into the volume, and velocity crossfades between layers come across, and a release-trigger group keeps its decay.
- A loop's crossfade comes across too, linear or equal power as Logic had it, and so does an SFZ instrument's `loop_crossfade`: the sample stays as recorded and the loop's seam is mixed as the note plays, through the loop list the archive keeps.
- Fixed: a zone's pan came out twice as wide as in Logic, and an envelope's hold time was read from the wrong place.
- High-pass, band-pass and other filter types, drive, glide, an LFO on the cutoff, other LFO waveforms and the crossfades of backward loops are not converted; the archive's **About** now shows its comment, where a conversion lists what it left out.
- Sounds an SFZ or EXS instrument plays only under a controller — pedal-down piano samples, pedal noises, a layer the mod wheel or aftertouch brings in — are no longer thrown away when its folder is added: the archive keeps them, unheard for now, so that the folder will not need adding again once Microtone plays controllers. Instruments imported from it are unchanged.
- Fixed: an SFZ region meant only for aftertouch (`lochanaft`, `lopolyaft`) sounded on every note.

**SFZ instruments recorded in AIFF, FLAC or Ogg Vorbis now go into the soundfont library whole**: their samples are read as a WAV's are, where before every region naming one was left out.

- **Add SFZ folder…** reads AIFF and AIFF-C (any bit depth, either byte order, floating point), FLAC and Ogg Vorbis samples, whatever their file names say.
- Loops and root keys come along: an AIFF's sustain loop and base note, and the loop a FLAC file kept from the WAV or AIFF it was encoded from.
- A FLAC sample is lossless; an archive built from Ogg Vorbis samples is marked as having a lossy source in the library's **About**.
- A sample whose audio turns out damaged (a FLAC that fails its checksum, a file cut short) plays silence and is named in the archive's notes, instead of stopping the whole folder.
- Fixed: an SFZ instrument with a velocity tracking between 0 and 100 % (`amp_veltrack`) played its soft notes far too quietly — at 50 % the softest note came out 42 dB down instead of about 6 — because the amount scaled the decibels rather than the amplitude, as SFZ players do; an `amp_veltrack` beside an `amp_velcurve_N` now scales that curve too. Add such a library again to pick it up.

**SFZ and EXS24 instruments are converted in their own terms, and large libraries convert whole**: a folder of instruments now goes straight into its sound archive, read as SFZ or as Logic wrote it, instead of being turned into a SoundFont on the way.

- Fixed: a folder whose samples came to more than 4 GB, such as a multisampled piano in two microphone positions, could not be converted at all, although each of its instruments converted on its own; the SoundFont the folder passed through cannot hold that much.
- Velocity now plays an instrument the way the instrument says: its own velocity curve (`amp_veltrack`, `amp_velcurve_N`, velocity crossfades, or Logic's Level via Vel and Velocity → Volume) decides each note's volume, where before a SoundFont's standard curve did and the rest was patched on in steps.
- An instrument written louder than full scale (an SFZ `volume` above 0, Logic's Velocity → Volume at high velocities) now plays that much louder, up to +24 dB; before, the whole instrument was turned down to fit a SoundFont.
- A stereo SFZ sample keeps its `pan` and `position`, and a Logic decay longer than about 100 seconds is no longer cut short.
- LFOs on the volume or the filter, which a sound archive cannot carry, are now listed in the archive's notes instead of disappearing without a word.
- A folder converts faster (a synth library of 600 samples took less than half the time), and one too large for a single SoundFont is no longer built in parts.
- In the desktop app, a library of several gigabytes now converts in the app itself: the archive is written straight into the Soundfonts folder as it is made, and only one sample is held in memory at a time (a 2.1 GB, 1759-sample piano library: about 750 MB at most).
- In a browser, a library this large is still limited by the memory a web page can have; when it runs out, the notice now names `sfz2tsar.py` and `exs2tsar.py`, which make the archive on a computer, or the desktop app does it.
- `sfz2sf2.py`, which turned a folder of SFZ (or EXS24) instruments into a SoundFont, is gone, and with it the converter downloads it needed.

**Quietly recorded soundfonts keep their detail**: a sample library recorded well below full scale no longer turns to noise in the soundfont library — each sample is brought up to full scale before it is stored in 8 bits, and the instrument is turned down by as much, so it plays at the level it always had.

- This happens when a soundfont, an SFZ folder or an EXS folder is added, and when a 16-bit library is minified.
- The soft layers of a multisampled piano now sound like a piano played softly instead of a hiss; before, a sample peaking 40 dB down kept barely one step of its 8 bits.
- A library added before this version keeps the samples it was stored with: add it again to get them back with their detail.
- An instrument from the library now comes into a project with its level on its **Global volume** (a layered one: its layers' **mix**), and its zones as loud as they go: a quiet library arrives with a low Global volume that one turn brings up, instead of thousands of zones each turned down where no control reaches them.

**A new project starts with instruments to play**: the New Project dialog now begins you with a starter set of fifteen small instruments, the ones Microtone Touch plays.

- Piano, electric piano, bass, pluck, lead, pad and organ in `$01`–`$07`, and a drum kit of eight (kick, snare, closed and open hats, clap, two toms and a rim) in `$08`–`$0F`.
- **Instruments: None** in the dialog's Layout section starts a project with no instruments, as before.
- An Instruments view with no instruments says so, with a button to add some, instead of showing an empty instrument's fields all at zero.
- Instruments → **New…** offers the same fifteen as **Microtone Touch**, beside the built-in GeneralUser GS and your soundfont library, so any of them can be brought into a project that started without them.
- **Add soundfont…** in File → Soundfonts also takes an instrument bank (`.tsii`) and keeps it as a sound archive, each of its instruments one that **New…** offers; FM racks, chip, formant and lyric instruments cannot go into an archive, and **About** names any it left out.

**The grids paint much faster with Narrow arguments on**: the Timeline and the pattern panes drop to roughly half the frame time they took, close to the plain grid's.

- Fixed: turning on **Narrow arguments** (Settings → User interface) made the grids noticeably slower than the whole-character or 1-cell and 2-cell views, on the website and in the desktop app; every digit changed the canvas' typeface twice, and a row now draws its digits in one go.

**An instrument's auto-vibrato fades in one way at a time**: the Vibrato group's Sweep and Rate sliders become one **Fade-in** slider with a **Time** / **Depth** switch, so a setting can no longer be quietly ignored.

- **Time** is FastTracker 2's Sweep, the ticks a note takes to reach the full vibrato depth; **Depth** is ImpulseTracker's Rate, how much deeper the vibrato grows every tick.
- Switching between them keeps about the same time to full depth, and a fade-in set to 0 puts the switch back to **Time**.
- Before, an instrument with both Sweep and Rate set played only its Sweep while still showing the Rate. Such an instrument now opens with its Rate cleared, and it sounds exactly as before.
- Advanced Edit's per-zone auto-vibrato override works the same way.

**A new LFO shape, smooth random**: vibrato, tremolo, panbrello and an instrument's auto-vibrato can wander from one random value to the next instead of wobbling, like a synthesiser's smooth random LFO.

- It glides to a fresh random value twice a cycle, at the speed you set, with no jumps and no corners, so a vibrato drifts like a singer's and a tremolo breathes.
- Write `S $3B00` (vibrato), `S $4B00` (tremolo) or `S $5B00` (panbrello); `$F` in place of `$B` carries the drift on across notes instead of setting out from each new note's own pitch.
- The Instruments view's vibrato shapes gain a button for it, and so does Advanced Edit's per-zone override.
- The Mixing tab's unison LFOs (detune and width) gain it too, beside their held **Random**: the same random values, glided between instead of stepped. In a Motif chain it is `waveform: "smooth_random"`.
- Exported to Impulse Tracker it becomes IT's random, and to ProTracker a sine.

**A long soundfont sample sustains the way a minified one does**: importing an instrument whose recording is too long for a sample (more than 65535 frames, without room to shrink it whole) now gives it the loop that Minify makes, in place of the old seam-matched loop and ten-second fade.

- The recording's start plays untouched, then one long loop carries the sound, joined by a crossfade; a sound that does not sustain plays the loop as many times as the recording lasted and fades out, so its length stays right at any pitch.
- The loop is made from the samples at their own depth, not their top byte, and the recording's level and darkening come back through the instrument's own volume and filter envelopes, so a decaying piano or pad no longer freezes bright.
- It applies to library soundfonts and the bundled GeneralUser GS wherever an archive is imported (Instruments → New…, Import MIDI…, Motif); importing a soundfont file itself still makes the older loop.

**Shorten song can keep the BPM in a tracker's range**: its **Tempo** choice gains *Speed, then BPM*, which brings the BPM down instead of piling up the speed.

- Where multiplying the speed would take it past its limit, or the song's BPM lies outside 32–255, every speed and every BPM of the song are scaled by one ratio until they fit: a song at 800 BPM shortened by 4 comes out at 200 BPM and the speed it had. Elsewhere it does what *Speed × Factor* does.
- The ratio is the one that keeps the song's own ticks best, so note delays, cuts and releases stay where they were: a song at 256 BPM shortened by 2 comes out at 255 BPM, a row half a percent long, rather than at 128 BPM with every odd delay rounded.
- Shorten song no longer drops notes from a busy lane: a note the lane cannot keep in its merged row is played on a free lane, on its own tick, at its lane's volume and position, and ends where it did. Untick **Play the notes a lane cannot keep on free lanes** to leave them out.
- Without free lanes, the longer of two notes now stays, and a key-off on the kept row gives way to the note after it instead of losing that note.
- Pitch slides (`E`, `F`) and tone portamentos (`G`, `L`) are rescaled to the merged rows, so a glide ends where it did instead of going two or four times as far in a row with more ticks.
- Lengthen song and Shorten song now scale the row highlights (the song's and each cue's) with the rows, and keep the marker on its row's music.
- Fixed: after Lengthen song, Shorten song or inserting and deleting rows, a song's `B` and `C` jumps still named the old cue numbers and rows, so a song that loops jumped back to the wrong place; they now follow the music they led to.
- Shorten song is under Project → Global Operations, and on the Timeline's row menu.

**AdLib songs open at their own BPM**: an IMS or SOP song now comes in at the tempo it declares wherever its rows allow — 120 BPM at speed 6 for a song at 120 with four rows a beat — instead of near 800 BPM at a high speed.

- It sounds the same as before; only the numbers are the ones the song was written at. A song whose tempo cannot be kept exactly there gets the nearest BPM that keeps its time.

**Shift+' writes a sentinel of its own**: the Keymap tab's keyboard settings gain a choice for Shift+' — the " key — beside the one for '.

- Out of the box ' writes a note cut and " a key-off; either can be a fade, a fast fade, clearing the cell or nothing.
- The Keymap tab's section headings now look like the Settings tab's and the Instruments view's.

**The File view's buttons come in groups**: the open project, bringing one in, sending it out, and — at the far end — what this browser or folder keeps.

- Save, Import, Import MIDI, Demo songs, Export and Bounce carry an icon.

**Exported Impulse Tracker modules play in Schism Tracker**: an instrument whose envelope moves faster than a tick no longer goes silent there.

- Fixed: notes of an exported `.it` could be cut short in Schism Tracker, and OpenMPT's *Find MPT Hacks* said two envelope points shared a tick, because an envelope segment shorter than half a tick was rounded to no time at all. Envelope points that land on one tick are now merged into the one the envelope holds from that tick on, so a quick decay into the sustain level comes out as that level.

## Version 5.3.4 (2026-12-10)

**Release instruments: an instrument can sound a second one as its note is let go**: a piano's dampers, a guitar's fret squeak, the breath at the end of a horn note — set once on the instrument, and heard wherever its notes end.

- The instrument editor's new **Release** group picks a **Release instrument**: any other instrument of the project, sounded at the note's pitch and the volume it was struck at, beside whatever the lane plays next. It sounds at a key-off (`===`, `K`), a note cut or fade (`^^^`, `S $Cx`), the next note on the lane, a past-note action, or as you lift a key you are auditioning with — never at a stop or a jump.
- **On the key** sounds it as the key goes even when the note rings on (New Note Action **Continue**); otherwise it waits for the note itself to be released.
- **Only while sounding** skips the release of a note that has already died away.
- **Decay** makes the release quieter the longer the note was held, in dB per second, as the string it imitates has rung down.
- With Settings → **Lay layered instruments open** on, the release instrument's own editor is laid open below the Release group, as a layer's is, instead of behind **Edit**.
- A ringing release bends with its lane: `E`, `F`, `G` and `L` after the key-off reach it until the lane strikes its next note. A `G` with no instrument number bends the release and plays nothing new, even once the instrument itself has gone quiet; with an instrument number it strikes the instrument afresh.
- The release follows its lane's mute and fader, and counts towards the polyphony limit as a note does.
- It travels with its instrument: a duplicate copies it, a renumber, an import from a bank or a sound archive and **Clean up** carry it, and renaming either instrument keeps the pair.
- SFZ instruments added to the soundfont library now keep their release samples (`trigger=release`, `release_key`, with `rt_decay` and `rt_dead`) as the program's release instrument, where before they were left out. Add a library again to pick them up.

**Vibrato shapes from every tracker, exactly**: vibrato, tremolo, panbrello and an instrument's auto-vibrato can now start anywhere in their cycle, and play the one-sided squares Impulse Tracker and Scream Tracker 3 use, so imported songs wobble the way they did in the tracker they came from.

- The Instruments view's vibrato shape now has a button for every shape as it plays, each drawn as it moves: sine up or down first, ramp down from the top or the middle, ramp up from the bottom or the middle, square up or down first, square up only, square down only, and random.
- `S $3xyy`, `S $4xyy` and `S $5xyy` gain the two one-sided squares (`$9` up only, `$A` down only; `$D` and `$E` keep the phase), and `$80` in the low byte starts any shape half a cycle on.
- ProTracker, FastTracker 2 and Scream Tracker 3 modules now bend the pitch down first, as those trackers do; importing writes the shape beside each vibrato, so playing from the middle of a song hears it too.
- Fixed: an XM instrument's auto-vibrato played the wrong shape — a square played a ramp, a ramp down played a square and a ramp up played random — because its type was copied without being translated.
- Fixed: a ProTracker `E $43` (square vibrato) played a random vibrato, Impulse Tracker's `S3x` values above 3, which Impulse Tracker ignores, changed the vibrato, and an Impulse Tracker song with Old Effects on had its vibrato the wrong way up.
- Fixed: a Scream Tracker 3 ramp or square tremolo (`S41`, `S42`) played the wrong shape, and `S34`…`S37` kept the vibrato running across new notes, where Scream Tracker 3 restarts it at every note.
- Exporting to MOD or IT writes the vibrato shape only where that format does not already play it.

**Impulse Tracker samples with two loops now play both**: a sample's sustain loop holds while the key is down, and its regular loop takes over at the key-off, as in Impulse Tracker.

- Fixed: an imported Impulse Tracker sample that has both a sustain loop and a regular loop played only one of them — a held note looped the wrong region, or a released one ran on to the sample's end — because a Taud sample could carry only one loop.
- A released note now enters the regular loop even when it has already played past it, and a ping-pong loop keeps the direction the note was moving in, as Impulse Tracker does.
- Projects that use this still open in older versions of Microtone, which play the one loop they always did.
- The instrument's sample editor shows the **Loop list** and edits it: each loop's start, end, direction, whether it plays always, while the key is held or after it is let go, and how many times it repeats. **Make a loop list** starts one from the instrument's loop, for any sampled instrument; the waveform draws every loop of the list, here and in Advanced Edit's sample display.
- A sample keeps its loop list through everything that moves it: renumbering, duplicating or cleaning up instruments, deleting or reordering patches, defragmenting the sample pool, importing instruments from another project and exporting a bank.
- Exporting to IT writes such a sample's sustain loop and loop again, instead of only one of them.
- A forward loop in the list can **crossfade**: over the frames you choose before its end, the sound from before its start fades in, linearly or at equal power, so the jump back is seamless without rewriting the sample, and the last time round plays on as recorded. Exporting such a list to IT warns that the crossfade is left out.

**Minified sound archives keep long sounds natural**: a sample that **Minify…** has to cut short now keeps its attack as recorded and sustains on one long, seamless loop that fades and darkens as the recording did, instead of a short loop near the cut that fades out over ten seconds.

- The loop is about half a second, chosen early in the sound, where it repeats most cleanly and has the least noise to bring forward; a sample's own loop is kept where it is long enough and fits.
- The instrument's own envelopes stay as they were — attack, decay, sustain and its own filter — with the recording's fade, and where needed a filter that dulls the sound as the recording dulled, laid on top.
- A sound that dies away, such as a bell or a plucked string, now ends when the recording did, at any pitch, instead of ringing on.
- The loop is made from the sample's full 16-bit recording and only then reduced to 8 bits, which keeps its noise down.
- Archives minified before keep their old loops, since minifying replaces the file: add the soundfont again and minify it to get the new ones.

## Version 5.3.2 (2026-12-08)

**Sound archives: minify them, save your own instruments as one, and archives past 4 GB**: an archive in the soundfont library can now be made much smaller, a project's instruments can be saved into the library as an archive, and an archive may now be larger than 4 GB.

- **Minify…** beside an archive in File → Soundfonts makes it much smaller: every sample becomes 8-bit, as an instrument plays it in a project anyway, and a sample longer than 65535 frames is cut there, with a loop made near the cut that fades out, exactly as bringing it into a project would. The instruments and their settings stay; the dialog warns first, since the cut cannot be undone.
- Instruments → **Export…** has a **Format** choice: **Sound archive (.tsar)** saves the ticked instruments into the soundfont library as one archive, and **New…** then brings them into any project. Sampled and layered instruments can go this way.
- An archive can now be larger than 4 GB, so a whole orchestral library fits in one even with its 16-bit samples. Archives made before keep working.
- Every archive Microtone makes now carries the specification of its format inside it, so the file explains itself to whoever finds it.
- **About** beside an archive in File → Soundfonts now lists what its samples have lost compared with the recordings they came from — reduced to 8 bits, cut short with a loop made near the cut, fewer channels, clipped peaks and so on — as the programs that made it recorded. A sample cut after its own loop is listed too, as losing nothing you can hear. Minifying keeps the original's list and adds what it did.
- Fixed: a one-shot sample longer than 65535 frames was cut at its loop points, losing the rest of the sound, both by **Minify…** and when its instrument came into a project from an archive. A one-shot plays to its end, so Minify now keeps it whole, and an import resamples the whole of it to fit.

**Settings on the website too, with a new User interface page**: the Settings tab (**Ctrl+,**) is now in the browser as well as the desktop app, and chooses how Microtone looks and what it starts with.

- **Theme**: the theme Microtone starts in — dark, dim or light. The theme button in the top bar still switches it, and now remembers the choice in Settings.
- **Narrow arguments**: the instrument, the volume and the panning columns and the effects' digits are drawn in a narrower face and set closer together, as Impulse Tracker did, so more lanes fit across the Timeline and more panes across Patterns. A preview shows a lane as it will look.
- **Second effect** and **Wavescopes** can be on from the start; the 2nd FX and Scope buttons still switch them for the session.
- **Cues view** starts as the picture of the song or as text, as you choose.
- **Sample Lab in the Samples view**: the selected sample is shown in the whole Sample Lab instead of a waveform, ready to edit, with Revert to put it back.
- **Lay layered instruments open**: every layer's own editor sits below the layer list on the Layers tab, each under its name, instead of behind an Edit… button.
- **Soundfonts → Minify every soundfont added**: minifies each soundfont as it comes into the library. It cannot be undone, and the page says so.
- In a browser, Audio shows the rate and latency the browser opened and how the engine reaches it; Performance says how the audio thread keeps up.
- The desktop app keeps its settings in `config.toml` in your Microtone folder, beside your projects; the website keeps them in the browser. Your theme, cues view and polyphony choices carry over.

**Tracker modules import closer to the originals**: checked against OpenMPT's suite of player tests, the XM, IT, MOD and S3M importers now follow several rules of the original trackers they used to miss.

- Fixed: an XM instrument whose volume envelope has no loop and no sustain held its first point instead of fading — the converter switched on looping of a loop that was not there.
- Fixed: XM songs came in with their lanes panned left, right, right, left as on an Amiga, and ignored each sample's panning; lanes now start centred and every note takes its sample's pan, as in FastTracker 2.
- Fixed: in an XM, a key-off on an instrument without a volume envelope silenced the note even when the same row gave it an instrument or a volume, which FastTracker 2 applies after the key-off.
- Fixed: a row with several position jumps or pattern breaks could jump somewhere else than the original tracker, sometimes into silence; each format's own rule now decides which one counts.
- IT filter macros (`Zxx`) now import as filter cutoff and resonance changes (`5` and `6`), from the song's own macro settings or Impulse Tracker's defaults. Macros that send MIDI to other devices are still left out.
- Fixed: notes in an IT faded out from their key-off instead of where their volume envelope ends, and a note whose envelope ended without a key-off held its last level for ever; they now fade as in Impulse Tracker.
- Fixed: IT `SCx` only muted a note, so a later volume brought it back; it now cuts the note.
- Fixed: in an IT, an instrument number without a note did not strike the last note again after that note had stopped or been cut, or when it named another instrument; beside a note-off it let the note go on, where Impulse Tracker only sets the volume.
- Fixed: an IT key mapped to no sample, or to an empty one, played the instrument's main sample; it now plays nothing, and a row whose instrument maps its note to no sample is skipped, as Impulse Tracker skips it. Some keys of multi-sample IT instruments also played the main sample instead of their own.
- Fixed: IT panning. A lone instrument number, or a note after one with a pan of its own, could leave the lane at the wrong pan, and surround channels were not centred; every note now starts where Impulse Tracker puts it.
- Fixed: an instrument's pitch-pan separation moved the lane's pan further with every note, and spread notes only two-thirds as wide as Impulse Tracker; each note is now offset from where the lane stands, as in Impulse Tracker, so IT songs imported earlier pan as they were written.
- Fixed: in an IT, a tone portamento onto a key that maps to another sample kept the old sample, and one onto a note that had already stopped glided instead of striking it.
- Fixed: IT fine volume slides beside a vibrato or a tone portamento (`K` and `L`) did nothing, a note delay of 0 under a pattern delay struck only once, out-of-range global volumes (`V81` and up) set full volume, and the channels' starting volumes were ignored.
- An IT sample with both a sustain loop and a regular loop around it now keeps the regular loop, so a released note goes on looping instead of stopping dead.
- Fixed: **Export .IT** left out a note cut written as `S $D01x`; it now exports as `SCx`.
- Fixed: tremor (`I`) went quiet at its first off tick and stayed quiet to the end of the row; it now switches on and off as often as its timing says.
- Fixed: a row repeated by a pattern delay (`S $Ex00`) struck its notes again on every repetition; only a delayed note repeats, as in the original trackers.
- Fixed: a delayed note took its instrument's pan instead of the pan its row set.
- Fixed: tremor imported from S3M and IT files ran for many times too long (`I47` turned into 69 ticks on), and from XM files with its timings swapped.
- XM imports now follow FastTracker 2's effect memories, its pan law, its doubled tone portamento when the volume column and the effect column both ask for one, `E90` and note delays without a note re-striking the last note, and ModPlug's `X6x` fine pattern delay.
- Fixed: in an XM, a delayed key-off (`Kxx`) on an instrument without a volume envelope only faded the note, where FastTracker 2 silences it at once.
- Vibrato, tremolo and panbrello have a fifth shape, a ramp up: `S $3800`, `S $4800` and `S $5800`, or `$C` in place of `$8` to keep the oscillator's place across new notes.
- Fixed: XM `E3x`, `E4x`, `E5x` and `E7x` came in as the wrong commands — glissando as a vibrato shape, the vibrato shape as the tremolo's, fine-tune as the panbrello's, and the tremolo shape as a background-note command that could even switch the volume envelope off. A square shape now stays square instead of turning random, and FastTracker 2's vibrato ramp (`E41`) comes in as the ramp up.

**The marker on the Cues view, and a beat reading that keeps its order**: the marker keys now work where the cue cursor is, and the top bar's bars-and-beats reading no longer makes a tenth row look like a first.

- Fixed: on the Cues view, **Ctrl+J** and a control surface's Nudge moved only the Timeline's cursor, so the cue cursor stayed where it was instead of going to the marker's cue. **Ctrl+B** and the surface's Marker there now mark the cue the cue cursor is on, and the surface's Rewind and Fast Forward step from it.
- Fixed: with ten or more rows to a beat, the top bar read beat 1.1 … 1.9 and then 1.10, which looks like 1.1 again; the row after the point now has as many digits as the largest one (1.01 … 1.09, 1.10).

## Version 5.3.0 (2026-12-03)

**Scrub through the song, and a marker, bars and beats that stay with it**: scrub mode plays the rows the cursor moves onto, and the song now keeps its marker, its transport reading and the row highlights of each cue.

- Scrub mode (**Ctrl+`**, or a control surface's **Scrub**): while it is on, every row the ↑ and ↓ keys or the jog wheel move the Timeline's cursor onto is played, so holding a key or turning the wheel walks through the song by ear. A *scrub* chip in the top bar says it is on.
- A control surface's jog wheel now lands on every row, as the arrow keys do, still going further the faster it turns. Its **Scrub** button is scrub mode; **Undo** is on a surface's own Undo button.
- The marker without a control surface: **Ctrl+B** sets it on the cursor's row (or clears it there), **Ctrl+J** goes to it. It is saved with the song instead of being forgotten when a project opens.
- Click the top bar's **Cue** and **Row** to count where the song is in **Bar** and **Beat** (`Bar 12 Beat 3.2`). The choice is saved with the song, and a control surface's display switches with it either way.
- **Cue highlights**: a cue in another metre can band its rows its own way — on the Timeline's row menu and the Cues view's command columns. Bars and beats are counted by them.

**Sound archives: the soundfont library keeps instruments ready to play**: a soundfont added in File → Soundfonts is now converted once into a sound archive (`.tsar`), and Instruments → New…, Import MIDI… and Motif take its instruments straight from it — the bundled GeneralUser GS included.

- New… lists every instrument of a library soundfont with the pool space it takes, and brings the picked ones in at once, with no conversion to wait for; Import… opens `.tsar` files too.
- Import MIDI… offers the library's soundfonts: the song is converted in moments and each instrument it plays comes in whole, playable across the keyboard.
- The bundled GeneralUser GS is an archive too, so New… and Motif builds with it no longer start the converter, and a MIDI imported with it comes in the same quick way. **Trim unused patches** keeps only the zones the song plays, and does so by itself when a song's instruments would not fit the sample pool whole.
- An archive keeps every sample whole, at its own length and rate, so nothing is lost when a soundfont goes in; an instrument is fitted to the sample pool only when it comes into a project, exactly as converting the soundfont directly would fit it. A song whose instruments still do not fit, even trimmed, is shrunk to fit as an `.sf2` import shrinks it, rather than refused.
- New… fits what you pick into the room the project's sample pool has left.
- **Add SFZ folder…** turns a folder of SFZ instruments and their samples into one archive, a whole orchestra included. Each `.sfz` becomes an instrument named by its path, a keyswitched one an instrument per articulation; velocity crossfades, envelopes, filters, stereo samples and loops come along, and **round robins and random layers** play as the SFZ asked — a turn with no sample stays silent, cycles of different lengths keep their own counts, and a random layer's wider ranges come up more often. Release samples are left out.
- **About** beside each archive shows what it was made from and the copyright and licence notes that came with its source.
- An SFZ instrument's random volume and pan now vary from note to note as it asked (the instrument's volume and pan swing), and its vibrato plays as auto-vibrato.
- Instruments from a SoundFont now keep the vibrato its presets build in — GeneralUser GS's saxophones, brass, flutes and organs among them — fading in after the delay the preset asks for, at the speed it asks for whatever the song's tempo. Re-add a library soundfont to give it the vibrato too.
- Soundfonts added before keep working, marked *(older format)*.
- In the desktop app a large archive is read a piece at a time from its file, so an orchestral library opens as quickly as a small one.

**Round robin and random zones**: an instrument's zones may now overlap and take turns, so a drum hit or a plucked note can cycle through several recordings instead of repeating one.

- Instruments → Advanced Edit → **Overlapping zones**: **First match** (as before: the first zone in the list that fits the note plays), **Round robin** (the zones that fit take turns in list order) or **Random** (they take turns at random, never the same one twice in a row).
- Each key keeps its own turn, and every playback starts the turns again, so a Round robin instrument plays the same way from the top each time; Random, like volume swing, is different on every play.
- Overlapping zones used to be marked as an error; in First match they still play as they always did, and every existing project sounds the same.
- A stereo instrument's own sample keeps playing only where no zone does, in every mode. MOD and Impulse Tracker export play the first zone of each overlap.

**The default interpolation is now Hermite, closer to the old trackers' sound**: samples are read through a 4-point cubic Hermite instead of a windowed sinc, which keeps a little more of the bright edge a low-rate 8-bit sample has.

- Every song that uses the default interpolation sounds slightly different at the very top: the faint high shimmer of a sample played below its own rate is a few dB louder, and the body of the sound is unchanged. On a typical drum lane the difference is about 40 dB below the music.
- The Project view's **Interpolation** menu calls it **Hermite** (it was *Fast sinc*). Songs keep their setting, and the other modes (None, Amiga 500, Amiga 1200, SNES, NES DPCM) sound as they did.
- It is also a little cheaper to play: 2–8 % less engine time, the most on FM racks.

**Find and Find & Change on the cue sheet**: **Ctrl+F** on the Cues view finds pattern numbers and commands, and Find & Change sets, moves or clears pattern numbers in one step.

- Find a pattern number, a range of them, every empty or filled slot, or a command (any, or one kind), cue by cue.
- **Find & Change** (on a lane cell's right-click menu, and **Change…** on the find bar) sets the slots it finds to a number, moves them by an offset or clears them, everywhere or in the selected block. A lane's command is kept, and a slot an offset would take out of range is left alone and counted.

**A picture of the song on the Cues view**: the Cues view now draws every cue as a block one pixel per row, with each pattern drawn inside it.

- Each cue is a band as tall as the rows it plays, so a cue shortened with **LEN** or **HALT** is that much shorter. The switch in the corner of the Cues view's header goes back to the pattern numbers, a line per cue, and the browser remembers it.
- Each pattern is drawn in its block as a small piano roll — a tick where a note starts, a thin line while it holds — with a mark at the right edge for each volume, panning and effect, and its number on top.
- Blocks are coloured by their pattern's content: the same pattern is the same colour everywhere, its instruments set the colour family in both hue and lightness, and patterns that are alike are alike in colour.
- While the song plays, a thin line walks down the playing cue row by row. Typing, selecting and the menus work as on the text sheet.

**Hear an instrument before you import it**: the import picker has a ▶ beside every instrument, soundfont preset and AdLib patch.

- ▶ plays a C-4, held and let go, in the open song's tuning, without touching the project. A soundfont preset or `.bnk` patch is converted the first time it is played.

**MIDI devices: a key mapping per keyboard, Reconnect, and Save on a control surface**: each MIDI keyboard can have its own Scala mapping, a device that stops answering can be opened again without unplugging it, and a control surface's Save, Enter and Cancel buttons work.

- Every ticked keyboard has its own **Key mapping**. A mapping chosen before this version is given to each keyboard that was ticked then.
- **Reconnect**, under each keyboard and the control surface, closes the device's ports and opens them afresh; a control surface then shows everything again.
- A control surface's **Save** saves the project, as **Ctrl+S**. Its **Enter** takes the highlighted item of the menu **Select** opens (or of any dialog, where from a text field it is the dialog's main button), and **Cancel** closes it.

**Fixes for Shorten, one-shot samples, Retune's undo and stale patterns in playback**: Shorten no longer throws away what lies between the rows it keeps and can keep the song's tempo, a one-shot sample plays to its end through a key-off, and undoing a Retune gives the song its tuning system back.

- Fixed: **Shorten song…** (and the Patterns view's **Shorten…**) could leave a lane silent or far too loud — a song with notes, key-offs or lane volumes (`M`) on the rows in between lost them with those rows. Each dropped row is now folded into the row kept above it wherever that row has room: a note when it has none, a volume or panning into an empty column, effects into free effect slots. A key-off, note cut or fade with no room there goes on to the next kept row instead of being lost. A song with nothing between its kept rows, such as one lengthened by the same factor, shortens exactly as before.
- **Shorten song…** has a new option, **Keep the tempo**, on by default: the speed (and every `A`) is multiplied by the factor, so the song plays at the tempo it had, and what lay between the kept rows happens on its own tick — a note through a note delay (`S $Dx`), a key-off, cut or fade meeting a note as that note's own action (`S $D0ny`). Where that lands in the second effect column, the column is shown on that lane, so nothing Shorten keeps is out of sight.
- Fixed: a note with `S $D0ny` — no delay, an action after *y* ticks — never played; ProTracker's `ED0` and FastTracker's `Kxx`, converted to it, silenced the note on their row.
- Fixed: `S $Dxny`'s action (a key-off, cut or fade after *y* ticks) did nothing on a row that glides with `G` or `L`.
- Fixed: a **One-shot** sample stopped at a key-off like any other; it now plays to its end whatever the key does. A note cut, a note fade and the sample's own end still stop it.
- Fixed: undoing **Retune…** put the notes back but left the song in the tuning system it had been retuned to; the notation now comes back with them, and Redo takes it again.
- Fixed: after an edit that drops patterns (Cleanup patterns, Renumber patterns, deleting rows, Shorten song…), a cue that later used one of those pattern numbers played the music the pattern used to hold, although the editor showed it empty, until the project was saved and opened again.

**FM racks: a random start for every note, one note against the polyphony, and timbres for any tuning**: a rack no longer starts every note at the same point of its sound, no longer uses up the polyphony one operator at a time, and the Timbre designer fits its partials to tunings whose steps are unequal.

- **Random phase**, on an FM rack's Options tab, starts each note a random fraction of a period into the rack's sound, so repeated and overlapping notes stop reinforcing or cancelling each other the same way every time; the timbre is unchanged. New racks have it on; a rack from an earlier version keeps its old start until you switch it on. Motif's `fm` instruments take `random_phase: true`.
- An FM rack now counts as one note against the polyphony limit, however many operators it has: a chord of many-partial sounds no longer cuts off earlier notes long before the limit is reached.
- FM racks are much cheaper to play: a partial that is only added into a rack (every partial of a Timbre designer sound) is now worked out once per output sample instead of four times, so the Eighth demo, made all of such racks, now plays about 1.7× faster in the browser. What you hear is the same — the difference is far below what the output can carry.
- The Timbre designer puts partials on the steps of a tuning whose steps are not all one size — Pythagorean, the twelve lü, a just scale, a notation of your own, any period — designed for chords on the root it is set to.

## Version 5.2.0 (2026-11-26)

**A new player, and the Music Hub to share songs on**: the player page is rebuilt for listening — the song's own title, author, tuning and message, its rows marching past the playhead — and the File view can send a song to the Microtone Music Hub, [music.microtone.cc](https://music.microtone.cc).

- The player shows the song as a tracker does: a column per lane, the rows stepping past a fixed playhead one at a time, each note spelled in its lane's notation, with every lane's level and pan above its column. When the columns are too narrow for notes, each note is a mark.
- Above it, everything the file says about itself: title, author, tuning system, tempo, copyright and the project's message.
- Drop several songs on the player and it becomes a radio: when a song comes round to its start again, it plays one more cue and moves on to another at random. The next song begins at the tempo the last one ended on and glides to its own over four bars, without a crossfade. The Radio switch turns this off, and a looping song then plays as written.
- Tempo is shown as BPM ÷ speed, scaled to speed 6, so BPM 747 at speed 14 reads 320 rather than looking like a fast song.
- File → Send to Music Hub… puts the open project on music.microtone.cc, where anyone can listen to it and download it. It shows the title, author and message from the file, asks whether the song is your own or a cover, and asks you to agree that it may be downloaded and remixed freely and cannot be changed or taken down later. A person listens to every song before it goes up.
- On the Music Hub the player sits in a bar along the bottom of the page: previous, play/stop and next, the title and author (scrolling past when they are too long for the bar), and a level for every lane. Previous goes back to the song before if this one has only just begun, and to the top of this one otherwise.
- The Music Hub has a button of its own in the Welcome page's **Sites we like** row, beside Microtone's.

**MIDI keyboards: play and record from any number of them, in any tuning**: a MIDI keyboard plays as the computer keyboard's piano keys do, and a Scala keyboard mapping says which step of the notation each key plays.

- The **MIDI** badge in the top bar (and, in the desktop app, Settings → MIDI) lists the keyboards: tick as many as you like. They are opened again whenever they are plugged in.
- A key auditions the current instrument, chords and all; in record mode on the Timeline or the Patterns view it enters its note with the current instrument and steps down, as a typed piano key does.
- The sustain pedal writes `S $7200` when it goes down and `S $7100` when it comes up, and holds the notes you were auditioning until it is let go.
- **Record velocity**, when switched on, writes how hard each key was struck into the volume column.
- Without a mapping every key is one step of the note's notation, from key 60 at the top bar's octave; **Load .kbm…** takes a Scala keyboard mapping instead.

**Control surfaces: a Mackie Control device as a second keyboard**: an X-Touch One, or any surface in its Mackie mode, works on the lane the cursor is in — its knob and fader write the lane's position and volume, its buttons play, record and move about, and its lamps and display follow the song.

- The **MIDI** badge in the top bar picks the surface's ports, in the same place as the keyboards. The choice is remembered, and the surface is opened again whenever it is plugged in. The desktop app opens it itself; a browser asks once for MIDI.
- Closing the app or the tab lets the surface go: its lamps, displays and meters go dark.
- In record mode the knob writes `S $80xx`, `S $8xxx` or `X $eeaa` into the cursor's cell, by the song's panning model, and its push switches a spatial song's knob between azimuth and elevation. The fader writes `M $xx00` and the master fader `V $xx00`, one undo step per touch or knob turn, and the motor shows the lane's volume: as it plays, or, stopped, as the song leaves it at the cursor's row, bringing the fader back after a hand lets go. The knob's ring shows the lane's position the same way. Out of record mode the master fader sets the project's global volume, as the master strip's fader does.
- Every strip's Mute, Solo and Rec mute, solo and show the second effect column of the cursor's lane, and Select opens the lane's menu, which the knob then walks.
- The transport plays, stops, records and jumps from cue to cue; Stop pressed while stopped brings the view back to the cursor, and once more takes the cursor to the top of the song; F1–F7 are the tabs; Cycle steps the Timeline's cell width, Global View switches it to mini cells and back, and Drop is the Raw toggle; Replace shows and hides the instrument list and the master strip, Click moves to the next pane, and the transport's Solo splits the view.
- The surface's level meter shows the cursor lane's level in decibels, with its top light for a lane that goes over full scale.
- Marker marks a row (shown in the Timeline's trough) and Nudge goes back to it.
- The display reads cue, row, speed and BPM, or bars, beats and subdivisions from the row highlights (BPM/Time).
- The jog wheel moves by every other row, further the faster it turns; Bank, Channel and the arrows move as the keyboard's arrows do; Zoom is selection mode, Scrub is undo, and a footswitch plays and stops.
- The user manual's new Control surface chapter has every control.

**Split screens: Follow and Cells for each pane**: two Timelines side by side can now be set apart, one following the music and one held still, one in full cells and one in mini.

- Each pane has its own Follow. The follow lamp in the top bar shows and switches the Follow of the pane you are working in, so one Timeline can scroll with the music while the other stays on the part of the song you put it on.
- Each Timeline has its own Cells width. The Cells button shows and steps the width of the Timeline you are working in, and a new Timeline starts on the width you chose last.
- Go to (Ctrl+G) takes only the Timeline you are working in to the cue and row you ask for, and the other stays where it was.
- F1–F7, F9, Shift+F7 and Shift+F9 (and a control surface's F1–F7) now change the tab of the pane you are working in, even when another pane already shows that view. They used to move you to that other pane instead.

**Sharper lane wavescopes**: the little oscilloscopes in the Timeline's lane headers are drawn at the screen's own resolution, so they no longer look like a scaled-up bitmap on a display set to a fractional zoom such as 125 %.

- The trace is a smooth line of one normal pixel's weight, drawn column by column on the real screen pixels, so it stays as heavy on a diagonal or a steep edge as on a flat stretch, at any zoom.

**Linked folders in the desktop app's Projects folder open**: a symbolic link you put in `~/Microtone/Projects` now works like any other folder.

- Fixed: the desktop app's File view listed the projects inside a linked folder (or a linked project file) but could not open them, saying they were outside the store; the app checked where the link led and refused anywhere else. Saving, renaming and moving work through the link too.
- Deleting a linked folder in the File view deletes the link only: the folder it leads to, and every project in it, stay where they are.

## Version 5.1.0 (2026-11-26)

**A new desktop app, with the sound engine inside it**: Microtone for Windows, macOS and Linux is now a native app that plays through your computer's own audio system, in place of the website running in a window.

- The engine runs inside the app, on the sound device's own thread, so a big window or a busy page no longer makes the sound drop out.
- Settings (Ctrl+,) picks the audio system, the device, the sample rate and the buffer size. Windows has WASAPI, in shared, low-latency shared and exclusive modes, and ASIO; macOS has Core Audio; Linux has PulseAudio (PipeWire answers it), ALSA and JACK.
- Settings also has Polyphony under Performance, from 64 to 2048 voices besides the lanes' own, starting at 256. It counts the notes a New Note Action leaves ringing, a layered instrument's further layers and an FM rack's operators; past it the oldest fades out. Exports from the app use the same limit, and the website keeps 64.
- Projects, soundfonts, keymaps and instrument packs are ordinary files in a Microtone folder in your home folder, the packs in its Instruments folder, so any other program can reach them. The first start brings in the projects of the earlier desktop app, each marked "from the old app".
- In a browser, For the desktop app… on the File view's Projects tab downloads everything it keeps — projects with their folders, soundfonts, keymaps and instrument packs, with their notes — as one ZIP laid out the way the desktop app keeps them, and says where to put it.
- Every scrollbar widens under the pointer: the instrument lists of an import, the notation maker's degrees, the Motif editor and its Structure panel, and every list inside a dialog have the same scrollbar as the Samples list, which lingers and thickens when you reach for it.
- A new project, or one built by Motif, carries the desktop app's own signature — MicrotoneQtWin, MicrotoneQtMac or MicrotoneQtLnx, after the system it was made on — and the Project view shows it. The website's still say Microtone.js, and a project that already has a signature keeps it when it is saved again, wherever that is.
- Windows has an installer that asks for no administrator rights; macOS has a .dmg; Linux has an AppImage, a .deb and an .rpm. The app tells you when a newer version is out, downloads it when you say so and installs it when you quit.
- It is not code-signed so Windows and macOS ask once before opening it. macOS 13 or later is needed.
- The earlier desktop app (5.0.6) offers this one as an update when it is ready for you, and your projects come along. On Windows the new app installs beside the old one: keep the old one until the new one shows your projects, then uninstall it.
- Beside the licence, the app carries the notices and licence texts of everything it is made with, Qt and the browser engine among them.

**Each lane and each instrument can have its own notation**: a song no longer has to be written in one tuning system throughout, and a drum kit's notes now read as the drums they play.

- Right-click a lane's header in the Timeline and choose Notation… to write that lane in a notation of its own; an instrument has a Notation group at the bottom of its General tab (Options for a layered instrument or an FM rack), which goes with it onto any lane. A note follows its instrument's notation, else its lane's, else the song's.
- Typing, Ctrl+←/→ and the mouse wheel use the note's own notation, and Transpose moves each note by its own notation's degrees. Retune… moves only the notes written in the song's notation.
- A new notation, General MIDI drums, writes each drum key as its drum, five characters at most: `Kick1`, `Snar1`, `HHCls`, `Crsh1`. Every drum kit from a soundfont or a MIDI file uses it by itself, in projects you already have too; choose The lane's or the song's on the kit's Notation group to go back.
- The Notation Maker can name the notes of a notation with no period outright: Spelled names gives each degree a field of up to five characters, and General MIDI drum names fills in the ones on drum keys, for a kit laid out your own way.
- The Notation Maker's accidentals now include the sesquisharp and the sesquiflat (one and a half sharps or flats), and its list shows each accidental as the grids draw it.
- Older versions open these projects as before, showing every note in the song's notation, and keep the settings when they save.

**Mini Mode: the whole song at a glance**: the Timeline's Cells button has a fourth step, Cells: mini, which shrinks every row to a few pixels and draws each lane as the contour of its melody.

- Each row also gets a mark for each column it writes — key-offs and the other markers, volume, panning, effects — in that column's colour, and each cue's number stands at its first row.
- It is for looking: a click moves the cursor and the wheel scrolls, and typing waits until you step back to a wider cell.
- A right-click on the Cells button now steps back a width, as a click steps on.

**Lyric instruments can sing gibberish**: a syllable of the lyrics can leave its sounds to be drawn — `*` a whole syllable, `(` its onset, `)` its coda — so a voice sings words that sound like a language and are not one.

- Write `*` for a syllable drawn whole, `(` for a drawn onset and vowel, `)` for a drawn vowel and coda, or put the brackets around a vowel of your own: `(a`, `ka)`, `(a)`. They mix freely with written syllables, in IPA or X-SAMPA, and are on the IPA keyboard under Drawn.
- The draw is not a dice roll each time: the same lyrics sing the same syllables every time and on every computer. Draw shows which draw the lyrics sing, Draw again draws every mark anew, and undo brings the last draw back.
- Editing one syllable leaves the others' draws alone, and writing a vowel into a `(` keeps the onset it drew.
- A new lyric instrument now starts with three lines of gibberish, most of it drawn, instead of a lone [la].
- Motif's `lyrics` read the same marks, with a `seed` for the draw.

**Exported instruments have a home**: the File view has an Instruments tab, and Export… in the Instruments view now saves the chosen instruments there as a pack instead of downloading it at once.

- A pack can carry a name, a copyright notice and a message of its own, filled in as you export it. They belong to the pack, not to the project it came from, and loading a pack never changes a project's own.
- From the tab, Import opens the instrument picker on a pack for the open project, ⬇ downloads the .tsii to share, and each pack takes a note of your own, as a soundfont does. Add pack… brings in .tsii files from your disk.

**A scope in every lane header**: Scope in the toolbox shows each lane's own waveform in its header, to see what a lane is really playing.

- It is the lane's sound as the mixer adds it up — its note, a layered instrument's other layers and the notes it left ringing — drawn sample for sample and scaled to fit.
- The trace is lined up on a rising edge, so a steady tone stands still; the small triangles mark where, and the wheel or a drag across the scope moves them.
- A sound with several rising edges a cycle keeps to the same one from moment to moment, and the scale eases down as a note decays instead of jumping to fit; opening another song clears the scopes and puts their triangles back in the middle.

**OPL instruments can become FM racks**: Convert to FM rack on the OPL tab rewrites an OPL instrument as an Easy Mode FM rack of sample operators, in its own slot, so the patch can be taken further than the chip goes.

- Each chip operator keeps its waveform, multiple, level, envelope and vibrato, and the connection and the feedback carry over; the instrument's own envelopes, filter and the rest move onto the rack. One undo step brings the OPL instrument back.
- The chip's key scale level and rate are kept as they are at middle C, and its tremolo is left out; the app says so when an instrument used them. The snare, cymbal and hi-hat, which are made of noise, cannot be converted.

**Notes as Amiga periods**: a new notation, Amiga periods, shows every note as the Amiga timer period that plays it (`%1AC` is C4), the numbers a ProTracker module stores.

- Type the period in hex in the note column; Ctrl+←/→ and the mouse wheel step it a period at a time. A pitch between two whole periods is yellow.
- A song in this notation exports to .mod with its periods exactly as written.

**Layered instruments sound where the pattern puts them**: a layered instrument whose layers have positions of their own no longer sweeps across the stereo field at the start of every note that the pattern pans.

- Fixed: with a pan in the panning column, a note on a layered instrument started each of its layers at the layer's own position and then glided to the pattern's within a few milliseconds; the pan reached the layers a tick after it reached the lane. They now start where the pattern says, each keeping its distance from the others.
- The same holds for `S $8xxx`, `X $eeaa` and `P $xy00` written on the note's own row.
- The lane headers' pan strip and surround dial, the master strip's Blobs and the Panner now show a mark for each layer of a layered note, where that layer sits and sized by how loud it is. They used to show one mark at the layers' average, which slid across while the layers faded in at different speeds although none of them moved. A muted lane shows no marks at all; its layers used to keep showing in the Blobs and the Panner.

**A button to switch an instrument's filter off**: the Instruments view's Filter group has Switch filter off, which sets the cutoff to off in one step and one undo, in either filter mode.

- The SoundFont cutoff slider now has an off stop past its highest frequency, as the ImpulseTracker one has always had at $FF, and its box reads off there instead of a frequency.
- Fixed: the Advanced tab's zone map, envelope cursor and play-position marks showed nothing for an instrument sounding as a layer of a layered instrument or an operator of an FM rack; they follow every voice that plays it now.
- The Advanced tab's per-zone overrides show their values in hex beside the boxes, as the instrument's own fields do: pan, note volume and the four vibrato settings.

**A steadier pitch plot**: the contour behind each lane now picks where its scale sits from the notes that come next, not from the one note that left it, so a passage that repeats is drawn the same way every time round.

- A figure that sweeps up to two octaves is drawn whole and unbroken, where it used to break at a different place on every pass; the contour breaks less often overall, on some songs half as often.
- When the scale does have to move, the break goes at the widest leap, where the part changed register.
- After a long rest, a phrase is placed by its own notes alone, so the same phrase looks the same wherever it comes in the song.

**Transposing a whole octave moves the octave**: a keyboard transposition that reaches a full octave's worth of steps (12 semitones, or every degree of the tuning once) becomes the next octave instead, so Oct 3−12 reads Oct 2 and Oct 3+12 reads Oct 4. At the top and bottom octave the transposition stays as it is.

**MIDI imports leave the first effect column free**: a note delay `S $Dx` from a MIDI import now always goes in the second effect column, so the first is free for your own commands. The song sounds exactly as before.

**Messages and questions no longer stop the page**: every message the app shows — "Nothing to clean up", a file it cannot read, a full table — and every question it asks — discarding unsaved changes, deleting rows, replacing a sample — is now one of its own dialogs, in the theme, instead of the browser's alert and confirm boxes.

- The rest of the page keeps going while one is open, the playhead and the meters included, and the browser's offer to prevent the page from creating more dialogs can no longer silence them.
- Fixed: discarding unsaved changes with the reload button asked twice, once in the app and once more in the browser's "Leave this page?"; the app's answer now stands.

**Korean text has a typeface of its own**: the interface now shows Hangul in Pretendard, which comes with Microtone, rather than in whatever font your system has — or as empty boxes where it has none.

- Only the Hangul and the Korean punctuation change face; everything else looks as it did, and a page loads just the part of the font holding the syllables it shows.
- The few Chinese characters the interface writes, such as 十二律 in the Shi'er lü keymap's name, come with it too.

**Scrollbars wear the theme**: every scrollbar in the app now has a thumb in the theme's own grey, running on the panel it scrolls, instead of the system's pale rail across a dark page.

- It holds everywhere: the views, lists, text boxes, dropdown lists and the documentation, in Chrome, Edge and Firefox. Safari already followed the theme.

**SoundFont imports follow the SoundFont specification's own rules**: bringing instruments in from a SoundFont, or converting a MIDI file through one, now works out how velocity sets each note's loudness and brightness, and which drum notes choke which, by the rules the SoundFont specification itself lays down.

- Fixed: some SoundFont instruments came in far duller at low velocities than the soundfont intends — seven of GeneralUser GS's, among them Synth Strings 2, Concert Choir, Baritone Sax and Chiffer Lead — because a velocity-to-brightness setting that the soundfont replaces for those sounds was still applied on top of their own.
- A choke group, such as the closed hi-hat cutting off the open one, now acts only within one drum kit: when a MIDI file changes kit, a cymbal from the old kit rings on instead of being cut short by the new kit's.
- Everything else imports exactly as before: every other instrument in GeneralUser GS, and in the thirty-odd other soundfonts it was checked against, comes out the same.
## Version 5.0.6 (2026-11-26)

**The desktop app gets ready for its successor**: a new Microtone desktop app is on its way, and this version prepares your projects and your copy for the move.

- The desktop app now also copies your projects, soundfonts and keymaps into a folder called Microtone in your home folder, where the new app keeps them; nothing is moved or deleted, and whatever you change is copied again while you work.
- When the new app is ready, the update banner says so and offers to move you to it; your projects come along.
- On Windows the new app installs beside this one: keep the old app until the new one shows your projects, then uninstall it.
- The new app needs macOS 13 or later; on macOS 12 this version says so and keeps working, without further updates.

## Version 5.0.5 (2026-11-17)

**MIDI import keeps drum kits in tune, uses up to 64 lanes, and can play through your own soundfonts**: a song that sends a pitch bend to its drum part no longer detunes the whole kit.

- Fixed: a MIDI file that sent a pitch bend on the percussion channel imported its drums detuned (by two semitones in one test file); a General MIDI drum kit is never bent, so those bends are now ignored.
- A busy MIDI song now imports with up to 64 lanes before any note is cut short to make room; a song that fits in 32 stays a 32-lane one.
- Import MIDI… now offers every soundfont in the File view's Soundfonts tab beside the built-in GeneralUser GS.

**Lengthen and Shorten the whole song**: the Timeline's row-number menu (beside Row highlights) and Project → Global Operations can now space every row of the song out, or keep every second (third, …) row, in one step.

- Lengthen song… moves every row to row × the factor with blank rows between, and nothing falls off the end of a pattern: a cue that no longer fits in one pattern becomes several.
- Shorten song… keeps every nth row and closes the gaps, merging cues back together, so a song lengthened and then shortened by the same factor comes back exactly as it was.
- Jumps and loops in the cue list still lead to the same music; the speed is left alone.

**A note can have its own fadeout**: `Z $Exxx` sets how quickly the note now sounding fades after it is released, without touching the instrument.

- `$xxx` is in the same units as the instrument's Fadeout field (`Z $E400` cuts the note a tick after its key-off, `Z $E000` never fades), and the next note fades at the instrument's own rate again.
- While such a note sounds, the instrument's General tab shows its fadeout in the Fadeout field, in the accent colour.
- Likewise, while `S $Apsd` gives an FM operator a vibrato of its own, the rack's FM and Easy tabs show it beside that operator.

**A lane's second effect column is remembered with the song**: showing or hiding it from a lane header's menu is saved in the project.

- Hide all leaves a lane you set to show its second effect column showing it; Show all and Hide all themselves are not saved.

**Kite notation reads more easily in the pattern grids**: the up/down tick moves into the small space before the note, so the accidental gets the two-character width every other notation's has.

- The Notation Maker's preview spells its degrees the same way.

- The notice that a project was converted to format 3 now also closes with a click anywhere.

**Up to four views at once**: once the screen is split, each half can be split again across the first split, for three panes or a two-by-two grid.

- A pane that has its half to itself shows a second split button beside its close button; Ctrl+Shift+F8 does the same from the keyboard.
- Every seam can be dragged and double-clicked to even it up; the seam inside a half moves only that half.
- Shift+F8 walks the keyboard through every pane, and closing one lets the others close up, each keeping its own view and scroll position.

**Narrow Timeline cells select by slot**: a block in the narrow cells can now cover just the note-or-effect field, the instrument, or the volume-or-panning slot, instead of always whole cells.

- A block over the field takes the notes and the effects of its rows, whichever each row is showing, and leaves the instruments beside them alone.
- Ctrl+A, Shift+click and the row numbers still select whole cells.

## Version 5.0.4 (2026-11-15)

**`K` and `L` volume slides move as far as the original song's did**: a fade under a vibrato or a portamento rises and falls at its proper pace again, and the grey volume ghosts in the Timeline show what you hear.

- Fixed: `K` and `L` (vibrato or tone portamento plus a volume slide) moved the volume only a quarter as far as `D` does with the same digit, so a fade-in under a portamento in an imported MOD, S3M, IT or XM barely rose; their step was not scaled to the 0…255 volume range.
- Fixed: the Timeline's grey ghosts for a slide used the song's starting speed when the speed was set on another lane, so a fade could look several times larger than it sounded; they now follow the speed and the pattern delays set on any lane.
- Songs with `K` or `L` volume slides sound different where those slides run; other songs are unchanged.

**Fine pitch slides glide instead of stepping row by row**: a slow bend or a vibrato written as a row of fine slides — the way imported SOP songs carry their pitch bends — now sounds as one smooth line, which is most audible on a sung lyric voice at a fast tempo.

- Fixed: a row of fine slides (`E $Fxxx`, `F $Fxxx`) juddered at the row rate; each row's whole step landed on its first tick and then held still. The step is now heard across the row and arrives by its end, while the effects that read the pitch still see it move at once.
- Fixed: on every row with a fine slide or a finetune (`S $2x`), the instrument's auto-vibrato, a vibrato and the pitch envelope dropped out for the row's first tick, which was heard as a small jerk.
- A fine slide on the row that strikes its note, on a one-tick row, or under an arpeggio or glissando is still heard at once.
- Songs with fine pitch slides sound slightly different as a result; other songs are unchanged.

**Enter and Space belong to the pane you are working in**: a button or control you clicked earlier no longer catches them when the view area is split.

- Fixed: splitting the view area with its button, then pressing Space, closed the pane again; the button kept the keyboard focus after its icon changed.
- Moving the keyboard to one pane now lets go of anything still focused in the other.
- Space no longer presses a focused button as well as stopping playback or toggling record, as Enter already did not.

## Version 5.0.3 (2026-11-14)

**Wide pitch slides bend smoothly instead of stepping**: a fast `G` portamento or `E`/`F` slide now glides through every tick, so a string bend sounds like a bend and not like a run of quick notes.

- Fixed: a fast tone portamento such as `G $0400` (three semitones a tick) — the kind a MIDI pitch bend becomes on import — sounded choppy; each tick's step landed almost at once and then held still, because the engine treated every wide move as a note change.
- A portamento that reaches its note in a single tick still lands at once, so a chain of quick portamento notes keeps its separate notes, and arpeggios and glissando still step.
- Fixed: every few ticks a vibrato or slide could jump the last stretch of its glide instead of moving through it, when a tick came out a sample shorter than the glide.
- Songs with pitch slides, vibrato or portamento sound slightly different as a result; songs without them are unchanged.

## Version 5.0.2 (2026-11-14)

**The desktop app plays its audio from a thread of its own, as the website does**: the engine no longer renders on the audio thread itself, so a heavy song or a busy computer is far less likely to make it crackle.

- The audio thread now only copies out sound the engine has already made; on Linux, a demo song took 13 % of it before and next to nothing now.
- The audio profiler (the audio badge) says where the engine renders: "its own thread (a render Worker), its audio sent as messages" in the desktop app.
- In a browser nothing changes: microtone.cc already rendered off the audio thread.

## Version 5.0.1 (2026-11-14)

**The audio badge opens the audio profiler in the desktop app on Linux and macOS**: clicking it now shows the panel there too, as it already did in the browser.

- Fixed: in the desktop app on Linux and macOS, clicking the audio badge did nothing; every click anywhere rewrote the badge's text, and those webviews drop a click when the text under the pointer is replaced between pressing and releasing.
- The same happened in Safari, which reads the page the same way.
- The badge's text now changes only when what it says does, so a click no longer makes it redraw for nothing.

**Wendy Carlos's alpha, beta and gamma scales join the tuning systems**: equal steps of 78.0, 63.8 and 35.1 cents, which divide no octave.

- **Carlos Alpha, Carlos Beta and Carlos Gamma** are new in the Project view's tuning list and the New Project dialog, with 16, 19 and 35 notes per "octave".
- Each repeats after a whole number of its own steps, a little wider than an octave: 1248 cents for alpha, 1212.2 for beta and 1228.5 for gamma. Ctrl+↑ and Ctrl+↓ move a note by that period.
- Notes keep the scales' exact step sizes in the tracker, so a note written in one stays on its grid across every period.

## Version 5.0.0 (2026-11-14)

**Microtone has a new engine: the same one, rewritten in C and run as WebAssembly, and faster in every browser.** Everything that makes sound goes through it: playback, jamming, every preview, audio export, stems and surround, Pattern to Sample and Motif builds.

- Playing a song takes less of the processor: measured on the demo songs, the engine is at least one and a half times as fast as before in Chrome, two and a half times in Firefox, and a little faster in the desktop app on Linux. A dense song that crackled on a slow machine has that much more room.
- Songs sound as they did. One thing is computed differently on purpose: the default (sinc) interpolation now reads its table at the nearest of 1024 positions below the playhead instead of blending two entries, which is where part of the speed comes from. The difference is some 70 dB below the music, under the noise of an 8-bit sample.
- The engine is the same bits everywhere now. It carries its own mathematics instead of the browser's, so a song renders to the identical file in Chrome, Firefox, Safari, the desktop app and the player libraries, whatever the machine.
- Microtone Touch and the desktop app run the same engine.
- The old JavaScript engine is gone rather than kept beside the new one, so the audio thread has about half as much code to load before the first note, and the `taudplay` library is a fifth smaller.
- The master strip's and the Mastering view's meters now run inside the new engine as well, and so does the mastering chain on a surround or ambisonic export, so every reading and every exported file comes out the same on every computer.
- The `taudplay` JavaScript library is version 5.0.0 and runs this engine too, with the API it had; `libtaudplay`, the C library, is no longer a port of the engine but its source.
- Fixed: a note whose pitch does not end in 0 in hex, which the built-in tuning systems now write, could fall into the gap between two keyboard zones of a sampled instrument and play its base sample instead; a zone, a layer's range and an operator's range now run through the whole of their last step.

**FM instruments are computed at 192 kHz inside, so a hard-driven patch no longer aliases.** A deep modulation makes partials far above what the output can hold, and they used to fold back into the audible range as tones that belong to no harmonic of the note.

- An FM rack now runs at four times the usual 48 kHz (the smallest whole multiple of the engine's rate that reaches 192 kHz) and is filtered down to the output: in a patch driven hard, the folded tones are more than 20 dB quieter than before. A gentle patch sounds as it did.
- Feedback loops close at that rate too, so an operator that feeds itself back changes its tone a little.
- An operator's own filter keeps the cutoff you set; an OPL or a PSG instrument used as an operator still runs on its chip's own clock.
- An FM instrument costs about four times the processor per operator that it did, so a song made mostly of FM instruments is heavier than before; songs without them are not affected.

**An instrument's pitches are as fine as its notes now: 65536 steps to the octave.** A detune, a keyboard zone's or a layer's pitch range, a fixed pitch, the pitch-pan centre and an FM operator's ratio are all held to the step, so they can sit exactly on a degree of the song's tuning system instead of up to 0.15 cent beside it.

- The pitch boxes count those 65536 steps, as the note column does: in hex (`$50000` is C4) or as a plain decimal number. Cents and ratios go straight onto the nearest step, so typing `5/4` lands within 0.002 cent of a just major third.
- A fixed-pitch layer or a fixed-frequency operator can sit below C0 (`−$10000` is an octave below it), and an operator's ratio can reach past eight octaves.
- The top of a pitch range is the last step inside it: a note name or a press of + or − takes the last of the sixteen steps its note word names, as before (`C-4` as a top is `$5000F`), and a typed step count is taken as it is.
- Reordering, duplicating or removing layers, operators and zones, copying or importing an instrument, renumbering it, and undo all keep each pitch's fine part with it.
- The chord maker's raw offset counts the same steps (`$10000` is an octave), and so does Find & Change's note: five digits, as the raw note column shows a note (`50000` is C-4).
- Transpose's raw mode counts them too, in one field instead of the two the tuning system's units need, with the cents it makes shown beside it.
- Bank cleanup, deleting a sample, deleting an instrument that a layered instrument uses, and giving an instrument a stereo sample keep the fine pitch of every zone and layer that remains; the keyboard-zone map and the range readouts draw and name the fine edges.
- Motif programs written in TML 2 keep their instruments' pitches this finely too: detunes, ratios, the ends of a range, an OPL partner's pitch and a waveform's tuning. Re-tuning writes its corrections to the same resolution and measures each note at the exact pitch the song plays it, so Huygens' Clock and Eighteenfold Euphonic DisOrder, rebuilt this way, sit closer to their tunings. A TML 1 program builds as it always did.
- A layer's detune and an operator's ratio show their exact value beside the cents in the same five-digit hex.
- Every pitch shown in cents reads to a thousandth of a cent — a detune, a layer in the chord stack, the chord maker's notes, the notation maker's degrees, Transpose's raw shift, the song's tuning — so two neighbouring steps never read alike, and a pitch on a whole note word reads as finely as the ones beside it (`$095C0` is 701.953 cents).
- In a TML 2 program, `word()` gives a note's pitch in the same steps, as a whole number: `word('C4')` is `$50000` in a format-3 song.
- The manual, the Note Effects reference and the Taud specifications now count pitch in 65536 steps throughout. Effect arguments are unchanged: a pitch slide or an arpeggio moves sixteen steps for each unit of its argument, as it always has.
- The same documents describe the pattern cell every project has — 8-bit volumes, a fine note, a full panning column, two effects — as the format, and the older, narrower cell after it as the legacy format.
- Fixed: the command palette's volume and panning hints, the Volume and Pan dialogs and the `M` hint still gave the old 0–63 ranges; they now give the ones every project has had since the previous release.
- The song's tuning base note stays a whole note word: its pitch always ends in 0.

**FM Easy Mode writes the whole multiplier into the operator's ratio.** ×3, ×5 and every other whole number to ×31 is within 0.002 cent of exact, on every kind of operator: an OPL or PSG instrument used as an operator takes ×3 as readily as a sine, which it could not before.

- An operator's waveform is no longer retuned to carry an odd multiplier. A rack made by an earlier version still plays as it did, and the next multiplier or detune you choose on its Easy tab moves the multiplier into the ratio.
- Fixed: the detune beside a multiplier would not go past 600 cents, as it was held to half an octave. It now takes any amount; one past halfway to the next multiplier is shown from that one, at the same pitch.

**The Timeline's narrow cells show a note as the full cell does, and the instrument on every row.** The two-slot and one-slot cells now open with the full cell's own note and instrument, so nothing in them reads differently from the cell they stand in for.

- Fixed: with raw notes on, a narrow cell dropped a pitch's first digit (`6AAB` for `56AAB`); it now shows all five.
- A row without a note shows its effect in the same five places, its letter narrowed to sit where a raw pitch's first digit does, so effects and raw pitches line up down the lane.
- The instrument is shown beside the note or the effect on every row. A row with an instrument and an effect but no note now shows the effect, where it used to show an empty note.

**The audio profiler is in the app: click the audio badge in the top bar.** It used to need a special address; now it opens and closes from the badge, in the browser and the desktop app alike, and measures only while it is open.

- It says where the engine runs (on the audio thread, or in a thread of its own that keeps a queue of audio ready), how much of real time the engine takes, the most voices it carried, how busy the audio thread is and how many dropouts there were.
- Its verdict tells a song too heavy for the computer from work held up by something else, and says what to do about each.
- With the engine in its own thread, the engine itself is now measured too; before, the profiler could only say whether the queue ran dry.

**The Keymap Maker plays from the keyboard.** While the dialog is open, the computer keyboard plays the layout in the picture, so you can try a scale before making it; typing a name or a number is left alone.

- Fixed: clicking a key in the Keymap Maker's picture that the layout in use does not have could leave its note sounding; the release went unheard.

**A new demo song: *Eighth Baffling Incongruity Theorem*, in eight-tone equal temperament.** Eight notes to the octave, in 8/8 over an eight-beat groove, played only on FM instruments whose overtones sit on the tuning's own steps, so chords that grind on an ordinary instrument hold still; the song plays some of them on a plain instrument too, to compare.

- Like the other Motif demos, it carries the program that composed it: open the Motif view to read it, change it and build it again.

## Version 4.10.0 (2026-11-13)

**Every project is now in format 3, and every note can be tuned to a 65536th of an octave.** Format 3's wider pattern cell used to be for surround songs only; now it is the format every project is written in, stereo ones included, and its note column carries four more bits of pitch: sixteen times finer than before.

- Opening a project saved in an older format converts it as it opens, with one short notice; the file itself is unchanged until you save. Its notes move onto the exact pitches of the song's tuning system, at most 0.15 cent away, so the notes already there and the ones you type next are one grid.
- The built-in tuning systems (31-TET, 53-TET, the Pythagorean and Shi'er lü tunings and the rest) are now stated at 65536 steps an octave, worked out from their definitions instead of rounded to 4096.
- Stereo, planar and spatial now only choose how the panning column reads: switching no longer upgrades the project or saves a copy, and a new project is format 3 whichever you pick. Every project has the 8-bit volume column and can show the second effect column.
- The note column has a narrow cell in front of it. With raw notes on, it holds the octave digit of the five-digit pitch ($50000 is C4, and raw entry takes all five digits); otherwise it is blank.
- The panning column is as wide as the song needs: two digits in a stereo song, three in a planar one, and the elevation and the angle in a spatial one.
- The Notation Maker and Scala import keep a notation's degrees at 65536 steps an octave; a notation that needs that is saved in a new version of the notation format, and one of whole steps is saved as before. The Notation Maker's cents fields work at that resolution too: hex is read as 65536-TET (`$095C0` is the fifth), cents and ratios land on the nearest of the 65536 steps, and − / + move one step.
- Find & Change, interpolation, harmonic transpose, Retune and copy and paste keep a note's fine pitch: Retune snaps onto a tuning system's exact pitches, not the old 4096-step ones.
- Volume envelopes go from 0 to 255 too, the volume column's own scale: a node can sit four times more finely than before. Instruments with the old 0 to 63 envelopes are converted when a project is opened or an instrument is imported, and sound the same to within a tenth of a decibel; MOD and Impulse Tracker export convert them back exactly.
- Fixed: changing a sample's loop in the marker editor moved an instrument whose default position was behind the listener round to the front; it rewrote the flag byte that holds that position's ninth bit.
- A metainstrument's layers, an FM rack's operators and the zones in Advanced Edit show their volume range in note volumes, 0 to 255, like the volume column. The file still keeps it in steps of four, so the low end reads the first volume of its step and the high end the last.
- The instrument panels read more of their numbers in the units you think in: detune in cents, every pitch range and the pitch-pan centre as a hex note word that also takes a note name like C-4, the sample pointer in hex, and in SoundFont filter mode the cutoff in Hz and the resonance and attenuation in dB. Each steps by what it stores: a degree of the song's tuning system, a semitone of cutoff, a decibel of resonance.
- Importing a module, a MIDI file or an AdLib song makes a format 3 project directly, at the resolution the source has: tracker volumes and pans no longer pass through 0 to 63, every note and MIDI pitch bend keeps its exact pitch, and instruments' volume envelopes are 8-bit. A module's volume 63 is now a shade under its 64, as the trackers play it, where it used to be the same.
- A command the import used to drop or delay because the row's one effect column was taken now goes in the second effect column: an XM or IT volume-column vibrato or tone portamento beside another effect, a SOP lane pan beside a pitch slide, a MIDI channel-volume change, an AdLib song's tempo change.
- MOD and Impulse Tracker export write a volume as the level the song plays at, so a module imported and exported again keeps its volumes exactly.
- MOD and Impulse Tracker export work on every project: what a module cannot hold, a second effect or a position behind or above the listener, is listed in the export's notes instead of stopping it.
- Motif: a TML 2 program builds a format 3 project unless its song says `format: 2`, with its notes at 65536 steps an octave and its volumes 0 to 255, its instruments' envelope volumes and layer volume ranges included. The language reference now describes TML 2 alone.
- The demo songs are written in format 3 now, their volumes in 0 to 255.

**Interpolate now ramps volume and panning slides and fine steps, not just set values.** Write a slide at each end of a block and the rows between get a slide whose speed changes row by row; the same goes for fine steps.

- Each kind ramps between its own: sets between sets, slides between slides, fine steps between fine steps, and nothing across the join between two kinds.
- A ramp can change direction: fine up 10 to fine down 30, or slide left 1 to slide right 1, passes through zero, and the row where it does is left empty.
- A single command of another kind between two of a kind, such as one volume slide between two volume sets or a tremolo between two vibratos, no longer splits the curve: the curve runs past it and leaves it as written.

**Follow now keeps the playhead in view in the Cues and Patterns views too.** With the **follow** lamp lit, the Cues view centres each cue as it starts, and a Patterns column centres the playing row.

- A Patterns column shows the playhead whenever the song is playing the pattern it shows, not only while you preview it.
- The song selector in the top bar is shown only when the project has more than one song.
- The Timeline and Patterns toolbox is laid out in groups: the Instruments panel, then what the grid shows (2nd FX, Cells, Keys, Pitch, Raw, Ghosts), then the tools that open a dialog (Panner, To sample, Retune), then Master, which now reads just "Master" and lights up while the strip is open, as Instruments does.
- The pitch plot is on by default; turning it off is remembered as before.
- The New instrument chooser's formant and lyric cards, and its layered card, no longer just grey out when the project has nothing to make them from: pressing one says what is missing.
- Fixed: a formant or lyric instrument made in a project whose pool holds only recordings with no steady tone was made with no voice to sing with; it is now sung from an OPL or PSG instrument if there is one, and otherwise you are told why it cannot be made.

## Version 4.9.0 (2026-11-09)

**The Timbre designer: a small sound designer for FM racks that knows the song's tuning.** Design timbre…, on the FM and Easy tabs, builds a sound out of sine partials — how many, how bright, held, struck or plucked, and where it should sound best — and writes it as an Easy Mode rack, every partial with its own decay.

- In a tuning with equal steps (8-TET, 31-TET, Bohlen–Pierce and the rest) it can put every partial on the tuning's steps, so two notes a step apart have overtones that meet instead of beating: chords of tunings that grind on ordinary instruments come out smooth. Smoothest goes further and moves a partial a step where that helps the tuning's simple intervals, but only where the gain is worth it.
- A picture shows how rough the sound is against itself at every interval across the period, against the plain harmonic sound, with the tuning's steps that came out smooth marked, the smoothest triad the sound makes, and every partial's step and level.
- Listen writes the sound into the rack and plays it, the root and then that triad; Cancel takes it back out, and Apply keeps it as one undo step. A rack not in Easy Mode is turned into one.
- Fixed: the Sethares measure in Harmonic transpose weighed two overtones by the product of their levels rather than the quieter of the two, as Sethares' own model does, so it underrated the roughness of quiet overtones.

**FM operators take every whole-number multiplier, exactly, and a phase.** The Easy tab's multiplier is now a ratio of the key's frequency, as on a DX7: ×1 to ×31 and octaves from ×1/256 to ×256, where it used to offer octaves only.

- ×3, ×5, ×7 and the rest are exact: a ×3 modulator stays locked to its carrier for as long as the note rings, which a ratio typed in cents could only come within a hair of. Existing racks sound as they did; their octave multipliers now read as ×2, ×4 and so on.
- Every operator has a phase slider, on the Easy tab and the FM tab: where in its cycle the operator starts each note, from 0 to just under 100%. A modulator starting at the top of its wave colours the attack differently from one starting at zero, and two carriers at the same pitch add up or cancel.

**The Keymap Maker: a keyboard made from a scale.** Keymap Maker…, at the top of the Keymap tab's layout list, makes a layout from a scale: laid out like a piano, with the scale on the white keys and a black key in each of its large steps, or with every key a note of the scale and the notes outside it left off the board.

- Pentatonic (major or minor) and heptatonic scales in all seven modes, from Ionian to Locrian, are built on the tuning system's own fifths. MOS scales take any pattern of large and small steps, with the two step sizes and the mode of your choice, including patterns that repeat within the octave, such as 4L 2s, or 12-TET's augmented (3L 3s) and octatonic (4L 4s) scales. A MOS can repeat at the tritave or the fifth instead of the octave, such as 6L 3s⟨3/1⟩, which at 2:1 is 15 equal steps of the tritave.
- Make it for the song's own tuning system and it is written in that tuning system's degrees, exactly; whatever the tuning system cannot play is greyed out. Make it for any tuning system and it is written in semitones, like the Double-Deck pianos, and plays the nearest note wherever it is used. A MOS there names the equal tuning its step sizes make, such as 17-TET for 5L 2s at 3:1.
- As a piano, the rows pair up into two keyboards, white keys below and black above, just like Double-Deck Piano 12: the major scale made this way in any tuning system IS Double-Deck Piano 12. It works for every MOS scale too, a black key in each large step; where a sharp and a flat are different notes (C♯ and D♭ in 31-TET) you choose which the black keys play.
- You choose the tonic, how far apart the rows are (an octave, or carrying on so that no note repeats) and which rows to use. A picture of the board shows what each key will play, and you can click a key to hear it. The result is saved as a new layout of your own.

**The Notation Maker can repeat a notation at the fifth**: a 3/2 button sits beside Octave and Tritave, for equal divisions of the fifth and other scales that repeat every 3/2 rather than every octave.

**The two-row Piano keyboard is retired, and Microtone now starts on Double-Deck Piano 12**: two pianos, one above the other, with the lower one's white keys on Z to / and the upper one an octave higher on Q to P.

- The lower piano's black keys are S D, G H J and L ;, the upper one's are on the number row; A, F and K play nothing.
- If Piano was your layout, the keyboard now comes up on Double-Deck Piano 12. Layouts of your own are untouched.
- Fixed: opening a 12-TET song switched the keyboard to Double-Deck Piano 12 whatever layout you had chosen; it was tied to 12-TET, and as the default it is now tied to no tuning. Double-Deck Piano 24 still comes up with 24-TET songs.
- Fixed: embedding the layout you were playing in a project could swap the keyboard to a layout tied to the song's tuning; a project's own layout now always comes first, as the manual says.
- Because the new layout takes the bottom row, key-off, cut, fade, fast fade and the interrupt marker are now Shift+Z, X, C, V and B on the note column, and mute and solo are Shift+M and Shift+N. A layout that leaves the bottom row free (Octave rows, Chromatic run, or one of your own) keeps them on the plain keys, and the ' key still writes your chosen sentinel without Shift.
- On the note column, . now plays a note; Delete and Backspace still clear the cell.
- The half-sharp keys Q, R and I went with the old layout; Double-Deck Piano 24 has a whole piano of quarter tones on its upper rows.

**The Double-Deck pianos follow the song's notation**: in any tuning, each key now plays the note nearest to where it sits on a piano.

- Before, on any tuning other than their own (12-TET and 24-TET), the two Double-Deck layouts played a plain run of the tuning's notes, one key after another, so in 31-TET they no longer looked like a piano at all.
- Double-Deck Piano 12's upper deck is now an octave above the lower one in every tuning, and Double-Deck Piano 24's two decks a quarter tone apart, landing on real notes wherever the tuning has quarter tones.
- On 12-TET and 24-TET every key plays what it always did.
- Shift+Alt+← and → now move these layouts a semitone at a time.

**Closing a split pane takes one click in the Linux desktop app**: the close button on the pane you are not working in now answers the first press.

- Fixed: in the desktop app on Linux, closing the other half of a split view needed two clicks; the first click moved the focus to that pane and redrew the button's icon under the pointer, and the Linux webview drops a click when that happens. The icon is now redrawn only when it actually changes.

**18-TET, 36-TET (Kite), 72-TET (Kite) joins the tunings**.
- The chord maker offers it the same chords as any equal tuning of its size, higher-limit and extraclassical ones included.
- In Microtone Touch it plays on the degree-run keyboard whichever layout you choose, as 24-TET does: its fifth is 12-TET's, so Wicki–Hayden, Bosanquet and the harmonic table would reach only every third note. **72-TET is not provided as it's impractical for finger-tapping.**

**A new demo song, Eighteenfold Euphonic DisOrder, in 18-TET and 18/8**: open it from the welcome screen's Demo songs, or File → Demo songs….

- 18-TET is famously bad at the harmonic series and has no usable perfect fifth, so the piece is built on arto and tendo chords, which in 18-TET come out as accurate septimal harmony, over the eight-note oneirotonic scale.
- Every bar holds eighteen eighths and eight even beats at once, an 18:8 polyrhythm; each section groups the eighteen its own way (2+2+3+2+2+2+3+2, 4+4+3+4+3, 5+4+5+4).
- Like Huygens' Clock, it is built by a Motif program that travels inside the project, and this one shows off the newer parts of the language: only the theme is written out, while the second theme, the bass lines and a counter-melody are composed from the chords by `chord_line`, the flute harmonises whatever the lead plays, and the reprise and the closing runs are the theme moved, reversed, mirrored and stretched.
- The vibraphone's echo is a mixing chain timed to land exactly one of the eight beats later.
- The Project message explains the piece bar by bar; open the Motif view to read the program, change it and build it again.

## Version 4.8.3 (2026-11-08)

**The tape delay's ping-pong can start on the right**: in an instrument's mixing chain, Ping-pong now offers Off, Left first and Right first.

- With Right first the echoes go right, left, right, left — the mirror image of the left-first ping-pong, which is unchanged.
- In Motif, a `tape_delay` takes `ping_pong: "right"` (and `"left"`, the same as `true`).
- Older versions of Microtone play a right-first delay starting on the left.

**The panner's buttons answer every click in the Linux desktop app**: Lane, Column, Place, Target and Slide now write their command each time you press them.

- Fixed: in the desktop app on Linux, the panner's command buttons only worked now and then; the panner rewrote their labels on every screen refresh, and the Linux webview drops a click when the text under the pointer is replaced between pressing and releasing the button. Labels now change only when the position does.

## Version 4.8.2 (2026-11-08)

**Lyrics stay in step when you play from the middle**: a lyric instrument now sings the same syllables whether you play the song from its start or from any row.

- Fixed: playing from a row between a sung note and the glide (`G` or `L`) that carries it on made a lyric instrument sing the rest of its lane one syllable early; with nothing sounding, the glide started a new note on the next syllable instead of carrying on the one it glides. It now sings the syllable it glides, as it does when the song plays through.

**Envelopes can be copied and pasted**: every envelope editor has Copy and Paste buttons, so a shape made once can go on any envelope of any instrument.

- Copy takes the nodes together with the sustain, loop and carry settings; Paste puts them on the envelope you are looking at and switches it on, in one undo step.
- Ctrl+C and Ctrl+V do the same while an envelope is on screen.
- A volume envelope pasted onto a pan, pitch or filter envelope, or the other way round, is rescaled to fit its range.
- Works between instruments, in Advanced Edit's patch envelopes, and from one Microtone tab or window to another.

**New formant and lyric instruments start without a click and hand over gently**: they now begin with a 4 ms volume rise, held by the envelope's sustain, and a new syllable releases the one before it rather than cutting it.

- Their Duplicate Check Action is now Key-off: when the next note arrives on the lane, the old syllable is released, so its final consonant starts while the new syllable begins, until its fadeout ends it.
- Instruments already in your projects are unchanged.

## Version 4.8.1 (2026-11-07)

**Fadeouts are smooth now**: a note fading out after a Note Off, a Note Fade or a New Note Action no longer clicks on its way down or at its end.

- Fixed: sounds fading through their instrument's fadeout crackled as they faded and clicked as they ended; the level dropped once a tick in a single step, and the note was cut off at whatever level its last step had left it, so a fast fadeout ended with a loud click.
- The fade now glides smoothly across each tick, and a note ends once it has reached silence, so each fade lasts one tick longer than before.
- Songs whose instruments use a fadeout sound slightly different at each note's tail; songs that never fade a note are unchanged.
- Fixed: the upper layers of a layered instrument clicked when the next note cut them (New Note Action Note Cut); they now fade out together with the first layer.
- Fixed: Duplicate Check's Note Cut clicked on every instrument except formant ones; the old note now crossfades into the new one.
- Fixed: `S $70` (cut the lane's past notes) clicked; the notes now fade out quickly instead of stopping dead.
- Fixed: very busy songs clicked when more than 64 notes were left ringing and the oldest had to make room; it now fades out.
- `V` and `W` (global volume) glide to their new level instead of jumping, so a global volume slide no longer crackles.
- Muting, soloing and the lane faders glide over 2 ms, so muting a lane while it plays no longer clicks.
- In 3D songs, elevation changes (`X`) glide like azimuth changes already did.

**SoundFont filters sweep smoothly**: an instrument whose filter is in SoundFont mode now glides to each new cutoff and resonance the way FluidSynth does, so filter envelopes and cutoff changes no longer zipper.

- Fixed: resonant SoundFont-style filter sweeps had a buzzy, stepped edge; the filter jumped to its new setting once a tick, where FluidSynth moves it a sample at a time.
- Instruments imported from SoundFonts with a filter envelope sound slightly smoother as a result; tracker-style (ImpulseTracker) filters are unchanged, as on the originals.

**With the view area split, the Mixing tab's monitors draw in both panes**, each for the instrument that pane shows.

- Fixed: with the Instruments view's Mixing tab open in both panes on two different instruments, or two instruments with the same chain, the first pane's levels, gain reduction, spectrum and goniometer drew nothing, playing or not; the two panes took turns aiming one shared meter, and the second pane always won.
- Each pane now meters its own instrument, the live curves in the equipment's own panels included. Two instruments sharing one bus show that bus in both panes.

**The goniometers keep a transient on the dial**: their automatic gain now drops as soon as something loud arrives, and still takes its time coming back up.

- Fixed: in the master strip's and the Mastering view's goniometers, the first moments of a loud attack after a quiet passage were drawn past the rim and lost, because the magnification came down as slowly as it went up.
- Leaving the Mixing tab in one pane stops only that pane's metering; the other pane's monitors carry on.

## Version 4.8.0 (2026-11-07)

**Transpose can follow the key**: in its new Harmonic mode the first note moves by the interval you give, and every other note moves the same number of steps along the scale it is in, so a third stays a third — major or minor as the key decides.

- Choose *Harmonic* under **Mode** in any Transpose dialog: the Patterns tab's, the Note column's in the grid's right-click menu, and the Project tab's song-wide one. In C major, moving C up to E takes D to F rather than F♯, and B to D.
- You never pick the scale: it is read from the passage and from everything sounding with it in the other lanes. A melody that fits C major and G major alike is settled by the accompaniment (D goes to F over an F, to F♯ over an F♯), and over the E7 in A minor the seventh is G♯, not G.
- Modulations are followed: a song that moves from G major into A-flat major is transposed in each key in turn, and a short chord-scale detour is followed without taking over the rest of the passage.
- The reading is the same whatever you select, and a part that ignores the key — a pitched hi-hat held on one note through both keys — does not sway it. A note that bends into the next keeps its exact distance from it.
- It works in every tuning: major and minor (harmonic and melodic too), scales built on a chain of one interval (meantone in 19-, 31- or 17-TET, porcupine, Bohlen–Pierce's nine-note Lambda), the maqamat Rast, Bayati, Saba, Sikah and Hijaz wherever the tuning has neutral steps, slendro and pelog. Melodic minor and Rast take a rising note in their ascending form and a falling one in their descending form. With the Raw notation the scale is the set of pitches the song plays.
- Notes outside the scale (passing notes, blue notes) can keep their offset from the scale degree beside them, move with that neighbour, snap onto the scale, or move by the exact interval.
- *Avoid clashes with the other lanes* lets a scale step that would grind against what sounds with it on a strong beat become a nearby chord tone, or the exact interval, instead. The first note always lands where you asked.
- A notice afterwards names the key or keys it read and how many scale steps the first note's move made. A move the passage's scale cannot make, such as a semitone up in C major, is carried out as an exact shift, and the notice says so.
- Key-offs and percussion instruments are left alone, as in Chromatic mode, and the whole transpose is one undo step.

## Version 4.7.4 (2026-11-06)

**With the view area split, a first click into the other pane's text boxes types there**: the box you click keeps the keyboard.

- Fixed: with two panes open, the first click into the Lyrics tab's lyrics, in the pane that did not have the keyboard, let go of the box again at once, so it took a second click to type; handing that pane the keyboard drew its view again, replacing the box under the click.
- Fixed: the same with an instrument's name and the Instruments view's other boxes, and with the Project and Samples views' fields.
- Handing the other pane the keyboard — a click in it, or Shift+F8 — now leaves what it shows as it was, instead of drawing it again.

## Version 4.7.3 (2026-11-06)

**A pattern can nasalise a formant instrument's vowel, r-colour it and end the word on cue**: the new `S $9xxx` command says what `S $Afgr` cannot.

- `S $9002` nasalises the note's vowel, `S $9001` r-colours it, `S $9003` does both and `S $9000` neither — whatever the instrument says. On the note's first row it is the note's from the very start, so the consonant before a nasal vowel already lowers the velum; later in the note the vowel glides there over its glide time, as it does for `S $Afgr`.
- `S $9010` to `S $9013` also move into the coda now, with the key still held, and hold its consonant until the key is let go: "nal" goes on singing its [l], "nan" hums its [n], a [t] holds its closure and bursts on the key-off.
- `S $91xx` sets how long this note's glides take, in steps of 2 ms, in place of the instrument's Vowel glide; a glide already under way finishes in the new time.
- While the song plays, the Formant tab shows what these commands gave a sounding note in the accent colour: on the Nasalised and R-colouring buttons, in the Vowel glide field, and as the commands under the vowel chart. The pattern grid colours each part of the command, and the effect palette lists it.
- Changing a formant note's instrument mid-note now glides its nasalisation and r-colouring to the new instrument's along with the vowel, instead of switching them at once.

## Version 4.7.2 (2026-11-04)

**Motif writes tunes and bass lines from chords**: give `chord_line` a chord progression and a range, and it makes a line over it — a melody, or a bass.

- Each note is first drawn at random from what its chord allows, then the whole line is smoothed into the most singable one that keeps the most of that material: steps rather than leaps, a leap answered by a turn, notes outside the chord only as passing or neighbour notes, and the line kept in the middle of its range.
- Say how many notes each chord gets (`per`), and whether it is a melody or a bass (`role: "bass"` takes the chords' roots and leaps more freely). `start` and `end` fix its first and last notes, and `scale` the notes it may pass through — otherwise the progression's own notes, so it works in any tuning.
- Write the melody first and give it to the bass as `against`: the bass stays below it and avoids parallel octaves and fifths with it.
- Like every random choice in Motif, the line is keyed to the song's seed and to a name you give it, so it comes out the same every build; `variety` makes it freer, or at 0 the smoothest line there is.

**Motif songs can sing words**: give a formant instrument `lyrics` and it becomes a lyric instrument, singing them one syllable a note.

- Write the lyrics in the IPA or X-SAMPA, as one string or a list of them; Motif reads each syllable as the Lyrics tab does, and the build stops at a syllable it cannot read and names it.
- `towards_median`, `consonant_lengths` and `syllable_lengths` time the consonants the way the Lyrics tab's sliders do.
- A lane sings the lyrics on from note to note. The build writes the instrument number only where the lane comes to the instrument, since a number there would start the lyrics over. Give a refrain its own lyric instrument, and it sings from its first syllable every time the lane turns to it.

**The Motif Language reference covers every builtin argument by argument**: each builtin now has an entry of its own saying what it returns, and for each argument its type, its default (or that it is required), the values it accepts and what it does.

- The kinds of value builtins take — rows, pitches, volumes, effects, music, chords, directions, random keys — are defined once at the start, with their ranges, and every entry names them.
- Two builtins the reference left out are in: `bar_of` (the bar a row lies in) and `row_in_bar` (where in its bar). The cell record that `cells`, `cell` and `follow` give is spelt out field by field, and the TML 1 forms of the list builtins have their own table.
- Each argument is listed under the name it really has, so naming one in a call (`slice(xs: …)`) works as written.
- Fixed: a melody's `vib:` accepted a vibrato speed or depth above 255 (or below 0) and wrote a different vibrato from the one asked for; it is now an error, as it already was for `vibrato`.

**The interface's typeface now comes with Microtone**: Open Sans is served by the app itself instead of fetched from Google Fonts, at exactly the widths the interface is designed in.

- Fixed: in the desktop app on Linux, every label, button and tab was drawn in full-width Open Sans instead of the narrower cut the interface is laid out for, because Google Fonts sent that system's web view a different set of fonts than other browsers get.
- The desktop app shows its interface typeface offline too.

## Version 4.7.1 (2026-11-04)

**Solo and mute work on every lane of a 64-lane song.**

- Fixed: in a 64-lane song, soloing a lane left lanes 33 to 64 playing; the player only reached the first 32 lanes' mutes.
- Fixed: muting any of lanes 33 to 64 (clicking its header, or M on the Timeline) silenced lane 32 instead, and soloing one of them soloed lane 32.
- Notes still ringing out from a muted lane (its new note actions, a layered instrument's layers) fall silent with it on those lanes too, as they always did on the first 32.

## Version 4.7.0 (2026-11-04)

**Lyric instruments sing words**: give a formant instrument lyrics, and it sings them one syllable a note, so a melody written with one instrument number sings its text.

- **Meta… → Lyric instrument** makes one, and **Sing lyrics…** on a formant instrument's Formant tab turns that one into one. Its new **Lyrics** tab takes the words in IPA or X-SAMPA, one syllable a note, separated by spaces, full stops or hyphens — *de.zi.de.zi gim.mi* — with an IPA keyboard under the box for the symbols a typing keyboard has not got.
- A note with the instrument number sings the first syllable; every note after it without one sings the next, and after the last the lyrics start over. Tone portamento (G, L) keeps singing the same syllable as it slides, Q says it again, and each lane keeps its own place — playing from mid-song finds it too.
- A syllable without a vowel holds its consonant, so *n* is a hummed [n̩]; [ɚ], [ɝ] and the ˞ mark r-colour a vowel.
- **Towards the median** draws every syllable's way to its vowel towards the lyrics' median, from 0 (as spoken) to 100 (all alike), shortening the long and lengthening the short, so the vowels land on their notes as evenly as you like. The noise each consonant hisses with is the best the instrument's pool range has, chosen for it.
- Pick a run of syllables — on the syllable chips, or by selecting them in the lyrics — and give it a length of its own, such as an English line in a Korean song; each consonant's own length is there too, folded away.
- While the instrument sings, the syllable it is singing is lit in the lyrics and on its chip, and the lyrics box scrolls to keep it in sight.
- Typing notes into a pattern with a lyric instrument selected writes the instrument number on the lane's first note only, so the lyrics carry on; jamming one on the keyboard sings its lyrics on, a syllable a key.

**Pitch fields take cents and ratios**: type `700c` or `3/2` straight into a detune or an interval instead of working out its 4096-TET units by hand.

- Every field that holds an interval or a detune understands four spellings: a plain number in the box's own unit, `$100` or `0x100` for 4096-TET units in hex, `700c` for cents, and a frequency ratio such as `3/2`, `3:2` or `81/80` (a minus in front, `-5/4`, goes downward).
- That covers the instrument's Detune (Instruments view and its Advanced tab), a layer's or an FM operator's detune (FM and Easy tabs alike), an OPL drum's partner pitch, the chord maker's 4096-TET notes, and the notation maker's interval and degree cents — so a Bohlen–Pierce period is just `3/1`, and a just scale goes in a ratio at a time.
- Cents and ratios land on the nearest of the 4096 steps per octave: `3/2` becomes 2396 units, 701.95 cents.

**Duplicate, renumber and delete several instruments at once**: Select, at the foot of the instrument list, picks a set of instruments for those three actions to work on together.

- Click rows to pick them, Shift+click for a run, or All; Ctrl+click or Shift+click on a row starts picking without pressing Select first.
- **Renumber…** moves every picked number by the same amount — `+10`, `-2` — even when the run lands on itself, so a block of instruments makes room for another in one go.
- **Delete…** asks once for the whole set, and **Duplicate** picks the copies it makes. Each is one undo step.

**The Saturator in a mixing chain never leaves the sound off-centre**, so a Limiter after it no longer pulls the level down for an offset nobody can hear.

- It now takes out any constant offset itself, with the same gentle 3 Hz filter as the Mix tool's *Remove DC* — whatever the curve, the Bias, or a lopsided sample feeding it.
- Before, only the Tube curve or a non-zero Bias got this treatment, so a sample with an offset came through a Tape, Soft, Hard or Fold curve still offset, and the Limiter clamped on it.
- Chains with a Tube curve or a Bias sound very slightly different: their filter now sits at 3 Hz instead of 5 Hz.

**The envelope graphs follow a note you play on the keyboard**, not only the song: the playhead moves along the Vol env, Pan env, Pitch and Filter tabs while you audition the instrument.

- Fixed: playing a note in the Instruments view left the envelope's playhead where it was until you switched to another tab and back; the graph only redrew itself while the song was playing.
- Fixed: once a note fell silent its playhead stayed on the graph; it now goes when the sound does. The Zones tab lights the zone you are playing the same way.

**Esc closes every dialog again**, and a key pressed in a dialog stays in the dialog.

- Fixed: a dialog that opens on a dropdown or a number box, such as Retune, ignored Esc while a block was selected or selection mode was on; the box lost its focus the moment its ◄ ► buttons were added, so the key went to the pattern instead and cleared the selection.
- Fixed: in the same dialogs, Enter did not confirm, and a note key or Space typed before clicking into the dialog played the piano or started the song behind it.

**Microtone can now be licensed for a closed-source product**, beside the free licence it has always had.

- Building Microtone or one of its players into an app, a game or an instrument whose terms the GPL or the LGPL will not allow? Write to microtone@curioustorvald.com for a proprietary licence. Nothing changes for anyone else: the free licences stay exactly as they are.
- A proprietary licence covers the code and its English text, in versions already published under the free licence; there is no proprietary-only edition. Translations, demo songs and the fonts are not included.
- Contributions are now accepted under a Contributor Licence Agreement: you keep your copyright and your work stays free, and translations, songs and font changes need no agreement at all.

## Version 4.6.0 (2026-11-02)

**FM racks get fixed-frequency operators**, the *FIXED* mode of the Yamaha DX7: an operator can sound one note whatever key is played, instead of following the key at a ratio.

- The FM tab has a **Fixed** button beside every operator's ratio, and the Easy tab one in front of every multiplier. Switched on, the field takes a note — typed as `C-4` or as a word like `$5000` — and switching it off again keeps the note the row was showing.
- A fixed modulator puts the same formant, resonance or noise band on every key, which is how the DX7 made struck plates, vocal-sounding pads and drums that keep their colour while the melody moves.
- Fix operator 0 and the whole rack sounds at one pitch, like a drum; the other operators keep their ratios to the key that was played.
- The pitch range still decides which keys reach a fixed operator, as it does for a fixed-pitch layer.
- Motif programs can write one too: `fixed: 'A5'` on an operator, in place of its `ratio`.
- Racks made before this version sound exactly as they did.

## Version 4.5.1 (2026-11-02)

**Invert loop (`S $F0xx`) keeps its inversion when another note of the same instrument is still sounding.**

- Fixed: an inverting loop could lose its inversion part-way while a ghost note of the same instrument was still playing another sample from its key map; reading the inversion for that other sample threw it away.
- The inversion belongs to the loop it was written over: a note playing another sample of the key map plays that sample untouched, and the note doing the inverting keeps its sweep.
- A song in which no other sample of the instrument sounds while the effect runs plays exactly as before.

## Version 4.5.0 (2026-11-02)

**Retriggers can follow the New Note Action**: the Instruments view's Note actions have a new **On Retrigger (effect Q)** row, so a `Q` roll can leave each stroke ringing under the next instead of choking it.

- **Note cut**, the default, restarts the note in place, as `Q` always has.
- **Follow NNA** treats every retrigger as a new note: the sound being restarted carries on in the background exactly as the instrument's New Note Action (or the lane's override) says — continuing, released, faded or cut.
- With Note Cut as the New Note Action, Follow NNA crossfades each retrigger into the next, which takes the click out of fast rolls.
- On a layered instrument each layer follows its own setting.

**Every setting on the Instruments view's General tab now explains itself**: hover over a label to see what the setting does to the sound.

- The auto-vibrato settings say what you will hear: **Speed** and **Depth** in wobbles a second and semitones, **Sweep (FT2)** as the time a note takes to grow into its full vibrato, and **Rate (IT)** as the same fade-in done ImpulseTracker's way, where a deeper vibrato takes longer to arrive.
- New Note Action, Duplicate Check Type and Action, and On Retrigger (effect Q) describe each choice, including that Follow NNA is Microtone's own and other trackers always cut.
- The envelope editors' **Sustain**, **Loop**, **Envelope present** and **Log timescale** buttons have tooltips too, on every envelope tab and in Advanced Edit.

## Version 4.4.0 (2026-11-01)

**Export to Impulse Tracker**: the File view's new **Export .IT…** saves every song as an Impulse Tracker module, keeping far more than a ProTracker module can — up to 64 lanes, envelopes, New Note Actions, filters, key maps, panning and most effects.

- Microtonal songs stay microtonal: each note is written as its nearest key, played by a copy of the sample tuned by what is left over, so a tuning with twelve notes to the octave plays from ordinary instruments and only keys played at two different pitches need a second one.
- A tuning other than standard pitch is kept by retuning every sample.
- Instruments that choose a sample by volume become one instrument per volume layer, while there is room for them.
- Layered, FM rack, formant, OPL and PSG instruments are recorded through the engine into samples, once per octave the song uses (once per key for a drum kit).
- SoundFont filters are converted to Impulse Tracker's by the frequencies they mean.
- Only a surround project or the linear-frequency slide mode stops an export; anything that will not come across exactly is listed before saving, and a module you imported comes back out as the same music.

**Imported Impulse Tracker songs play closer to the original**: instruments, pitch slides, panning and envelopes now read the module the way Impulse Tracker does.

- Fixed: an instrument with several samples played the wrong sample near each split, two keys off, and its topmost keys could pick up a sample it never had — the key map was read from the wrong place.
- Keys mapped to a different note now play that note, so an instrument that plays every key a step up, or holds a whole range on one note, sounds as written.
- Fixed: fine pitch slides (`E $Fx`, `F $Fx`) slid a quarter as far as they should in songs with linear slides, and extra-fine slides (`E $Ex`, `F $Ex`) four times too far in songs with Amiga slides; a run of tiny extra-fine slides now adds up to the same drift.
- Fixed: the default panning of instruments and samples was ignored, so everything started from the lane's pan; an instrument's own panning also wins over its samples', as in Impulse Tracker.
- Fixed: envelopes ran slow or fast in a song whose first row sets its own tempo, and a tempo slide on the first row (`T $0x`, `T $1x`) was taken for the starting tempo.
- Fixed: a vibrato depth set in the volume column was forgotten by a vibrato that carries on after it (`H $0000`).
- A channel left unused between two used ones now becomes an empty lane, so the lanes keep the module's channel numbers; a channel holding nothing but volumes is kept too.
- Samples that share one recording in the module now share it in the project too, instead of being stored once each.

**Imported ScreamTracker 3 songs slide the way ScreamTracker does.**

- Fixed: extra-fine pitch slides (`E $Ex`, `F $Ex`) slid four times too far; a run of tiny ones now adds up to the same drift.
- Fixed: modules saved by ModPlug Tracker or OpenMPT slid their pitches in fractions of a semitone rather than ScreamTracker's own steps — a header flag that means something else was read as a slide mode.

**Interpolate ramps every part of an effect on its own.**

- `S $Axxx` can now be interpolated, read the way the instrument playing it reads it: a formant instrument's vowel glides in openness, frontness and roundness separately; an FM rack's operator vibrato ramps its speed and depth, each operator on its own; a PSG instrument's auto-advance and level ramp as whole numbers, each register on its own.
- `8 $xyzz` and `9 $x0zz` now ramp the clipping mode too, instead of keeping the first row's.
- `X $eeaa` and `4 $eeaa` now travel the shortest arc between two directions, the way a `Z $0xxx` slide does, with every curve shape.
  - Fixed: a ramp across azimuth `$FF` → `$00` went the long way round the listener, and one between two points at the same height followed the line of latitude instead of the shorter path over the top.
- A ramp never writes a row that would mean something else — `8 $x000`, which only switches the clipping mode, or `$0000` on an effect that recalls its last argument.

**New patterns are numbered by lane**: *New pattern* in the Cues tab and the Timeline now gives a pattern the number **Renumber patterns** would give it, instead of the lowest unused one.

- On a lane that already has patterns, the new one takes the next free number after the lane's highest, so a renumbered song stays tidy as it grows: add a cue at the end and its new patterns land in their own lanes' runs.
- On a lane with no patterns yet, it starts at a round number after the lanes to its left (`0010`, `0020`, … or `0100` after a long lane), as Renumber would.
- A new pattern never lands among another lane's numbers; a lane with no room left starts a run of its own after every number in use.
- Over a block, each lane is numbered in cue order, one lane after another.

**Download a whole folder**: each folder in the File view's project list now has its own download button, which saves the folder and everything in it as one ZIP.

- The ZIP opens as the folder itself, with any folders inside it kept as they are; like Download all, it holds the saved copies, so save the open project first.

## Version 4.3.0 (2026-10-31)

**Folders for your projects**: the File view's project list can now be sorted into folders, and projects move between folders, and between this browser and your online projects, several at a time.

- **New folder…** makes a folder; folders are listed before the projects, each with a folder icon, and the path above the list takes you back up.
- **Select** brings out tick boxes and a bar for what is ticked: Move to folder… puts several projects in another folder at once (keeping any whose name is already taken there where they were), and Delete removes them all after one question. Done puts the boxes away.
- **Move online** uploads the ticked projects to your online projects and removes them from the browser; **Move to this browser** does the opposite, into the folder on show, freeing their online slots. Online projects can be ticked and deleted together too.
- A project open while it moves goes with it, so Save keeps saving it in its new place.
- Save As…, Import and Import MIDI… put the new project into the folder on show, and Download all keeps the folders in its ZIP.

**Envelope cursors follow every part of an instrument.**

- Fixed: the envelope graph showed no playback cursor for an Easy FM operator's envelope, or for a layer's own envelope inside a layered instrument, because playback was only ever reported under the layered or FM instrument itself; every operator and layer now draws its cursor while it sounds.
- The same goes for every envelope tab of an operator or a layer: volume, pan, pitch and filter.
- Notes still ringing on after a new one (New Note Action) now show their envelope cursors too.

## Version 4.2.0 (2026-10-30)

**Soundfonts of your own**: add any `.sf2` in the File view's new Soundfonts tab, and Instruments → New… offers it beside the bundled GeneralUser GS.

- **Converted in the background**: carry on working while a soundfont is made ready for the tracker; a bar in the tab shows how far it has got, and a notice in the corner of the window says when it is done, with a button that takes you back to it.
- **Leave a note on each soundfont** — what it is good for, where it came from. New… shows the note when you pick that soundfont, and opens on the one you used last.
- **Import… on the Instruments view can keep the soundfont too**: Save to library, beside Import, adds the `.sf2` you picked to the library while you choose its presets.
- **Download a converted soundfont** and add it again in another browser; it goes straight in without being converted twice.
- **Stereo sample pairs stay together** through the conversion, so an instrument imported in stereo keeps both channels the same length and on the same loop.
- **An ST chip marks stereo instruments** in the import lists — a soundfont preset built from stereo samples, or an instrument in a project or bank that plays one.
- A soundfont too large to convert in a browser (around a gigabyte) can be converted on a computer with `sf2taudify.py`, linked from the tab, and added afterwards.

**Soundfont instruments start on time.**

- Fixed: instruments with a short attack — FluidR3's pianos among them — came in late and soft, silent for a whole tick before rising, because the volume envelope moves once per tick and cannot draw a rise that short; an attack that would end within the first tick now starts at full level, and a longer one keeps its rise. Instruments already in a project keep the envelope they came in with: import them again for the new one.
- The Huygens' Clock demo is rebuilt with the fix.

**Microtone habla español**: selecciona «Español» en el selector de idioma para obtener una primera traducción de la interfaz. La traducción no está completa al 100 %; todo lo que aún no se haya traducido permanecerá en inglés.

**The translation workbench shows newcomers where to start**: a short guide opens the first time you start a new language — settle the glossary first, then work through the strings — and the Help button brings it back.

## Version 4.1.0 (2026-10-29)

**Mixing chains gain a transient shaper**: lift or soften the start of every note, and lengthen or shorten what rings on after it, however loud the note is.

- **The Transient shaper** sits between Dynamic EQ 1 and the compressor. **Attack** lifts or lowers a note's first moments and **Attack time** sets how long they last; **Sustain** lifts or lowers what rings on as the note decays and **Sustain time** how far into the tail it reaches; **Output** evens the level out afterwards.
- **One band or up to six**, split at crossovers like the compressor's, so a kick's click can be sharpened while its boom is cut short; each band has its own settings, picked with the band pushbuttons.
- **It hears notes, not loudness**: a soft note and a loud one are shaped alike, and a steady sound passes through untouched.
- **It shows what it does**: its graph draws the sound going in and coming out with each band's lift or cut above it, the Gain reduction monitor has a row for each band, and its Mix slider blends it with the dry sound for parallel shaping.
- Fixed: changing the compressor's number of bands put every crossover back at its default. Now a band added — to the compressor or the transient shaper — splits the top band (or the widest, when there is no room above the last crossover), a band taken away removes the top one, and the crossovers you set stay where they are.
- Fixed: dragging a slider in the Mixing or Mastering tab right after using a different one left an undo step for every movement of the drag instead of one; leaving the first slider ended the new drag's undo step as it began.
- **In Motif**, a chain takes `transient_shaper_1` with `attack`, `sustain`, `attack_time`, `sustain_time` and `output`, or a list of `bands` split at `crossovers`.
- A project with a transient shaper opened in an older version keeps it and saves it back, and plays the rest of the chain without it.


**Mixing chains gain an expander / gate**: turn down what is quieter than a threshold, gently or all the way, so hiss, spill and long tails go away while the notes come through.

- **The Expander / gate** sits first in the chain, after the input trim, and is both at once: between its **Floor** and its **Threshold** it pushes the sound down by the **Ratio** (1:2 makes each decibel under the threshold two), never further than the **Range**; under the floor it shuts, and stays shut until the level is back the **Hysteresis** above the floor, so it does not chatter.
- **No floor makes it a pure expander, a floor at the threshold a pure gate**; the floor never passes the threshold — move either one past the other and the other follows.
- **Attack**, **Hold** and **Release** set how fast it opens, how long it stays open after the level drops, and how fast it closes; its peak detector holds a low note's level steady instead of flickering with its waves, and an RMS detector is there too.
- **Key filter**: the gate can listen through a low cut and a high cut of its own, so the kick bleeding into a hi-hat cannot open the hi-hat's gate — the sound itself goes through unfiltered.
- **A threshold strip to drag**, reaching down to −80 dB, with the threshold and the floor as its two markers: the bar turns the accent colour while the level is under the threshold, the shut region under the floor is shaded, and the Gain reduction monitor shows how far it is turning the sound down. In Motif, a chain takes `expander`.

**Level and gain-reduction bars are ruled inside**, in the Mixing and the Mastering tab alike.

- Every horizontal level bar, gain-reduction bar and threshold-strip row carries a rule every 6 dB across the bar itself, the multiples of 12 dB firmer, so a reading can be taken off the bar without looking up at its scale.

## Version 4.0.0 (2026-10-28)

**Every instrument can now have its own mixing chain** — equalisers, dynamics, unison, saturation, tape delay, reverb and a limiter — saved in the song and heard wherever it plays.

- **The Mixing tab**, the last tab of every instrument, builds the chain: input trim, two equalisers, two dynamic EQs, a compressor of one to six bands, unison, a saturator, a tape delay, a reverb, a limiter and a mix tool, in a fixed order, the only choice being whether the delay feeds the reverb or the reverb the delay.
- **Instruments can share a chain's settings**: *Use chain…* puts an instrument on any chain of the project, and every control then moves for all the instruments on it. *Make independent* splits them again, and a chain left with nobody on it stays in the list until you save.
- **Separate mode or bus mode**: in *Separate mode* every instrument on a chain runs its own copy — a compressor on the kick never ducks the snare; in *Bus mode* they are summed into one group bus and the chain runs once over the sum, so one compressor glues a whole kit and the instruments share one reverb.
- **Chains have names**: type one into the field at the left of the chain's bar and the chain lists show it beside the number; unnamed, a chain is *Chain 3*.
- **Switching a piece on inserts it, switching it off bypasses it**: inserted equipment keeps its settings for good, and the delay, reverb, unison, saturator and compressor each have a wet/dry Mix slider across their titlebar. A piece not yet in the chain still shows its settings, and changing one inserts it switched off.
- **Every unit folds to its titlebar**, and the chain saves which ones are folded, so the project reopens as you left it; folding takes no undo step.
- **The units draw what they do**: the equalisers, dynamic EQs and compressor show the spectrum going in and coming out with their response over it — a dynamic EQ's and the compressor's as it moves — the saturator draws its transfer curve, and the unison shows where its copies sit and how far each is detuned.
- **A dynamic-EQ band is a sensor and an actor**: the sensor hears the level, the actor is the shelf or bell that moves, and besides its static gain each band has an **actor gain** that scales how far the dynamics move it. *Cut* / *Boost* are pushbuttons.
- **Bands are picked with pushbuttons** in the compressor and the dynamic EQs — one band's controls at a time, a lamp on each button saying which bands are on, and an **On** button for the band you picked.
- **Thresholds you can see and drag**: the compressor and the dynamic EQs show each band's level against its threshold — the part above it is what the band is acting on — and dragging along a row sets that band's threshold.
- **The tape delay can count in quarter ticks**, so its echoes follow the tempo — and bend like tape when the tempo changes — and the unison's detune and width each have an LFO that can follow the tempo and restart on every note, its waveform picked with pushbuttons that draw it.
- **The mix tool can remove DC**: a gentle 3 Hz high-pass, the one the Opus codec uses, takes out any constant offset before the rest of the tool.
- **Surround width**: in a surround song the mix tool's width and the Mastering tab's width now act on an ambisonic export and the binaural monitor too, widening or narrowing every direction against the scene's omnidirectional part the way stereo width does the side against the middle; speaker-layout exports still leave it out.
- **Four monitors on the instrument's own bus**: levels before and after the chain, gain reduction for every compressor band, dynamic-EQ band and the limiter, a spectrum with the chain's EQ curve over it, and a goniometer with its correlation, showing how far it magnifies a quiet instrument. Every spectrum is ruled in dB and reads out the frequency and level under a hairline cursor — the Mastering tab's EQ graph now too.
- **The Mastering tab has a Goniometer too**, beside Bit usage: the stereo pair before or after the chain, drawn by the master strip's CRT beam, with a correlation meter under it.
- **Surround songs keep their positioning**: the chain runs over the instrument's whole sound field, with the stereo-only controls set aside.
- A chain no instrument uses is kept while you work and dropped when you save; a project from a newer version with equipment this one does not know says so once, keeps it, and plays the rest of the chain.
- An FM Rack's operators and algorithm now share 250 bytes of the record rather than 252, which no algorithm the editor builds comes near.

**An FM Rack can now be built and played in Easy Mode**: forty presets, and operators with a level, an octave multiplier, a detune and an envelope each, wired by dragging.

- **Meta… → FM Rack starts in Easy Mode**: choose a preset and the rack makes its own sine operators, with no instruments to pick — so a project with no samples at all can have one. Switch Easy Mode off in the dialog to build one from your instruments as before.
- **The Easy tab** sits in front of the FM tab and shows the same rack. The preset can be changed at any time, keeping the operators' settings; the wiring can be drawn by hand, dragging an operator onto the one it should modulate, onto itself for feedback or onto OUT to hear it, or pressed into the routing grid beneath.
- **Each operator** has a level, a multiplier in octaves (1 is +1 octave, −1 is −1 octave), a fine detune of up to half an octave, and its own volume envelope in the usual editor, right below.
- **Feedback** is counted as on classic FM synths, 0 to 7, from none through π/16 up to 4π.
- **Output and Shared DSP…**: the instrument's level, and its envelopes, filter, fadeout and note actions, applied to the finished sound.
- **Any FM Rack can go into Easy Mode** from its Options tab, sounding as it did; one that uses ring modulation or inversion is told why it can't. An edit on the FM tab that the Easy tab could not show is held until you undo it or apply it and leave Easy Mode.
- **`S $Axxx` is now called Instrument Sound Control**, and an FM Rack takes it too: `S $Apsd` gives operator `p` a vibrato of its own for the note, at speed `s` and depth `d`.
- The FM tab's formula leaves out the round brackets that changed nothing, so `2[(0 + 1)]` now reads `2[0 + 1]`, and its diagram draws a ring modulation with one operand coming in from the left and the other from below, so wires meeting from the left always mean a sum.

**Songs can be saved as ProTracker modules again**: **Export .MOD…** on the File tab writes every song as a four-channel `.mod`.

- **A module you imported comes back out as the same music** — its samples, finetunes, volumes and loops, every note and every effect — so a `.mod` can make the round trip through Microtone, microtonal ones included.
- **Songs written here export too**, as long as they keep to what a module holds: four lanes of music, the Amiga period tone-slide mode, and ProTracker's own effects, tempos and speeds. Whatever is in the way is named in a dialog, with where it first happens, and anything that will not come across exactly is listed before you save.
- **OPL and PSG instruments become samples**, played once through the engine at the level they have in the mix and looped where they sustain; a sample pitched too high or too long for ProTracker is resampled by whole octaves.
- **Microtonal songs are written as raw Amiga periods**, the nearest the hardware can get to each note. ProTracker plays them, though its editor and some other trackers will not show them right, and the dialog says so.
- Each song of a project becomes its own module, and several come zipped together.

**A block of music can be rendered into a sample**, ProTracker's pattern-to-sample trick: **To sample…** in the toolbox, or *To sample* in the right-click menu, plays the block into a new sample and puts one note of it where the block was, freeing the lanes it took.

- **On the Timeline** it takes the selected block — Ctrl+A selects a whole lane, Ctrl+→ the lane beside it as well. **In the Patterns tab** it takes the selected rows, or the whole pattern when nothing is selected.
- **What you see is what is rendered**: the rows are played top to bottom as the grid shows them, with jumps, breaks and pattern loops left out, and every lane arrives at the block with the instrument, volume and effects it would have had playing the song from the start.
- **The sample replays at the level the block had**, triggered at full volume on a centred lane, and stays in tune in a song tuned away from A = 440. It starts at the block's first note and keeps the last notes' release.
- **It opens in the Sample Lab** before anything is imported, so you can listen to it, trim it, choose its rate, or make it mono, as with any recording.
- **The song's own commands stay**: tempo, speed, global volume, jumps, pattern delays and interrupts are left where they were in the cleared cells, and a lane whose next note leans on the instrument it was playing gets that instrument written in.
- **A chord stack becomes a layered instrument instead**: when the lanes always strike together, always the same chord, Microtone offers one layered metainstrument, each lane's instrument a layer at its interval, played on one lane, with nothing rendered at all.
- It takes two undo steps: the first Ctrl+Z puts the music back, the second removes the new instrument.

**Formant instruments learn twelve more consonants**, and the Formant tab shows the vowels a playing song has moved.

- **Breathy-voiced stops** [bʱ] [dʱ] [ɖʱ] [ɡʱ], released with a murmur of breath into the vowel as Hindi says them, and the aspirated retroflex [ʈʰ], in the consonant chart's *Aspirated* row.
- **[sʰ]**, the Korean ㅅ: its hiss, then a breath before the vowel, in a new *Aspirated fricative* row.
- **More affricates**: [c͡ç], [ɟ͡ʝ], [t͡θ], [d͡ð], [ɡ͡ɣ] and the glottal [ʔ͡h].
- **The vowel chart follows the song**: while it plays, every note of the instrument that `S $Afgr` has given a vowel of its own is a dot in the accent colour, with a dashed line to where it is gliding, and the vowels and their commands are named under the readout.
- **Lifting a piano key lets a syllable finish**: jamming a formant instrument on the computer keyboard, the key-off says the syllable's last consonant before the note stops, as a key-off in a pattern does; a syllable without one stops at once as before.

**Motif programs can sing, and mix their instruments**: a Motif song can declare formant instruments, their syllables typed in the IPA or X-SAMPA, and give any instrument a mixing chain.

- **Formant instruments in Motif**: `formant: { syl_ipa: "kʰa" }` sings [kʰa], and `syl_sampa: "k_ha"` says the same in X-SAMPA — onsets, glides, nasalised and r-coloured vowels, secondary articulations, unreleased codas and syllabic consonants such as a hummed [ŋ̍] are all written as the Formant tab spells them.
- Every setting of the Formant tab can also be given by name — the consonants (each with its own brightness and level), the vowel as a chart symbol or as frontness, openness and roundness, consonant length, size follows pitch, the reference note — each overriding the typed syllable.
- A formant instrument sings from a cycle of a waveform, a saw unless you name another, or from one of the program's OPL or PSG instruments.
- **Mixing chains in Motif**: `chain ROOM { … }` declares a chain that instruments share by naming it, in separate or bus mode, and a chain written straight into an instrument is its own; every piece of the Mixing tab is there, by the tab's own names, from the input trim to the mix tool.
- A setting outside the range the Mixing tab offers is an error that says the range, rather than being quietly clamped.

**Microtone can be translated in the browser**: the translation workbench at [microtone.cc/translation](https://microtone.cc/translation/) sets every string of Microtone and Microtone Touch beside its translation.

- **A glossary built from the strings themselves**: it finds the terms the English is made of and proposes, from the translations already written, the word each one is translated as; accepted terms are underlined in the English and checked in every translation.
- **Suggestions from what is already translated**: the nearest strings translated before, with what differs from them marked, and a search through every string.
- **Inconsistencies found for you**: the same English translated two ways, a placeholder, key name or "…" lost on the way, a glossary term not used, and translations whose English has changed since they were written, with the change shown.
- Work stays in your browser until you save, and saving gives you the language files to send in.
- **Opening Microtone with `?lang=debug`** at the end of its address shows every string as its name followed by the start of its English, so you can tell which string is which on screen; choose a language in the language picker to leave it.

**The Timeline can narrow its cells to watch more lanes at once**: the **Cells** button in the toolbox switches between full cells, two slots and one.

- **Two slots**: the first shows the note and instrument, or the effect on a row with neither, or the second effect on a row with none of those; the second shows the volume, or the panning on a row with no volume.
- **One slot** keeps only the first, and the header drops its lane-state row, so even more lanes fit.
- **Narrow cells can still be edited**: what you type goes to the column the slot is showing, and in an empty cell to the note or the volume. Moving up and down, the cursor goes back to the column you put it on whenever a row shows it.
- A narrow header shows the note playing where the pattern name was, a block selection takes whole cells, and the setting is remembered in your browser.

A project can be switched between 32 and 64 lanes from the **Lanes** selector on the Project tab.

- It changes every song at once and moves nothing: going to 64 adds 32 empty lanes, and Ctrl+Z switches back.
- If a song runs past cue 4096 (the most a 64-lane cue sheet holds), or still has patterns on lanes 33–64 when you go back to 32, a message says which, and nothing changes.

Imported tracker modules now play their volume slides, silent samples and repeated patterns as the originals do.

- **Fixed: volume slides in imported `.mod` and `.xm` files went wrong** — `A $F0` slid up once instead of on every tick, `A $Fx` and `A $xF` became fine slides, and `A $xy` with both digits set did nothing; the importer read them the way ScreamTracker reads its own volume slide.
- **Fixed: `5 $xy` and `6 $xy` with both digits set slid the volume down** in imported `.mod` and `.xm` files, where ProTracker and FastTracker 2 slide it up.
- **Fixed: a sample whose default volume is 0 played at full volume** in imported `.mod`, `.s3m`, `.xm` and `.it` files, because a stored 0 means "no default"; it is silent now until the song gives it a volume, as in the original tracker.
- **Fixed: a pattern played in several places of an imported `.mod`, `.s3m` or `.it` could recall the wrong slide, vibrato or other remembered value** — a command with a `$00` argument took the value from the pattern's first place in the song, and now takes the one played just before it wherever it is.

A stereo WAV export now comes in two bit depths, chosen in the **Export audio…** dialog: **Clean** and **Gritty**.

- **Clean** (the default) is 16-bit as before, now with a light dither, so quiet fades and reverb tails stay smooth instead of breaking into steps.
- **Gritty** is 8-bit through the Taud device's own noise-shaped dither — the sound of the format's player, and at 48 kHz exactly the bytes it plays.
- The Mastering tab's **Bit usage** panel counts the same dither, so its 16-bit reading still matches the file you export.
- The taudplay player library writes both, from JavaScript and from C.

Instruments can be saved as a `.tsii` bank: **Export…** at the foot of the Instruments list.

- **Choose what goes**: every instrument starts ticked, and unticking one leaves it out; a metainstrument always takes the instruments it is built from, and only the samples the chosen instruments play are written, so a bank of three instruments is the size of three.
- **Instruments keep their numbers**, so the bank still matches the project's patterns, and opening it over a project or importing from it brings back the same instruments, with their patches, names and mixing chains.
- Recordings in memory go with the bank unless you clear their box; the project itself is not changed.

Importing instruments keeps a metainstrument's building blocks out of the note column's way.

- **Fixed: importing instruments put a metainstrument's building blocks in `$01`–`$FF`**, where they crowded the instruments you play, whenever they were ticked as well (the picker's **All** ticks every row); they now always land in `$100`–`$3FF`.

Motif, Microtone's typeface, tells more of its letters and digits apart.

- **e, 5, 6 and 9 are more open**, their ends stopping further round the curve like C, G and c, so a 6 is not taken for a b or 0, a 9 for a q, a 5 for an S, or an e for an o — even in bold; G opens a little further too.
- **The capital D has a round bowl**, so it stands apart from both the square O and the narrow, oval zero — in the grid's `D-4` as much as in a hex field reading `0D`.
- **The z is as wide as the letters beside it**: Chivo Mono's was noticeably narrower than n and x, which left a gap in the middle of words like `nzn`.

**The Cues tab shows which lanes are playing**: a lamp over each lane number lights whenever a row with anything on it reaches the lane — a row a pattern ditto repeats included — and fades out, with a bar beside it showing the lane's volume.

**The pitch plot follows the pitch you hear**: a note under a tone portamento (`G`) is plotted where the slide still is, not where it is heading, and the curve climbs from there; a note with `E $Fxxx` or `S $2x` is plotted at the pitch it actually starts on.

**Renumber patterns now numbers them lane by lane**, so a pattern's number tells you which lane it belongs to.

- Lane 1's patterns take `0000`, `0001`, … in cue order, and each next lane starts from a round number: the next multiple of `0010` after a lane of up to 16 patterns, of `0100` after a longer one. If the numbers would run out, every lane rounds to `0010`, and failing that nothing is rounded.
- Blank patterns leave the cues: a lane that played one in a cue now plays nothing there — except where the blank row is what stops a vibrato or slide the lane's previous row left running, which stays, so the song sounds exactly as before.
- Imported songs (MOD, S3M, XM, IT, MIDI, MON, IMS and SOP) arrive numbered the same way, and a MIDI import no longer sets aside a blank pattern `0000`.
- The Project tab's song list counts the patterns a song actually plays, not its highest pattern number.

**Fill with effect…** in the right-click menu of a block of effect cells writes one effect, with its argument, into every cell of the block.

**HALT and HALT@ are one command now**: in the Cues tab's command popup, give HALT a row count to stop after that many rows (shown as `HALT·N`), or leave it empty to stop at the end of the pattern.

**On/off switches you can hit while listening**: the small tick boxes on the instrument panels are now pushbuttons with a lamp, and the mixing and mastering units go in and out on a flip switch.

- **Lamp pushbuttons** take the place of the tick boxes in the Mixing and Mastering tabs, the instrument editor (envelopes, flags, the OPL and PSG switches, a layer's *Fixed*), the keymap, the chord and notation makers, the panner, the sample editor and the top bar's *follow*: the whole button is the target, and its lamp lights green while the option is on.
- **Flip switches** put a piece of equipment in circuit or bypass it, at the right end of every Mixing and Mastering unit's titlebar and on every equaliser band (the Sample Lab's too): filled with the theme's colour while it is in, empty while it is out.
- In the chord maker, a note's on/off is now the button carrying its number.
- Fixed: the zoom − and + buttons, the icon buttons and *follow* sat shorter than the other buttons of the top bar; they all stand the same height now.

**Microtone has a product page at last**: [microtone.cc/about](https://microtone.cc/about/) says what Microtone is, what it costs and why you might not want it anyway, and the About box, the welcome screen and Microtone Touch's About link to it as *Why Microtone?*.

## Version 3.13.3 (2026-10-22)

The envelope graphs zoom with a two-finger pinch on a touch screen.

- **Pinch an envelope graph** to zoom its time axis about your fingers; sliding both fingers scrolls it as you go, and a pinch that comes close to the whole envelope snaps to it, as zooming back out with the wheel does.
- **A finger on a node now waits to see whether a second one joins it**, so starting a pinch with a finger on a node no longer drags the node; it moves once the finger has travelled a few pixels, and a tap still selects it.

A note cut on the first tick now silences the note when a `.mod` or `.xm` is imported.

- **Fixed: `E $C0` in an imported ProTracker or FastTracker 2 module did nothing**, where both trackers silence the note at once and leave the lane at volume 0; the importer turned it into `S $C000`, which ScreamTracker's rule makes a no-op, and now writes the volume it leaves behind. `E $Cx` for `x` from 1 up was right all along.

## Version 3.13.2 (2026-10-22)

Motif programs can declare OPL and PSG chip instruments themselves, field for field as the Instruments view's OPL and PSG tabs show them.

- **OPL instruments in Motif**: `opl: { kind, connection, feedback, operators: [...] }` makes one channel of the OPL chip — two or four operators, or one of its five drums — with each operator's multiple, level, attack, decay, sustain level, release, waveform, tremolo, vibrato and key scaling.
- **PSG instruments in Motif**: `psg: { mix, a, b }` makes the two-oscillator PSG, each oscillator with its waveform (by number or by name: `"pulse2"`, `"triangle4"`, `"noise127"`…), envelope, tremolo, vibrato, invert, reset and auto-advance; an oscillator you leave out is muted.
- A chip instrument can take a volume envelope, and can be a layer of a layered instrument or an operator of an FM rack, so a song made of chips no longer needs an instrument pack built beside it.

Delayed notes and note cuts now land on the tick they name.

- **Fixed: a note delayed with `S $Dx` sounded one tick late**, and a delay of one less than the speed slipped onto the next row; a note cut `S $Cx` and the follow-up action of `S $Dxny` were late by a tick too — they fired at the end of their tick instead of its start. ProTracker, ScreamTracker, Impulse Tracker and FastTracker songs that use note delays and cuts now keep the timing they were written with.

## Version 3.13.1 (2026-10-22)

A PSG instrument with vibrato or tremolo no longer cuts out the whole mix in a pattern preview or a jam.

- **Fixed: the whole mix could cut out with a click when a PSG instrument with vibrato or tremolo played** in a pattern preview, a Motif preview or a jam, after an instrument with the X flag had sounded on the same lane or key — its vibrato and tremolo still counted from where the X instrument had started them, which the new playback had moved into the future. An oscillator without X now always runs them in step with every other.

The envelope graphs zoom with the mouse wheel, and dragging a node sideways moves that node and nothing else.

- **The wheel zooms an envelope graph** about the pointer, as in MilkyTracker: Shift+wheel or a drag on empty graph scrolls, and a double-click on empty graph shows the whole envelope again. Zooming back out stops once on the whole envelope before going further out, and a thin bar along the top shows where you are. Advanced Edit's patch envelopes zoom the same way.
- **Dragging a node sideways keeps the envelope's length**: the node moves between its neighbours and the nodes after it stay put. Hold Shift to take them along, as every drag used to.
- **Fixed: dragging the last node a little too far turned a one-second envelope into ten** — the graph re-scaled itself under the pointer at every move; it now holds still until you let go, so the envelope grows by exactly as far as you drag.
- **Fixed: a segment could not be dragged shorter than 8 ms** — a drag reached only every other storable length; it now reaches all of them, down to the shortest (about 4 ms).
- **Fixed: dragging a node onto the one before it cut the envelope off there**, dropping every node after it; a node now stops one step short.
- **Fixed: clicking a node to select it could shift its timing slightly** — the node jumped to the pointer; it now keeps its place until you drag.
- **Fixed: the playback cursor stood still on the Pitch and Filter envelope tabs** while the song played.

## Version 3.13.0 (2026-10-21)

Formant instruments say more kinds of syllable — a consonant held with no vowel, nasalised vowels, palatalised, dark and glottalised consonants, unreleased codas — and can be made with no samples at all.

- **Fixed: [k], [ɡ] and [kʰ] sounded like [t] before every vowel but [ɛ]** — a velar was made at one fixed place, right only for [ɛ]; it is now made where the vowel puts the tongue, its burst low before [u] and high before [i], and [ŋ], [x] and [ɣ] follow the vowel the same way.
- **A syllable with no vowel**: set Nucleus to *no vowel* and the last onset consonant is held as long as the key — a hummed [ŋ̍] or [m̩], a long [s̩] or [t͡ʃ̩], a rolled [r̩] — and the coda is said from it on the key-off.
- **Nasalised vowels**, as French *bon* and *un*: the nose opens through the vowel, and the consonants around it lead in and out of it.
- **Secondary articulation** on the onset: palatalised [pʲ], velarised or pharyngealised [tˠ], and glottalised [kˀ], with no breath and the voice in at once, as Korean's tense consonants.
- **Coda release**: an unreleased stop that closes and never opens, as Korean's [kuk̚], a dark coda such as [ɫ], or a glottalised one whose voice stops short.
- **No samples needed**: a formant instrument can take *Nothing from the pool* and sing from an OPL or PSG instrument alone, its consonants on the noise generator, and Meta… makes one that way in a project with only OPL and PSG instruments.

The OPL tab draws how an instrument's operators are joined, and a four-operator instrument picks its connection from one list of the chip's four.

- **An Algorithm group now heads the OPL tab**: the operators drawn as the chip's data sheet draws them, in the same diagram as the FM Rack's, with Feedback and Connection beside it. The picture redraws as you change either, and keeps its size, so nothing jumps while you step through the choices.
- **A 4-op instrument has a single Connection** — 1 → 2 → 3 → 4, 1 → 2 + 3 → 4, 1 + 2 → 3 → 4 or 1 + 2 → 3 + 4 — in place of an FM/Additive switch under each pair that left you to work out which of the four you had.
- **The feedback curl sits on operator 1 alone**, the only operator the chip feeds back, and is dashed while Feedback is 0.

The Notation Maker's Auto-name (nearest) no longer spells two degrees alike: a scale finer than quarter-tones is named with Kite's ups and downs instead.

- **A 31-, 41- or 53-step scale is named with Kite's ticks** — each 12-TET name on the degree nearest it, the degrees between counted up or down from those — wherever nearest quarter-tone names used to give several degrees the same symbol. Equal divisions… and Import .scl… name a new scale the same way.
- **A scale too dense for that is named from the quarter-tone names with ticks**, as the 96-TET (Kite) preset is; a scale whose nearest names are already all different is named exactly as before.

Every dialog lays out its buttons the same way: Cancel at the left end, and the action the dialog is for at the right end, filled in the accent colour with a bolder label.

- **Cancel is always the button at the bottom left**, in every dialog from Find & Change to the Sample Lab, so it is where your hand expects it; Esc still does the same.
- **The main action — Apply, Create, Import, Export, Save — is always at the bottom right**, filled in the accent colour with a bolder label, so you can see at a glance what the dialog is about to do.
- **Other actions such as Preview and Record sit just to the left of the main action**, on the far side of the dialog from Cancel.
- **In the Sample Lab, when you are editing a sample the song already uses, Replace is the main action**, with Import as new beside it; opened on new audio, Import is the main action.
- **A message that only needs reading** — a name already taken, an import that failed, nothing to retune — now has a single OK instead of OK and Cancel that did the same thing.
- **About, the keyboard help and the panner** keep a single Close at the bottom right, since there is nothing in them to confirm or undo.
- **Microtone Touch's sheets follow the same order**: Cancel on the left, the highlighted action on the right, other choices just before it.

Microtone draws in a typeface of its own, Motif: Chivo Mono recut for the grid, the transport, the Motif editor and every other fixed-width field, with every tracker symbol drawn to match the letters — and Microtone Touch writes its notes in it too.

- **The Timeline, Cues and Patterns grids, the chord and notation makers and the keymap** use Motif Grid: the letters and digits are fuller in the same cell, so a pattern reads more easily at the same size.
- **The capital O is square and wide and the zero narrow and oval**, the way old HP terminals told them apart, so `0` and `O` no longer look alike — still without a slash or dot through the zero.
- **C, G and c are more open than in Chivo Mono**, their ends stopping further round the curve, so a C or G in a pattern is not taken for O, 0 or 6, nor a c for e or o — even in bold.
- **Accidentals, Kite ticks, the volume and panning slide marks, key-off, cut, fade and fast-fade are now part of the font**, drawn with the same strokes as the letters, so they match the note names' weight and line up with them.
- **Kite's up tick now sits at the top of the letters and its down tick at the bottom**, so the two read apart at a glance; a double tick spans the letters' height.
- **The dots of an empty cell, the dash of a natural and the + and − of a fine slide** sit on the middle of the note names, level with the Kite marks, and the volume and panning slide marks are one chevron turned four ways, the same size whichever way it points.
- **Accidentals in a two-cell slot are matched to one width by eye**, so a sharp and a flat look equally wide, and double and triple flats are written as on a score: full-size flats, each bowl leaning on the next stem. Triple and quadruple sharps are each drawn as one sign, the quadruple's two double sharps enlarged and overlapping.
- **The twelve Shi'er lü names come from the same font**, sized and weighted to sit beside the octave digit.
- **The notes shown outside the grids** — the chord maker's notes, the Notation Maker's previews, a metainstrument's layers and its chord stack — are now ordinary text in the grid's font, so they sit level with the words beside them and stay sharp at any zoom.
- **The transport readouts** (Oct, Inst, Step, Cue, Row, BPM, Spd) use a narrower cut, Motif Transport, so they take less room in the top bar.
- **Every other number, hex field and readout** — instrument and pattern numbers, Find & Change, the Notation Maker's cents and units, the interrupt dialog, the labels on the envelope and sample views, the project message — uses Motif Mono: the same letters at Chivo Mono's own widths, strictly fixed-width, so columns of values line up.
- **Find & Change names the note you typed in the song's own notation**, spelled as the grid spells it, instead of always in 12-TET letters.
- **The command palette's buttons show the signs the grid writes** — key-off, cut, fade and fast-fade, the volume and panning slide marks, fine + and − — instead of stand-ins like ===, ^^^ and ˄.
- **The Notation Maker's tick and accidental pickers show each sign as the grid draws it, with its name beside it**; on a phone, whose picker uses its own font, the name is what tells them apart. The dialog is a little wider so the whole table fits.
- **The Motif editor and the manual's code** use Motif Code: `i`, `I` and `l` are narrower and `M`, `m`, `W` and `w` wider, with stems as heavy as the letters around them at every weight, while digits and punctuation keep their columns; bold and italic keep exactly the same widths, so the caret never drifts.
- **The instrument editor's vibrato wave buttons** show the waveform itself instead of its name; the name is in the tooltip.
- **Microtone Touch writes its notes in Motif Grid**, on the keys and in the grid: demisharps, demiflats and Kite's up and down ticks now appear as the real signs instead of stand-ins like C+, Dd and arrows.
- **These fonts come with the app** rather than from a font service, so the desktop app shows them offline as well; neither Chivo Mono nor Roboto Mono are no longer downloaded at all.

The design system — the colours, type, rules and live components both apps are built from — is now published at [microtone.cc/design-system](https://microtone.cc/design-system/).

- **Linked from the documentation**: *Design System* sits under the document list in the docs viewer's contents, and opens the page in a new tab.
- The page lists every colour token with its contrast ratios, and shows each component drawn by the app's own stylesheet.

## Version 3.12.2 (2026-10-18)

The chord maker learns higher-limit harmony, and its neutral and arto/tendo chords reach every equal tuning that can play them, not only the ones that have a built-in notation.

- **A new Higher-limit family** comes before Neutral, with chords on the harmonics past 5 that a tuning plays in tune, one heading per limit: **Septimal (7)**, **Nonal (9)**, **Undecimal (11)** and so on up to 35. 31-TET gets septimal; 23-TET gets the nine harmonics the Xenharmonic Wiki lists for it; 12-TET gets 17 and 19, its semitone and minor third.
- **Every chord shows its error in cents.** The heading gives the limit's own harmonic (`Septimal (7) · −1.1 cents`), each chord its worst interval (`4:5:6:7 · max error 6.0 cents`), and its tooltip every note against just intonation.
- **Neutral and arto/tendo chords are worked out for every equal tuning from 11- to 53-TET, and 96-TET**, by the same rules that picked the old list. So 13- and 26-TET now have arto and tendo chords (26-TET's are close to 8/7 and 21/16), and 11-TET has them too; 23-TET still has neither, and 11-, 13-, 23- and 26-TET have no neutral third.
- **These families follow the tuning's size**: a table you make with the Notation Maker that divides the octave equally gets them as a built-in one would.

## Version 3.12.1 (2026-10-18)

A four-operator OPL instrument wired as two FM pairs now plays the way the chip does.

- **Fixed: a four-operator OPL instrument whose first pair is set to *FM* and second to *Additive* was wired wrongly.** It chained operators 1, 2 and 3 and added operator 4 on its own; it now plays as two FM pairs added together, operator 1 into 2 and operator 3 into 4, which is how Yamaha's YMF262 data sheet draws that connection. Instruments using it, including ones converted from `.sop` files, now sound as they do on the chip.

## Version 3.12.0 (2026-10-18)

PSG instruments arrive: two 8-bit-style oscillators in place of a sample, added together or multiplied. Each is a 0-to-1-volt generator as a chip's output is, multiplied in volts and then spread over the lane's whole range, so a pulse times another waveform gates it, and inverted DC is $F.

- **A new kind of instrument**: Instruments → Meta… → PSG instrument makes one. Each of its two oscillators plays one of sixteen waveforms — DC, seven pulse widths, saw, triangle, three 1-bit noises that repeat after exactly 32767, 2047 and 127 steps, a 4-bit saw and triangle, and silence — under the OPL chip's own envelope, tremolo and vibrato. It needs no samples and costs one voice.
- **Auto-advance** sweeps a pulse through its widths by itself as the note plays, in one of four patterns and at a speed set in quarter ticks; **Reset on trigger** starts an oscillator afresh on every note, where otherwise it carries on from the last one as a real chip does; muting one oscillator plays the other exactly as it is, in either mix.
- **A PSG tab** edits it the way the OPL tab edits an operator, with a small window drawing each oscillator's waveform above its envelope.
- **`S $Axxx` changes it from a pattern**: an oscillator's auto-advance (`$A0xx`, `$A8xx`), its level (`$A1xx`, `$A9xx`) and the mutes (`$AF00`…`$AF03`). A change lasts until the song is played again from the start, and while the song plays the PSG tab shows it, and the waveform the auto-advance has reached, in the accent colour.
- **Fixed: undoing an edit that changes an instrument's list badge** — an OPL instrument's kind, say — left the old badge in the list.

OPL and PSG instruments, the two kinds that make a sound of their own, can now be used inside every other kind of metainstrument: Layered and FM Rack instruments all accept either one wherever they accept an ordinary instrument.

- **A Layered metainstrument can layer a PSG instrument**, as it already could an OPL one, under the same key and velocity ranges as any other layer.
- **An FM Rack's operators can be OPL or PSG instruments**: modulated, an OPL instrument's phase is bent the way the chip bends its own carriers, and a PSG instrument's bends both of its oscillators; modulating, either bends the next operator as a sample does. Until now a rack skipped them.
- **Fixed: a metainstrument of a kind this version does not know played as a Layered one**; it now stays silent until a version that knows it opens the song.

The Motif editor colours a name by what it refers to, not only where it is declared.

- **Inside a function, every use of a parameter is maroon**, as it is in the parameter list; **every use of a lane or an instrument is magenta and italic**, as at its declaration — `kick` in `dr(kick, bar, 0)`, `KIT` in `lane kick { inst: KIT }`.
- **Local variables are underlined**, where they are declared and wherever they are used: a function's `let`s, a loop's variables, a block's names. The program's own top-level `let`s are not.

## Version 3.11.2 (2026-10-16)

Interrupt markers get a dialog of their own.

- **The command palette's interrupt… button** replaces the row of sixteen number buttons on the note column. It asks which interrupt, `Int0` to `IntF`, and for an optional 16-bit argument: given one, it writes the marker and `: MMMM` on the row; left blank, only the marker.

## Version 3.11.0 (2026-10-16)

Playing from the middle of a song now sounds like the song does there: every lane keeps the panning, volume and effects the song gave it earlier, at the song's tempo at that point.

- **Play from the cursor or from a cue** (**Enter**, **▶ Cue**) first runs silently through everything before that row, in the song's own order with its jumps and loops, so each lane starts with the volume, panning, bitcrusher and overdrive settings, instrument and effect memory it would have had — and the tempo, speed and global volume are the song's at that point too. Until now every lane started in the centre at full volume.
- A row the song never reaches when played from the start — after a halt, past a pattern break, beyond a loop that never ends — is picked up by going through the cues in order instead. Notes still ringing from earlier rows are not restarted; each lane waits for its next note.
- **Fixed: playing a song again started at the tempo, speed and global volume the last play had ended on** — they were never put back; every play now starts from the song's own.
- A speed set with the mouse wheel over **Spd** now lasts until you next press Play.

The Duplicate Check can now watch the whole lane: an instrument set to *Lane* gives way to whatever note comes next on its lane.

- **Duplicate Check Type: Lane** (Instruments → General): every note arriving on the lane counts as a duplicate, whichever instrument plays it and whether or not the row names one, and the Duplicate Check Action — cut, off or fade — is applied to everything this instrument still has sounding there. Note, Sample and Instrument only match the same instrument (or, for formant instruments, one made from the same pool range), so until now nothing could make an instrument give way to a different one.
- Songs and instruments made before keep behaving exactly as they did.

Formant instruments arrive: an instrument that sings, turning any looped tone in the pool into a singer that says a syllable on every note.

- **A new kind of instrument**: Instruments → Meta… → Formant instrument sings its sample through a model of the vocal tract — up to two consonants, a glide ([j] [ɥ] [ɰ] [w]), a vowel that can be r-coloured, and a final consonant spoken when the key is let go — so a note can be *sa*, *stra*, *kwan* or *sjɚn*. It costs one voice.
- **Made from the pool**: give it a range of the sample pool — loose samples and recordings loaded into memory alike — and it finds what it needs there — the tone to sing with, and for each consonant a recipe of which sample, from where and how fast makes its hiss, pop or breath — and lists every option best first with a badness score.
- **A noise generator for the consonants**: every hiss, pop and breath can come from the instrument's own white noise, which needs no sample and is usually the best choice, so a range holding nothing but one tone still makes every consonant; a sample you pick instead is brought to the generator's level, so it changes the colour of a consonant, not its loudness.
- **The source chooses itself**: you pick the range — one sample, one recording in memory, all of them, or two typed addresses — and the instrument finds the looped stretch in it that suits the vowel best, looping a sample that has no loop of its own — or whose loop sits in its faded tail — and chooses again whenever you move the vowel or the range; a recording of somebody singing vowels gives each vowel its own stretch.
- **A Formant tab** shapes it: the vowel chart with every IPA vowel marked where it sounds, on which you drag the tongue or click a vowel; roundness, the lips, which moves every vowel on the chart as you round them — [i] to [y], [ɯ] to [u]; and the consonants picked from an IPA chart coloured by how well each can be made.
- **Edits you hear as you make them**: a note held while you drag the vowel or the roundness follows it.
- **Vowels that sing like singers**: the vowel rises a little with the pitch the way a higher singer's does, and on high notes it opens the jaw as a soprano does.
- **Even loudness**: however loud or quiet the source, however bright or dark — a plain tone or whichever stretch of a recorded voice each vowel chose — it is brought to one level, and the vowel and consonants shape it by ear, so an [i] sounds as loud as an [a] rather than merely measuring the same; changing the vowel changes the timbre, not the loudness.
- **Key-off speaks the last consonant**; a note cut, note fade or fast fade ends the vowel without it. A new formant instrument's Duplicate Check is *Lane → Off*, so any note that follows on the lane, whatever plays it, lets the old syllable say its last consonant underneath as the next begins, and its short fadeout lets a syllable with no last consonant die away instead of singing on under the next.
- **`S $Afgr` changes the vowel** from the pattern — how open, how front, how rounded — at the start of a note or gliding mid-note, so one instrument can sing a whole text.
- **One Pitch/Filter tab** for OPL and formant instruments, which have room for only one such envelope: a Pitch | Filter switch at its top says which it is, instead of two tabs editing the same envelope.

## Version 3.10.0 (2026-10-14)

OPL instruments arrive: one channel of the FM chip that played AdLib and Sound Blaster music, sounding as the chip did — and AdLib songs, banks and tracker modules now arrive as them.

- **A new kind of instrument**: Instruments → Meta… → OPL instrument makes one channel of the Yamaha OPL2/OPL3 chip — two or four sine operators with the chip's own envelopes, eight waveforms, tremolo and vibrato, or one of its five rhythm drums. It needs no samples, takes no pool space and costs one voice.
- **An OPL tab** edits it the way IMS Studio does: the kind, the chip's switches, one group per operator with its envelope sketched at the top, the channel's feedback and connection, and the partner a snare, cymbal or hi-hat reads. Holding a spinner is one undo step, and a note already sounding hears an edit at once.
- **Still an instrument**: volume, pan and pitch/filter envelopes, fadeout, New Note Action and the filter all work around the chip's sound, and an OPL instrument can be a layer of a Layered metainstrument.
- **AdLib songs sound like AdLib songs**: `.ims` and `.sop` files now arrive as OPL instruments rather than FM Racks built from single-cycle samples, so envelopes, key scaling, feedback, tremolo, vibrato and the rhythm drums are the chip's own, and a converted song follows the original player's dynamics far more closely.
- **AdLib `.bnk` banks** picked in Instruments → Import… become OPL instruments too.
- **Scream Tracker AdLib instruments now play**: an `.s3m`'s AdLib instruments, and the OPL instruments OpenMPT saves into `.it` files, used to be dropped; they arrive as OPL instruments at the pitch, level and loudness OpenMPT gives them.
- **A patch change over a ringing note** in an `.ims` or `.sop` takes effect at once, as on the chip, instead of waiting for the next note.
- **Fixed: tempo changes went missing from some `.sop` songs** — on a row where every lane also changed its panning the tempo change was dropped; the pan now moves to the next row instead.
- **Fixed: a `.sop` song's whole-song fades came out too late and too sudden** — its global volume was applied as a plain gain; it now follows the chip's volume curve, as in the original player.
- **Fixed: hard-panned lanes of a `.sop` song were 3 dB too loud** against centred ones, which the chip plays on both sides at once.

Bosanquet–Wilson, Wicki–Hayden and the Harmonic Table now follow the song's tuning, and take all four rows of the keyboard.

- **The same keyboard in every tuning**: each is worked out from the tuning's own fifth, so a whole tone is two steps of 12-TET, five of 31-TET and nine of 53-TET. Until now they used 12-TET's numbers in every tuning, which anywhere else made them different keyboards with the same names.
- **Four rows, forty keys**: the three take the bottom row too. While one is on, key-off, cut, fade and the interrupt move to Shift plus the same letter, as on any four-row layout, and the ' key keeps whatever you set it to.
- **On 12-TET only the extra row is new**: every other key plays what it always did.
- **24-TET gets every note**: its fifth is 12-TET's, so the top two rows play a quarter tone above the bottom two. 2- and 4-TET, too small for a whole tone, fall back on Octave rows.
- **Copies keep their numbers**: Duplicate one, or start a layout from one, and it keeps the steps of the tuning you made it in.

The Welcome page now ends with a row of sites we like: the demoscene, tracker-music and xenharmonic homes Microtone grew up beside.

- **Sites we like**: scene.org, The Mod Archive, SceneSat, pouët.net, the Soundtracker Museum, Xenharmonic Wiki and the Scale Workshop, each behind its own 88×31 button at the foot of the Welcome page; a click opens the site in a new tab.
- No affiliation and nothing tracked: they are plain links, there because we like the sites.

Motif arrives: write a song as a program in the Taud Motif Language, and Microtone builds the whole project from it — notes, instruments, mix and master.

- **A new Motif tab** (Shift+F7) holds a program and builds it with **Build** (Ctrl+Enter). The program describes the song (its tuning, tempo, length, instruments and lanes, its melodies and chords) and the rules that make the rest: functions, chance, mirror images and other transformations.
- **A program says what the song is**, not what to do in which order: every line on its own is part of the music, a name can be used anywhere in its block, and nothing once named changes, so the parts of a program can be written in any order and the song stays the same.
- **Music is a value**: name a melody or a bar of drums once, then move it, repeat it, string it after another, transpose it, turn it upside down, play it on another lane — or play it backwards, or at half or double speed.
- **Backwards and stretched the musical way**: reversing turns round the notes and the rests between them, each as long as it was, so a swell becomes a fade and a glide runs the other way; stretching draws a vibrato or a slide out over the new length and slows a glide to match.
- **Music that fits round the rest**: a ride can play under the crashes, a second voice can follow what another lane plays, and vibratos and volume ramps step round what is already there, wherever in the program they are written.
- **What it builds is an ordinary project**: patterns and cues, an instrument bank from the bundled GeneralUser GS soundfont (or a soundfont you name), the zones the song never plays pruned away, and optionally every zone it does play re-tuned onto the grid of your tuning. Edit it, play it and save it like any other.
- **Any tuning Microtone has a notation for**, by name, plus any equal division of the octave and scales of your own given in cents; pitches are written as the Timeline writes them, so 'Cp4' is C half-flat in 31-TET.
- **Chance is repeatable**: every random choice is keyed to the song's seed and to what it is for, so the same program always builds the same song, changing one part never reshuffles another, and a new seed rolls the dice again.
- **Mistakes point at their line**: an error stops the build and shows its line and column, marked in the margin, with the calls that led to it; a misspelt option suggests the one you meant, and two notes clashing on one row are named with their lane and bar.
- **Safe to share**: a program can do nothing but make music — it cannot reach your files, the network or the page, and it runs apart from the page, so even one that never ends can be cancelled and cannot freeze the app.
- **The project keeps its program**: open it later and the Motif tab shows the program it was built from, ready to change and build again. Open a `.tml` file like any other file to build it, and **Save .tml…** downloads the program you are writing.
- **The editor colours what you type**: keywords, numbers, strings, pitches, comments and calls each in their own colour, the line you are on lit, in the Syntello scheme on the light themes and Dimtello on the dark ones.
- **The editor follows your names**: put the caret in a name and every other place it is used lights up, the places that set it in a colour of their own; the selection is drawn under the text, so the colours stay readable inside it.
- **Rename** (Shift+F6, or right-click a name) changes a name everywhere it means the same thing, and refuses a new name that would change what the program does; one undo takes it back.
- **A side panel** beside the program: Structure outlines its sections, instruments, lanes, functions and variables, and Call hierarchy (Ctrl+Alt+H) shows what calls a function and what it calls. It folds away to a strip at the edge.
- **Preview** a call: right-click a `melody(…)`, a `hit(…)` or a function of your own to hear what that call makes, as the song plays it, through the open project's instruments, without building the song.
- **Instruments beyond the soundfont**: a program can play instruments from a pack (a `.tsii` bank, or another project), generated waveforms with their own envelopes, layered instruments stacked from others, and FM racks whose operators and algorithm it writes itself.
- **Huygens' Clock is now a Motif program**: the demo song is built from one, and carries it — load the demo, open the Motif tab, and read how the piece is made. The song sounds exactly as it did.
- **Docs → Motif Language** is the language's full reference, and the User Manual has a chapter on the Motif tab.

Diagrams and bit layouts in the documentation now keep their line breaks.

- **Fixed: diagrams in the docs ran together into one line** — a block indented by four spaces was read as an ordinary paragraph, so the User Manual's sketch of the value controls and the bit layout of `1 $xx00` in Note Effects lost their line breaks; they now show line for line, as code.

## Version 3.9.2 (2026-10-11)

11-TET, 13-TET, 23-TET and 26-TET join the tunings, in the tracker and in Microtone Touch.

- **The chord maker does not know them**: 13- and 26-TET do not produce extraclassical nor neutral chords, and 11- and 23-TET are known as *oddball EDO*, meaning they refuse to be bound by the standard musical theory.

## Version 3.9.1 (2026-10-10)

Instruments from a SoundFont now choose their velocity layer by loudness, so the volume column plays the sample the SoundFont would play at that volume, and converted MIDI files keep their dynamics.

- **Fixed: the volume column picked the wrong velocity layer on SoundFont instruments**: a volume of 32, half the amplitude, played the layer the SoundFont keeps for velocity 64, which it plays at a quarter of the amplitude, because the layers were laid out as though velocity were amplitude. The layer you get now is the one that sounds at the volume you wrote.
- **Fixed: quiet notes in converted MIDI files were too loud**: a velocity-64 note played 6 dB above the level the SoundFont gives it and a velocity-32 note 12 dB above, flattening the dynamics. Velocity now reaches the volume column through the SoundFont's own velocity curve, which GeneralUser GS sets instrument by instrument.
- **Channel volume and expression in MIDI files follow the same curve**, so fades and swells in a converted song sound as they do in a SoundFont player.
- **Layers that respond to velocity differently keep their own balance**: where a SoundFont stacks a layer with its own velocity curve over another, as the GeneralUser GS snare does in every velocity band, each layer now plays at its own level instead of both following one.
- **What you converted or imported before keeps its old layers**: convert the file again, or add the instrument again, to get the corrected ones.

## Version 3.9.0 (2026-10-10)

A new demo song, *Huygens' Clock*, is a contemporary instrumental in 31-tone equal temperament and 7/8 time, generated procedurally.

- **Huygens' Clock joins the demo songs** on the welcome screen and under **Demo songs…** in the File view: sixty-four bars of 7/8 on the 31-TET grid, played by drums, fretless bass, electric piano, marimba, strings, flute and a synth lead.
- **It is generated, not played**: every note, the instrument bank, the mix and the master are computed by a script that ships with Microtone's source code, and the project is its output. You can still open it and change it like any other project.
- **It is a tour of 31-TET's harmony**: a theme on a septimal blues scale over harmonic seventh chords, major chords climbing by neutral thirds while the pad and strings glide between them, a breakdown that walks through all five of 31-TET's thirds, and an ending on the harmonic series. The Project tab's Message takes you through it bar by bar.

Converted instruments now stay in tune when their samples have to be resampled, above all those from the bundled GeneralUser GS soundfont.

- **Fixed: instruments from the bundled GeneralUser GS soundfont could play out of tune**: 43 of them by a quarter tone or more somewhere in their range, the marimba, kalimba, accordion and harpsichord among them, and 14 by a semitone or more near the top, the synth basses and leads among them, because shrinking a sample to 32 kHz rounded the two ends of its loop separately.
- **Fixed: converting a large module or MIDI file could put instruments with short loops out of tune**, by up to a semitone and a half, when their samples had to be shrunk to fit; the converters rounded loops the same way.
- **Every conversion from now on is on pitch**: a module or MIDI file converted now, and an instrument added with **New…** in the Instruments view.
- **What you converted before keeps its old samples**: convert the file again, or add the instrument again, to get the corrected ones.

Microtone Touch's menu can start a new sketch, and its Run keyboard now climbs an octave in both directions.

- **New sketch is in the menu**, beside Save and Load…; as in Files, it asks first if the sketch you have open has unsaved changes.
- **The Run keyboard no longer repeats itself across the screen**: it is cut into strips, each an octave above the one to its left, so the notes still climb up the board and every strip to the right is the next octave. In 12-TET the bottom row now reads C3, C4, C5, C6.
- **The ↕/↔ button now turns the Run keyboard too**: ↔ lays the run of notes across the board and stacks the octaves upwards — in 12-TET, the same board as Bosanquet.

On a phone, the manual's contents fold away behind a ☰ button, so the text gets the whole screen.

- **The ☰ button at the top left slides the contents in over the page**: tap a heading to go there and put them away again, or tap beside them or press Escape to close them. Switching documents leaves them open, so you can pick a heading in the new one straight away.
- **On a narrow screen the manual's top bar keeps to one line**: the Documentation label steps aside and the way back to the tracker reads ← App.
- On a wider screen the contents stay where they were, beside the text.

A pinch or a quick second tap no longer zooms the page in Microtone Touch, the tracker or the song player.

- **Pinching and double-tapping no longer zoom the page** on a phone or a tablet: a quick second tap on a key or a cell, or a second finger landing beside the keyboard, now does what a tap does. One-finger scrolling works as before.
- **In the tracker, the − 100% + control in the top bar is the zoom**: it resizes the whole interface, and tapping the percentage takes it back to 100%.
- **The manual still zooms**, since that is how you read it on a phone.

Microtone Touch is out: a sketchpad for your phone at [touch.microtone.cc](https://touch.microtone.cc/), and a phone that visits microtone.cc now lands there.

- **Microtone Touch sketches the notes a piano cannot play on a phone**: an isomorphic keyboard in 4- to 53-tone equal temperaments, Bohlen–Pierce and the twelve lü, eight lanes of preset instruments, and a pattern grid cut down to notes and a handful of effects. It speaks English and Korean, following your phone's language.
- **A sketch saved online opens here as an ordinary project**: sign in to Touch with the same SceneID account, and the sketch is listed under File → Online projects, ready for everything the tracker can do.
- **On a phone, microtone.cc now opens Touch** instead of the song player; a link that brings a song with it still opens the player. **Open the tracker** in Touch (or in the player) takes you to the tracker, and that phone keeps opening the tracker until you follow a link to Touch from it.
- **The welcome screen and About link to Touch**, for a tablet that is at home in both.

## Version 3.8.0 (2026-10-06)

The keyboard strip under the grids can write notes now, not just play them.

- **Click a key on the strip in record mode** and its note goes in at the cursor exactly as typing that key would: with the current instrument, the cursor stepping on by the input step. A tablet with no keyboard can write a whole part this way.
- **A click always writes the note column**, wherever the cursor sits in the cell, and a key the layout leaves silent writes nothing.

An FM rack's operators can be duplicated.

- **Duplicate** on an operator's row in the FM tab puts a copy right below it, linked to the same sub-instrument and at the same level and ratio. The algorithm is renumbered around it, so the patch sounds the same until you wire the copy in.

Unticking Envelope present on a volume envelope now really switches it off.

- **Fixed: a volume envelope went on playing with Envelope present unticked**, on every kind of instrument, the layers and operators of metainstruments included; the player read the volume envelope whether or not it was marked present. Unticked, the instrument now plays at full level, and the same goes for the patch envelopes in Advanced Edit.
- **Shaping an envelope ticks Envelope present for you**: dragging a node or typing its value or segment length now does what adding a node already did, in the same undo step.
- **An older project may play a volume envelope flat**: one shaped by dragging its nodes was never marked present, and is now ignored. Tick Envelope present on its Vol env tab to bring it back. The bundled demo songs are already fixed.

## Version 3.7.1 (2026-10-04)

43-TET (Kite) joins the tunings, in the tracker and in Microtone Touch.

- **43-TET (Kite) is a new tuning** in the Project view's tuning list, with Kite note names for all 43 steps.
- **The chord maker knows it too**: it can build the 7-limit and 13-limit chords that 43 steps approximate.

The About box now says which version of Microtone you are running.

- **Click the Microtone logo** in the top bar to see it, under the logo: the same version number the desktop app's updates go by.

## Version 3.7.0 (2026-10-04)

Songs can now run at up to 1048 BPM, nearly twice the old ceiling of 535.

- **Type a tempo up to 1048** in the Project view and the New Project dialog, and tap one that fast too.
- **`T $FExx`, `T $FDxx` and `T $FCxx` carry on where `T $FFxx` stops**: with a non-zero `xx`, `T $FFxx` still sets 280 + xx BPM, `T $FExx` sets 535 + xx, `T $FDxx` 790 + xx and `T $FCxx` 1045 + xx. With `xx` at zero they are the plain tempo set they always were.
- **A song saved at more than 536 BPM needs an up-to-date player**: an older copy of Microtone, or a player that has not caught up yet, plays it 512 BPM too slowly. Nothing changes for songs at 536 BPM or slower.
- **AdLib imports are finer-grained.** A song imported from Iyagi Music Sound (`.ims`) or Note (`.sop`) now plays at 700–800 BPM instead of around 500, so each tick lasts about 3 ms instead of 5: envelopes and percussive attacks follow the chip more closely, and tempos are reproduced more exactly. The price is the longest release tail, which now stops at about 3 seconds instead of 5; most instruments release far sooner than either.
- **Fast MIDI files keep their real tempo.** A MIDI import whose tempo, at the grid it needs, came out above 535 BPM was clamped there and played too slowly; it can now go to 1048.

## Version 3.6.0 (2026-10-03)

Projects save smaller, and saving happens in the background.

- **Saved projects are about a sixth smaller**, and songs made mostly of patterns rather than samples can come out at half their old size. Save, Save As, Export and saving to your online projects all compress harder now, with Zstandard instead of gzip.
- **Autosaves are about a tenth smaller**, at a lighter setting that takes no longer than before.
- **You can keep working while a project saves.** The compression runs in the background, so the editor never pauses for it; an edit you make while a save is still running stays marked as unsaved until the next one.
- **A save shows how far it has got**: the unsaved-changes dot in the status bar turns into a progress bar while Save, Save As, Export or an online save runs, and goes away when the project is saved.
- **Nothing changes about opening files**: Microtone, TSVM and the Taud player have always read both kinds, and older projects open exactly as they did.

## Version 3.5.1 (2026-10-03)

The welcome screen links to the desktop app.

- **The welcome screen links to the desktop app**: **Get the desktop app**, under the tagline, takes you to the newest release. The app itself does not show it.

## Version 3.5.0 (2026-10-02)

Microtone now comes as a desktop application for Linux, Windows and macOS, and keeps itself up to date.

- **Download it from the [releases page](https://github.com/Microtone-Project/Microtone/releases)**: an AppImage, a .deb or an .rpm for Linux, an installer for Windows, a disk image for macOS. It is this same tracker in a window of its own, and it works without a connection.
- **It updates itself.** When a new version is out, a note in the corner offers to download it; then restart straight away, or let it install when you quit — it never restarts on its own.
- **Exports go through your system's Save dialog**, and closing the window asks first when the open project has unsaved changes.
- **Online projects work in the app too.** **Sign in with SceneID** on the File tab opens your usual browser; sign in there — or do nothing, if you already are — and the browser hands you back to Microtone, which stays signed in until you sign out.
- **Its projects are its own**, kept apart from any browser's: Export a project in one and open it in the other to move it across, or keep it in your online projects, which both can open.

## Version 3.4.0 (2026-10-01)

Songs from The IMS Archive open directly, and the game music that adds recorded samples to the SOP format now imports.

- **Open an `.imac` from The IMS Archive** and pick the song you want from the list of every variant it holds; an `.ims` arrives with the instrument bank of its own variant.
- **Version 0.2 `.sop` files import**, the music of the game 개미맨: their four sample parts become four more lanes of ordinary sample instruments, played as the game played them.
- **Fixed: a version 0.2 `.sop` that did import came out with most of its parts silent**, because its panning was read the version 0.1 way, where the centre value means "off".
- **Fixed: a `.sop` with a tempo written on one of its parts would not import at all**; it now plays as the editor that made it played it, at the tempo of its tempo track.

Microtone needs much less of your computer: the audio engine renders a quarter to a third faster, the screen redraws only what has changed, and a stopped song costs almost nothing.

- **Fixed: in Firefox the audio engine stalled for a moment every five seconds**, which on a slower computer could be long enough to crackle: whenever the engine sat idle between blocks of audio, Firefox scheduled a clean-up of its memory that also threw away the engine's compiled code, and the engine then ran slowly while it recompiled. The engine no longer gives Firefox that idle moment.
- **The audio engine renders a quarter to a third faster**, and every song sounds exactly as it did, down to the last bit — the headroom goes to heavier songs, more lanes and slower machines.
- **The Timeline repaints its rows only when they change.** While a song plays, the lane headers' meters still move every frame, but the pattern grid under them is redrawn once a row instead of sixty times a second.
- **A stopped song lets the computer rest.** A few seconds after the sound ends, the master strip stops redrawing its empty scopes and meters, and the transport readout no longer makes the toolbar re-lay itself out every frame — laptops and tablets will notice it in their batteries.
- **The master strip's cloud and radiation scopes draw faster**, with the same picture.

## Version 3.3.0 (2026-09-28)

Porous paste: **Shift+Ctrl+V** pastes the clipboard but lets its empty cells through, so what is already under them stays.

- **It works column by column.** A copied note with no instrument, volume or effect lands just its note; the destination keeps its own instrument, volume and effect, and a row that was empty all the way across changes nothing.
- **Only a truly empty column is a hole.** A key-off, a note cut or a volume set to 0 is a command, so it is pasted like any other.
- **It works on the Timeline, in Patterns and in Cues**, where an empty pattern slot or a blank command word leaves the one it lands on alone. The right-click menu has a **Porous paste** button beside **Paste**, and it is one undo step like any paste.

A download that fails can be dismissed again.

- **Fixed: a demo song that could not be downloaded left its progress popup on screen with no Close button**, so only Esc got rid of it; the popup now offers Close under the error.

Online projects: keep the few songs you are working on with your SceneID account, and open them again in any browser.

- **Sign in with SceneID** in the File tab, and an **Online projects** list appears under the browser's own — 8 slots of up to 10 MB each, meant for work in progress rather than as an archive.
- **Save online…** puts the open project there. From then on **Save** and **Ctrl+S** save it back online, and the status bar marks it **(online)**; **Save As…** still makes a copy in the browser.
- **A save never quietly replaces a newer one.** If the project was saved from another browser since you opened it, Save asks before replacing that version.
- Online projects are associated with your SceneID account and remain available while your account remains active. Microtone keeps only your SceneID number and display name.

## Version 3.2.0 (2026-09-27)

The key strip under the grids has octave and transpose buttons, so the keyboard can be shifted on a tablet.

- **A + and − pair at each end of the strip.** The pair on the left, **Transp.**, moves the keyboard by one step of the layout — a degree of the song's tuning, or a semitone on the Piano layout; the pair on the right, **Oct**, moves it by an octave. They do exactly what **Shift+Alt+←/→** and **Alt+↑/↓** do, and the top bar's **Oct 4+3** follows them.
- **A button greys out at the end of its range**, octave 0 or 9, or a transposition of 99 steps either way.
- **Fixed: on a narrow strip the layout's name printed over the top row of keys.** It now moves to a line of its own above the keys when there is no room beside them.

The Panner now works in stereo songs too, drawn as a half-circle from hard left, over the centre, to hard right.

- **Panner… is in the toolbox for every song**, and in the right-click menu beside **Panning** on the panning column. In a planar or spatial song it is the same full circle (and side view) as before.
- **Drag the handle round the arc, or type the pan value**, and the dial names the position as it moves — *centre*, *50% left*, *100% right*. Every lane that is sounding shows as a dot on the arc where it is actually panned, and **Show this lane only** works here too.
- **Two buttons write what a stereo song understands.** **Lane** writes `S $80xx` and moves the whole lane there; **Column** writes a SET into the cell's panning column and places just that note, leaving the effect slot free. Each button shows the exact value it will write, and each write is one undo step.
- **Reopening the Panner picks the position up from the cell** — from its `S $80xx` or its panning-column SET — so the handle starts where the note already is.

## Version 3.0.1 (2026-09-25)

The pitch plot's register tabs now mark the notes instead of running the whole height of the lane.

- **A tab appears beside a row that sounds a note, and nowhere else.** Rests, key-offs, cuts and fades carry none, so each lane's own dividing rule shows between them and the colour punctuates the lane rather than repainting it.
- **Nothing about the registers themselves has changed** — the faint centre line still runs unbroken, because the register is in force between the notes just as much as on them. What has gone is the solid colour that made it hard to see the one row where it changes.
- **A slide is still marked all the way down.** Rows a portamento travels through sound a pitch even where the note column says nothing, so they take a tab like any other sounding row — and its colour follows the slide into the next register.

## Version 3.0.0 (2026-09-24)

The arrow keys have a new scheme, one modifier per job, and brackets now set the input step — muscle memory from before will need retraining.

- **Alt+arrows are the keyboard.** **Alt+↑/↓** change the octave (this used to be **[ ]**) and **Alt+←/→** pick the previous or next instrument (this used to be **{ }**). The browser no longer takes **Alt+←** as Back, so a stray press cannot throw your session away.
- **Shift+Alt+←/→ transpose the keyboard a step at a time** — a degree of the song's tuning, or a semitone on the Piano layout — without touching the octave. The top bar shows it next to the octave, as **Oct 4+3**, and the key strip names the notes it now plays. **Shift+Alt+↑/↓** walk through the keyboard layouts.
- **Ctrl+arrows move what you have written.** **Ctrl+←/→** take notes down or up a whole octave (a period, in a non-octave tuning) and numbers by 16; **Ctrl+↑/↓** move notes by one degree and numbers by 1. With a block selected every cell in it moves, only in the columns you selected, as one undo step; otherwise the column under the cursor does, in record mode. Empty columns stay empty. This replaces the record-mode bracket keys.
- **Shift+Ctrl+arrows jump.** **←/→** go one lane over, **↑/↓** to the previous or next beat — landing on the beat, not a fixed number of rows away. Add **Alt** for four lanes, or for the start of the previous or next cue (in Patterns, row 0 of the previous or next pattern).
- **[ ] set the input step**, the number of rows the cursor moves after each note, from 0 to 16. It is shown as **Step** in the top bar, where the wheel changes it too; 0 keeps the cursor on its row. The arrow keys always move one row. **{ }** now do nothing.
- **Backtick turns on selection mode**, marked **select** in the top bar: every cursor movement extends the block instead of moving, the big Shift+Ctrl jumps included — Backtick, then **Shift+Ctrl+Alt+↓** twice, selects two whole cues. Backtick again leaves it with the block kept; **Esc** leaves it and clears the block.
- **Backtick no longer enters a key-off.** Use **z** (or **Shift+Z** on a layout that takes the bottom row), or set the **'** key to key-off on the Keymap tab.
- **Ctrl+←/→ no longer widen a column selection on the Timeline** — they nudge it instead. In Cues they still widen it.

The Cues view now shows you everywhere a pattern is used.

- **Put the cursor on a pattern number in the Cues view and every other placement of that pattern turns blue**, so you can see at a glance where else an edit to it will be heard.
- **With the Cues view open beside the Timeline or the Patterns view, it follows whichever one you are working in.** It highlights the pattern under the Timeline's cursor — with a frame round the exact cue slot you are in — or the pattern the Patterns view has open.

## Version 2.60.0 (2026-09-22)

The Timeline can draw the shape of a melody behind the notes, so a part reads as a line rather than as a column of letters.

- **Turn it on with *Pitch* in the toolbox**, above the Timeline and the Patterns view. It is off by default, and it changes nothing about what you have written — it only draws. Once you turn it on it stays on, in this browser.
- **Every sounding note gets a tick on a two-octave scale, and the ticks are joined up.** The scale runs an octave (or, in a non-octave tuning, a period) either side of the register the part is sitting in, so ordinary melodic motion never runs off the end of it and the line you see is the shape you wrote.
- **It follows slides and portamentos.** Rows whose note column says nothing still get their tick, so `G` between two notes draws the curve you hear instead of a straight line between its ends — and a row repeated by a pattern ditto is plotted like the note it repeats. The Ghosts switch does not change any of this; the shape stays true whether or not the grey values are printed.
- **An arpeggio draws all three of its pitches**, as a short bar spanning them with a mark at each, and the contour runs through the one the row is rooted on — because a row playing a chord should not look like a row playing a note.
- **A coloured tab in each cell's left margin names the register.** It runs along a spectrum, the way a spectrum runs — red at the bottom of the keyboard, through orange, yellow and green, to blue at the top — so you can tell a bass part from a lead at a glance, right across the screen. The shades are spaced by how far apart the eye can really tell them, rather than by dividing the spectrum evenly, so neighbouring registers never run together.
- **The contour is drawn in rose**, a colour nothing else in those cells wears, so it reads as something laid over the notes rather than as part of them.
- **The tab only changes colour when the music really moves register.** Stepping from B up to C does not recolour anything; a leap of more than an octave does, and that is where the contour breaks too, because the scale underneath it has moved.
- **It follows the song's tuning.** In Bohlen-Pierce the window is a tritave wide, not an octave, and the tab counts periods rather than octaves.

Each lane header now shows the lane's own volume and position, so you can see what an effect twenty rows back left behind.

- **Two extra cells under the meters**: the lane volume as `M` `$xx00`, and the lane's position as the command your song's panning model uses — `S` `$8aaa` in stereo and planar songs, `X` `$eeaa` in spatial ones, where it carries the height as well.
- **A lane the song never mentions stays grey**, so the ones it has something to say about are the ones that catch your eye. Writing `M` `$3F00` or `S` `$8080` counts as mentioning it, even though those are the values a lane starts at — the header shows what you wrote, not merely what the number happens to be.
- **The meters gained matching marks**: a notch on the VU showing the ceiling the lane volume sets, and a tick on the pan strip showing where the lane sits before the note's own panning offsets it.
- **Both keep reading while the lane is silent**, which is the point — a lane's volume and position outlive the notes that were playing when they were set.

The whole interface can be zoomed from the top bar.

- **A `−` 100% `+` control sits beside the language button.** Click the figure to go back to 100%, or roll the wheel over it. Your choice is remembered.
- **The grids stay sharp at every size** — they are redrawn at the new scale rather than magnified — and clicking still lands on the cell you aimed at.
- **Fixed: zooming stretched the window vertically** — the tab strip and the grid resized with the zoom but the app as a whole did not, so at 125% the status bar sat below the bottom of the screen and at 90% there was a band of empty space under it. Dialogs that cap their own height could overflow the screen the same way.

The File tab is quicker to get around.

- **Click a project's name to open it.** The name underlines and turns amber under the pointer; the Open button beside it still works exactly as before.
- **Download all** puts every project stored in this browser into a single dated ZIP — the backup the browser's own storage does not give you. Anything unsaved is not in it, so save first.


`.sop` files now open in Microtone, and the IyagiMusic player's **Remix in Microtone** button works for them.

- **A `.sop` needs no bank file.** It is the song format of a Korean OPL3 sequencer of the mid-to-late 1990s, found in the same BBS collections as the `.ims` files Microtone already read — but unlike an `.ims`, which only *names* its instruments, a `.sop` stores them. Drop one on the window and that is the whole song; Microtone will not ask you for a `.bnk`.
- **All twenty parts arrive, on their own lanes.** The format is written for a YMF262, which has twenty voices to the YM3812's eleven, and a Taud song has thirty-two lanes — so nothing is shared, stolen or cut, which is not true of playing the same file on an AdLib card.
- **Four-operator instruments stay four operators.** A `.sop` instrument may be two operator pairs joined into one voice, in any of the chip's four connections; each becomes an FM Rack with all four operators and the right algorithm, editable operator by operator like any other.
- **Panning survives.** A `.sop` is stereo — it sets each part hard left, centre or right — and that arrives as the lane's own pan position, so it is still a part you can move rather than something baked into the notes.
- **The song's scrolling credits arrive as the project message**, on the Project tab, and its title as the project name.
- **The grid is the one it was written on.** `.sop` is a sequencer format, so its own 4-to-16 rows a beat are used directly; a bar lands on a bar line and a cue is a whole number of bars.
- **Fixed: imported AdLib patches with feedback came out gritty.** The brightness fix below doubled how hard a modulator drives its carrier, and the feedback path rides on that same number — so patches using feedback ended up twice as harsh as the chip. Both are correct now, and the strongest feedback setting no longer skips its scaling altogether.
- **Fixed: imported AdLib songs came out dull and their drums came out quiet.** Two numbers in the OPL instrument compiler were wrong. A modulator was driving its carrier at half the depth the chip drives it, which took the bite off every FM patch — the harmonics an instrument reaches now run roughly twice as high. And the five rhythm drums were 6 dB down, because the chip sums its rhythm channels into the mix twice and the conversion summed them once. Both `.ims` and `.sop` imports are affected and both are fixed; re-import a song to pick it up.
- **Fixed: the vibrato on imported AdLib songs was far too slow and far too deep.** An instrument that asks for the chip's vibrato was wobbling at 0.8 Hz and three quarters of a semitone, instead of shimmering at 6 Hz and a fifteenth of one — so anything using it sounded like its pitch was dragging. Both `.sop` and `.ims` imports are affected and both are fixed; re-import a song to pick it up.
- **Songs sent over from the IyagiMusic player** (microtone.cc's "remix this" link) are routed by what the file's bytes say rather than by what it is called, so a `.sop` saved under an `.IMS` name still opens as a `.sop`.

## Version 2.59.1 (2026-09-17)

Channels and voices are now called LANES, everywhere in the app and in every document — and *voice* and *channel* now each mean one precise thing.

- **One name for the thing you write a part on.** The app used to call the same thing a *channel* in one place and a *voice* in another; it is a **lane** now — the instruction lane a part is written down and played back on, which is what old-school trackers were really doing all along.
- **You will see it on the Timeline and Cues right-click menus** (*Lane left*, *Lane right*), on the mute and solo tooltips, in the New project dialog's *Lanes* chooser, in the Project view's summary line, on the Panner's *Show this lane only*, in Find & Change's event counts and throughout the keyboard-shortcut help.
- **Two effects are renamed in the effect palette**: `M $xx00` is **Lane volume** and `N $xy00` is **Lane vol slide**. The effect letters, their arguments and what they do are all unchanged — only the labels are new.
- **Exported stems are named `Lane01…` instead of `Ch01…`** when you export per lane, and the stems dialog offers *Per lane* rather than *Per voice*.
- **The manual, the Engine Spec, the File Format and the Conversion Notes have been reworded to match**, including the glossary entry, so nothing in the documentation still calls a lane by two different names.
- **A VOICE is now strictly one sounding instance.** A layered instrument emits a voice per sounding layer; a New Note Action leaves the displaced note ringing as a background voice on the same lane; each FM operator and each jam-bank audition is a voice. That is the only thing the word means now.
- **A CHANNEL is now strictly audio routing.** A stereo project renders into two channels, a stereo sample carries two, a 5.1 export six, an ambisonic export sixteen. Nothing you write a part on is a channel any more.
- **The chord maker builds from six NOTES, not six voices** — which is the honest word for them, since the whole point of the tool is that all six are baked into one sample that plays on one voice. *Length* now offers *longest note* and *shortest note*, and Inversion lifts the lowest notes an octave. The metainstrument **Chord…** stack still says voices, because each of its members really is a separate sounding layer.
- **Arpeggio `J $xy00` sets the offsets for notes 2 and 3** rather than "voices 2/3" — an arpeggio cycles one voice through three pitches, it does not sound three at once.

Sample Lab's rate field no longer suggests downsampling a sample that is already stored above 32000 Hz.

- **Fixed: reopening such a sample offered to re-encode it down to 32000 Hz by default**, even though the info line above correctly showed its real, higher rate — the field now starts at the sample's own rate, so leaving it untouched and clicking Replace keeps the sound exactly as it was.

Sample Lab has a new Extend tool, so a short take can be repeated into a longer one without leaving the editor.

- **Extend asks how many times to repeat the current selection** — or, with nothing selected, the whole take — showing the resulting length before you commit to it, so a 0.3s hit repeated ×4 tells you it becomes 1.2s before you click through.
- **The new copies are selected afterwards**, ready for their own fade, gain or EQ without having to re-drag a selection over them.
- **Every chop split and, on a Replace, the pooled sample's loop markers carry straight through** the length change, exactly as they do across a Crop or a Cut.

The waveform painter can now repeat whatever you drew, so a short hand-drawn or seeded motif can fill a much longer sample without redrawing it.

- **A new Repeat × field sits beside Length in the Paint a waveform… dialog** (Instruments → New instrument) — set it above 1 and the sample you create is your drawing copy-pasted that many times back to back, so a 256-byte motif with Repeat ×16 lands as a 4096-byte sample.
- **What is on the canvas is never touched, however it got there** — hand-drawn or seeded with one of the shape buttons (Noise included) — repeating only changes the sample that gets created from it, so the drawing is still there exactly as you left it if you want to keep adjusting it.
- **A repeat that would not fit asks first**: if Length × Repeat is over the 64k-byte sample limit, a dialog tells you the highest repeat count that length allows and lets you proceed at that count or cancel and change the numbers yourself.

A waveform you paint by hand now starts in tune, so striking C-4 plays the tone you drew at exactly middle C, whatever length you painted it at.

- **The Paint a waveform… dialog (Instruments → New instrument) now sets the new instrument's sampling rate and detune automatically**, so the cycle you draw sounds at concert middle C on C-4 instead of whatever pitch its length happened to loop at — the default length used to play about two octaves flat, and any other length is corrected the same way.
- **Repainting an existing sample in place (Samples → Edit…) is unaffected**, since it keeps that sample's own tuning — every instrument already using it keeps sounding where you left it.

Every tick-box and slider in the app now takes the accent colour of the theme you are in, rather than the browser's own blue.

- **Fixed: the controls outside the Instruments view's General tab were browser-blue in every theme** — the accent is now stated once for the whole app, so every view, dialog and pop-up picks it up.
- **Where you will notice it**: the *follow* switch in the top bar, the Mastering rack's options, the Keymap and Project views, the Sample Lab, the Chord and Notation makers, the import dialogs, and the volume slider on the player page.
- **A control added later is themed the moment it appears**, so the app cannot drift back into a patchwork.
- **Fixed: the Mastering view's pre/post and series switches drew the accent outline with the left side missing** — segments after the first dropped their left edge to avoid doubling it up, so the highlight on a selected or hovered segment was left hanging open.

A slide no longer hides where it has got to: the Timeline and Patterns grids now show, in grey, the pitch, volume or panning that a bend has left standing on a row that says nothing.

- **A portamento shows its whole glide.** Under a `G $xxxx` the note column fills with the pitch each row starts on, all the way to the row where it arrives — so where a bend lands, and how long it takes, is something you read off the grid instead of counting ticks.
- **Volume and panning slides trail the same way.** `D`, `K`, `L` and a volume-column slide write the volume the row begins on; `P` and a panning-column slide write the position. Both are plain SET values in the column's own units, so a grey number is the number you would have to type there to sound the same.
- **Pitch slides `E` and `F` are covered too**, and so are the one-shot fine forms — `E $Fxxx`, `D $FX00` and `S $2x` do their work on the first tick, so their result sits on their own row.
- **Grey fills blanks and nothing else.** Anything you have typed keeps its own colour, and a portamento row goes on showing the target note you wrote; the pitch passing through is on the rows underneath.
- **The trail only marks movement** — it starts on the first row a bend has actually shifted something, not on the row carrying the command, and stops as soon as the value settles.
- **Where a value cannot be known it is left alone.** A retrigger's volume modifier (`Q`) and a metainstrument's per-layer volume and placement are not predicted, so the column stays quiet rather than showing a number that might be wrong.
- **On the Timeline the trail crosses pattern boundaries.** A portamento still travelling when a cue ends goes on showing where it is in the next one, and so do the volume and panning a lane is holding — the trail follows the song rather than stopping at the join. In the Patterns view a pattern still starts from silence, because a pattern there belongs to no cue in particular.
- **A new *Ghosts* button in the toolbox turns the grey off** — both the bend trails and the ditto repeats, since both are saying the same thing. It starts on, changes nothing in the song, and is not saved with it.

## Version 2.57.0 (2026-09-16)

The Mastering view now shows the crest factor and its allpassed twin together, so how much peak the chain has flattened is something you can see rather than something you work out.

- **The Crest readout carries a second figure** — the **allpassed crest**, the same 100 ms window measured after an all-pass cascade that scatters the phases and leaves the spectrum alone. A flat-topped waveform has an artificially low crest; all-passing it turns those tops back into peaks, so the distance between the two figures is how much peak has been eaten.
- **The ribbon under the readout draws that gap on every bar.** The coloured tip on the end of a bar is that window's gap — invisible on clean material, a third of the bar on something hard-clipped — so a passage the limiter is leaning on stands out while it plays.
- **Analyse song plots the pair on one chart, with the difference shaded between them.** The picker's separate *Crest* and *Phase-scrambled crest* entries are now a single **Crest** entry: flipping between two charts to compare their shapes was the one thing this comparison should never have needed.
- **The measurement is called the *allpassed crest* everywhere now**, rather than "phase-scrambled crest" — that is the name it is known by.
- The shaded band is drawn only where the allpassed reading runs *above* the plain one. Where it runs below — very peaky material that the cascade smears out — the two lines simply cross, because that is a different finding and must not read as the same one.
- The cascade now runs live while the Mastering view is open, which it did not before. It is real work, and it stops the moment you leave the view.

The Cmd1/Cmd2 columns of the Cues list are now block-selectable, so a run of cues can be given one command in a single step.

- **Select command words the way you select anything else** — drag across them, **Shift+arrows**, or **Ctrl+A** for the whole column with **Ctrl+←/→** to reach the other one. **Esc** clears the block and **Delete** blanks the commands in it, leaving every pattern number under them alone.
- **Fill a whole run of cues with one command.** Select the command words and press **Space**: the popup opens on the block's first cell, and what you pick — **LEN** 30 rows, a **HALT**, a **JMP** — is written to every word in the block, in one **Ctrl+Z**. It is also on the right-click menu as *Fill with command…*.
- **Copy and paste commands.** **Ctrl+C** / **Ctrl+X** / **Ctrl+V** carry whole instructions, arguments included, so an intro's set of cue lengths can be pasted onto the reprise. A paste rewrites only the commands and leaves every pattern number where it was — the mirror of a lane-cell paste, which has always left the commands alone.
- **The Cmd columns have a right-click menu at last**, with *Copy*, *Cut*, *Paste* and the command editor on it. Previously they offered nothing.
- **Delete** on a single command word clears it, as it empties a pattern slot.
- A selection is either lane cells or command words, never both: the arrows stop at the boundary rather than crossing it, and a copied block pastes back into the space it came from.

`S $73`–`S $76` now work on a metainstrument, so the pattern can say how a layered kit or an FM Rack should end its note.

- **Fixed: a New Note Action override written on a metainstrument's lane did nothing at all.** It was rejected along with the past-note commands `S $70`–`S $72`, which really do have to stay out — a layered kit's own layers live in the same background pool those commands empty. The override has no such problem: it only arms what happens to the note when the *next* one displaces it.
- **The override commands the whole note.** A metainstrument is one note, so `S $74` holds every layer of a kit rather than the first one while the rest cut, and on an FM Rack it releases the rack whole, modulators included. It replaces each layer's own New Note Action for that one note, and the next note clears it as it always has.
- **A released note is out of the pattern's reach, as it always was.** A rack left ringing in the background takes no effect written on the rows that follow it — a crusher or a filter change lands on the note being played, not the one that is fading away.

An FM Rack is no longer monophonic: operator 0's New Note Action, key lift and Duplicate Check now govern the whole rack, so a rack of bells rings on over the next row.

- **Fixed: an FM Rack was cut dead by the next note on its lane**, whatever its operator 0 was set to — the rack could not hand a note to the background, so every rack behaved as though it were set to *Note Cut*. A rack meant to ring, as a bell or a pad is, lost its tail at every row that followed it.
- **Operator 0 is the principal, and the note's lifetime is now its business too** — its New Note Action, its key lift and its Duplicate Check Type and Action are the whole rack's, alongside the envelope, fadeout and sample ending it already governed. The other operators are never asked: an operand has no life apart from the note it is shaping.
- **A released rack rings on whole.** The modulators go with the note they were shaping rather than being cut out from under it, so what you hear ringing is the patch and not operator 0's bare waveform — and the next note's own operators are untouched by it.
- **Duplicate Check reaches a rack at all now.** It asks about what the note will actually sound, so a rack set to *Duplicate Check: Instrument* takes out its own previous note as a sampled instrument would. Previously no Duplicate Check on a rack ever fired.
- **A ringing rack costs what a rack costs** — one voice per sounding operator — for as long as its tail lasts, so a slow fadeout on a big rack is worth watching on the voice count. *Note Cut* is still exactly as cheap as it was.
- **AdLib songs and banks import with their instruments set to cut, so an `.ims` sounds like the chip it was written for.** An OPL channel plays one note at a time and stops it dead when the next arrives, but converted patches were set to *Note Off* — so with the FM Rack fix old conversions are giving racks a tail at last, a sustaining patch would ring until the song ended. Every operator a `.ims` or `.bnk` import builds is now set to **Note Cut**, which is what the chip does.
- **Every imported AdLib operator now carries a fadeout taken from its own release rate**, which is what the release had been missing: a fadeout starts draining the moment the key is lifted, wherever the note happens to be, exactly as the chip does. Across the bank's patches the released tail now lands within a factor of two of real hardware for every release worth hearing, and anything faster than about 20 ms arrives as "immediately" either way.
- **It applies to both doors in**: converting an `.ims` song, and importing patches straight from a `.bnk` bank.
- **Re-import to pick this up** — the fadeout is written into the instruments as they convert, so anything you imported earlier keeps the old behaviour until you import it again.

A Key Lift NNA action has been re-worked to match the intended specifications precisely.

- **One thing goes with it.** *Key lift* is a New Note Action in its own right, so an instrument can be set to cut or to lift but not both — an imported AdLib note released early now plays out the rest of its attack before releasing, where before it released at once. Cut is the right trade when the alternative is a song that never stops, and you can still set any instrument back to *Key lift* by hand on the Instruments tab.
- **Fixed: a forced key lift reached only the first layer of a metainstrument.** `S $D0n1` with action 4 overrides the instrument's own New Note Action for one note, and on a layered kit or an FM Rack it now does that for every voice sounding the note rather than the first one alone. Written on an ordinary instrument it behaves exactly as before.
- **Key lift is now handled as the fifth New Note Action everywhere it is read**, rather than as a modifier that could be combined with the other four. Nothing you have set changes — every instrument that says *Key lift* still lifts, and every one that says cut, continue, off or fade is untouched. It was described as fifth NNA since the inception but the implementation had been disagreeing.

## Version 2.54.0 (2026-09-15)

A four-row keymap can now be split between your two hands, and a project can carry the keyboard it was written for.

- **Upper rows, extra** moves the top two rows of the board a fixed distance above the bottom two, so a four-row layout is two keyboards — one per hand — instead of four rows of the same one. On a small tuning that is what turns forty keys playing nearly the same half-dozen pitches into a board that actually runs: set it to the number of degrees the lower pair already covers and the whole board is one continuous run, or to a period and your right hand plays the octave above your left.
- **The rows keep their lattice.** Every interval inside a hand is exactly what **Sideways** and **Between rows** say it is — only the step between the two hands is the extra one, and the readout's new **Between hands** line names what that step is worth in cents and as the nearest plain interval, exactly as the two axes are named.
- **Layouts that used to need twenty hand-placed keys need one number.** A split board was previously only reachable through **Set every key…**, which meant giving up the generator entirely — and with it the ability to change the layout's steps afterwards.
- **The field appears once a layout has three rows**, since on two rows the top two *are* the whole board and moving the whole board is what **Origin value** already does. Untick a row and the number is remembered, so ticking it back brings the split back with it.
- **Embed in project** puts a copy of the layout into the `.taud` itself. Open that file anywhere and the layout is in the list marked **In project**, already on the keyboard, ahead of both the layout you chose and any layout bound to the tuning — for a piece that simply cannot be edited on the keyboard its reader happens to have. Close the project and your own layout comes back.
- **The song's copy is a snapshot, not a link.** Go on editing the layout afterwards and the button reads **Embed in project** again, because the two no longer match — press it once more to bring the song's copy up to date. It is a document edit like any other: one **Ctrl+Z**, and **Remove from project** takes it back out.
- **Nothing about playback changes.** A player ignores an embedded layout completely, and so does the TSVM device — a keymap decides which key on your keyboard types which degree, and it cannot reach the sound.

The tracker grids' context menu is no longer behind the right mouse button: `\` opens it at the cursor, and press-and-hold opens it on a touch screen.

- **`\` opens the menu over the cursor**, not over wherever the pointer was last left — so it offers what the cell the keyboard is actually on can do, and a paste from it lands on that row. Boards with a dedicated menu key can use that instead, and so can **Shift+F10**.
- **The menu can then be finished with the keyboard.** **←** and **→** walk its cells, **Home** and **End** jump to the ends, **↑** and **↓** step between its two rows, **Enter** picks the cell with the ring round it and **Esc** closes it. Every one of those wraps rather than stopping dead.
- **Press and hold opens it on a touch screen**, where there is no second button to press at all. A ring travels round what the menu will be about — the block you pressed inside, or the single cell, row band or lane header you pressed on — and the menu opens when the ring closes, so the wait is visible and so is the target.
- **Sliding your finger before the ring closes goes back to dragging a block**, which is how a selection is made on a touch screen, and letting go early does nothing at all. Holding the **left mouse button** still does nothing either — that is how a block is dragged with a mouse, and the button that opens the menu is right there.
- **Timeline, Cues and Patterns all behave the same way**, and each offers exactly what its right-click menu has always offered.
- **Fixed: the menu could show two highlighted cells at once** — one following the arrow keys and one following the mouse — from the first time `\` had been used onwards, right-click menus included. There is now exactly one, and the arrows and the pointer both move that same one.

Bit usage can now be asked about a passage, or about a single moment, rather than only about the whole take.

- **The Bit usage panel has a second chooser: Whole take, Last 3 s, or Last 400 ms.** The whole take is the figure you would quote for the file, and it is the one you have always had — but it is cumulative, so within seconds it is dominated by the loudest passage so far and never comes back down. The two rolling windows answer the question you can actually act on: what is *this* part of the song using?
- **They are the same two windows the loudness readings use**, so everything on the screen describes the same stretch of music: **3 s** is a passage, the way short-term loudness is, and **400 ms** is a hit, the way momentary is. Switching between all three is instant, and every span keeps running whichever one you are looking at.
- **All four figures follow the choice**, and so does the histogram under them — **Code span**, **Codes used**, **Effective bits** and **Entropy bits** all describe whichever span you picked.
- **Codes used is the one to watch.** On the whole take it can only climb; on a rolling window it rises and falls with the music, so a passage that is throwing bits away says so while you are listening to it rather than being averaged into everything that came before.

## Version 2.53.0 (2026-09-14)

The Mastering tab's two meters now draw the statistics they were only ever hinting at: the Levels bars carry both RMS readings and bracket where the level has actually been, and the Loudness bar shows the loudness range as a band rather than only as a number.

- **Each Levels bar now carries two RMS readings at once.** The bright **body** is the slow one — the same 300 ms window the Timeline's master strip has always shown — and the dimmer **rails** above and below it are the fast one. On steady material they sit flush and the bar reads as one block; otherwise one overhangs the other, and that step is the crest of the moment: rails past the body on a transient, body past the rails through a decay. It also settles the bar down, since only the rails jitter now rather than the whole thing.
- **The Levels bars carry three marks instead of a tick chasing itself.** The **two amber lines** are the 5th and 95th percentile of the last three seconds, joined by a rule: they bracket the level the mix is really working at, and the gap between them is its short-term dynamic range, read straight off the bar. A peak reading redrawn sixty times a second was never a line anyway — it was a blur with two edges, and now the edges are drawn.
- **The blue line is the true peak, and it holds.** It sits still for three seconds before falling away, and any peak louder than where it has fallen to takes it back up and starts the three seconds again — so the tallest thing that has happened recently stays where you can read it.
- **The numeric true-peak figure under the bars follows that same held value**, so the number and the blue line finally say the same thing. It used to report the instant, which changed too fast to read.
- **The Crest figure stopped flickering.** It is now peak over RMS with both halves measured over the same 100 ms window, instead of over whichever sixteen milliseconds the meter last caught — one kick inside a window that short read 18 dB and the gap after it read 3, so the number was a blur you could only average by eye. The faint ribbon along the top of its cell is the recent windows, so you can see it settling, climbing or collapsing rather than only where it is right now.
- **The Loudness bar draws LRA where it actually sits.** A blue band lies across the bar from the quiet passages to the loud ones, on the same LUFS axis as everything else there. **LRA** is only how *wide* that band is, which could never tell you whether a mix with 9 LU of range is sitting at −20 or at −11 — the band's two ends do. Hover the **LRA** readout for both of them as figures.

## Version 2.52.0 (2026-09-13)

The letter keys can now be laid out as an isomorphic keyboard, so a fine tuning is playable instead of merely writable — there is a new **Keymap** tab (**Shift+F9**) to build one in, and layouts travel between machines as `.taudkey` files.

- **The jam keys no longer have to be a piano.** A layout is a lattice: you say what one key to the right is worth and what one row up is worth, and every key follows. The same chord is then the same hand shape in every key, the way it is on a Lumatone or a Wicki–Hayden concertina — except on the keyboard you already own.
- **This is what makes a big tuning playable.** The piano layout can only reach the notes a piano has, so on 41-TET it left most of the tuning unreachable from the keyboard; a layout counted in *degrees* walks the tuning's own notes, and four rows of keys put nearly a whole 41-TET octave under both hands at once.
- **Six layouts come with it** — Piano (still the default, and unchanged), Bosanquet–Wilson, Wicki–Hayden, Harmonic Table, Octave rows for small tunings, and a plain Chromatic run for reaching every degree of a large one. Duplicate any of them to make one of your own.
- **The board shows what each key plays in the song's own notation** — Kite arrows on 41-TET, the CJK names on Shi'er lü — with the cents offset where a key lands between degrees, and a colour per degree so the shape of the layout is visible at a glance. Press a key to hear it and pick it out; **−** and **=** nudge that one key a degree either way.
- **The layout can sit under the grid while you work.** **Keys** in the toolbox draws the same board along the bottom of the Timeline and Patterns, at a third of the height — with each key lighting up as it sounds, and clickable if you would rather point at one than find it. It is off until you ask for it.
- **The readout tells you whether a layout is usable at all.** *Degrees reached* counts how many of the tuning's notes the board can play: `12 of 12` means you can write anything, `9 of 12` means three notes you cannot type. Beside it are the board's range, what each axis is worth in cents and as a plain interval, and how many keys double up.
- **Unequal temperaments get placed by hand.** A lattice only describes a keyboard when every step is the same size, so for Shi'er lü — or anything else whose degrees differ — **Set every key…** opens the whole board as one number per key, laid out the way the keyboard is, each showing the note it would play in that tuning's own notation. **Clearing a field leaves that key silent** — it keeps its place on the board but plays nothing, for a scale with fewer notes than the board has keys, or a gap that is part of the shape.
- **Ortholinear keyboards are drawn as they are**, in true columns with rectangular keycaps, rather than typewriter-staggered. It is a setting about your hardware, so it sits beside the **`'`** key and applies to every layout.
- **Fixed: pressing `/` in the tracker opened the browser's own find box** and swallowed everything typed after it — Firefox starts a Quick Find on that key, and nothing had ever claimed it back. Both `/` and `'` now belong to the app whatever layout is active, while **Ctrl+/** is still the browser's.
- **Layouts you save can be renamed** from the library's own bar. **Rename** and **Delete** grey out on the layouts that come with Microtone — duplicate one of those first — and a rename that would collide with another saved layout says so rather than quietly renumbering it.
- **Shi'er lü comes with a keyboard of its own** — placed by hand over four rows for its twelve unequal degrees, silent on the keys it has nothing to put under, and it appears by itself whenever you open a song in that tuning. Leave the tuning and the keyboard goes back to whatever you chose.
- **A layout can name a tuning**, and then it comes up by itself whenever you open a song written in that tuning.
- **A layout can take the bottom row too**, for ten more keys. It says so when you tick it, because the cost is real: key-off, cut, fade and the interrupt marker move to **Shift** plus the same letter, and so do mute and solo. The backtick is still key-off whatever happens, and **Delete** still clears a cell.
- **The `'` key is yours to assign.** It sits past the end of the letter rows where no layout can claim it, so it always does the same thing: pick key-off, note cut, note fade, fast fade or *clear the cell*, and it stays under your little finger whichever keyboard you switch to. It defaults to note cut, and belongs to the app rather than to any one layout.

**Ctrl+A** now grows sideways: **Ctrl+←** and **Ctrl+→** widen a column selection a whole lane at a time, in the **Timeline** and now in **Cues** too.

- **Ctrl+A** takes the whole column the cursor is in — one lane, top to bottom — and **Ctrl+←** / **Ctrl+→** add the column beside it, again for as many lanes as you want. The lane you started on stays put and the far edge walks, so a **Ctrl+←** after a **Ctrl+→** takes the last column back off; carry on and the block grows out the other side instead.
- With nothing selected the arrows start from the cursor's column, so **Ctrl+→** on its own selects this lane and the next.
- The **Cues** view gets the same pair for the first time. Its columns run to the end of the cue list rather than to the end of the address space you can scroll into, so selecting a column and pasting it somewhere never conjures thousands of empty cues into the file.
- The Cues grid also follows the cursor sideways now: walking a selection into lanes past the right-hand edge scrolls them into view instead of growing a block you cannot see.

**Find & Change** can now reach past the cells you opened it on, and says what that will cost before you agree to it.

- **Apply to** offers **whole pattern (nnnn)**, **whole column (nn patterns)** and **whole song (nnn patterns)** beside the selection you came in with. Each is counted, so *whole column (31 patterns)* tells you the size of the edit you are about to make.
- **Whole column** is every pattern one lane plays: change the second effect on a whole bass line without hunting down each of its patterns. Opened from a **Timeline** block it is the column the block was drawn in; from the **Patterns** toolbar it is the column that plays this pattern, when only one does.
- The wider scopes are offered from the right-click menu's **Find & Change** too, not just the Patterns toolbar. A scope that would mean nothing is not offered at all, and pattern numbers nothing has ever been written to stay out of both the counts and the edit.
- However far it reaches, the whole edit is still one **Ctrl+Z**.

## Version 2.50.0 (2026-09-12)

**Delete pattern** takes a pattern out of the song from the grid you are looking at.

- It is a new cell on the right-click menu of any cue slot that has a pattern in it, in both the **Timeline** and the **Cues** view, beside **Duplicate**. It empties the slot — that cue plays nothing on that lane now — and over a selection it empties every filled slot the block covers, skipping the empty ones, in one **Ctrl+Z**.
- The pattern itself goes only when it has nobody left: one other cues still play is kept exactly as it was, and one the selection was the last user of is deleted with the slot, which frees its number for the next **New pattern**. Nothing else is renumbered, so every other cue goes on playing what it always did.
- Undo brings back the slot *and* the pattern's music, note for note.

**Split here** and **Cut here** put a new bar line inside a cue, wherever you point at it, without moving a note of the song.

- Both are new cells on the row trough's right-click menu in the **Timeline**, beside **Patterns above / below**. Right-click the row number you want the new cue to start on: the cue you clicked keeps the rows above it, and the rest begin a fresh cue right after it.
- **Split here** gives that new cue exactly what was left over — a 64-row cue split at row `$20` becomes a cue of `$20` followed by one of `$20` — and touches nothing below it.
- **Cut here** gives it the cut cue's full length instead and re-bars the whole song below it: `$20`, then a full `$40`, then `$40`, with the song's last cue `$20` shorter to make up the difference. It is the one to reach for when the music turns out to be written a few rows out of step with the bar lines and you want it re-barred from that point on.
- Neither moves or loses a single row. The song stays exactly as long, every row plays exactly where and when it did, and all that changes is where the bar lines of the cue grid fall.
- Patterns are untangled as carefully as **Delete rows** does it: a pattern another cue still plays whole is copied rather than written over, lanes playing the same music go on sharing one copy, and the pattern numbers a rebuilt cue lets go of are used again instead of left behind. A **halt** or a jump written on the cue moves down to the cue that now ends where it used to, so playback flow still points at the same music.
- On a row that already starts a cue both cells are greyed — the bar line you would be asking for is the one already there. One **Ctrl+Z** undoes either.

A song can now call out to the program playing it: sixteen **interrupts**, written on the note column, firing exactly in time with the music.

- Press **b** on the note column to place a marker, then **[** / **]** or the mouse wheel to choose which of the sixteen it is — `I·0` through `I·F`. The command palette carries a button for each number.
- A marker makes no sound and disturbs nothing on its lane: a note already ringing there carries on ringing, and the instrument, volume and panning columns beside it do exactly what they always do.
- Put a `:` effect on the same row to hand the listening program a **number**, anywhere from `$0000` to `$FFFF` — which lamp, which line of dialogue, how hard to shake the screen. It means whatever the two of you agree it means. A marker with no `:` beside it sends `0`.
- In a wide song a row has two effect slots. A `:` in both means the left one is the argument and the right one is painted **red**, to say out loud that it is being ignored.
- A marker can also land part-way through a row: `S $Dx00` delays it by `x` ticks, exactly as it delays a note or a key-off. At the default tempo that is 20 ms a tick, which is the difference between a flash that hits with the music and one that does not.
- **Fixed:** in a wide song, a note delay written in the SECOND effect column did nothing at all — the note, key-off or marker on that row fired immediately instead of waiting. Either column carries it now; with one in each, the left one is used and the right one ignored.
- The same `:` can still extend a `J`, `O`, `2` or `3` sharing the row — the interrupt reads it without taking it away.
- **taudplay**, the player library, answers them with one callback per interrupt, so a game can flash a light, drop a subtitle or spawn a wave on the beat without ever guessing where the beat is. Markers are saved in the file like any other note, so a song carries its cues with it.

## Version 2.48.0 (2026-09-11)

Write the start and the end of a move, select the rows in between, and **Interpolate** draws the rest of it for you.

- It is a new cell in the right-click menu's tool row, in both the **Timeline** and the **Patterns** grid. The values already in the block are the control points; the empty rows between them get filled in with a curve. It appears when the selection covers one column it can fill — the note, volume, panning or effect column — or volume and panning together, which it then does in one pass and one undo step.
- Five curves. **Linear** is a straight ramp and **Cosine** is the same journey with the corners taken off. **Concave** hangs back and then rushes, **Convex** does the opposite; both are SoundFont's own curves, so a fade drawn with one matches the shape an instrument's envelope would have drawn. **Hermite** threads a single smooth line through every control point at once, so three or more of them flow rather than reading as a chain of separate ramps.
- Pitch gets a second choice. **Continuous** writes a note on every row — a true glide, retriggered each row. **Glissando** snaps the curve onto the song's own notation and writes only where the degree actually changes, so the glide reads as the notes it passes through; in a 19-TET song it steps in 19-TET.
- **Dither** rounds each row up or down at random, in proportion to where it really falls between the two whole numbers either side. A fade too gentle to move a whole step per row then follows the true line on average, instead of laying down a staircase of its own.
- Nothing is ever stamped over a command. A key off, a note cut or a fade in the middle of a glide stays exactly where it is and the glide runs either side of it; so do volume and panning slides, which are moves rather than levels and have no value for a curve to pass through.
- Effect arguments interpolate one effect at a time, so a block holding a vibrato and then a tremolo gets a curve for each and nothing across the join. What can be ramped is anything that is a real quantity — slide rates and portamento speed, the LFO speeds and depths of **H**, **U**, **R** and **Y**, tremor times, arpeggio offsets, sample offset, lane and global volume, tick speed and tempo, filter cutoff and resonance, bitcrusher depth and skip, overdrive amount, lane pan, and the spherical azimuth and elevation. The nibble-packed slide pairs stay out: a value halfway between "up by 4" and "down by 2" is a different command, not a middle one.
- A fade you already stepped in by hand can be smoothed too. When a block is almost entirely full and its values sit in flat runs, Interpolate offers to treat the start of each step as a control point and ramp the stretches between them — it asks first, because unlike everything else here that rewrites cells which already have values.
- Re-running it on the same block changes nothing the second time: the control points themselves are never rewritten.

## Version 2.46.0 (2026-09-10)

Open Microtone on a phone and you now land on the player rather than on a tracker you cannot use, and the player itself lays out in two columns when the screen is turned sideways or unfolded.

- The tracker wants a keyboard and a wide screen. On a phone it was never really usable, so a phone now opens the stand-alone player instead — with the link's query string carried across, so a link to a particular song still opens that song.
- Tablets are left alone: an iPad or an Android tablet still gets the full tracker, which in landscape it can drive perfectly well.
- **Open the tracker** sits at the top of the player, for when the guess is wrong or you simply want the tracker anyway. Taking it is remembered, so it is one tap once rather than one tap every visit, and if you were sent to the player the page says so and offers the same way out.
- Turned sideways — a phone in landscape, a Samsung fold opened out — the player splits into two equal halves: everything you touch on the left, the lane meters on the right. On a folding screen that puts the crease between the controls and the meters rather than through the middle of either, and the meters get a whole half of the screen instead of a strip at the bottom.
- The meters now follow the shape of the space they are given: lanes left to right across a wide panel, lanes top to bottom down a tall one — which is what the right-hand half of an unfolded phone is. They are drawn at the screen's real resolution now too, so the bars and the lane numbers are sharp rather than scaled up from a fixed picture.

MIDI import can now put a file back on the grid it was really written on, for the ones whose declared tempo is a work of fiction.

- Some MIDIs play at the right speed but are written against the wrong beat. A beat comes out 1.2 or 1.35 quarter notes long, so bar lines land mid-phrase, the row highlighting bands against nothing, and no **Rows/beat** setting rescues it — the grid itself is wrong, not the resolution. It is what you get when a file's ticks are really a fixed clock rather than a musical tempo, and when a part was typed in against the wrong project tempo.
- **Realign tempo grid** on the **Import MIDI…** dialog fixes it by rescaling the whole timeline onto the real tempo. Nothing plays faster or slower and no note moves against another: only the grid underneath them changes, so the song arrives with bars and beats where the music has bars and beats.
- *Detect it from the note timing* works the tempo out from where the notes actually fall. The import log says which tempo it settled on and lists the other readings of the same grid, since a stream of eighths at 162 BPM and one of sixteenths at 81 are the same notes and only you know which one the piece is.
- **…or the real tempo** takes the number straight from you and overrules the detector. It is also the only thing that can help when the timing is fine and the tempo *number* alone is wrong — that mistake leaves nothing in the notes for a detector to find.
- A MIDI that is already on its own grid is left completely alone, and one whose notes sit on no grid at all — a freely played performance — is refused rather than guessed at, and says so.
- Realignment fixes where the grid is; **Quantise timing** tidies how tightly the notes sit on it. They are separate settings and work together, in that order.

## Version 2.44.0 (2026-09-09)

Playback got about twice as fast, and not one sample of it sounds different.

- The mixer was doing a lot of work per lane per output sample that did not depend on the sample. The equal-energy pan law recomputed a cosine and a sine for lanes that were not moving anywhere, and the sample reader re-asked "is a sample modification running on this instrument?" separately for every tap of the interpolation kernel — six or seven times over, for every lane, forty-eight thousand times a second. Both answers are worked out once now and reused.
- Every lane was also filling a waveform ring buffer on every sample, sounding or not, for all sixty-four slots. Nothing in the web build reads it, so it is only filled when something asks for it.
- Measured on the demo songs, offline rendering went from around 5.5× real time to around 10.5× on the heavy ones, and from 19× to 37× on the light ones. On a device that was close to the edge — a tablet, an older phone — that is the difference between the occasional crackle and none.
- The output is bit-for-bit what it was. Every song in the demo set renders to exactly the same samples as before, so nothing you have written sounds any different for having got cheaper to play.

The Taud player page now runs on a small standalone library — one you can drop into your own page or game.

- **taudplay** is the playback half of Microtone with the tracker taken off: a transport, one fader per lane, and two read-outs per lane — how loud it is right now, and where it sits in the stereo image. It plays in a browser tab and it renders under Node.
- It is the same engine, so a song sounds the same wherever it is played, and a file the library bounces is byte-for-byte the file the app's own export writes.
- The faders are what make it worth having. A tracker song is thirty-two or sixty-four lanes that were written together, so a game can duck the lead going into a cave and bring the drums up in a fight — contextual scoring out of one file, rather than a folder of stems that have to be kept in step. Fades are smoothed inside the audio thread, so a slow one is a fade and not a staircase, and a lane's note-off tails and metainstrument layers fade with it.
- It carries no editor at all: no patterns, no instruments, no undo, no import, no metering beyond those two numbers. That is the whole point of it — the part that plays is a fraction of the part that edits.
- It is licensed under the LGPL, so it can be linked into a closed-source game. Microtone itself stays GPL.
- The player page is its first user. The lane meters and the transport read-out you see there come from exactly those two numbers per lane, which is how the cut was decided: whatever the page still needed, the library kept.

The mastering chain now reaches the surround and ambisonic exports as well, as a multichannel master.

- A quadraphonic, 5.1, 7.1 or ambisonic export used to be written from the sound field itself, upstream of the chain, so the file carried the mix rather than the master. It carries the master now.
- It is a *multichannel* master, and the difference is worth knowing: the trim, the high-pass, the equaliser and the output gain go on every channel with exactly the same settings, the compressor and the limiter each run **one** detector reading all the channels at once — so a loud moment in one direction never walks the sound field across the room — and the stereo width stage is skipped, because mid/side has no meaning across six speaker feeds.
- The limiter's ceiling is still a promise rather than a target, now on every channel of the file it writes. It is not a promise about what somebody else's decoder makes of those channels afterwards, and nothing can make it one.
- The Mastering tab still meters the stereo pair, since that is what playback delivers. The filters, the trim and the gain carry over to a multichannel file exactly, but the dynamics are reacting to its loudest channel — so a limiter that never moves on the stereo master can still be working on the 5.1 one. The export dialog says so when your song has a chain, and the manual spells out the rest.

Microtone has a Mastering tab: the chain a song is delivered through, and enough meters to see what it did.

- The new **Mastering** tab sits on **F6**, between Instruments and Project. Everything else in the app is about writing the music; this is about delivering it.
- Seven stages in signal order, each with its own switch: input trim, high-pass, a four-band equaliser, a compressor, stereo width, a look-ahead limiter, and output gain. With everything off the chain is not merely transparent — it is absent, and the song renders exactly as it did before.
- The equaliser draws its response curve over a **live spectrum** of the music, coloured by band in the same five inks the Radiation and Cloud scopes use — so the same frequencies wear the same colour wherever you meet them. All four bands start switched on at 0 dB, where a band is exactly the identity, so turning the equaliser on and reaching for a gain slider does what it looks like it should.
- Both spectral displays are tilted **+3 dB per octave**, the pink slope music already has, so a balanced mix reads roughly level and the top octaves are legible instead of being a sliver under the bass. Display only — the loudness, levels, crest and bit-usage figures are untouched by it, and the tilt is written on the spectral distribution's own key.
- The chain belongs to the SONG, not to the editor. It is saved in the file, each song in a multi-song project carries its own, and anything that plays the file correctly plays it through the same chain — so what you hear is what everyone hears.
- The limiter's ceiling is a promise rather than a target: nothing can overshoot it, on any material. Tick **True-peak ceiling** and it holds against the 4× oversampled peak instead, so the file is still under the ceiling after a resample or a lossy encode.
- A **pre / post** switch decides which side of the chain every meter reads. Both sides are measured every block, so switching is instant and the two readings always describe the same moment.
- Loudness to EBU R 128: momentary, short-term, gated integrated, loudness range and peak-to-loudness ratio, over a bar that draws the short-term reading with the momentary one ticked over it.
- Levels with an RMS bar, a true-peak line and a falling hold per channel, plus two clip indicators that answer different questions: the channel letter lights up as a lamp while clipping is happening, and the red tip past 0 dBFS latches — once a take has clipped at all it stays lit until you start another, because a clip thirty seconds ago is still in the file. Click a lit tip once you have seen it and every channel clears at once.
- Gain-reduction meters for the compressor and the limiter.
- A **bit usage** histogram: which output codes the delivered file actually touches, with the code span, the effective bits and the entropy the distribution really carries. A mix that peaks 12 dB down throws two of its bits away before any dither gets a say, and it shows up here as a narrow spike.
- The panel's chooser picks which delivery it describes. **16-bit · WAV export** is the default: a stereo WAV takes the mix bus straight to 16 bits and never touches the 8-bit stage, so that is what the census counts. **8-bit · Taud device** describes what a conforming player produces instead, binned from the dithered output itself. At 16 bits, codes used against the code span is a second reading — a gappy span is a coarser source blown up to fit.
- **Analyse song** renders the whole thing as fast as the machine can and plots a measurement every 100 ms — loudness, true peak, crest, and crest after a phase-scrambling all-pass cascade — for both sides of the chain at once, dashed for pre and solid for post. A sag in the middle eight or a limiter working three times as hard in the last chorus becomes something you can point at.
- …including a **spectral distribution** over the song's own time axis: one column per 100 ms with the five bands stacked as their share of that moment's energy, in the same colours. A bass-heavy passage is a tall salmon band, a bright one a tall violet one, and a mix that changes character halfway through says so at a glance.
- The gap between the plain crest and the phase-scrambled one is a direct reading of how much peak the processing has eaten: a fraction of a decibel on clean material, several decibels on something hard-clipped.
- Three measure-and-set buttons read the analysis and write one number each: the compressor's make-up for a true-peak target, its make-up for a loudness target, and the input trim so the mix reaches the compressor at the same level on every song. Make-up is where a master's level is actually found — it drives the limiter, which holds the ceiling — and the output gain stays yours; nothing writes it for you. They are arithmetic, not advice, and each lands as one ordinary undoable edit.
- Each of them writes a whole value rather than a nudge — the make-up the analysis was rendered at, plus the distance that render missed your target by — so clicking a second time computes the same number and changes nothing. Make-up goes through the compressor and the limiter, so one click may land a little short of an exact target; analyse and click again and it converges. Any *other* edit does retire the two make-up buttons until you re-run the analysis, because those numbers were measured through a chain that no longer exists. (The input trim button is never retired — the reading it works from sits upstream of the whole chain.)
- The tab makes no judgements at all. Nothing in it looks at your music and decides anything; that is the bargain the meters are there to keep.
- Fixed: the offline analysis stayed on screen after switching song or opening another project, describing music that was no longer loaded. It is emptied with the document now.
- **The File tab has moved to F9.** Project takes F7, and F8 still splits the screen.

Editing a stereo instrument now keeps its stereo pairing in sync.

- Fixed: editing a stereo instrument's loop points, play start, sample rate or detune — or picking a different sample for it — could leave its stereo pairing out of sync with what you had just set, and in the worst case leave it silently playing the sample you had just switched away from.
- The internal record that carries a stereo instrument's second channel no longer shows up as an editable zone in the Zones tab or the Advanced Zone Editor, where deleting or hand-editing it caused exactly that kind of desync.

Metainstruments now glide correctly under tone portamento (`G`).

- Fixed: gliding through a chain of tied notes (`G`) on a metainstrument whose layers carry their own pitch offset could keep sliding well past where it should have arrived, so the next slide in the chain cut it off before it ever settled — a bend that looked like it never stopped. It now lands exactly where a plain instrument's would.
- A layer that always sounds its own single pitch, whatever key struck it, now correctly ignores a portamento row instead of trying to bend a note it was never tracking in the first place.
- FM rack instruments — built from an operator algorithm rather than a stack of samples — glide correctly under the same fix, since their principal operator carries the same kind of pitch offset a layered metainstrument's first layer does.

The extended `2 $sexy : $fuuk` / `3 $sexy : $fuuk` command's funk-repeat operations (`$xuu` 102 and 12x) now actually repeat, instead of sitting stuck in place or throwing across the whole sample.

- Fixed: funk repeat stayed pinned inside the region it was pointed at instead of hopping the region itself through the rest of the sample, so on a short loop it read as a stuck jitter rather than a repeat. It now hops a whole region-length at a time, the same way `Z`'s own funk repeat does, reaching as far into the sample as there is room to move.
- An instrument whose loop already spans the entire sample correctly stays silent under funk repeat — there is nowhere left to hop to, the same rule `Z`'s funk repeat has always followed.
- The Samples tab's funk-repeat status line and waveform band now show this command's own walk, not just `Z`'s — a moving band and a "loop at … — step … of …" readout wherever it is walking, exactly as `Z $Fxxx` has always gotten.

The extended `2 $sexy : $fuuk` / `3 $sexy : $fuuk` command's invert operations (`$xuu` 101 and 11x) are now actually audible.

- Fixed: invert and jittered invert flipped the bytes they meant to in their own bookkeeping — the sample view's overlay showed it correctly — but the sound you actually heard was the untouched sample the whole time, on both lanes of a stereo sample and on a mono one alike.

## Version 2.41.3 (2026-09-09)

Paint Waveform gained the eight OPL3 chip waveforms as ready-made presets.

- A new **OPL3 waveforms** row sits below the usual shapes: Sine, Half sine, Abs sine, Pulse sine, Sine ×2, Abs sine ×2, Square and Log saw — the same eight waveforms an OPL3 FM chip can generate.

Loading a new song now clears the previous one's patterns fully, not just its cues.

- Fixed: opening a shorter song after a longer one could leave a lane still playing pattern data from the song you just closed, wherever a cue reached a pattern slot the new song never rewrote.

A Mastering Strip scope panel added with the + button now has something in its dropdown.

- Fixed: the scope-view dropdown on a freshly added panel was empty and could not be used to pick a view.

The chord maker's ratio field now reads `N:M` and `N/M` notation, not just a decimal.

- Type `3:2` or `3/2` for a perfect fifth, `5/4` for a major third — the field still takes a plain number too.

The sample view's live modification overlay now draws what the extended `2 $sexy : $fuuk` / `3 $sexy : $fuuk` command actually does, not just its classic form.

- Fixed: the sub-range an extended command narrows itself to was drawn as if the narrowing weren't there.
- Fixed: byte-pair swap, mirror, XOR, bit-rotate and bit-permute operations showed no change on the waveform at all, even though they were audible.

## Version 2.40.0 (2026-09-05)

Every play-indicator lamp in the app — the instrument lookup panel's own numbers, and the Instruments and Samples tabs' row dots — now brightens with how loud it's actually playing, instead of a flat on/off.

- A lamp brightens with its instrument's (or sample's) current volume rather than simply switching on, and fades back out over a short afterglow once the note releases, instead of cutting off.
- Several notes sharing one instrument, or one sample, combine — the lamp climbs toward full brightness with more of them sounding, but a quiet extra note never pushes it past what one loud note alone would show.
- A metainstrument's number lights for any of its layers, same as before.

Neutral chords — the third that sits exactly between major and minor — now have their own menu group.

- A **Neutral** group appears in the Chord… menu when the song is tuned to 17-, 24-, 31-, 41-, 53- or 96-TET: a neutral third is precisely half the fifth, and those are the tunings that can spell that half.
- Neutral triad, neutral 7th, the neutral triad under the tuning's own minor or major 7th, 6ths, add-9ths and 9ths, and a **Neutral chain** — the fifth halved, then its own fifth halved again.
- 53-TET's fifth is an odd number of steps, so it cannot be halved exactly: it gets both of the thirds either side, labelled `11/9` for the flat one and `16/13` for the sharp one.
- 12-TET halves its fifth at 350 cents but has no degree there — its nearest thirds are the plain major and minor, 50 cents either side — so it is offered nothing.

Picking a chord is now a two-step: a **Family** menu beside the **Chord** menu, so no dropdown has to hold the whole vocabulary.

- The chord vocabulary outgrew a single dropdown this batch — a 31-TET project has 135 chords, more than a screen can show — so the family is its own control and the chord menu holds one family at a time.
- Changing family lands on that family's first chord and keeps your inversion, clamped to what the new chord has, exactly as picking another chord always did.
- Fixed: in a finely divided tuning the chord dropdown ran off the bottom of the screen and left its last entries unpainted, so chords existed that the list would not show.

The chord maker can crop a chord to its shortest note.

- **Length** has a third setting, *shortest note*: the mix ends where the fastest note runs out, so nothing is left playing on alone and every frame of the result has the whole chord in it. Useful when the chord is going to loop, or when a decaying sample would otherwise thin out into its bass notes.

The metainstrument chord stack gained a preview, and no longer loses its inversion menu to a long chord name.

- **Preview** in the chord stack sounds the whole stack before you commit to it — the layer's own instrument at every pitch the panel is showing. Press it again to stop, and it stops by itself after a couple of seconds or as soon as you pick a different chord.
- Fixed: picking a chord with a long name drew the chord menu straight over the word **Inversion** beside it — the chord menu now takes whatever the row has spare and trims its own text with an ellipsis, leaving the inversion selector where it was.
- Tetrachord names that listed several modes at once now keep the first: `4-4-1 · diatonic · Superpyth major` rather than a name three modes long that no menu could show.

Arto and tendo — the extraclassical chords — are now on the chord menu, in every tuning that can play them.

- A new **Extraclassical (arto & tendo)** group appears in the Chord… menu, in the Sample Lab and in the metainstrument chord stack, whenever the song is tuned to 15-, 16-, 17-, 19-, 22-, 24-, 31-, 41-, 53- or 96-TET — 12-TET's thirds are nowhere near far enough out, so it never sees the group.
- An arto triad is a minor triad with its third pushed a further quarter tone down, and a tendo triad a major one with its third pushed up: they carry themselves like minor and major, but sit far enough out to sound like neither.
- Unlike a major and a minor third, which clash, an arto and a tendo third can sound over one root — **Cross-tonal** stacks both, and **Cross-tonal 7th** and **Slendric chain** carry that stack further up.
- The rest of the family follows: arto and tendo 7ths, the tendo dominant and the arto-tendo 7th, 6ths, add-9ths and 9ths, plus arto-diminished and tendo-augmented triads in the tunings whose own notation can spell them.
- 31-, 41- and 96-TET have more than one arto/tendo pair, so those entries name the just ratios each pair is nearest — `8/7·21/16` beside `7/6·9/7`, and 96-TET adds `15/13·13/10`.
- 22-TET is the odd one out and needs no quarter tones at all: its fifth is sharp enough that its own minor and major thirds have already drifted out to arto and tendo, so **Cross-tonal** there is simply its minor and major third sounding over one root.
- Each tuning is offered only the chords it can actually voice: in 15-TET and 17-TET the tendo 7th would land on the octave, so neither tuning is shown one.
- Chords counted in degrees of the song's tuning can be inverted now, so the inversion selector works on these the way it does on a major triad.

The instrument lookup panel now docks to the left of the Timeline and Patterns grid, instead of floating over it.

- It takes its own column at the grid's left edge, the same way the master strip docks to the right — the grid shifts over to make room instead of the list covering part of it.

Patterns can now say more per row: a new `:` effect extends the argument of another command sharing its row, in wide (Format 3) patterns only.

- New effect `:` pairs with another command on the same row, either order, to extend what that command's own argument can reach — it does nothing on its own, and nothing at all outside a Format-3 pattern.
- `J $xxxx : $yyyy` reaches two full-precision arpeggio offsets instead of two coarse ones, for arpeggios as microtonal as any other pitch effect.
- `O $abcd : $efgh` reaches a 32-bit sample offset, for seeking deep into samples too large for the plain 16-bit form.
- `2`/`3` paired with `:` open up a much wider set of sample-glitch operations — new rotate, add, XOR and bit-shuffling variants, finer scatter and sub-range choices, and speeds faster than one tick.
- The pattern grid paints a paired `:` and the command it extends in red, so the pairing reads at a glance.

## Version 2.35.1 (2026-09-04)

The envelope editor's two node buttons now do what they say, on every tab.

- **Fixed: ＋ Add node on the Pan, Pitch or Filter tab produced nothing you could hear.** A node array is only read when *Envelope present* is ticked, and nothing ticked it — while the Volume tab, whose envelope always runs, worked; adding a node now ticks the box for you, in the same undo step (and on Pitch or Filter it claims that role, as a first node-drag already did).
- **Fixed: the last node could not be removed at all.** The last node is what marks the end of an envelope, so deleting it left the node count exactly where it was and quietly zeroed the final level instead — which on a volume envelope is an instant note cut.
- **Fixed: a Sustain point holding the final level stopped holding it as soon as you added a node.** An enabled sustain point sitting on the last node now follows the end of the envelope, and a sustain range ending there grows to take the new node in.
- The click that brings an envelope into existence now switches **Sustain** on as well, with its start and end on the new last node — a new envelope holds its final level until key-off straight away, instead of needing two more boxes found first.
- Sustain and loop points left pointing past the end are pulled back in when an envelope gets shorter, so the record can no longer disagree with the spinners showing it.
- The per-zone envelope overrides in **Advanced Edit** run on the same rules as the instrument's own tabs now — they had their own copy of all of this, with the same faults.

An instrument's own **Vibrato** now sounds like the tracker it came from. It has always been there, in the Instruments tab under Vibrato, and it has never been audible — the deepest setting the Depth slider offers moved the pitch by about a tenth of what Impulse Tracker moves it, and some imported instruments moved it not at all.

- **Fixed: Depth did almost nothing.** Depth 255 is now ±1 semitone, the same as Impulse Tracker's own maximum, and the response is even all the way down — the calibration had it a factor of eleven too shallow.
- **Fixed: many imported IT instruments played no vibrato at all.** The two commonest speeds in Impulse Tracker samples landed exactly where the wave is flat, so the pitch never moved; every speed now sweeps, and a full cycle takes as many ticks as the original tracker took.
- **Fixed: imported XM instruments took minutes to fade their vibrato in.** FastTracker starts at full depth unless the instrument asks for a sweep, and that instruction was being read as a very slow ramp instead.
- Imported songs can therefore sound different wherever they use instrument vibrato — deeper, and at the speed their original tracker meant.
- AdLib and OPL imports keep the chip's own ~6 Hz, 7-cent vibrato, now placed eight times more precisely against the song's tempo.
- Speed, Sweep, Rate and Wave are unchanged in meaning: Sweep is FastTracker's ramp-in in ticks, Rate is Impulse Tracker's, and setting neither means full depth from the first tick.

A metainstrument now has a second sub-tab, **Options**, holding the two flags its record has always carried and nothing has ever been able to set.

- **Percussion** keeps Transpose and Retune off this instrument's notes and gives it its own stem on export — the same flag an ordinary instrument has had in its General tab all along, and it reads the same way here. It changes nothing about playback.
- **Strict layering** (Layered records only) drops a layer whose own zones do not cover the note, instead of letting it fall through to that instrument's base sample — which is what makes a closed hi-hat ring under an open one in an imported kit. Converted SoundFont kits arrive with it already set; now you can see that, and turn it off to hear the difference.
- Both are one undo step each, and neither touches the layer table or a rack's algorithm. The flag byte is quoted in hex beside them, for when something needs reporting.

**Ctrl+F** finds things. Pick a column, pick a test, type a value, and Enter walks the cursor from one match to the next — the tracker equivalent of the find bar every other program has had for thirty years.

- From the **Timeline** it searches the whole song in play order, across every lane, so a match is a place the cursor simply goes. A pattern placed in six cues is found in all six.
- From **Patterns** it searches the pattern bank instead, and the column follows the match to whichever pattern it is in — which is the only way to reach a pattern no cue has placed yet.
- **Enter** goes to the next match, **Shift+Enter** to the previous one, and both wrap round the end. The count beside the box reads *3 of 17*, so you know both where you are and whether there is anything to find. **Esc** puts the bar away and hands the keys back to the grid.
- Values are read in the column's own base — hex, like the grid — with `#` for decimal, and the note column also takes names, so `C-4` and `$5000` are the same search. The bar reads back what it parsed, beside the box.
- One test covers nearly everything worth searching for. For more, **Criteria…** opens the Find & Change conditions editor without its Change half: several terms ANDed, alternatives ORed, ranges, *every fourth row*. The criteria are shared with Find & Change, so finding a set of cells and then changing them is one thought rather than two typings.

A metainstrument layer can now be **non-melodic**: tick *fixed* beside its detune and the layer sounds one note whatever key is played, with the field beside the box becoming that note — an absolute pitch, typed as `$5000` or as `C-4`.

- This is for the layers that are a *sound* rather than a pitch: the click of a hammer, a breath, a bar of noise under the low keys. Before it, that took one sample per key.
- The layer's **pitch range still decides which keys reach it** — the flag only fixes what it plays when one does — and its mix, velocity range and everything else work exactly as before. A chord stack built off a fixed layer becomes a chord of absolute pitches.
- Ticking and unticking the box keeps the note the row was showing, so nothing jumps while you make up your mind.

**Defragment sample memory**, in Project → Housekeeping, slides every sample down against the start of the pool and closes the gaps that deleting and replacing samples leave behind.

- The other Housekeeping buttons free memory; this is the only one that moves any. What it buys is the free space as **one run** instead of a dozen pieces too small to import into — the reason a project can refuse a 60 KB sample while reporting 3 MB free.
- The confirmation says how much moves, how much closes up, and how big the largest free run becomes, so you can see whether it was worth pressing before you press it.
- Every instrument, patch and loaded recording that pointed into the moved memory is repointed with it, and samples that share bytes travel together: a defragmented project renders identically, note for note. One undo step.
- A sample pointing outside the pool stops it, since those addresses are not ours to move — run *Cleanup instruments & samples* first, which drops the junk records that claim them.

## Version 2.33.0 (2026-09-03)

The marker editor in Instruments can now find a loop for you. Set the loop mode to forward or ping-pong, pick how much of a click you will accept, and it searches the sample for the region that plays cleanest at that setting — then writes the two numbers into the loop start and loop end you were about to type yourself.

- **Auto loop**, beside the C4 audition button, offers *cleanest*, *balanced* and *longest*. Cleanest takes the shortest region that plays seamlessly; longest keeps as much of the sample as it can and accepts a soft tick; balanced sits between them. Choosing one runs the search — a few milliseconds, even on a full 64 KB sample — and **Find** runs it again after you have moved something by hand.
- **It tells you what it found**: how many bytes and pitch cycles the loop covers, and how loud the seam it left is, in dB below the sound carrying it. Anything under about -20 dB is texture rather than a tick. Press C4 and hear it — the audition follows the new markers immediately.
- **The two loop modes are searched differently, because they click differently.** A forward loop jumps from the end back to the start, so the search looks for two places in the sample that continue each other, and only considers lengths that are whole pitch cycles. A ping-pong loop turns round at each end instead, so what matters is landing both ends on a peak or a trough of the wave — never on a zero crossing, which is the exact opposite of what the forward search wants.
- **It never takes your numbers away.** The search writes only when you ask for one, as a single undo step, and typing over the result or dragging a marker afterwards leaves it alone — the readout simply clears, because it is no longer describing what is on screen.
- When no region meets the setting you picked, it says so and gives you the cleanest the sample allows rather than pretending. On material that keeps changing — anything with a decay, a vibrato or a filter opening — a long loop has no clean seam to find, and the readout will mention the longer loop that is there if you crossfade it in the Sample Lab first.
- The loop start is kept out of the attack and out of the decayed tail, and never lands before the play start.

There is a second way to build a project now: instead of importing sounds one at a time, load a handful of very long recordings straight into the sample memory and cut every instrument you need out of them. An instrument can only ever play 65535 bytes — about two seconds at 32 kHz — but the memory it plays out of is 8 MB, and until now nothing could put a recording longer than an instrument into it.

- **None of it needs anything loaded first.** *All sample memory* is listed at the top of the Samples list in every project — including every project that predates all of this — and selecting it opens the map on everything the pool holds, every sample the song uses, end to end. Drag and cut out of that just as you would out of a recording you loaded yourself; the new instrument takes the rate of whichever sample the window starts inside. Lifting one hit out of a drum loop that arrived with a module needs no import at all.
- **Load recording…**, above the Samples list, puts a whole audio file into memory as it is. No length limit beyond the memory itself, no instrument slot used, no chopping. It asks what rate to keep it at — a lower one costs proportionally fewer bytes — and offers to fold a stereo file to mono, telling you what each choice will cost against the room actually left.
- A loaded recording lists at the top under **In memory** and its bytes are then reserved: no import, duplicate or Housekeeping sweep will write over them or free them while it is there.
- **Map**, in the Samples toolbar, draws the sample memory as a waveform wrapped across as many lines as it takes, with the byte address of every line down the left — a hex dump with audio where the digits would be. It is the only way to see a recording longer than a screen, and selecting one always opens it.
  - Zoom in to individual bytes or out to the whole 8 MB; Ctrl+wheel zooms about the byte under the pointer, and **Fit** picks a readable length for whatever is on screen. The map takes whatever height the window has, so a tall screen shows more lines rather than empty space below eight of them.
  - Under each line is a strip of **blocks**, one per sample, each carrying its own number and name, coloured so that no two touching blocks are ever the same, and each starting a rule that runs up through the waveform where its audio begins — so a pool packed end to end reads as the samples it is made of rather than as one long bar. A sample keeps its colour everywhere it appears, including across the several lines a long one spans. Clicking a block selects that sample. The hairline reads out the address, the byte's value, and which recording and sample it falls inside. While the song plays, a tick per voice runs through the lines.
- **Hear a window before you cut it.** ▶ in the map auditions the selection — or the sample the list is on, when there is no selection — and ↻ beside it repeats until stopped, which is how a loop point gets judged. Double-click anywhere on the map to hear a few seconds from that byte, which is how you walk a long recording without selecting anything first. A window inside a stereo recording is auditioned as the pair it would be cut as, and everything plays at the rate the cut would give it, so what you hear is what you get. It works whether or not the song is playing, and costs no instrument slot and no voice.
- **Drag across the map to select a window, then Cut instrument…** — the new instrument plays exactly those bytes at the recording's own rate, and **nothing is copied**. A hundred windows onto one recording cost a hundred instrument records and no extra memory at all; editing that audio later changes every window on it, which is the point of working this way. A stereo recording cuts stereo instruments.
- **Deleting a recording keeps the instruments cut out of it.** Their windows keep their audio and go on playing; everything else the recording held is freed.
- **From the list**, a new row under *Sample ptr* in Instruments → General, binds a sample by picking it instead of by typing an address. Every sample in the pool is there, with the recordings in memory in a group of their own, and choosing one writes its pointer, length, rate and loop in a single undo step.
- **Play start now has a spinner in Instruments → General**, beside sample length and the loop points, so a number read off the waveform's hairline can be typed straight in rather than dragged in the marker editor.
- The sample-memory panel names recordings too — their own colour in the key, their own line in the notes, and a hover that says which one a stretch of memory belongs to.
- **Fixed: the funk-repeat readout shifted the waveform up and down while you watched it.** The line comes and went with the effect, from above the picture; it now sits below it.

Impulse Tracker songs come in two shapes — one that names instruments and one that names samples directly — and the sample-shaped ones were importing with three of the sample's own properties thrown away. All three are fixed. Instrument-shaped `.it` files were always correct and import exactly as before.

- **Fixed: notes piled up and rang on forever.** A sample-mode file has no New Note Action at all: a new note simply replaces whatever the lane was playing. The importer was giving every sample Note Off instead, so each trigger left the old note running in the background — and a bare sample has no volume envelope and no fadeout to ever make it stop. Sample-mode imports are now Note Cut, which is what the tracker does.
- **Fixed: the stereo image collapsed to the centre.** An IT sample can set its own default panning, and the importer was ignoring it and centring everything. One 33-sample song from 1998 had 17 samples panned in the original; all 17 now arrive where they were put.
- **Fixed: samples lost their auto-vibrato.** The per-sample vibrato speed, depth, rate and waveform now come across, the same as they already did for instrument-mode songs.

## Version 2.30.0 (2026-09-02)

- **이야기 뮤직 사운드를 FM 랙 그대로.** Microtone now opens **Iyagi Music Sound** files (`.ims`) — the music format of *Iyagi*, the Korean BBS terminal of the early 1990s, which played through an AdLib card. Every instrument the song names is compiled into an **FM Rack**: two operators wired the way the chip wired them, over single-cycle samples of the chip's own four waveforms, with its envelopes in real seconds and its feedback closed through a z⁻¹ tap. What opens is not a recording of the song but the song, editable operator by operator.
  - **Drop the `.bnk` in with it.** These songs *name* their instruments instead of storing them, so a bank file is what makes them audible — drop the pair together, or the pair the song came with, and they are matched up for you. Without one, the general AdLib bank that ships with Microtone resolves nearly every name in the wild.
  - **The grid is the composer's own.** The row spacing is recovered from the song's own timing rather than guessed, so the notes land where they were written, and the tempo is chosen to give each row as many ticks as it can hold — which is what keeps an AdLib percussive attack sharp instead of smearing it over a row.
  - **Rhythm-mode drums come through as drums.** The bass drum and tom stay pitched FM voices; the hi-hat, snare and cymbal — which the chip builds out of noise rather than an oscillator — arrive as their own waveform with the patch's envelope still on top.
  - **What opens is an ordinary concert-pitch song**: A4 at 440 Hz, 12-TET, and — where the song's bar does not divide a 64-row pattern — one bar to a cue, so the grid you are handed is the grid the music is in. (The AdLib card's own pitch is six tenths of a cent above concert; every note moves by the same amount, so nothing inside the song shifts.)
  - Pitch bends, which this format uses for all its portamento and vibrato, are followed row by row: exact at every row, and smoother than the row grid in between is lost.
- **Instruments → Import… takes a raw AdLib bank now, with no song required.** Pick a `.BNK` file the same way you would a Taud file or a SoundFont, and every named patch in it lists for you to choose from — filterable, with **All**/**None**.
  - **Each patch you pick arrives as an ordinary two-operator FM Rack** — the same kind of instrument an `.ims`/`.rol` import builds — playable across the whole keyboard and ready to have its own envelopes, filters and vibrato worked on like any other instrument.
  - **Patches import melodically, not as drums**, because a bare bank carries no song to say which of them, if any, were meant for rhythm mode; that distinction only comes through when the whole song is imported alongside its bank.
- **Fixed: an FM Rack played quietly also played duller** — the volume column was reaching the operators as well as the finished patch, and a modulator's level is its *depth*, so turning a patch down shallowed out its own modulation. Volume now changes how loud a rack is and nothing else about it.
- **Fixed: MIDI imports lost their drums** — a note only a handful of MIDI ticks long rounded to zero length on the tracker grid and was thrown away, and that is exactly how percussion is written: GM kits ignore note-off, so sequencers give each hit the shortest note they can, one or two ticks. Any note the file gave a length now keeps at least the shortest length the grid can hold, and a drum hit still rings its sample out in full because it never had a key-off to begin with.
  - Measured on one piano-and-drums MIDI: 50 notes were being dropped, 49 of them percussion. Another test file lost every note it had and refused to convert at all.
  - **Which short notes survived used to be luck of the draw.** The same two-tick hit lived or died depending on which tick of the bar it started on, because the conversion to tracker time rounds — so a drum part could come through with half its hits missing and no pattern to it. Length is now the only thing that decides, and nothing the file actually played is below the floor.
  - **A note the file writes as zero-length is still dropped** — switched on and off at the same instant. That is a sequencer artefact rather than something anyone played, and rescuing it would add clicks that were never in the music.
- **The MIDI import dialog reads as a form now.** Its tick boxes sit in a column down the left, where they can be scanned and hit along one edge; its dropdowns share a column and a width; and what each option costs you has moved out of the label into a line of its own underneath. The name of a setting is now the name of the setting, rather than a sentence you have to read to the end of to find the checkbox.

## Version 2.29.0 (2026-09-02)

- **Quantise timing on the MIDI import dialog.** A new option, **off by default**, that snaps every note onset onto a beat grid. A MIDI that was *played* rather than stepped in carries its performance in exactly the sub-row note delays the converter writes, so quantising throws that away — swing, flams, grace notes and any deliberate push or drag go along with the mistakes, which is why the option is off and why the label says so.
  - *Auto* snaps to the subdivision the piece already uses, *Tracker rows* snaps to the pattern grid itself (after which no note needs a delay at all), and the fractions snap to a fixed division of the beat.
  - Both ends of every note are snapped, its start and its release, so a quantised note lasts a whole number of grid steps instead of keeping the ragged release it was played with. Notes shorter than half a step stay as short as the grid can hold them, so a drum hit or a grace note is not fattened into a sixteenth.
  - Where that leaves two strikes of the same key on one grid point — a flam, quantised — they become the one strike they now are, rather than two notes overlapping by a hair and costing two lanes for it.
- **The Samples waveform reads out the byte under your pointer.** Move over the waveform and a hairline follows it, captioned with the byte offset under the line, that offset in hex, and the byte's own value. Bytes are the unit everything else about a sample is spelled in — loop points, `O` offsets, the ranges the sample-modification commands work over — so a number can now be read off the picture instead of estimated.
- **Envelope Carry: a note can pick the envelope up where the last one left it.** Every envelope tab in the Instruments view gains a **Carry** box beside *Envelope present*. Tick it and a new note does not restart that envelope — the playhead stays where it was — so a slow pan sweep, a filter opening or a long decay runs across a whole phrase of repeated notes instead of resetting on each one. Each of the four envelopes decides for itself, and a zone in Advanced Edit can decide for its own copy.
  - Carry is ignored where there is nothing worth keeping: after a key-off, and on a note that changes instrument. Either would otherwise start the new note part way down the old one's release.
- **Fixed: imported `.it` songs restarted their envelopes on notes tied by portamento** — ImpulseTracker leaves the envelopes running when a row carries a note, an instrument number and a tone portamento at once, so the instrument number on such a row is habit rather than intent. Microtone re-attacks there by design, so the import now drops that redundant number instead and the slide chain keeps its envelope, exactly as it does in IT. A row that genuinely changes instrument mid-slide keeps its number.
- **Fixed: an instrument's auto-vibrato went silent on every note a zone covered** — the five auto-vibrato fields share one *inherit* flag, and a zone that said nothing about vibrato was being read as saying "none", so a keyboard-mapped instrument lost its vibrato everywhere a zone matched, which is everywhere. Zones now inherit the whole block, and Advanced Edit has one **Auto-vibrato override** switch over the five fields instead of four number boxes whose zeroes did the damage.
- **Fixed: the Korean interface failed to load at all** — a missing comma in the translation file, from the note-effect cheat-sheet edit that shipped just before it.

## Version 2.27.0 (2026-08-28)

- **FM synthesis, out of the samples you already have.** **Meta… → FM Rack** in the Instruments view builds an instrument out of several others, but instead of layering them it wires them into each other: one operator's output bends where in the next one's waveform the sound is being read, and what comes out is a tone neither sample contains. The rack is **one voice** however many operators it holds — the modulators are never heard on their own, only what they did to the carrier. Two operators is already a bell, a bass or a wooden knock, depending entirely on what you point them at.
  - **The oscillator is a whole instrument, not a sine table.** Every operator keeps its own sample, loop, envelopes, filter and auto-vibrato, so an operator can fade in, sweep its own filter or vibrato while it modulates. Give one a per-note envelope and the patch changes colour as it decays, which is the thing FM has always been for.
  - **Operator 0 is the principal**, marked ▸: it is the one that reaches the lane, so its envelope, its fadeout and its sample ending are the note's own length.
- **The loop is the cycle, and that is the whole trick.** An operator's loop length is what one unit of modulation is worth, so a single-cycle looped waveform behaves exactly like a classic FM operator: at 0 dB the modulator sweeps a whole cycle either way, and each decibel above that is brighter. Point an operator at a drum hit or a pad instead and it scrubs the whole sample — a much stranger noise, and a perfectly usable one.
  - **Level is the index, ratio is the interval.** An operator's **level** is its output when it carries and its modulation depth when it modulates — one number, the way every FM instrument has done it. Its **ratio** is a detune from the played note: an octave up is the 2:1 modulator that makes harmonic tones, a twelfth is the inharmonic one that makes bells and metal.
  - **Velocity and key ranges gate operators, so a patch can get brighter as you play harder.** An operator whose pitch or velocity bounds exclude the note is simply silent for it. Narrow a bright modulator to the top of the velocity range and the patch opens up under your fingers instead of just getting louder.
- **The wiring is yours to draw, not a numbered algorithm to choose from.** The **FM** tab's Algorithm section is the patch's routing, and it will do anything: chains, several carriers summed, one modulator feeding two others, ring modulation, an inverted modulator, an operator modulating itself a sample later. A line above the list reads the whole thing back as an expression — `0[1[2]] + 3` is "operator 2 modulates 1 modulates 0, and 3 is a carrier beside it" — so you can check a patch at a glance instead of tracing rows.
  - **…and it draws itself.** Under that line is the diagram an FM chip's manual would print, turned on its side so the signal runs left to right into OUT: a box per operator, a wire into one for modulation, a curl over one for an operator modulating itself, and wires meeting where they are summed. Ring modulation and inversion get a mark of their own, because meeting wires would read as a sum. It is drawn from the algorithm itself, so it cannot drift from what the patch does — and it disappears while the algorithm does not verify, rather than showing half a patch.
  - **Drag an operator by the handle in its # column and the algorithm is rewired to match**, which means the patch sounds identical and only the choice of principal changes. The algorithm's words are dragged the same way.
  - **The toolbar meter is the real limit.** The operator table and the algorithm share one 252-byte instrument record — 10 bytes an operator, 2 a word — so more operators means less room for wiring. The bar shows both spent against one budget rather than making you discover the ceiling by hitting it.
  - **An algorithm you are still wiring stays on screen, and stays out of the song.** You cannot rearrange a rack without passing through states that do not add up, so an edit that does not verify is held in the editor — the words stay there, red, editable, under a banner saying what is wrong — while the rack in the song goes on playing the last algorithm that worked. Repair the flagged row and the whole held edit is applied in one step; leave the FM tab and it is dropped, and the working rack is still there. A rack that arrives from elsewhere without a valid algorithm says it is silent under the same banner.
  - **A rack that does not add up says so, and stays silent rather than guessing.** The ≡ figure beside each word is how many values are stacked after it; a finished algorithm ends on exactly one, and that value is the sound. If it does not, the row that broke it is highlighted and the expression line says why. An operator no word mentions is badged *unwired* — it still costs its bytes — and that is the only kind that can be removed, because deleting one the algorithm still points at would break the patch under you.
  - **It is in the format, so it travels.** An FM rack is Metainstrument type 4 and rides inside an ordinary instrument slot, saving, loading, importing, renumbering and Housekeeping like anything else. The File Format spec §7.7 and the Engine Spec §5.5.1 carry the whole definition.
- **The documentation now says plainly what a metainstrument is.** *Metainstrument* is the family — an instrument whose record holds a table of other instruments instead of a sample — and it has two kinds: **Layered** (type 0), which sounds its table side by side, and **FM Rack** (type 4), which wires the same table into itself and comes out as one voice. They share the record, byte for byte, and differ in what the entries mean. The User Manual gains a section that says so before either kind is built, the File Format and Engine specs separate the family's rules from each kind's, the Note Effects reference defines the terms where it defines the rest of the tracker lingo, and the two pickers are now titled by the kind they build.
- **Layers and operators are reordered by dragging them.** Every row of a metainstrument's Layers table, of an FM rack and of an FM algorithm now carries a grip in its # column: take hold of it and the row moves through the list under your finger, dropping where you let go. The ▲ ▼ buttons it replaces are gone, and with them a row of clicking to move a layer three places — which was also three undo steps, where a drag is one. It works with a touchscreen, which those buttons never really did at that size, and the list scrolls itself when you drag past the end of it.
  - **Without a pointer, nothing is lost.** The grip is still a button: tab to it and ↑ ↓ move the row, keeping the focus on it, so several moves in a row are as quick as they were.
- **The Instruments toolbox is two tidy rows.** Seven buttons had grown into a wall down the side of the list; there are now six, three to a row: **New / Sample / Import** are the three ways to fill a slot from outside the project, and **Record / Paint / Meta** are the three that make something new inside it.
  - **Meta… asks which kind first, and explains both.** New metainstrument… and New FM rack… were two labels for the same picker over the same instruments, and nothing on either said what the difference was. One button now opens a chooser with a picture, a heading and a paragraph per kind — *Layered*, where every child is heard and the mixer adds them up, against *FM Rack*, where the children bend each other's pitch and only operator 0 reaches the mixer — and then hands you the picker you already know.

## Version 2.24.0 (2026-08-27)

- **History-accurate ProTracker 1.x Funk Repeat: rescued from 68000 assembly.** `Z $F0xx` hops the sounding **loop** through the sample, a whole loop length at a time, at the speed `$xx` — `$80` every tick, `$40` every other one, `$00` off. The loop keeps its length, so the note goes on repeating a window of the same size at the same pitch, but every step that window jumps to the next block of the sample and, when the next block would run off the end, snaps back to where the instrument's loop really is. Point it at a short loop inside a long sample and one held note scans the whole waveform in coarse grains and keeps cycling: the material changes, the pitch does not. Nothing is written to the sample, and the next note puts the loop back.
  - **This is not `S $F0xx`, and never was.** ProTracker's `EFx` is one slot that held two entirely different algorithms. 1.0C had Funk Repeat, which moves the loop and leaves the sample alone; 1.1B threw that step away and put Invert Loop in its place, which leaves the loop alone and one's-complements its bytes where they lie. Everything since implements the replacement — and ProTracker never renamed the routine around it, so the code everyone reads calls the *inverter* `mt_FunkIt`. Both are here now, they are independent, and they can run on one voice at once.
  - **It needs a short loop, and now you know why.** The step is one loop length and the whole window has to fit before the end of the sample, so a loop sitting at the tail of its sample has nowhere to go and the effect is silent. That is ProTracker's behaviour, not a limitation added here — it is what the original manual meant by "*this command will need a short loop ($10,20,40,80 etc. bytes) to work*".
  - **The loop moves between repeats, not mid-repeat.** On the Amiga the walk wrote into the sound chip's repeat register and the hardware picked it up when the loop restarted, so the block already sounding always finished first. That is kept, which is why the effect steps rather than clicks.
  - **The speed ladder is a running phase.** `$xx` sits on ProTracker's own uneven table — the full ladder with its tick periods is in the effect reference, under `S $F0xx`, which shares it — and the counter behind it is never reset: not by a new note, not by changing the speed, not by `Z $F000`. Change speed mid-phrase and the first step lands wherever the running count puts it, exactly as it did in 1990.
  - **The Samples view shows the walk while it runs.** The loop the sample declares keeps its usual shading; the block the note is actually looping is drawn over the waveform in its own colour, with the next block outlined beside it, and the line under the sample name counts the sweep out — which block of how many, and where the next hop lands. Watch the play cursor leave the loop shading entirely and work its way down the sample.
  - **Importing a ProTracker module still gives you the invert loop, and now the reference says why.** A `.mod` file cannot say which of the two its `EFx` meant — the pattern byte is identical, there is no version field, and only the tracker that wrote it knew — so the converter keeps emitting `S $F0yy`, which is what the file sounds like in every player written since 1990. Reach for `Z $F0yy` deliberately, on a module you know predates PT 1.1B or on something of your own. The effect reference carries the algorithm and the shared ladder; the conversion notes carry which ProTracker release changed what, and how far the evidence goes.
- **…and now it is a granular scanner too: `Z $Ffxx`.** The `$f` nibble picks the hop, and the loop you set is the grain. `$0` is ProTracker's own — a whole loop length forward — while `$1`, `$2` and `$3` move a half, a quarter and an eighth of it, so each grain overlaps the last and the coarse stutter smooths into a slur that crosses the sample four or eight times more slowly. Everything about the sound stays put: the window never changes size, so the pitch does not move, and the loop is still only ever swapped between repeats rather than mid-repeat.
  - **`$4`–`$7` run the scan backwards.** The grain still plays forwards; the sweep works up the sample towards its start instead of down towards its end, wrapping to the top when it reaches the loop. Point one at a long pad and it rises out of it.
  - **`$8`–`$B` jitter the scan and `$C`–`$F` throw it away.** `$8`–`$B` are the forward scan with each grain thrown a little early or a little late — within an sixteenth of the sweep of wherever the scan has got to — so it still crosses the sample in order at the rate you set, but stops arriving on the beat like a machine. `$C`–`$F` ignore the scan entirely and land anywhere in the sample, which re-deals a drum loop grain by grain. Both keep the hop grid, so a grain lands where a beat starts rather than in the middle of a transient — and neither wanders: every throw is measured from where the scan is, never from where the last throw landed, so the narrow setting stays narrow however long you hold the note.
  - **Every old spelling still means what it meant.** `Z $F0xx` is `$f = 0`, so a song written against the ProTracker walk plays it. `$f` sticks to the lane like the speed does, survives a note, and `Z $Ff00` arms a hop for the speed that follows it.
  - **The seam is crossfaded, so the walk does not click.** Moving the loop mid-note lands the playback in a part of the sample that has nothing to do with the part just playing, and a hard edge there is a click on every hop — up to one a tick at the top speed. The two windows are mixed across the join instead, the way the sample-modification effects `2` and `3` already smooth their steps, over a fade capped at one grain so the fine hops stay crisp. Ordinary loops are untouched: it arms only where the walk actually moved the loop.
  - **The Samples view names what it is drawing.** The band over the waveform is captioned with the command actually running — `Z $F2xx`, say — and the line under the sample counts the sweep out in the hops that walk really uses instead of in loop lengths.
- **The effect column now dims the digits a command does not read.** `S $F0xx`'s middle digit is not part of its speed and never was, so it is drawn dim like every other reserved nibble — and the engine now provably ignores it. Effect `0` gets the same treatment for all four digits, which gives you an explicit blank: put `0` on a row with any non-zero argument and nothing happens there, but the cell is no longer empty, so a pattern-ditto ghost has nothing to fill. It is the way to say "not here" to a repeat.
- **Fixed: the bitcrusher and the overdrive stayed switched on across a replay.** `8 $xyzz` and `9 $x0zz` colour the LANE rather than the note, and nothing ever put them back — so a song that crushed once was still crushed the second time you played it, right through every row before its next `8 $xyzz`, and a file opened on top of another inherited the first one's crusher. Both now clear at the start of every play, alongside the panning and lane volume that already did.
- **The Samples view can show the sample memory itself.** The list beside it is a census of *samples*: one row per distinct pointer-and-length claim on the 8 MB pool, which is the right unit for naming and editing and says nothing about where those bytes are. The new **Memory** button draws the pool instead — the whole 8 MB at once, then the claimed range with one block per span, then the neighbourhood of the sample you are on, with names and each row's loop region. Hover for an address, click a block to select that row, and watch a tick per sounding voice work through memory while the song plays. It stays open until you turn it off, and it only ever reports.
  - **It shows you which rows are really the same recording.** Two rows can be different windows onto one set of bytes — the same audio with different lengths, loop points or rates — and from the list they look like two samples. On the map they overlap, get a line of their own, and are drawn in the sharing colour, and the panel tells you how much of the pool is claimed twice. This is also why the Sample Lab refuses to change the *length* of such a sample: rewriting it would rewrite the other one. A stereo sample's two lanes are not an overlap; it is one sample occupying two spans.
  - **…and which "samples" are not samples at all.** Almost every tracker-module conversion leaves a few junk instrument records behind, whose sample pointers land far outside the pool. They sit in the list looking perfectly ordinary and they play nothing. The panel names them, with their impossible addresses. Housekeeping drops them.
  - **Gaps and leftovers are named too.** Deleting or re-fitting a sample leaves a hole; a new sample goes into the first hole it fits, so holes are reused rather than wasted — but a pool full of small ones can refuse a big sample while reporting plenty free, so the panel gives you the largest free run as well as the total. Free space that still holds the audio of something deleted is drawn in its own colour and counted: it travels inside the project file until Housekeeping sweeps it.

## Version 2.22.0 (2026-08-26)

- **Microtone ships with a demo song now, and the welcome screen hands it to you.** *When the heavens fall* — Purple Motion's 1994 tracker piece, rebuilt here as a four-song ambisonic project — is one click from the welcome screen, or from **Demo songs…** in the File view once you already have something open. It is a whole project, samples and all: play it, pull it apart, and read the arranger's note on the piece in the Project tab's Message. Monitor it on headphones, or export it to ambisonic and let your own decoder place it.
  - Included with the permission of Jonne Valtonen, who wrote it — on the condition that the tracker stays free. So it stays too.
  - Loading a demo replaces what is open, exactly as opening a file would, and nothing reaches your browser storage unless you save it yourself.
- **Every value control in the app is now a pair of pushbuttons round the value.** Spinners read `– 123 +`, dropdowns read `◄ abc ►`, and both are drawn like the buttons beside them instead of by the operating system — so the panels look the same on every machine rather than three different ways. The value in the middle is still the real thing: type in it, use ↑ / ↓, and a dropdown still opens its full list when clicked. Hold a `–` or `+` and it repeats, accelerating.
  - **The value sits centred, and slides left only when it does not fit** — a long preset name or a big number is cut off at its end rather than at both ends.
  - **Every spinner takes hex.** Type `$FF` or `0xFF` (or `-$10`) into any numeric field and it becomes the number it names, which is the spelling half these fields are annotated in anyway; the box then shows the decimal it settled on. Typing something that is not a number at all now leaves the field alone instead of silently reading as zero.
  - **Some fields now read in the unit you think in, while the buttons still step what the file stores.** An envelope segment shows seconds and steps one storable length at a time — no more typing a duration the format cannot hold. A metainstrument layer's mix shows decibels and steps one mix level, with the raw byte beside it. A layer's detune shows cents and steps whole degrees of the song's own notation, which is what its ◂ ▸ buttons used to do on their own.
  - Small pushbuttons that sit in a row — the sub-tabs, the tool strips, the envelope buttons — have a little air between them now.
- **Fixed: the bitcrusher only crushed the first layer of a metainstrument.** `8 $xyzz` and `9 $x0zz` were written onto the lane's foreground voice alone, so a layered kit came back part crushed and part clean; a crusher already running when a metainstrument was struck was not inherited by the new layers either. Both now reach every layer, and so do vibrato, glissando, arpeggio, `Q`'s retrigger and the sample-modification commands `2` / `3` — a metainstrument is one note, and the effect column now treats it as one. Two layers sharing a sample still step a sample modification once per tick, not twice.
- **Fixed: pan swing did not show on the lane meters.** An instrument's random pan placement moved the sound but not the lane header's pan slider, the radar dot or the master strip's blobs — those kept their own copy of the pan sum and had never grown the swing term. They read the same number the mixer pans by now.
  - **A metainstrument's meters show where the KIT sits**, not where its first layer does. A layered instrument whose layers pan apart used to be drawn hard over at layer 0's position while sounding spread across the stage; the displayed position is now the mix-weighted middle of everything the lane is sounding.
- **The Project tab's message box no longer loses what you typed.** Switching tabs, or clicking into the other split pane, rebuilt the panel and threw away anything typed since the box last lost focus. It is now written as you type — the file reads as unsaved straight away — and the caret stays where it was through a rebuild. The whole burst is still one Ctrl+Z. The project name, author and copyright fields work the same way.
- **Copy in one browser tab, paste in another.** Block copies from the Timeline and Patterns grids, and cue-block copies from the Cues grid, are now shared between every tab of Microtone you have open — so two songs side by side can pass material between them. The copy outlives the tab that made it.
- **The playback cursor over a waveform is no longer the same orange as a modified byte.** With `2` / `3` running, the hairline vanished into exactly the picture it was there to measure; it has a colour of its own now.
- **Imported MIDI keeps pattern $0000 empty.** Adding a lane or a cue hands out pattern $0000, so a converted song that happened to put real music there blurted out a phrase every time you did. The converter now reserves it for silence.

## Version 2.19.0 (2026-08-25)

- **The six random sample-modification operations have been rearranged, after living with them.** Effects `2` and `3` keep everything else — region, comb, speed, the crossfade; what changed is which digit does what, so a pattern written last week needs its `$x` digits re-picked.
- **`$A` `$B` `$C` are now the jumps, and `$B` is new.** `$A` still throws the whole region to a random whole **eighth** of the loop and `$C` is the free throw that used to be `$B`; **`$B` is the same throw quantised to sixteenths**. Eighths suit a backbeat, sixteenths are the grid a busier loop is actually written on — hi-hats, sixteenth-note funk, anything whose hits fall between the eighths `$A` can see. Every eighth is also a sixteenth, so the two differ in grain and in nothing else.
- **`$D` `$E` `$F` are now the scatters, and they are much narrower: a 512th, a 64th and an eighth of the loop.** The old ladder ran out to the whole region, which turned out to be several settings of the same thing — past about an eighth every byte lands among strangers, the interpolator averages them, and what comes back is white noise at a lower level whatever number you wrote. Kept near home the throw is a glitch *in* the waveform instead of a replacement for it: `$D` roughens it, `$E` breaks it up, `$F` is as far as the effect goes before it stops being the sample.
- **Fixed: the narrow scatter settings sounded like noise mixed under the sample rather than the sample breaking up.** They had been drawing on a bell curve, which leaves most bytes at home and flings a few a long way — the audible result is a hiss over an intact waveform. Every byte now draws flat within its setting, so the whole waveform moves a little and the glitch is in the sound rather than on top of it.

## Version 2.18.0 (2026-08-23)

- **Sample modification is now measured against the loop region, not the file.** Effects `2` and `3` used to cut their region out of the whole sample, so the same argument meant a different thing on every instrument you pointed it at. Now the loop region *is* the working area — every selector, every comb, every rotation wrap and `$A`'s eighths are a fraction of it — and a sample with no loop points uses the whole file exactly as before. One consequence worth knowing: `$00` and `$0F` now name the same span, so use whichever reads better. Another: `2` spares the region it names and modifies the rest of the *loop*, no longer the rest of the file.
  - Because the region is stored as a proportion rather than a byte count, an instrument patch that brings its own loop points moves the modification with it — a kit whose samples are all different lengths finally answers one written region the same way.
- **The speed nibble `$y` is now a period in ticks: `$F` every tick, `$E` every other one, down to `$1` every fifteenth.** It used to be an index into ProTracker's funk-speed ladder, an uneven table whose steps land where its arithmetic puts them. Exact timing is what `$A` (the eighth-quantised jump) is for: a randomised drum loop has to re-deal itself *on* the tick or it is not in time, and now it does. `$y = 0` still freezes the modification where it stands. `S $Fxxx` keeps the old ladder — it is ProTracker's effect and stays its own.
- **The comb selector is now a bristle count, and it has a second ladder.** `$F0` is the first half of the region, `$F1` touches `1-3-` of four, `$F2` eight chunks, and so on down to `$FE` at 32768 bristles — where the chunks fall below a byte and you are back at the every-other-byte buzz the old comb started from. **`$E0`–`$ED` are the same combs the other way round**: `$E0` is the second half, `$E1` touches `-2-4`. Because the ladder counts chunks rather than bytes, one comb argument sounds like itself on a 400-byte loop and on a 40000-byte one.
- **Fixed: sample modifications clicked on every step.** Swapping one read mapping for another between two output samples is a discontinuity by construction, and at full speed that is one per tick — the buzz that made `$A`–`$F` hard to leave running. Each step now crossfades over two milliseconds instead of cutting, which is short enough that a beat repeat still lands on the beat. Turning the effect off, or switching it to another operation, is still an instant change — that one is a deliberate edit.

## Version 2.17.0 (2026-08-18)

- **Duplicate and delete samples, from the Samples view.** Two new buttons on the toolbar, either way one Ctrl+Z.
  - **Duplicate** copies the selected sample's audio into a sample of its own, with a fresh instrument to play it — so you can chop, filter or repaint the copy without touching the music already written with the original. Loop points, rate and loop mode carry over, and a stereo sample duplicates both lanes. (**New instrument**, next to it, is still the one that *shares* the sample instead of copying it.)
  - **Delete** frees the sample's space, and says first what that costs: the instruments bound to it are named in the warning, and they are left with a dangling pointer — they keep their number and their notes, and play nothing until you give them a sample again. Instrument patches pointing at the sample are dropped with it, and a patch set emptied that way goes too.
- **Cleanup now reaches inside metainstruments, so an imported drum kit finally gives its space back.** Usage-based patch pruning arrived a few patches ago but stepped around metainstruments and their layers — which is exactly where a General MIDI kit keeps its samples, so a song that only ever hits one kit note still carried the whole kit. Cleanup now follows a metainstrument's trigger through to each of its layers, detune and velocity gating included, and prunes there like anywhere else. On a project using one note of a full GM kit that is several megabytes of sample space back.
  - **What a row leaves to playback history no longer blocks the whole instrument.** An instrument-byte-only row, a tone-portamento continuation, or a note with no instrument byte, used to make Cleanup give up on that instrument entirely. Now only the part the row leaves open is treated as unknown — usually the velocity — so an instrument played across such a row still loses the patches its *pitches* never reach.
- **Cleanup instruments & samples prunes patches too.** The two Housekeeping buttons used to divide the work: one dropped whole unused instruments, the other unreachable patches — so an instrument that *is* used dragged its entire patch set, and every sample in it, along for the ride. The first button now prunes what it keeps, and its confirmation counts the patches alongside the instruments.
- **Six more sample-modification operations on effects `2` and `3`, in two families.** Where `$2`–`$5` rotate the region by a fixed step, `$A`–`$F` throw it — and they split on what the throw moves.
  - **`$A` and `$B` jump.** The whole region moves to a new random offset every step, so every byte travels together and the sample arrives *intact*, playing from somewhere else — `O $xxyy` with a die and a clock behind it. Both reach the whole sample; they differ in where they may land. **`$A` lands only on whole eighths of it**, and since a drum loop is written to a bar, an eighth is where a hit starts: the loop comes back with its slices re-dealt, still in time, still playing the same drums — a beat repeat that never repeats the same way twice, and one that cannot drift out of the grid however long you leave it running. **`$B` lands anywhere**, mid-transient included, which is the loop coming apart rather than being re-ordered.
  - **`$C`–`$F` shuffle.** Every byte is thrown its *own* way, within 12.5%, 25%, 50% or all of the region, and thrown afresh from where it belongs each step. What you hear depends on the throw against the sample's own waveform: short throws on a single-cycle wave or a slow tone keep the pitch and roughen the timbre — the SCC trick of rewriting the wavetable under a sounding note — while long throws on a recording land every byte among strangers and return noise made entirely of the sample. `$F` is the far end of that, and it is meant to be.
  - Nothing accumulates in either family: each step measures from where the sample really sits, so `$A` and `$C` stay as gentle as they are named however long you hold them. Speed, region and comb work exactly as they do for the other operations, and no operation digit is reserved any more.

## Version 2.16.0 (2026-08-15)

- **Find & Change: pick cells by what they hold, then change them.** A new button on the Patterns toolbar, and a new cell closing the right-click menu's tool row in the Timeline and Patterns grids. Say what to look for — *volume at least $30*, *note within C-4‥B-4*, *effect is S*, *row number modulo 4 is 0* — and what to do to what it finds: set a column, add to it, multiply and add, or clear it.
  - **Conditions and terms.** The terms inside a condition all have to hold (*and*); any one condition matching is enough (*or*). With no conditions at all, every cell in range matches.
  - **Every condition counts its own events** (rows × lanes) in its corner, so you can see which alternative of an *or* is doing the work. Cells matched by two conditions are counted on both, which is why those numbers can add up to more than the total below them.
  - **Every column can be tested and written**: note, instrument, volume and what its column does, panning and what its column does, elevation, both effects and their arguments — plus the row number and a whole-cell *is blank* test, which are tests only. A project is never offered a column its format hasn't got.
  - **From the toolbar it acts on the selected rows** — or the whole pattern with nothing selected — with *all patterns in this song* beside it; **from a right-click it acts on the block**, which on the Timeline may cross lanes and patterns.
  - **Values are typed in the column's own base**, hex like the grid, with `#48` for decimal, note names (`C-4`, `F#3`) in the note column, and effects picked from a named list. Every row reads back what it parsed: `$30 (48)`, `$5000 C-4`.
  - **The count under the form is live** — *17 of 512 cells match · 12 will change*, recomputed as you type — and Apply stays greyed out until something really would change.
  - **Arithmetic never fills a blank cell.** *Add* and *multiply* move the volumes, notes and arguments that are already there, while *set* writes regardless. Setting a value into a blank volume or panning column makes it a plain *set* rather than a fine slide, and a transpose still skips key-offs and cannot slide a note down into the sentinels.
  - The whole edit is **one Ctrl+Z** however many patterns it crossed, and the query is kept until the tab closes, so running it again with one field changed does not mean retyping six.
- **The screen splits in two.** **F8**, or the **⊞** at the end of the tab strip, opens a second pane with its own set of the seven tabs: the Timeline against the pattern it is playing, a pattern against the instrument it uses, the Cues list against the song it orders. **F8** again, or that pane's **✕**, closes it and hands the screen back to the view in the other one.
  - **Which way it splits follows the shape of the screen** — side by side while it is wider than tall, one above the other otherwise. A tablet turned on its side re-splits itself the other way, with no setting to find.
  - **Drag the seam** between the panes to give one of them more room; double-click it to even them up again.
  - The pane you last clicked in is the one the keyboard types into, and its active tab is the one in the accent colour. **Shift+F8** moves to the other pane.
  - **Both panes can show the same view** — two Timelines parked at different bars, two Patterns views, two of anything. Each pane's copy keeps its own scroll position and its own selection, and both are editing the one song, so a change in either appears in the other as you make it. (**F1**–**F7** take you to the pane that already has a view rather than opening a second copy; clicking the tab is how you ask for the second one.)
  - Closing a pane keeps the surviving view exactly where it was scrolled to, so shutting the pane you are working in does not throw away your place.
  - The master strip keeps the right-hand edge beside both panes whichever way the screen is split, and stays out as long as *either* pane is showing the Timeline.
- **Cleanup instrument patches now prunes patches nothing actually plays, not just ones that were geometrically dead.** A drum kit imported from SF2 typically carries one patch per drum piece, each on its own pitch — so even when a song only ever plays the kick, none of the others were ever *unreachable* in the old geometric sense, and Cleanup found nothing to do. It now also checks actual usage: any patch no pattern note ever triggers is dropped, and the sample data it alone used is freed with it. This is skipped for an instrument played through an ambiguous row — an instrument-byte-only trigger, or a tone-portamento continuing an already-sounding note — since what those actually hit depends on playback history Cleanup can't know just from looking at the pattern; metainstrument layers are unaffected for the same reason.
- **Fixed: deleting an instrument left the Samples list showing the wrong names.** The names shown for every sample after the deleted one's position quietly shifted onto the wrong entry, and a stale leftover name could linger at the end of the list. Deleting an instrument now renames the Samples list correctly, whether or not you also chose to free its sample data.
- **Fixed: Cleanup instrument patches did not actually free the sample data of the patches it dropped.** It removed the unreachable patch and cleaned up its name, but the sample bytes those patches alone used stayed allocated in the file forever. They're freed now — a sample still used elsewhere is left untouched.
- **Fixed: playing the piano keys after stopping the song brought the stopped notes back.** Stopping switched the sound off but left every note where it stood, mid-note and still holding its place in the sample — so the next key you jammed started the mix up again and dragged the whole cut-off chord back in with it, ringing on under the note you actually pressed. Stopping now ends the song's notes as well as its playback. The keys themselves are untouched: a key held down across the Stop keeps sounding, and it fades over a note cut's handful of samples rather than being dropped on the spot.
- **Fixed: Stop did not stop the song if you had used the piano keys while it played.** Jamming a key during playback left the audition's mix running, and because the song's notes never went silent it never switched itself off again — so Stop silenced the transport while the notes carried on, envelopes and slides and all, with nothing on screen moving. Stop stops it now.
- **Fixed: a song that ran into its own end-of-song cue left the same notes hanging.** The ending stopped the music but not the notes it stopped mid-flight, so the next key you jammed brought those back as well. The last chunk of sound still rings out as it always did — only what would have been left frozen behind it is cleared.
- **Fixed: very fast portamento and arpeggio bent between their pitches instead of stepping between them.** The smoothing put on pitch changes a couple of patches ago spread every one of them across a whole tick, however wide the jump — so a `G` portamento fast enough to arrive in a single step slid into its note over a third of the row instead, a run of quick notes ran together into one continuous swoop, and a `J` arpeggio wobbled where it should have stepped. The smoothing now shortens as the distance grows: a vibrato or an ordinary slide is still spread across the tick, exactly as before, while anything wider than a quarter-tone lands at once, keeping only the fraction of a millisecond it takes to stay clickless.
- **Fixed: a project named in Korean, or anything else outside plain ASCII, turned to garbled text the next time the file was opened.** It looked right immediately after typing it in the New Project dialog, but that name wasn't carried through the file the same way every other name already was, so saving and reopening decoded it into a string of unrelated accented letters. Naming a new project — or its composer or copyright — now survives a save and reload intact.
- **The Instruments view's small settings — filter mode, vibrato shape, new-note action, duplicate-check type and action, loop mode — are buttons now instead of dropdown menus**, matching the rest of the app, so picking one is a single click instead of opening and choosing from a list. Percussion is a plain checkbox, beside the tab's other on/off switches.

## Version 2.13.0 (2026-08-14)

- **Two new sample-modification effects, `2` and `3`.** One command with two spellings: `3 $sexy` names the region to modify, `2 $sexy` names the region to leave alone and works on everything else. Both work the way funk repeat always has — nothing is written to the sample, the change happens as the bytes are read, and stopping the song puts it all back.
  - **`$x` picks the operation.** `1` is funk repeat, the progressive byte inversion `S $Fx` has always ground out of the loop, now pointable anywhere. `2`–`5` rotate the region's bytes left by 1, 2, 4 or 8 bytes a step — the sample keeps its shape but the material under the note keeps sliding. `6`–`9` subtract 2, 8, 32 or 128 from every byte in the region, wrapping through zero: a level slide that folds instead of clipping. `0` switches it off and clears what it had built up.
  - **`$y` is the speed**, on ProTracker's own funk ladder — `0` freezes the modification where it stands without losing it, `F` steps once per tick.
  - **The region is more than a byte range.** `$00` is the loop, `$0F` the whole sample, `$10` the middle half, `$20`/`$21` two thirds, `$30`/`$31`/`$32` one third, and any `$se` with `s` no greater than `e` is a from/to pair in sixteenths — `$4B` is the middle half spelled out. `$F0`…`$FE` comb the region instead of moving its ends, alternating in and out every 2, 4, 8 … 16384 bytes, so `3 $311F` then `3 $F21F` grinds every fourth run of the middle third.
  - An instrument carries one modification at a time, and it belongs to the instrument: two lanes playing the same instrument drive one shared modification. `S $Fx` is untouched by all of it and keeps its own inversion.
- **The Samples view shows all of it live.** The waveform already XORed the loop region against the funk mask; it now also draws bytes where the rotation is reading them from, and paints everything either effect touches in the funk colour — so what you see while it plays is what is being played.
- **Fixed: the metainstrument editor named its notes in 12-TET whatever the song was tuned to.** The Layers tab spelled each layer's detune and its pitch range with plain letter names — so a layer sitting on a 24-TET demisharp read as a plain natural, and a 31-TET song's layers were labelled with notes that tuning does not contain. Both readouts are now drawn with the same painter the Timeline and Patterns grids use, so they carry the song's own notation: quarter-tone accidentals, Kite ticks, Shi'er lü characters, and the off-grid colour when a detune lands between two degrees. The ◂ ▸ buttons beside the detune have always stepped degrees of the song's table — now the reading beside them agrees with what they do. The **Chord…** stack preview reads the same way.
- **Tetrachords in the chord menu, for 17-TET, 22-TET and 31-TET.** A tetrachord is the ancient Greeks' unit of scale building: four pitches spanning a perfect fourth, named by the three steps between them — `3-3-1` is the one the major scale is made of. Each tuning divides the fourth its own way, so each has its own vocabulary, and the complete chart of all three is here: 15 tetrachords in 17-TET, 28 in 22-TET, 66 in 31-TET, with the names the Xenharmonic Wiki gives them where it gives any (`3-3-1 · ionian (jins ʻAjam)`, `3-3-3 · diatonic · Porcupine, perfectly even`).
  - They appear **only when the song is in that tuning** — counted in degrees, they would be a different chord in any other — and they are on both chord menus, the sample chord maker and the metainstrument **Chord…** stack. Being a scale segment rather than a voicing, a tetrachord has no inversions.

## Version 2.11.0 (2026-08-13)

- **The piano keys play chords.** Every key you hold now sounds its own note — up to sixteen at once — and letting one go stops only that note, so a triad can be built up and taken apart under the fingers. It applies wherever the keys audition rather than write: the Timeline and Patterns with record **off**, and the Instruments and Samples views always. With record **on** the keyboard stays one note at a time, because there each key enters a cell.
- **Fixed: jamming a note on a muted lane made no sound.** Auditions used to play on the lane the cursor sits on, so muting it — or soloing another one — silenced the keyboard along with the music. They now play on voices of their own, off to the side of the song, which the mute and solo buttons do not reach.
  - The same move means a jam no longer interrupts the song: it stops taking over the cursor lane's voice, so a note playing there keeps ringing while you play over it.
- **Fixed: releasing a piano key while the song was playing cut every note that was sounding.** The release stopped the whole playhead instead of the audition it belonged to, so the music fell silent until the next row started it again. A release now ends only the note that key started, and fades it out over the same handful of samples a note cut uses instead of dropping it on the spot.
- **Note cuts no longer click.** `^^` (and the `S $Dxny` note-cut follow-up action) used to stop the voice on the spot, so a cut landing mid-waveform stepped straight to silence and popped — most audible on sustained sounds, which are exactly what people reach for a cut to chop up. It now fades out over the same handful of samples a fresh note fades *in* over: short enough to still read as a cut, with no edge left in it. Layer children cut by the same event ramp with their parent.
- **The chord maker knows twenty-eight chords now, grouped by family.** The **Chord** menu used to offer eight and a couple of spreads; it now opens on *Triads* (major, minor, sus2, sus4, diminished, augmented), *Sevenths* (the three you had, plus minor-major, half-diminished, diminished 7th and 7sus4), *Sixths & added notes* (6, m6, add9, m(add9), add11 and 6/9), *Extended* (major, dominant and minor 9ths, an 11th and a 13th) and *Spreads* (power, quartal, octaves and the detune chorus). Every one of them is in just intonation, as before, so a major third means 5:4 whatever the song is tuned to.
  - **Notes above the octave are the interval an octave up**, which is what those degrees mean: the ninth is the major second, the eleventh the fourth, the thirteenth the sixth. Six notes is still the ceiling, so the tall chords drop what a keyboard player drops — the eleventh has no third, the thirteenth no eleventh.
- **Inversion, on its own menu beside the chord.** It lifts the lowest notes an octave each, so the chord keeps its notes and sits on a different one — the 1st inversion of a major triad is the same triad built up from its third. Only the inversions a chord actually has are offered: two for a triad, three for a seventh, five for a six-voice chord. A chord that already contains its own octave lifts past it rather than stacking a second copy of the same pitch, so power and octaves spread upwards instead of doubling a voice.
- **The metainstrument Chord… stack offers all of it too.** Same chords, same groups, same inversions — and because the layer you start from is the voice nearest unison and never moves, the inversion is how you say *which note of the chord that layer plays*: root position builds the chord above it, the 1st inversion makes it the third, the 2nd the fifth.
- **Fixed: a lane's header in the Timeline sat two pixels right of the lane it names.** The rule that divides two lanes ran just inside the left one's header block rather than in the gap between the two, and the lane number was a shade out of line with the notes under it. The header now shares its column's rectangle exactly, so the dividing line runs unbroken from the top of the header to the bottom of the grid.
- **Fixed: notes could pop at the exact instant they started.** A fresh note jumped straight to full volume on its very first output sample, and a loud or DC-offset sample turned that jump into an audible click — worse on fast retriggers and dense chords. Every note attack now fades in from silence over its first two-thirds of a millisecond on a smooth curve, short enough that a real percussive transient still lands where it always did.

## Version 2.10.0 (2026-08-12)

- **The Timeline's row numbers now select and edit whole song rows.** Drag the numbered trough down the left to select a band of rows across every lane (**Shift+click** extends one), and right-click it for **Rows above**, **Rows below** and **Delete rows**: blank rows go in anywhere in the song, or rows come out of it, with everything below shifting to follow — one **Ctrl+Z** for the lot. It is the spreadsheet gesture, on a tracker, and what it edits is the *song's* rows rather than one pattern's.
  - **The music slides through the cue boundaries, which stay where they are.** Delete four rows in the middle of the second cue and the top of the third moves up into it, the fourth's into the third, all the way down, and the song ends four rows earlier. Every cue keeps its length — only the last is shorter — so a bar line drawn by a cue boundary stays put while the notes move past it. Insert is the same in reverse, the rows pushed off the bottom landing in the last cue or in a new one when it is full.
  - **Shared patterns decide what happens to them.** Every pattern from the edit to the end of the song now holds a different stretch of music, so it is rebuilt — but one another cue still plays whole is left exactly as it was and the edited cue gets its own copy, so a shift never moves notes in music it did not pass through. Lanes playing the same pattern at the same point go on sharing one, and the numbers the rebuilt cues let go of are used again rather than left behind, so a shift costs about as many patterns as it frees. Pattern lengths and jumps follow.
  - **Two shapes of edit cost nothing at all**, because they mean the same thing as plain cue surgery and are taken as such: deleting a whole number of cues (select from one boundary to another) drops them from the order list, and inserting at a cue boundary adds a blank cue. Neither touches a pattern.
- **Patterns above / Patterns below** on the same menu inserts an empty pattern on every lane — a blank cue as long as the one you clicked — and moves nothing at all. It is the one to reach for when what you want is a blank bar rather than a handful of rows: no pattern is rebuilt and no sharing is disturbed.
- **Rows per beat and rows per bar are editable at last.** The row highlighting the grids are banded with — 4 and 16 unless the file says otherwise — used to be a read-only line on the Project tab. It is two fields there now, and **Row highlights** on the trough's own menu, which is where you are looking when you notice the banding is wrong. They are display only: nothing about playback reads them.
- **MIDI import can now keep duplicate patterns.** By default the converter stores one copy of each distinct bar and points every cue that repeats it at that same copy — compact, but it means editing a repeated bar changes it everywhere it plays, and a whole column of rests is usually one pattern shared by the entire song. Tick **Keep duplicate patterns** on the MIDI import screen and each cue gets its own private patterns instead, so an import you intend to edit behaves like something you tracked by hand. The music is note-for-note identical either way; only the number of patterns changes.
- **The jam keyboard now spans two full rows.** The white keys run **A S D F G H J K L ;** — C of the jam octave up to the E above the next one — with the black keys **W E · T Y U · O P** sitting between them where a piano puts them. An octave and a bit is under the hand at once, so a phrase that crosses the octave line no longer needs a **[** / **]** shift in the middle of playing it.
- **Q, R and I play the notes a piano has no key for.** They sit exactly where the black key is missing — B–C and E–F, the two places a scale step is only a semitone wide — and sound the **half-sharp** (demisharp) of the white key to their left: B half-sharp of the octave below, then E half-sharp and B half-sharp — **Bt** and **Et** in the spelling the quarter-tone notations use. In a tuning with quarter-tones (24-, 31-, 41-, 53-, 96-TET) they land on real degrees of the table, so those degrees are now playable by hand instead of only reachable by entering a neighbour and wheel-stepping it. In a 12-TET song they still sound the quarter-tone, written into the cell with its cents marker.
- **A fourth scope family: the soundfield cloud.** *Cloud (top / front / side)* draws the **spatial image** rather than the field — a drifting cloud of splats, one per frequency, each placed where that frequency is actually arriving from. Where the radiation surface is one smooth shape and blurs two nearby sources into a single lobe, this one separates them, because different sources occupy different frequencies.
  - **Distance from the centre is how far outside your head the image sits**, following the cosine of the angle the sources sit at. A single source is on the rim; an ordinary ±30° stereo pair images most of the way out; ±60° lands exactly half way in; and a pair equidistant either side of you collapses to dead centre, which is where you actually hear it. Reverb and other directionless content falls to the middle by the same arithmetic, with no special case for it.
  - **Out-of-phase material flies apart instead of collapsing.** Invert one side of a stereo pair and there is no centre image to hear — you get two separate sources — so the display must not put it where the in-phase phantom goes. When two sources cancel in pressure they are still moving the air, and that leftover motion is drawn as **a pair of splats on the rim at the two bearings the sources are really at** — which the scopes can do because the master strip's analysis now carries second-order ambisonics. At first order those bearings are genuinely unrecoverable: an out-of-phase pair thirty degrees apart and one ninety degrees apart encode to identical numbers.
  - **Size and opacity are both the level.** Each splat is sized by its level in decibels and drawn at an opacity following the same decibels, so the loud parts of the image are big and solid and the quiet ones small and faint, and the two readings never fight.
  - **Depth reads as haze.** A direction pointing away from the camera is drawn dimmer and slightly out of focus, so the far side of the image no longer sits on top of the near side looking identical to it. Hue and distance-from-centre keep their own meanings.
  - The cloud **accumulates and decays**, so a moving image leaves a trail and the shape you see is the last fraction of a second of the mix, not one window of it. Its brightness scale drifts with the music instead of being reset every instant, so the picture stops flickering on busy material. It fades away when the music stops.

## Version 2.5.1 (2026-08-11)
  
- **A new scope family: the radiation monitor.** *Radiation (top / front / side)* in any master-strip panel draws the encoded soundfield as a **solid three-dimensional shape** rather than a trace — the surface is pushed out in every direction by however much the field radiates that way, so a mix with no direction to it is a sphere, one leaning forward grows a lobe out of the front, and a cancellation is a dent. The three views are one object seen from three places, on the same axes as the *Blobs* and *Goniometer* panels, so any two panels of the same view agree.
  - **It shows interference, not levels.** The shape is built from the field before anything is squared, so what you see is what the sound actually does: two identical sources 60° apart draw **one** lobe between them — the phantom centre you would hear — and inverting one of them turns that centre into a **null** and throws the two apart. Two sources on opposite sides of you collapse to a plain sphere in phase, and to a figure of eight with a dead plane through the middle out of phase. Nothing in the display is special-cased for any of it.
  - **Colour is spectrum, never loudness.** Five bands from bass to air tint the surface salmon → yellow → green → cyan → violet, the same ramp as the effect columns, mixed by whatever each direction is carrying; the swatches in the corner of the dial are the key, and hovering the panel names the frequencies. A quiet cymbal and a loud one are the same colour and different sizes.
  - The analysis behind both the shape and the colour is **tilted 4.5 dB per octave**, lows down and highs up, because music is not a flat spectrum: untilted, the bass would take almost the whole surface and every song would be a salmon ball. A normally balanced mix now reads as a balanced surface, so what you are looking at is *this* mix rather than the shape of music in general. The fade that takes the surface away at the end of a take still reads the field's true level, so a loud bass passage never disappears for being low.
  - The surface is auto-sized so its shape reads at any level, carries a **latitude/longitude grid** that shows how far the sphere has been pushed about, lets the far side of the shell show faintly through the near one, and fades away when the music stops instead of freezing on its last window. A stereo song gets the top view too — with no height it becomes a figure of revolution that is a sphere for mono, a cardioid for a hard pan, and a figure of eight for anything out of phase.
  - The *Lissajous* scopes are now called **Goniometer**, which is what the instrument they imitate is actually called. Nothing about them has changed.
- **The binaural monitor now uses measured ears.** The Binaural toggle used to run a head model fitted by ear — an interaural delay, a shadow filter and a pinna notch, all approximations of what a head does. It now decodes the surround scene through the SADIE project's measured head-related filters (the set recorded for Google's VR work), so the arrival times, the head's shadow and the outer ear's own colouring are a real head's rather than a curve someone drew. Behind, above and below are all easier to place, and the front/back difference no longer relies on a brightness trick.
  - **Directions have their own loudness again.** A source dead ahead sits at exactly the level the stereo fold gives it, and everything else keeps the level the measurements say — a few decibels down behind you, more below your feet. That difference is one of the cues you use to hear where something is, and the old model was flattening it away.
  - Turning Binaural on now costs roughly twice the CPU it used to — the price of real filters instead of three small ones. It is still a fraction of a modern machine, and switching it off gives you the stereo fold as before.
  - A **planar** song monitors for a third less than a spatial one, with no loss at all: the harmonics a source on the horizon cannot excite are dropped rather than computed, which is exact, not an approximation.
- **The two effect columns copy and paste into each other.** Select one effect column, copy, put the caret in the other and paste — the command moves across, so a converter's second effect can be promoted to the first, or a first effect demoted to make room for something else.
  - **The caret picks which slot a pasted effect lands in.** The same copied command can go to the first column in one place and the second in another, without copying it twice; the slot you are *not* pasting into keeps whatever it had. Blocks covering both effect columns, and whole-cell blocks, are unambiguous and still land exactly where they came from.
  - **A second effect pastes into a version-2 project too.** There is nothing in one that an ordinary effect column cannot hold, so it drops straight into the effect column of a project that has no second slot of its own.
- Fixed: **a note that slid into place with `G` after a note-off could arrive silent.** A row carrying a note, an instrument and a tone portamento re-attacks the instrument's envelopes — that is what makes such a row sound again once the previous note has been released — but only the key-off and the fadeout were being cleared, so a volume envelope that had already decayed into its tail held the new note down there. Playing from the note-off row itself hid it, because there was then no sounding note for the portamento to attach to.
- Fixed: **panning and lane volumes carried over from the last playback, and from the last file.** Nothing put the lanes back where the song starts them, so a take that had used `S $80xx`, `M`, `N`, `P`, `X` or `Z` left those settings in force for the next one — and a project opened on top of another inherited its panning wholesale. Both now begin from the song's own defaults. Your mutes and faders are left alone: they belong to the desk, not to the song.
- **The manual explains the gap between the meter's two bars.** The fill is a true RMS and the line is a true — that is, inter-sample — peak, so a square wave shows a decibel or two between them even though its RMS and its samples' peak are the same number. The bars were right; the explanation was missing.

## Version 2.4.2 (2026-08-10)

- **The second effect column is now editable, in version-3 projects.** Every version-3 cell has always carried two effect slots — the second runs straight after the first on every row and every tick — but only converters could write one. It is now a column like any other: same opcode letters, same four argument digits, same command palette and same right-click quick effects.
  - It stays **hidden by default**, because most songs never write one and it is six more characters in the widest column on screen. **2nd FX** in the toolbar shows or hides it everywhere at once; right-clicking a Timeline lane header does that one lane; the **E2** button on a Patterns column does that one column.
  - A lane hiding second effects it actually contains says so — an amber **E2** beside the lane number, and an amber outline on the Patterns column's E2 button — so nothing in the file can sit there unnoticed.
  - **The Timeline draws a rule down each lane boundary.** With lanes no longer all the same width, where one strip ends and the next begins is worth marking; before, only the headers were separated and the rows ran together.
  - Hiding the column never changes what plays and never loses anything: a hidden second effect survives copy, paste and delete untouched, because a selection only reaches the columns you can see. With the column showing, the same selection does reach it.
  - Only the lanes that are showing the column get wider, so turning it on for one lane does not cost the others any room.
- **The Patterns view's columns are wide enough for version-3 cells.** Column count now follows what a cell actually measures, so a version-3 pattern — and a version-3 pattern with its second effect showing — gets a column that fits it comfortably instead of one cropped at the right edge or filled edge to edge. Version-3 columns are 16 px roomier than before; at some window widths that means one column fewer and a great deal more space in each.
- Fixed: **the right-click quick-effect cells had no captions.** The eight-cell effect palette showed its opcode letters but the name under each one was blank.
- Fixed: **rolling the wheel over a version-3 panning column did nothing in the Patterns view.** The edit threw before it could apply, so the height and angle could only be typed, never wheeled. The Timeline was unaffected.
- Fixed: **the project message box would not take a newline.** Enter — and Space, and every other key the editor binds — was claimed by the app's shortcuts before the box could see it, so the message could only ever be one line. Any multi-line text field now keeps the keys it is being typed into.
- **Each song's own composer and copyright are editable.** The per-song **Edit…** button on the Project tab's song list now changes the name, the composer and the copyright together; before, the last two could only be set when the project was first created, and there was no way to see or change them afterwards.
- **The song list shows those credits.** Composer and copyright are columns beside the name, so a project of several songs tells you at a glance who wrote which — no opening each song to find out. The project's own author and copyright, up in the fields at the top of the tab, stay separate: one describes the release, the others describe the tracks.
- Fixed: **`Q` retrigger commands written the way the manual documents them did nothing.** `Q $xy00` puts its volume-modifier and interval digits in the argument's top byte, but the engine read them from the bottom, so a `$xy00`-shaped command always saw a zero interval and was silently ignored; only the undocumented `$00xy` layout ever retriggered.

## Version 2.3.2 (2026-08-09)

- **[BREAKING CHANGES] Vibrato, fine vibrato, tremolo and panbrello ran far too fast, and now run at the speed the source module asked for.** A converted module's LFO speed could come out anything up to seventeen times quicker than the tracker that wrote it — a slow pitch sway arriving as a warble, a gentle tremolo as a buzz. All four commands now read their speed byte on a scale that reproduces what IT, ST3, XM and MOD mean by it exactly — a converted module's LFO steps through the same waveform points on the same ticks as the tracker that wrote it.
  - The speed byte is also seventeen times finer than a tracker's speed nibble, so `H $0100` through `H $FF00` walk from one cycle per 1088 ticks up to one per four, with everything in between reachable — worth knowing if you have been fighting the old scale to place a vibrato. `$FF` is exactly a tracker's fastest setting, and every nibble value it could have written sits on an exact multiple of 17.
  - **This changes how existing songs play.** Anything with `H`, `U`, `R` or `Y` in it — imported or written here — will sound slower and more like the original than it did. Songs whose vibrato was dialled in by ear against the old behaviour will need their speeds revisited; the depth side is untouched.
- Fixed: **Panbrello (`Y`) did nothing at all.** The LFO ran on every tick, but its swing was written to a pan register the mixer had stopped reading when panning went 8-bit, so the sound never moved. `Y $xxyy` — speed, depth — now sweeps the voice across the stereo field for as long as the rows carry it, and `S $5x` picks its waveform as documented.
  - Panbrello swings *around* where the voice already sits, rather than replacing it. A lane placed with `S $80xx` and a note placed by the panning column or by its instrument's own zone keep their positions, and the LFO rocks the sum — so panbrello on a stereo-spread instrument sways the whole spread instead of collapsing it to the centre. In a surround song it turns the source around you along the same arc.
  - A row without `Y` puts the voice straight back on its base pan, and a note pushed out of its lane by a new one (NNA) keeps sounding at the position it was swung to.
  - Fixed: a panbrello held across several rows snapped back to dead centre for the first tick of every row — an audible stutter once per row in the middle of the sweep. The LFO now carries across row boundaries unbroken.
  - The lane header's pan indicator and the master strip's source blobs follow the panbrello sweep, in the Timeline and on the radar alike, instead of sitting still at the lane's base position.
  - Fixed: the Manual's effect table gave Panbrello's argument as `$xy00`; it reads `$xxyy`, as the command palette already said.
- **The effect column now colours each argument by what it means.** Almost no command reads its four digits as one number — `H` is a speed and a depth, `8` is a clipping mode, a bit depth and a sample skip — so every field of the argument takes its own shade of amber, lightening left to right. Where an argument was previously one flat colour, its parts are now visible without counting digits.
  - The sub-command digit of a multiplexed command keeps the opcode's darker ink, so `S8`, `SD` and `Z0` read as the two-character commands they actually are.
  - Digits the engine *reserves* are dimmed — the trailing `00` of `D 4000` or `A 0600` is now visibly not a value you can use, and the same goes for the middle digit of `9 $x0zz`.
  - Fixed: the note-off, cut and fade markers were amber in the Patterns view and a quieter grey in the Timeline. They are the quieter grey in both now — the same cell should not change colour when you look at it through a different tab, and the amber is wanted for what is actually out of tune.
- **Projects carry an author, a copyright notice and a message.** The Project tab has all three beside the project name; the message is a free-text box for liner notes, greetings or a track list. Everything is saved with the file and undoes like any other edit.
  - Importing an **ImpulseTracker** module now brings its song message across into that box, line breaks and all, instead of dropping it.

## Version 2.3.0 (2026-08-08)

- **Panning now has two independent kinds, the way volume always has.** The **panning column** pans the *note*; **S $80xx** and **P** pan the *lane*; the two add up. Volume has worked like this since the beginning — the volume column sets the note, `M` and `N` set the lane — and panning simply matches it now.
- **A lane pan rotates an instrument that pans by pitch.** If an instrument spreads across the stereo image — a piano laid out across the keys, a kit with the toms apart, most things imported from a SoundFont — `S $8040` now swings the whole spread left as one instrument, and the low keys stay left of the high ones. Before, the next note simply jumped back to wherever its own zone said, so such an instrument could not be moved at all.
- **The panning column places one note outright.** It overrides where that note's zone would have put it, and only for that note — the counterpart of the volume column overriding an instrument's default volume. Use the column for "this note goes *here*", the effect column for "this part sits *there*".
- **An S $80xx and a panning-column set on the same row now both apply.** The `S` command used to silence the column on its row; they no longer describe the same thing, so there is nothing left to arbitrate.
- **A metainstrument whose layers sit apart now stays apart.** Its spread used to collapse onto the first layer's position a fraction of a second after each note began, so a stacked SF2 preset or a hand-built kit played much narrower than it was written. The layers now hold their distances for the whole note, and panning the metainstrument — from the panning column or with `S $80xx` — turns the whole arrangement rather than flattening it.
- Songs that use only one of the two — which is nearly all of them, including everything imported from IT, XM, S3M and MOD — sound exactly as they did. Songs converted from **MIDI with a SoundFont** will sound wider, because that is where layered, spread-out instruments actually occur.
- **Duplicate an instrument.** A **Duplicate** button now sits beside an instrument's name, next to Renumber… and Delete…: it copies the instrument into the lowest free number and selects the copy, so a variant — a shorter fadeout, another filter, a different envelope or zone map — is one click away instead of a re-import. The copy takes its source's name with a `(2)` — then `(3)`, `(4)` — suffix, and the whole thing is one undo step.
- **The copy costs no sample memory.** Only the instrument's settings and its Ixmp patches are copied; the samples themselves are shared, so duplicating even a 40-zone piano spends one instrument number and not a byte of the sample pool. The flip side is that editing the *sample* still changes what both play — it is one sample; only the settings are separate.
- **A metainstrument duplicates whole.** Its layer sub-instruments are copied too, so the copy's layers can be retuned or refiltered without moving the original stack, and layers that shared one sub-instrument still share one copy (*linked ×n* survives).
- Fixed: the command palette's effect-argument hint showed the wrong byte layout for several effects — Vibrato, Tremor, Arpeggio, Retrigger, Tremolo, Fine Vibrato, Panbrello, Global Flags and the Filter Cutoff/Resonance SoundFont form — now it matches the values the engine actually reads.
- **The command palette's effect reference speaks Korean.** Every effect's name and `$`-argument hint in the Timeline/Patterns bottom bar is now translated, not just the surrounding labels.
- Fixed: instruments converted from SoundFont banks played dead centre, throwing away the stereo image the bank was written with — the engine only honoured a zone's own pan when the instrument *also* had **Enable default pan** ticked, which those banks never set. A zone's pan now stands on its own; the tickbox still governs the instrument's own default pan, and a zone that declines to override still defers to it.
- Fixed: a metainstrument's layers all sounded from the first layer's position, so a kit whose layers are meant to spread across the stereo field collapsed to a point. Each layer now keeps its own default pan, while a layer that has none still follows the lane — the pan column and `Mxx` reach every layer as before.
- Fixed: in a project using the wide pattern cell, a row carrying an instrument number but no note dropped the instrument back to its base sample — its zones stopped being consulted, so a multi-sampled instrument could change timbre mid-phrase. The same went for an instrument number on a tone-portamento row.
- Fixed: clearing a cutoff or resonance override (effect `5`/`6` with `$FFFF`) left a zone-mapped instrument on its base filter settings rather than the zone's own, and could switch the filter into the other unit system on the way. Setting an override still applies to the whole instrument, as before — only the *clear* was wrong.
- Fixed: funk repeat (`S $Fx`) inverted the wrong part of the sample on any instrument whose zones set their own loop points — it worked from the base loop instead of the one actually playing.

## Version 2.1.0 (2026-08-07)

- **A chorded piano out of one piano.** The New metainstrument picker now has a **count** on every row: leave it at ×1 for an ordinary layer, or raise it to stack the same instrument several times. A count above 1 makes one copy and points that many **linked** layers at it, so the stack stays a single instrument — retune or refilter the piano and all three of its voices follow. Picking three different instruments works exactly as before.
- **The Layers tab is a real editor at last.** It could only ever nudge mix and detune; now every part of the layer table is editable and undoable.
  - **Add layers…** brings in more instruments, **Duplicate** makes another voice of a layer's own sub-instrument, **▲ ▼** reorder, and a layer can be removed (all but the last — a metainstrument with no layers is not one).
  - The **pitch and velocity bounds** that decide when a layer sounds are editable here, which is what the new-metainstrument dialog has always told you to come and do.
  - **▸** beside row 0 marks the foreground layer: the first layer covering a trigger plays on the lane itself and the rest spawn background voices, so the order is priority.
  - **Chord…** builds a whole chord or unison spread off one layer in a single action, with the same just intervals and presets as the chord maker — the preview names each voice in the song's own notation before you commit.
  - **Detune reads in cents.** The layer table used to want raw 4096-TET integers, where a major third is 1365; it now takes cents, with ◂ ▸ buttons that step one whole degree of the song's notation (so a 31-TET song steps by 31-TET degrees, not by semitones). The raw value and the note the layer sounds against C4 are shown beside it.
  - **Linked layers are labelled.** Layers sharing one sub-instrument are badged *linked ×n*, so it is clear that editing it moves all of them; **Unlink** gives a single layer its own copy when one voice needs to differ.
  - **Both dialogs state the cost.** The picker and the chord stack show how much of the 25-layer table is spent and how many voices a note will cost, so a big stack is a decision rather than a surprise.
- **Tap the tempo in.** The New Project dialog's *Tempo* section gains a **Tap** button: tap the beat you hear in your head and the BPM follows from the second tap on, tightening as you keep going. Every tap also restarts the beat lamp below, so you can watch the preview blink along with you.
  - **Space taps too.** The Tap button takes the Space bar once it has focus, and so does Space anywhere else in the dialog — except the name, composer and copyright fields, where a space is still a space you are typing.
  - **What you tap is a beat, not a row.** The tapper reads the *Rows/beat* and *Speed* settings and writes whatever BPM makes a beat last as long as you tapped, so the lamp keeps time with you whatever the meter is; on the usual 4 rows/beat at speed 6 that is the tapped tempo unchanged. Change rows/beat or speed while a count is running and the BPM re-derives from the same taps.
  - **The count clears itself** after a pause of a couple of your own beats, so the next tap starts fresh instead of averaging in the tempo you tapped a minute ago. Typing a BPM by hand ends the count as well.

## Version 2.0.0 (2026-08-05)

- **Surround panning.** A song can now declare a **panning model** in the Project view: *Stereo* as before, *Planar* to pan all the way round the listener, or *Spatial* to place sources anywhere on the sphere. The model is a property of the song — it decides what the pan commands mean.
  - In a surround song `S $8xxx` reads a 9-bit angle: `$000` left, `$080` front, `$100` right, `$180` behind. The low byte is the pan value you already know, so `S $8040` still means half-left, and pan slides now wrap round the circle instead of stopping at the ends.
  - Three new commands. **X** `$eeaa` places a source (azimuth `$aa` round the full turn, signed elevation `$ee`, `$00` = ear level), **4** `$eeaa` aims where it should travel to, and **Z** `$0xxx` slides it there along the shortest great-circle path at `$xxx`/16 azimuth units per tick — re-issue `Z` on each row you want it moving, `Z $0000` recalls the last speed. Planar songs stay on the horizon; a stereo song ignores all three.
  - A stereo sample in a surround song is placed as a pair of sources 30° either side of where the lane is pointed — the ITU listening triangle — and it turns with the lane instead of being nailed to the speakers.
- **A master strip for mastering.** The Timeline gains a panel down its right-hand edge — a stack of vectorscopes over a meter and the song's global-volume fader — shown by default and switched with the *Master* toolbox button. It costs nothing while it is hidden.
  - **The panels.** A scope panel is a fixed size, so how many you get depends on your screen: two by default, more on a tall window, up to one per view the song has — six on a spatial song, two on a stereo or planar one. Each chooser's last entry, *Hide this panel*, drops that one panel; **+** in the header adds one back when there is room; and the divider above the meter drags straight to a count — panels close as it passes them on the way down and open again on the way up, with the meter taking whatever is left (double-click goes back to two). Your arrangement is remembered.
  - **Vectorscopes** come in two families over the same three views — *top* (left–right against front–back), *front* (left–right against height) and *side* (front–back against height) — on the same axes, each labelling its own directions, so a panel from each family placed side by side agree. *Blobs* shows the **sources**: a dot per sounding lane where the engine actually has it, with the familiar height cue on the top view. *Goniometer* traces the **sound**. Views a song cannot express are not offered: a stereo song has no front–back axis, a planar one has no height.
  - A Goniometer view is drawn as a **CRT beam**, a beam from each sample to the next, the way the hardware instrument of the same name did. The lights add up just like a real phosphor; once ink can get no more opaque the spot starts going white instead (dark, on the light theme), so density still reads.
  - In a stereo song the top view is the classic mid/side goniometer you already know — a vertical cloud is a mono-safe mix, a horizontal one is wide, a diagonal is off to one side. It is the same display as the surround one, because for two speakers those axes *are* mid and side. It is auto-gained (the factor is shown) so a quiet mix still fills the dial, gliding over about a third of a second rather than snapping at every transient; the meters below are the absolute reading.
  - Under every scope sits a thin **correlation meter** that grows out of the centre: nothing at all when the mix folds to mono cleanly, wider as the two sides disagree, full width in anti-phase. It reads about half a second of audio and is eased on top of that, so it moves at the speed of the music instead of twitching at every transient.
  - **Meters** are RMS and peak in one bar, with a peak hold and a clip light on each bar. The clip light latches: once a channel has clipped it stays lit until you start playback again, so a single clipped sample cannot slip past while you are looking at the grid. Peak is a true peak — the level *between* the samples, which is what a resampler or a decoder will run into.
  - **What the meters measure is your choice** — the chooser at the foot of the meter panel — and it does not have to be what you are listening to: a surround song can be metered as stereo, as quadraphonic, 5.1 or 7.1 — the same speaker feeds the export writes, so the bars match the file — or as the ambisonic field. A speaker layout's bars stand where its speakers do, left to right around you — `Ls L C R Rs` for 5.1, `Lrs Lss L C R Rss Rrs` for 7.1 — with no LFE bar, since the exporter leaves that channel silent by design.
  - **Ambisonic metering** has no speakers to meter, so it reads the encoded field instead: one bar for the acoustic energy in the sound field, which is the same number whichever direction the sound comes from, beside a bar per encoded channel so you can see which one is about to clip. A planar song meters the three channels it can actually excite.
  - **The fader is the song's global volume.** While the song plays it follows the `V` and `W` commands as they move it, so you can watch a written fade happen; dragging it writes the project's own value in one undo step, and stopping playback snaps it back to that value. Double-click resets it to the default, and the wheel nudges it.
- **Export stems.** *File ▸ Export stems…* renders the song into one 24-bit 48 kHz mono WAV per track and hands back a single ZIP. A filename prefix is required; the tracks arrive as `<prefix>_01_<name>.wav`, named after the instrument or the lane they came from.
  - Two arrangements. **Per instrument** (the default) gives one track per instrument as it appears in the pattern, and splits a percussion instrument further into one track per kit piece — kicks, snares, toms and hats separately, while a drum layered from several sub-instruments stays on one track. **Per voice** gives one track per lane, with note-off ghosts and layered notes following the lane that spawned them.
  - Stem tracks are dry: every volume is baked in, panning is not, so a hard-panned part arrives at full level and you re-pan it in your DAW. Nothing is dithered — 24 bits sit far below the engine's own noise floor. Export WAV is unchanged, still 16-bit stereo.
- **Right-click menu on the grids.** Right-clicking a lane on the Timeline — its header, or anywhere down its column — opens a small palette of icons. *Lane left* and *Lane right* insert an empty lane beside it, sliding that lane and everything to its right one place along, mutes included. The song's lane count does not change, so if the last lane is carrying anything you are told it is about to be dropped before it happens; either way Ctrl+Z puts the whole shift back, mutes and all. Cue commands stay on the lane they were written on — inserting never moves a pattern length, halt or jump.
  - Right-clicking a cell where the cue leaves that lane empty adds a third choice, *New pattern*: it points the slot at the lowest pattern number nothing in the song is using and drops the cursor on it, ready to type. Over a block — on the Timeline or in the Cues view — it fills every empty slot the block covers, one fresh pattern each, in a single step; slots that already have a pattern are left alone.
  - A slot that already **has** a pattern gets the opposite three. *Move left* and *Move right* slide it one lane over — offered only when there is an empty slot waiting there, so a move can never overwrite anything — and *Duplicate* points the slot at a fresh copy of its pattern, which is how you make one cue's part differ from the others that were sharing it.
  - Over a block they act on every filled slot at once: a solid block of lanes slides sideways as a unit, or every slot in it gets its own copy, in a single step. A move takes the selection with it, so you can walk a part across the grid one lane at a time.
  - With a block selected the menu also offers *Copy* and *Cut*, and any cell that has a pattern offers *Paste* — the same three as Ctrl+C / Ctrl+X / Ctrl+V, for when your hand is already on the mouse.
  - **The Cues view has the same menu**, since a column there is a lane too: the clipboard, both lane inserts, and *New pattern* on an empty slot. The Cmd1/Cmd2 columns belong to the cue rather than to any lane, so they have no menu.
  - **The Patterns editor has the clipboard half** — a Taud pattern is a single lane, so there is no lane to insert one beside. Right-clicking focuses the column you pointed at first, which is what makes it work across columns: select and *Copy* in one column, right-click in another and *Paste*, and it lands there.
  - **A second row carries the edit tools**, picked by the column under the pointer: *Transpose* on the note column, *Instrument*, *Volume*, *Panning* — the same tools as the Patterns toolbar, plus a *Panner* cell beside the panning one in a surround song — and on the effect column the most-used commands (**S** Special, **D** Volume slide, **G** Tone portamento, **H** Vibrato, **E**/**F** Pitch slide, **O** Sample offset, **A** Set tick rate), which write the opcode and leave the argument alone.
    - Each one acts on the **selected block** — which on the Timeline may span lanes and cross several patterns — or on the one cell you clicked, in a single undo step either way. A selection covering several columns offers one tool per column but never the effect list, since picking an effect writes a command rather than transforming what is there.
  - **On a lane header that second row is the lane's mutes instead** — *Solo*, *Mute* (which reads *Unmute* when the lane is already silenced), and *Unmute all* whenever anything in the song is muted. They are the same actions as clicking and Ctrl+clicking the header, spelt out for when you would rather not remember which click does which.
- **A third theme: dim, and it is the new default.** The ◐ button now cycles dark → dim → light rather than flipping between two. Dim is a neutral grey rather than the dark theme lightened and it keeps the same ink and accents, so nothing moves or changes meaning when you switch. Everyone gets it on a first visit now, whatever the desktop is set to; if you have ever picked a theme here, your choice is untouched. It applies to the documentation viewer too, and `?theme=dim` in the URL selects it.
- **Three new reference documents in the sidebar.** *Engine Spec* describes how playback actually works — timing, the 4096-TET pitch grid and tuning, envelopes, voice lifetimes and New Note Actions, the sampler and its interpolation modes, both filters, the mixing chain, the surround model and the 8-bit output stage. *File Format* is the complete `.taud` / `.tsii` / `.tpif` byte layout, down to every instrument-record field, envelope word and Project Data block. *Conversion Notes* explains what happens to a MOD, S3M, XM, IT, MON or MIDI file on its way into Taud, and what it loses on the way.
  - These replace a long stretch of accumulated engineering notes with something written to be read: if you have ever wondered why a converted XM fades differently, why an envelope node with no duration behaves in two different ways, or what the pan column means once a song goes surround, that is now written down.
- **Spatial panner.** A surround song gets a *Panner…* button on the Timeline and Patterns toolbox. It draws the circle from above — plus a side view for a spatial song — with every sounding lane shown where the engine actually has it, so a slide is visible while it runs. Drag the handle (or type the numbers) and one button writes the matching command into the cell under the cursor: **Place** an X, **Target** a 4, **Slide** a Z. Each button shows the exact hex it will write.
- **Surround meters in the lane headers.** In a surround song the header's pan strip stops being a left/right slider and becomes the source's *shadow* on the left–right line: height and depth both collapse onto it, so a hard-left source 60° up reads half-left and one directly behind reads centre. The new *Radar* toolbox button expands every header into a small top-down dial showing where the source really is — azimuth round the circle, elevation shrinking the radius toward the middle, plus a height bar on spatial songs — with a tick marking the same shadow the strip above is drawing.
  - On a spatial song both the panner's circle and the header radars now show height without you having to read a number: a source grows as it rises and shrinks as it sinks, and it casts a shadow from a light high up in front of you — tight underneath and sharp when the source is low, further below and softer when it is overhead. A dial seen from above cannot tell up from down on its own, and this is what closes that gap.
- **Instruments can have a spatial home.** In a surround song the Instruments view's *Default pan* becomes **Default azimuth** — the whole circle, so an instrument can sit behind you by default — and a spatial song adds **Default elevation** next to it. They apply wherever the instrument's *Use default pan* box already applied, so a part lands in its place with no command in the pattern. Older files are unaffected: the new values live in bits they leave clear, and a stereo song ignores them.
- **A wider pattern cell for surround songs.** Making a project surround now upgrades its file format, and the extra room goes where a spatial song needs it most: the volume column becomes 8-bit (00–FF, four times the resolution, with single-unit slides), and the panning column carries a whole position — height and angle — instead of one front-arc value. The editor explains the change first and saves the upgraded project as a new file; the original is left exactly as it was. Projects created as Planar or Spatial start out this way.
  - The panning column reads *height* then *angle*: `C0 180` is 45° below and directly behind you. The height is drawn in its own colour, and a `Z` slide on the same row turns the column into that slide's target rather than a jump. In a spatial song a placed source shows its height even when it is `00` — on the sphere, ear level is a position you chose rather than a blank.
  - The Panner gains a **Column** button that writes the position into the panning column, leaving the effect slot free.
  - The upgrade cannot be undone in the file — a version-3 project cannot be saved back down, and the TSVM device cannot play it — though Ctrl+Z still reverts it while you are editing.
- **Binaural monitoring.** A surround song is now monitored through a head model, so on headphones a source behind you sounds behind you and one above you sounds above you — the stereo fold could only ever tell you left from right. It is on by default for planar and spatial songs; the *Binaural* button next to *Radar* switches it off when you want to hear the plain stereo downmix everyone else gets.
  - Each ear gets its own arrival time and its own shading of the sound, and every direction is level-matched to the pan law it replaces, so switching it on does not change how loud anything is.
  - The panner's new *This lane only* box hides the other lanes' dots when a busy song makes the dial hard to read.
- **Surround and ambisonic export.** *File ▸ Export audio…* replaces *Export WAV…* and offers the whole range, each with a picture of its channel layout: stereo, quadraphonic, 5.1, 7.1, and ambisonic B-format at first, second or third order. Every target is the same song re-rendered through the engine, not a downmix bolted on at the end.
  - **Speaker layouts** are 24-bit, at the ITU angles, and carry the channel mask plus ADM metadata so a DAW knows which channel is which. The LFE is left silent — there is no bass management here, and that is a decision for whoever masters the file.
  - **Ambisonic** exports are AmbiX (ACN order, SN3D normalisation) with ADM HOA metadata, saved as `<name>.ambix.wav`. This is the only format that keeps the height: a speaker layout spreads an overhead source round the ring, and stereo folds it to the centre.
  - Exporting a surround song to **stereo** now asks how: *Fold* (the safe choice for speakers) or *Binaural* (keeps height and front/back, for headphones) — the same head model you have been composing with.
  - A stereo song can be exported to any of these too; it is promoted to the planar model first, which sounds the same for ordinary panning.
- **Note-delay command upgraded.** `S $Dxny` used to define only its first half (delay the trigger to tick `$x`); the follow-up action is now specified and implemented. Tick `$x`+`$y` applies note off (`$n=0`), note cut (`1`), note continue (`2`), note fade (`3`) or key lift (`4`). Key lift here is a forced jump to the end of the sustain loop — it works even on instruments whose own Key-Lift flag is clear, in the same spirit as the per-voice NNA overrides.
  - Its follow-up action can now also land on a row that plays no new note, so it works for commands that just modify a note already sounding.
  - **Fixed: converted FastTracker `Kxx` (delayed key-off) always cut the note at the start of the row.** The row's delay tick is preserved now, so an imported .xm's key-off lands on the same tick it did in FastTracker instead of jumping early.
- **Paste lands on the selection.** With a block selected, pasting now puts the clipboard at the **start of the selection** — the corner you began the drag from — instead of at the cursor, which sits wherever the drag happened to end. Without a selection it still pastes at the cursor, and the right-click *Paste* uses the cell you opened the menu on. This is the same in all three grids: Timeline, Cues and Patterns.
- **Single-row and single-column selections.** A drag that never leaves one row, one cell, or one column, is now a selection like any other, so you can copy just one row's panning, or one row's effect, without dragging over the columns either side of it. A plain click still means "no selection".
- **Instrument pitch ranges read properly.** A zone whose lower or upper bound is open now shows as `~C-5` or `C-5~`, and a fully open one as *whole range*, instead of the raw sentinel note. This applies to the Zones trigger overlay, the Meta Layers table and the Advanced Edit patch list.
- **Envelope tabs share one header.** All four envelope tabs (Volume, Pan, Pitch, Filter) now report *present* / *absent* the same way, with *present* in the accent colour.
- **Sample export.** The Samples view's toolbar, the sample DSP editor and the Sample Lab all gain an *Export* button that downloads the sample as a WAV file; the two editors split it into *Export original* and *Export edited*, so you can save a before/after pair without leaving the dialog — *Export original* always downloads the sample exactly as it was when the dialog opened, however many edits you make afterwards.
- **One sample editor.** The Samples view's *Edit…* and *Lab…* buttons are now a single **Edit…** that opens the Sample Lab. Everything the Lab could already do to an imported take — crop, cut, EQ, chop, chord, normalise, fades, gain, mono/stereo — it now does to a sample already in your project.
- **Replace a sample in place.** The Lab, opened on a sample from the Samples view, commits two ways: **Import as new** as before, or **Replace**, which writes the edit back over the pooled sample so every instrument using it plays the new audio. Replacing asks first and lists the instruments it will reach, and one Ctrl+Z puts everything back.
  - The length may change. A crop, a cut or a resample re-places the sample in the pool and every instrument and patch bound to it follows, with each one's play and loop points carried through the edits you made — crop the front off a looping sample and its loop moves with the sound instead of pointing at the wrong place.
  - Rename it in the same step: type in the Lab's **Name** field before pressing Replace.
  - **→ Mono** then Replace folds a stereo sample down to one channel and hands the right channel's bytes back to the sample pool.
  - Two things Replace refuses rather than guess at: turning a mono sample stereo (import that as new, so the instrument gets a proper stereo patch), and changing the length of a sample whose bytes overlap another sample's.
  - When the Lab opens on a sample in the project, its loop region is shaded on the waveform and moves as you edit, so you can see where Replace will leave it.
- **The engine renders at 48 kHz.** It used to render 32 kHz and stretch that up to whatever rate your browser's audio runs at, one sample at a time — a resampling stage that sat on every note you heard and on every WAV you exported. The engine now renders at the rate the audio device actually wants, so nothing is stretched at all: playback and a 48 kHz export leave the mixer and arrive untouched. Everything that follows from the rate — tick length, the IT and SoundFont filters, the Amiga 500 low-pass and the LED filter — is worked out for the new rate, so songs play at the same speed and the filters sit at the same frequencies as before; what changes is that the top of the spectrum is no longer smeared by the stretch. Exports at other rates (44.1, 96, 32 kHz) are still resampled, as they must be.
- **Buttons draw their symbols as vectors.** Play, stop, record, undo, redo, reload, theme, export, new-tab, heart, the pattern steppers, the File tab's rename / download / delete, the master strip's hide, the metainstrument breadcrumb, the Sample Lab's mono/stereo and EQ toggle — all were text characters, and several of those code points are missing from the stock fonts on some phones and tablets, where the button showed an empty box or nothing at all. They are drawings now, so they render identically everywhere and follow the theme's colours.
  - The sample marker fields read **loop start** and **loop end** instead of the arrow symbols they shared.
- **A welcome screen.** With nothing open, the Timeline tab is a proper first screen instead of a line of grey text. *Start* has New project, Open and Import MIDI, plus links to the manual and the shortcut list; *Recent projects* lists everything in your browser's storage with the one you touched last at the top, and a click opens it; *What's new* shows the newest entries below, read straight from this page so it is never out of date; and a banner at the foot asks, once, for a coffee or a sponsorship.
  - The *Donate* and *Sponsor* buttons have left the top bar in favour of that banner. Both are still in the About box, where clicking the Microtone logo has always put them.
- **The manual is clearer about full volume being 3F.** That is 63, and it is not a step short of the 64 a ScreamTracker screen shows: ST3 clamps its own 64 to 63, so an imported song keeps its full dynamic range. The Note Effects and conversion documents say the same, for anyone writing a converter.
- **Fixed: exported audio ignored the song's tuning.** Export WAV and Export stems rendered at the tracker default instead of the tuning declared in the Project view, so an exported file could sit a couple of cents — or a whole semitone, on a retuned song — away from what playback had just sounded.
- **Fixed: a moment of the old position played after seeking.** On hosts without cross-origin isolation — where the engine renders on the audio thread — the look-ahead buffer was never flushed when playback was started, stopped or moved, so audio rendered against the previous position played out first. It is now flushed on every transport change.
- **Fixed: holding a note key machine-gunned the note.** A held piano key was read as the key being struck again and again, so it retriggered on the keyboard's auto-repeat rate and, in record mode, wrote the same note down the rows below it. A held key now sounds once and keeps sounding until you let go, and holding a second key no longer means the first one's release cuts it short.
  - Auto-repeat is ignored however your system reports it, including the older X11 style that reports it as a real release followed by a fresh press. Switching away from the window while a key is down now ends the note too, instead of leaving it sounding.
- **Fixed: zoomed-out waveforms in the Sample Lab and the chord maker were drawn as floating hairlines.** Wherever a whole column of the waveform sat on one side of the zero line — a decay tail, anything with an offset — the display drew only the thin span between that column's loudest and quietest sample, hanging in space. Every sample display now fills each column from the zero line out to its peak, as the Samples view always did. The waveform thumbnail on the Instruments view's Zones tab is drawn the same way now.
- **Fixed: the record button was greyed out at all times, and never showed when record mode was on.** Its highlighted state had been commented out of the stylesheet, leaving only the dimmed one, so the button read as disabled whether the editor was recording or not. It is an ordinary button when idle now, and goes red — dot, label and all — while record mode is on.
- **Fixed: pressing Enter did whatever the last button you clicked did.** Clicking a button left it holding the keyboard, so Enter pressed it again — opening the dialog you had just closed instead of starting playback. Enter is the transport key again, wherever you last clicked.
- **Fixed: with nothing loaded, opening the File tab was a one-way trip.** The Timeline tab did nothing without a project, so there was no way back to it. It now carries the welcome screen and stays live — on the tab or on F1 — and the tabs that really do need a project are greyed out until there is one.
- **Fixed: playback and exports at any rate other than 48 kHz were resampled with straight-line interpolation.** That is the cheapest conversion there is, and it shows: the top octave loses level and everything the new rate cannot hold folds back down into the music as a whistle instead of being filtered away. It applied to playback on hardware that insists on running at 44.1 kHz, and to every WAV, stem or surround export at a rate other than 48 kHz. All of those now use the same band-limited (Kaiser-windowed sinc) resampler the Sample Lab has always used for imports — flat to the top of the band, with anything above the new ceiling gone rather than aliased. Playing or exporting at 48 kHz converts nothing at all, as before, and is untouched.
- **Fixed: the SNES interpolation mode wrecked loud samples and doubled quiet ones.** Anything past half scale came back folded inside out — peaks flipping sign into a buzzing rasp instead of a waveform — while everything below that played twice as loud as it should. The SPC700 interpolates 15-bit samples, and it was being handed 16-bit ones, so the running sum overflowed on ordinary material rather than in the one place the real chip overflows. SNES mode now sits at unity gain and sounds like the console: soft, slightly dull highs, and the genuine Gaussian "chirp" still fires on the rail-level content that triggers it on hardware.

## 2026-07-28

- **Stereo samples.** An instrument can now carry a true stereo sample. Each channel goes through the existing equal-energy pan law on its own side, so a stereo sample whose channels are identical sounds exactly like the mono original. The Samples view shows one entry per pair with a full-height waveform lane per channel, and the Sample Lab, audio import and the mic recorder all work on channel lists.
- **Stereo survives conversion.** Module imports keep stereo samples by default; SoundFont imports keep them behind a *stereo samples* option.
- Support links moved to Ko-fi.

## 2026-07-27

- **Chord maker.** Build a chorded sample out of an existing one — the Amiga trick, where the lane plays a single note so the chord has to live in the waveform. Six notes, each set as a named just interval, a degree of the song's own pitch table, a plain frequency ratio or a 4096-TET offset, plus a shared octave column and a per-voice level.
- Every note row paints the note it lands on in the song's notation and prints the ratio, the cents and the distance to the nearest grid degree — so a just third reads as an off-grid E in 12-TET but sits exactly on a degree in 31-TET.
- Chord presets fill all six slots at once, the result length is either *longest note* or *source length*, and normalising the result is on by default. Reachable from the Sample Lab's ops row and from the Samples view, which works on a copy so the pooled sample is untouched.

## 2026-07-26

- **Volume and pan columns are now symbol + argument.** Each cell has a symbol position followed by two digits, matching how the engine actually reads them: slides carry a direction tick, fine slides carry a sign, and a plain set has a blank symbol. A fine slide's argument is always the magnitude, with the sign in the symbol.
- Keys on the symbol position: `^`/`u` and `v`/`d` for volume slides, `>`/`r` and `<`/`l` for pan, `+`/`-` for fine, `.` for a plain set. Bracket keys and the wheel step the signed fine delta through zero instead of walking the raw byte, and the command palette is rebuilt around the five operations.
- **Erasing a blank cell no longer conjures a "set volume 00"** — a footgun, and typing `00` still gets you there deliberately.
- **Global Transpose** in Project → Global Operations, with the same notation-aware units as the pattern dialog, applied to the current song in one undo step.
- **Backspace erases like Delete** on both pattern grids.
- **Custom notation auto-naming scales.** Past five degrees per letter, names use the accidental palette (and then accidental × tick), so a 1200-EDO notation gets 1200 distinct symbols instead of repeating every ten degrees.

## 2026-07-25

- **Delete instrument**, with the references handled rather than left dangling: the plan reports which patterns use the slot, which metainstruments parent it, and which samples become unreferenced. Undoable in one step.
- **Global change instrument** in the Project view, scoped to the current song.

## 2026-07-24

- **The Sample Lab** — a small audio editor that every sound entering the project now passes through, *before* it is squeezed into the sample pool: selection, crop, cut, gain, fade, an eight-band EQ with a response graph, chopping into chunks at transients or manual splits, its own undo, and an audition path that plays back at the true rate. The info line always shows the projected frames and rate before the irreversible commit step.
- **Record a sample from your microphone** (Instruments → *Record sample…*): raw PCM capture with a live peak meter and a two-minute cap, deliberately not a compressed recording since the result is destined for 8 bits. Echo cancellation, noise suppression and auto-gain are requested off, and the take opens straight in the Lab.
- Existing pooled samples open in the Lab as a copy (*Lab…* in the Samples view), so the original is never disturbed.

## 2026-07-21

- **The status bar hint is contextual** — it follows the active view, and on the grid views also whether record mode is on.
- **Rename files** from the File tab; a rename refuses to overwrite a different existing file.
- **Fixed: Pattern Ditto was silent when playback started on a repeated row.** Effect 7 only armed its repeat state when playback ran through the arming row, so starting on one of the grey ghost rows played nothing.
- Bluesky link in the About popup.

## 2026-07-20

- **Pattern Ditto shows what it plays.** Effect 7 repeats earlier rows without copying them, so those rows looked empty although they sounded; the grids now paint the would-be-repeated values in grey.
- **Horizontal scrolling** with a touchpad swipe or a tilt wheel scrolls the lane columns on the Timeline and Cues. Record-mode wheel editing stays on the vertical axis, so a sideways swipe cannot edit a cell.
- **The wheel no longer writes a symbol into an empty cell.**
- **Housekeeping merges duplicate patterns** as part of pattern cleanup.
- Space on the Cues command column opens the command popup, like Enter.
- The ProTracker note table is now called *ProTracker Temperament* throughout, including in the manual.

## 2026-07-17

- **Song tuning is applied, not just stored.** The song's "note B sounds at F Hz" pair was parsed, written and settable in the wizard, but the engine ignored it; it now shifts playback, jamming and rendering.
- **ProTracker Temperament** — notation index 1, plus support for absolute pitch tables in general. ProTracker tunes from a hand-made table of integer Amiga periods, so `.mod` imports used to show most notes as off-grid; they now land on the grid they were written on.
- **Fixed: retuning an out-of-tune `.mod`.** Imports with no notation metadata defaulted to 12-TET while the Amiga period table sits a few cents off it, and two separate bugs then mangled the retune.
- **Fixed: jamming keys hung the browser** on ProTracker Temperament.
- **Fixed: shortcuts read raw key codes** where they should follow the keyboard layout.
- **Boot splash** covering the module load, so a cold start no longer flashes an unstyled page; it picks up your theme before anything else renders.
- **Metainstrument work**: *Edit…* on a layer row opens that child in its own editor with the ordinary tabs; *New metainstrument…* builds one from ticked instruments (copies, so the originals stay editable); *Renumber…* moves an instrument to another slot and remaps every pattern reference.
- **Housekeeping: cleanup instrument patches** — drops orphaned, degenerate and fully shadowed patches.
- **Notation Maker fixes**, including sensible auto-names past 26 degrees.
- **Fixed: arbitrary pattern numbers on the Timeline.** A cue addressing a pattern that had not been materialised yet painted blank and silently swallowed edits.
- Imported soundfont banks keep every patch of a preset, rather than only the ones the song happened to trigger.

## 2026-07-16

- **Remove DC** in the sample editor.
- **Fixed: sample preview in the Samples tab played the wrong thing** when the sample belonged to a metainstrument — it played whatever C4 resolved to through the owning instrument's zones instead of the waveform on screen. There is now a raw preview path that bypasses instrument resolution.
- **Fixed: sample names were shifted by one** in files written by the converters, which left sample 0 unnamed.

## 2026-07-15

- **Arbitrary pattern numbers.** Every pattern from `0x0000` to `0x7FFE` is navigable and creatable; storage only grows when a pattern is actually edited.
- **Ixmp patch Advanced Edit** — a full-panel editor for an instrument's patches: add, duplicate, delete and reorder them, edit every block, and watch the zone map while you do it.
- **Notation Maker** — custom notations stored in the project, up to 16 of them, with equal-division helpers, two auto-naming tools, and duplicate or delete.
- **Project Housekeeping** — cleanup patterns, cleanup samples and cleanup instruments, each an ordinary undoable operation.
- **Paint a waveform** — drag to draw, or seed a sine, saw, square, triangle or noise. Creates a new sample from the Instruments view, or rewrites an existing one from the Samples view.
- **Raw hex note entry** — with the Raw toggle on (or on a Raw notation) the note column takes hex digits straight into the 16-bit note word.
- **MIDI import takes a rows-per-beat setting** instead of always deciding for itself.
- Bracket keys normalised: `[` and `{` decrease, `]` and `}` increase.
- The Timeline lane header shows the metainstrument slot — the number written in the pattern — rather than the layer child it resolved to.
- Advanced Edit is a fixed-height layout that no longer scrolls the page, and no longer jumps to the top when you click a list row.

## 2026-07-14

- **Transport keys reworked.** Enter plays from the cursor, Shift+Enter from the start, Ctrl+Enter from the current cue; Space stops, or toggles record mode when stopped.
- **Lookahead scrolling** — the cursor moves freely in the middle of the view and the view only scrolls when it approaches an edge, on the Timeline, the pattern panes and the Cues.
- **Fixed: a row with no note but an instrument and a pitch effect was silent.** It now triggers at the voice's current pitch, so the slide has something to sound.
- **Fixed: effect state lingered across replays.** Starting playback now clears per-voice pattern-loop and Ditto memory.
- **Fixed: muting a lane left its NNA ghosts and metainstrument layer children audible.**
- **Metainstrument jamming auditions at a note that sounds.** A strict metainstrument is silent outside its zones, which is faithful but unhelpful when auditioning from the Instruments view.
- Pattern transpose honours a row-range selection; sub-instruments no longer appear in instrument pickers; the language setting also loads that language's font.

## 2026-07-12

- **The renderer moved off the audio thread** on cross-origin-isolated hosts, and the engine's batch size was cut. Together these removed the audio glitching reported on iPad — the audio callback's worst case fell from 14 ms to 3 ms against a 2.67 ms budget.
- **Performance profiler** behind `?profile=1`, off by default.
- **Export WAV shows progress** and can be cancelled; the offline render is bit-identical to the real-time path.
- **App reload button** in the top bar.
- **Cue and row numbers are hex everywhere**, including the Go-to dialog.
- **Instrument, pattern and cue names** are editable and shown next to the numbers; the fadeout slider is logarithmic.
- Lengthen and shorten a pattern by an arbitrary integer factor, not just two.
- Envelope graphs keep headroom at the right so the last node can always be dragged further out, and the Pitch and Filter tabs carry the *Envelope present* checkbox too.
- New instrument from a sample already in the pool.
- **Fixed: play-from-cue on the Cues view** used the stale Timeline cursor.
- MIDI import names patterns systematically and keeps a part on one lane where it can, the way a person writing in a tracker would.

## 2026-07-11

- **Copy and paste across the grids** — drag or Shift+arrow to select a 2D block, then Ctrl+C/X/V, with the clipboard respecting which columns you selected.
- **`z` `x` `c` `v` insert key-off, cut, fade and fast-fade.**
- **A Taud-conformant GeneralUser GS bundle** ships with the app, so MIDI import works without a soundfont of your own.
- **Documentation** — this viewer, with the User Manual and the Note Effects reference.
- **The Patterns tab holds several panes** side by side, each with its own pattern, cursor and selection.
- **A richer New Project wizard.**
- **Instrument lookup panel** on the Timeline and Patterns, listing top-level instruments by name.
- **The audio engine starts with the app**, suspended until your first interaction, so jamming works before you press play.
- **Metainstrument mix and detune are editable.**
- **Volume and pan tools** in the Patterns toolbar: multiply or add volume, widen, narrow or shift pan, change matching or all instruments.
- **Language switches without reloading**, and the language button sits next to the theme button. Non-ASCII names are shown decoded everywhere, while files keep their escapes.
- **About popup** on the brand, and a `?` button for the keyboard reference.
- New instrument by importing an audio file; sample rename and invert; the sample editor split into a pool-wide DSP editor and a per-slot marker editor.
- The Timeline lane header pitch indicator updates every tick, not every row.
- **Fixed: notes lingered after pressing play.** The pre-play reset silenced foreground voices but left NNA ghosts running.
- **Fixed: typing on the Cues, Project and File tabs jammed notes.**

## 2026-07-10

- **Import from a soundfont.** Pick presets from any `.sf2` (or the bundled one) and they are built into an instrument bank through the canonical converter machinery.
- **Import instruments from another `.taud` or `.tsii`**, with meta-layer dependencies followed, samples deduplicated and slots allocated around what you already have.
- **Import MIDI and tracker modules** (`.mod`, `.s3m`, `.it`, `.xm`, `.mon`) with no server involved: the canonical converters run in your browser. A progress popup streams the converter's log, and stays up in red on failure.
- **Lane mute and solo** on the Timeline — `M` and `N` on the cursor lane, or click and Ctrl+click the header.
- **Instrument editor depth**: SoundFont filter mode with cutoff and resonance in Hz and dB, New Note Action / Duplicate Check Type and Action spelled out, key lift as the fifth New Note Action, pitch-pan separation and centre, pan and volume swing, a wide detune slider with hex-word and cents readouts, and sliders with editable spinners throughout.
- **Envelope viewer gets a logarithmic timescale toggle.**
- **Note entry and jamming follow the active notation** instead of assuming 12-TET.
- Editable project and song names.

## 2026-07-09

First complete build of the web app.

- **The engine** — a port of the TSVM Taud engine, verified bit-exact against the reference implementation on every deterministic corpus song, rendering 32 kHz stereo 8-bit audio through an AudioWorklet.
- **Timeline, Cues, Patterns, Samples, Instruments, Project and File views**, with cell editing, record mode, undo and redo.
- **Storage in the browser** (nothing is uploaded), autosave with recovery on boot, import and export, and WAV export.
- **Microtonal notation** — pitch-table presets, a vector glyph engine drawing the accidentals each notation needs, and a Retune tool offering the nearest-pitch, delta, cadence and harmonic methods.
- **Sample and instrument editing** — waveform view with loop markers, normalise, fade and reverse, and envelope editing by dragging nodes in two dimensions.
- **A contextual command palette** along the bottom of the screen: sentinel inserts on the note column, volume and pan operations, and an effect chooser with per-argument documentation.
