# Microtone

![Microtone screenshot](Screenshot1.png)

**Microtone** is a tracker workstation for any sound, in any tuning. Write a
song in patterns, the way Impulse Tracker taught a generation to; record, chop
and draw samples, or build instruments from FM, sound chips and SoundFonts; give
every instrument a mixing chain and the song a mastering chain. Twelve-tone is
where a song starts, and 19-TET, 31-TET, Bohlen–Pierce or a temperament you drew
yourself are a setting away. Sources can be placed anywhere on the sphere and
delivered as ambisonic B-format as readily as stereo. It runs in a browser tab,
and that is the entire install.

[![Introducing Microtone — watch the film on YouTube (2:40)](Video1.jpg)](https://www.youtube.com/watch?v=eUhRd748rWA)

## Try it

Simply visit **[microtone.cc](https://microtone.cc)**, accept a short agreement
once, and start tracking. There is nothing to install and no account to make.
Projects live in your browser's private storage, unless you sign in to keep some
of them online, and even MIDI and module conversion happens on your own machine.
Demo songs sit on the welcome screen if you would rather hear it before writing
anything, the **?** button opens the keyboard reference, and the
[full manual](https://microtone.cc/docs.html) is inside the app.

It is the whole tracker rather than a trial of it, and it stays free of charge for
as long as the site is running.

### The desktop app

Microtone is also an application for Linux, Windows and macOS: the same tracker
in a window of its own, playing straight to ASIO, WASAPI, JACK or Core Audio,
working offline and keeping itself up to date.

> [!IMPORTANT]
> **Free downloads of the desktop app end on 1 February 2027.** From that day the
> ready-built app is for sale only, and the builds here on GitHub are removed. The
> browser edition and the source code stay free.

- **To get it before then**, buy it on
  [itch.io](https://curioustorvald.itch.io/microtone) for US$9.90, before the
  price goes up, or take the free build from the
  [releases page](https://github.com/Microtone-Project/Microtone.js/releases/latest)
  while it is still there. The one here is version 5.4.1, which updates itself to
  the newest.
- **If you have it already**, start it before 1 February and let it update.
  Version 5.4.1 and later go on getting updates after that day, wherever you got
  them. An older copy keeps working for as long as you like, but will not hear of
  another update. Version 5.0.6 and older is the previous desktop app, which is no
  longer supported: get the current one now.
- **You pay once.** There is no subscription. The app you have goes on working for
  good, as nothing in it can be locked remotely, and updates come with it for as
  long as making them is technically feasible.
- **Contributors and GitHub sponsors** get the app free of charge after 1 February
  too: write to <microtone@curioustorvald.com>.
- **You can still build it yourself.** All of its source is in this repository
  under the GPL. Expect to work some of it out: it depends on your system, its
  compilers and its copy of Qt, so there can be no step-by-step guide that is right
  for everyone. Our own build notes are in
  [`desktop-qt/README.md`](desktop-qt/README.md).

### What it does

- **Opens what you already have.** `.taud` is the native project; `.mod`,
  `.s3m`, `.xm`, `.it`, `.mon` and AdLib `.ims` and `.sop` are compiled as they
  open, and **Import MIDI…** compiles a `.mid` through any soundfont in your
  library. Each format has a compiler of its own: a module's jumps, breaks and
  loops are followed as its tracker follows them, and a loop is unrolled where
  Taud would go round it differently. A General MIDI bank and an AdLib bank ship
  with the app, so an import sounds without you hunting for one first.
- **Bring your sample libraries.** SoundFont 2 files, whole folders of SFZ
  instruments and Logic's EXS24 and Sampler instruments (`.exs`: one format, the
  Sampler that replaced EXS24 writes the same files) go into a library once, as
  sound archives (`.tsar`) that keep every sample at full length and rate — round
  robins and random layers included, played as zones that take turns. An `.exs`
  arrives with its envelopes, filter, LFOs and velocity and key routings, read
  from measurements of Logic itself. Instruments → New…,
  Import MIDI… and Motif take instruments straight from it, each fitted into
  the eight-bit sample pool only as it comes into a project — and that pool is
  **two gigabits** of sample RAM: 256 MB, grown from 8 MB as a project fills it.
- **Space, not merely width.** A song chooses stereo, planar 360° or the full
  sphere, and the pan column carries a real angle. Export stereo, quadraphonic,
  5.1, 7.1 or ambisonic B-format (first to third order, AmbiX with ADM
  metadata) — or stems, one mono WAV per track in a single ZIP.
- **Master it in the same window.** Trim, high-pass, EQ, compressor and limiter,
  with loudness, true-peak, crest and gain-reduction metering, and an offline
  analysis of the whole song. The chain you hear is the chain the export
  renders through.
- **Instruments that are more than samples.** Envelopes, filters, panning and
  note-stealing rules per instrument, plus metainstruments — a *Layered* kit
  that sounds several instruments side by side, or an *FM Rack* that wires them
  into one another.
- **Any tuning, not just the twelve.** Pick a notation preset — 12, 19, 24, 31,
  41-TET (with Kite glyphs), Shi'er lü, Bohlen–Pierce — or draw your own in the
  Notation Maker, and the editor snaps entry, display and stepping to its
  degrees. Retune a whole song between tunings without rewriting it.
- **Your keyboard becomes the instrument.** Forty keys laid out as an isomorphic
  lattice — Bosanquet–Wilson, Wicki–Hayden, Harmonic Table and more — fitted to
  whatever tuning the song is in.
- **Or plug in real ones.** Any number of MIDI keyboards play the current
  instrument and, in record mode, write their notes into the grid, in any
  tuning: a Scala `.kbm` mapping says which step each key plays. A Mackie
  Control surface such as the X-Touch One works on the lane the cursor is in —
  the motorised fader and the knob write its volume and position, the
  transport plays and records, the jog wheel walks and scrubs the rows, and the
  lamps and display follow the song. Chromium-based browsers, Firefox and the
  desktop app all speak MIDI.

### It plays what people actually wrote

Putting a format on a feature list is the easy half. `.mod`, `.s3m` and `.it`
were never really specifications; they are decades of musicians finding
out what their tracker would let them get away with, and the songs worth
opening are the ones that got away with the most. Lots of programs say they
open these formats. Ask whether they play these four:

- ***Changing Waves*** by 4mat (`.mod`). It uses ProTracker's Invert Loop
  (`E $Fx`) in 377 cells: the effect rewrites the looping sample a byte at a
  time *while it plays*, so the sound keeps turning into something else. A
  player that skips the effect plays you a different song. Microtone steps
  through it byte by byte, and paints each byte as it goes (the orange in
  the sample bin [below](#a-look-around)).
- ***Fourth Symmetriad*** by Skaven (`.it`). It has 66 instruments, 63 of them
  through Impulse Tracker's resonant filter, nearly all of them with envelopes,
  and it uses every new-note action the format has (cut, continue, note-off,
  fade), so old notes keep ringing under the ones that replaced them. If a
  player gets any one of those wrong, the mix falls apart.
- ***First Adlib Attempt*** by Skaven (`.s3m`). It has no samples at all, just
  29 AdLib instruments written for the OPL2 FM chip, which a player without a
  chip of its own can only play as silence. Microtone imports them as OPL
  instruments of its own and plays them on an emulated chip, register for
  register. To quote the song's own message: *"Seems to work fine. Didn't even
  need any samples…!"*
- ***GeneralUser GS***, the SoundFont that ships as Microtone's MIDI bank. It
  sounds as good as it does at its size by leaning on the corners of the SF2
  standard: per-instrument velocity curves, layers on different curves stacked
  under one key, and loops only a few samples long that must stay in tune when
  they are resampled. Each of those is carried through the conversion, so the
  drums keep their dynamics and the marimba stays in tune.

The first three are in the engine's golden set. Every change to the engine
renders them again and has to match bit for bit, so "it works" cannot quietly
stop being true. We don't just support the format; we support what people
actually did with it. Hear all four:

[![It plays what people actually wrote — watch the film on YouTube (3:38)](Video2.jpg)](https://www.youtube.com/watch?v=9va0qiVSRjk)

## A look around

![](Screenshot2.png)

**Cues** are the song's order list. A Taud pattern belongs to a single channel,
so every voice gets its own column and its own pattern number on every row: the
bassline can hold for sixteen cues while the lead changes on each one. The two
command columns on the left carry the flow — jump, halt, cue length — and a
whole run of them can be filled in one step.

![](Screenshot3.png)

The **pattern editor** puts several patterns side by side, which is how you write
against something that already exists: keep the part you are answering in view,
copy a phrase out of one column and into the next, or edit two voices of the
same passage without losing your place in either.

![](Screenshot4.png)

The **sample bin**, mid-song. The orange in this waveform is Invert Loop
(`S $F0xx`) at work — the effect walks through the loop region flipping one
byte at a time, and every byte it has touched so far is tinted live as the song
plays. Nothing is written to the file: stop the transport and the sample is
exactly as it was.

![](Screenshot5.png)

The **instrument editor** is the main work panel. Each instrument is a sample
plus its volume, panning, filter, vibrato and note-stealing behaviour; the
tabs above carry its envelopes and its zone map. The badges in the list say
where an instrument came from — `META` for a metainstrument, `IXMP` for a
SoundFont patch and the number of pitch × velocity zones it brought with it.

![](Screenshot9.png)

The instrument's **mixing tab** gives it a chain of equipment of its own —
equaliser, compressor, saturator, unison, delay and reverb here — ahead of the
master bus, with monitors on the instrument's own signal. Instruments that name
one chain share its settings.

![](Screenshot6.png)

The **mastering tab**, metering a song as it plays. Microtone lets you write and
master the piece in one application: the rack down the left is the delivery
chain, the meters on the right are the ones a mastering engineer asks for —
short-term and integrated loudness, loudness range, true peak, crest against its
allpassed twin — and the same chain is what an export renders through.

![](Screenshot7.png)

The **project tab** holds everything about the piece that is not a note: tempo
and meter, global and mixing volume, the tuning reference and its frequency, the
panning model, the display notation, and the message that travels inside the
file. Housekeeping tools for the whole project live at the bottom of it.

![](Screenshot8.png)

The **keymap tab** turns a computer keyboard into a 40-key isomorphic
microtonal instrument. This is Bosanquet–Wilson fitted to 19-TET: all nineteen
degrees fall under the fingers, each cap says what it plays in the song's own
notation and how far that is from 12-TET, and the colour bands repeating across
the board *are* the isomorphism. Layouts are yours rather than the song's — they
travel as `.taudkey` files — but a piece that needs a particular one can carry a
copy of it.

## Just the player — `taudplay`

**If you are here for the playback module rather than the tracker, simply run
`npm i taudplay`.** No tracker attached.

`taudplay` is the playback half of this engine as a standalone LGPL-3.0 library,
for pages and games that want to *play* a `.taud` rather than edit one. A file
rendered there is bit-identical to the same file rendered in the tracker. Its
whole surface is a transport, **one fader per voice**, **two probes per voice**
(how loud that channel is right now, and where it sits) and the sixteen
**interrupts** the song itself fires in time with the music:

```js
import { TaudPlayer } from "taudplay";

const player = await new TaudPlayer().init();
await player.load(await (await fetch("theme.taud")).arrayBuffer());
button.onclick = async () => { await player.resume(); player.play(); };

player.setVoiceGain(LEAD, 0.0, 1200);        // duck the lead over 1.2 s
player.setInterrupt(0, (n) => spawnEnemy(n)); // let the song cue the game
```

That is the point of it. A game does not want a pattern editor; it wants to duck
the lead when the player enters a cave and bring the drums up in combat. A
tracker song is 32 or 64 channels that were *written together*, so fading them
against each other gives you contextual scoring for the cost of one file.

`player.html` in this repository is its reference consumer.

The LGPL already lets you link `taudplay` into a closed-source program. Where
it does not fit — a console title, a static build, changes to the library you
cannot publish — the same code is available under a proprietary licence; see
[Licensing](#licensing).

---

# For developers

Four parts live here:

- **`core/`** — what every Microtone app shares. Above all the **Taud engine**
  (`core/engine/`), the reference implementation of the Taud engine (TSVM's
  `AudioAdapter.kt` follows it), running in a render Worker or an AudioWorklet.
  Pure computation, no DOM/Web Audio imports, so the same code runs headlessly
  under Node, where a golden gate pins its renders bit for bit. Beside it: the
  file format, the live audio system, offline rendering, the pitch tables and
  the online-projects client.
- **`microtone-worker/`** — the Microtone tracker, a native web rewrite of the
  tracker UI (the TSVM `taut.js` is the behavioural reference), and the
  microtone.cc site it is served as.
- **`microtone-touch-worker/`** — Microtone Touch, a phone sketchpad built
  around an isomorphic keyboard (a prototype), with its own version number.
- **`desktop-qt/`** — the tracker as a desktop application.

Each web app reaches `core/` through a committed `core → ../core` symlink, so
either one runs straight from its own directory with no build step. What ships
is a staged copy with the link replaced by the files (`tools/stage-site.js`,
run by the Cloudflare deploy and the desktop build alike).

## Running locally

No build step. Serve the directory with any static file server:

```sh
cd microtone-worker
npm run serve            # python3 -m http.server 8737
# then open http://localhost:8737/            (tracker)
#           http://localhost:8737/player.html (minimal player)

cd microtone-touch-worker
npm run serve            # python3 -m http.server 8738 — Microtone Touch
```

## How the desktop app is built

`desktop-qt/`, beside `microtone-worker/` rather than in it, is the desktop
app: the web app in a Qt WebEngine window, with the sound engine running
natively on the audio device, and self-updating releases. Building it,
releasing it (raise the version in `microtone-worker/package.json` and push to
master) and how it works are in [`desktop-qt/README.md`](desktop-qt/README.md).
It replaced a [Tauri 2](https://v2.tauri.app/) build (`desktop/`, last released
as 5.0.6).

## Testing

Requires Node ≥ 22.

```sh
cd microtone-worker && node --test        # test/node/*.test.js and test/taudplay/*.test.js
cd microtone-touch-worker && node --test  # Touch's own suite
```

Browser smoke pages under `test/browser/` are driven headlessly over CDP:

```sh
node tools/browser-smoke.js test/browser/taudplay-smoke.html
```

Engine conformance is verified against PCM dumps rendered by the real JVM
engine (`tsvm/devtests/webconf/`) over the corpus in `test/corpus/`:

```sh
node tools/render-taud.js test/corpus/WHEN.taud out.pcm
node tools/compare-pcm.js out.pcm reference.pcm
```

## Screenshots

The screenshots in this README (`Screenshot1..9.png`, the first doubling as
`microtone-worker/screenshot.png`, the site's preview image) and Microtone
Touch's (`microtone-touch-worker/screenshots/`) are generated, in headless
Chromium, from scenes in `microtone-worker/tools/shots/`:

```sh
cd microtone-worker
node tools/make-screenshots.js            # the tracker's nine (needs test/corpus/)
node tools/make-screenshots.js 4          # just one of them
node tools/make-screenshots.js touch      # Touch's six
node tools/make-screenshots.js social     # GitHub's social preview, Ko-fi's and itch.io's covers
node tools/make-screenshots.js --out /tmp/shots   # look before replacing
```

Shots with a song playing are taken in real time, so each run is the same scene
but not the same pixels: look before committing.

The `social` pictures, `social/github.png` (2:1), `social/kofi.png` (3:1) and
`social/itch.png` (630×500, doubled), are uploaded to those sites by hand and are
not committed.

## Online projects (server)

The File tab can keep a few working projects with a person's SceneID account.
microtone.cc is the Cloudflare Worker `microtone`: `microtone-worker/` and the
`core/` it links to are published as static files, and the Worker's code
(`server/worker.js`) runs only for a request no file matches — the API under
`/api/online`, handled by `server/online/`, which keeps the index in D1
(`migrations/`) and the bytes in R2. Its configuration is `wrangler.toml` at the
repository root, because the build deploys from there; its `[build]` step stages
the site into `build/microtone-worker`, which is what is uploaded, and the server
code and schema stay out of the published files through `.assetsignore`.
There are no R2 or D1 keys anywhere, because a binding is the permission.
Sign-in is [SceneID](https://id.scene.org/docs/) OAuth
(`server/online/sceneid.js`); its client id and secret are Worker secrets
(`npx wrangler secret put`) and live in `.dev.vars` beside `wrangler.toml`
locally — never in a committed file, since everything tracked here is public.
SceneID only sends people back to registered callbacks, so every origin that
signs in needs `<origin>/api/online/auth/callback` registered with SceneID.

The desktop app (`desktop-qt/`) signs in through the system's browser instead of a
pop-up (`server/online/desktop.js`): its sign-in runs on this site as usual, then
hands the app a one-time code through the app's `cc.microtone.desktop:` scheme,
which the app swaps — with a PKCE verifier only it holds — for an access token it
sends as `Authorization: Bearer`. The codes live in the `desktop_codes` table
(`migrations/0002_desktop_codes.sql`), so a deploy that adds it needs
`npx wrangler d1 migrations apply microtone-online --remote` once.

Wherever there is no API (a static server, `npm run serve`) the online section
simply does not appear. To run it locally — from the REPOSITORY ROOT, with a
test sign-in standing in for SceneID (or put `SCENEID_CLIENT_ID` and
`SCENEID_CLIENT_SECRET` in `.dev.vars` instead; `http://localhost:8788` is a
registered callback):

```sh
printf 'ONLINE_DEV_LOGIN=1\n' > .dev.vars
npx wrangler d1 migrations apply microtone-online --local
npx wrangler dev --port 8788    # http://localhost:8788/
```

`DELETE /api/online/account` (`server/online/account.js`) deletes a person's account and
everything with it, from the apps' **Delete account…**. A new table that names a
user must do so with `ON DELETE CASCADE`, and a new place that keeps something
of theirs must be emptied there; the privacy policy promises both.

`test/node/online-*.test.js` run the same server code under Node, against a
real SQLite loaded from `migrations/` and an in-memory R2.

## Regenerating taudplay

`src/taudplay/` is authored here; the standalone LGPL-3.0 repository is a
generated artefact carrying a verbatim copy of the engine. Rebuild it — and the
committed single-file worklet the non-module-worklet fallback loads — with:

```sh
node tools/make-taudplay.js [outDir]   # default ../../../microtone-taudplay (a sibling checkout)
```

The engine there is a copy of this one, so **re-run it after any engine
change** — otherwise the library and the tracker stop agreeing about what a
song sounds like. Its own suite (`test/taudplay/`) travels with it and asserts
exactly that.

## Layout

Paths in `microtone-worker/`, and the `core/` beside it:

| Path | Contents |
|---|---|
| `../core/engine/` | Taud engine port (worklet- and Node-safe, no imports outside itself) |
| `../core/format/` | .taud/.tsii/.tpif parser + serialiser (gzip/zstd via `core/vendor/`) |
| `../core/worklet/` | AudioWorkletProcessor + message protocol |
| `../core/audio/` | the live audio system (context lifecycle, snapshots) and offline rendering |
| `../core/tuning/` | the pitch tables every notation is drawn from |
| `src/taudplay/` | the standalone player library (see above) |
| `src/audio/` | stem, surround and mastering-analysis exports |
| `src/doc/` | canonical document model, invertible ops, undo, worklet sync |
| `src/ui/` | tracker application (vanilla ES modules, canvas + DOM) |
| `src/storage/` | OPFS virtual disk, import/export (the online projects client is `../core/storage/`) |
| `server/` | the microtone Worker: the online projects API (not published — `.assetsignore`) |
| `migrations/` | its D1 schema |
| `vendor/` | the import runtime and the compilers (see `vendor/VENDOR-VERSIONS.md`) |
| `test/corpus/` | .taud conformance/demo corpus (from the TSVM repo) |
| `test/fixtures/` | file formats built rather than committed (the .ims/.bnk pair) |
| `tools/` | Node CLIs: render, compare, inspect, worklet-bundle, taudplay, browser tests |

## Provenance

The engine began as a port of TSVM's Audio Adapter and is now the reference
implementation of the Taud engine, written in C (`core/engine/c/`) and run as
WebAssembly; it keeps the Kotlin-era function and field names (`applyTrackerRow`,
`triggerNote`, `resolveActiveEnvelopes`, …) so backports to
`tsvm/tsvm_core/src/net/torvald/tsvm/peripheral/AudioAdapter.kt` stay readable.
The specifications live in `microtone-worker/assets/`: `TAUD_FILE_FORMAT.md`,
`TAUD_ENGINE_SPEC.md`, `TAUD_NOTE_EFFECTS.md`, `TAUD_CONVERSION_NOTES.md` and,
for the soundfont library, `TAUD_SOUND_ARCHIVE.md`. Beside them, `TRACKER_QUIRKS.md`
collects what the old trackers really do with the modules made in them.

Two banks ship with the app so an import can sound without the user hunting for
one: `assets/GeneralUser-GS.tsar.gz` (GeneralUser GS as a sound archive, for New…, MIDI and Motif) and
`assets/STANDARD.BNK.gz` (the general AdLib instrument bank the Iyagi Music
Sound corpus resolves its patch names against, for `.ims`). Neither is used
unless an import asks for it.

## Contributing

Bug reports and suggestions are welcome on the
[issue tracker](https://github.com/Microtone-Project/Microtone.js/issues).

Code and documentation can be merged only once their author has agreed to the
[Contributor Licence Agreement](CLA.md) — once, for every contribution after,
by leaving its one sentence in a pull request's description (the template has
it). It is a licence, not a transfer: you keep your copyright, and everything
merged stays available under the GPL. What it adds is permission for the
maintainer — and nobody else — to offer your contribution under the proprietary
licence below too, only as part of the project and only in versions anyone can
already get under the GPL. Every contribution is asked for it, however small.

**Translations into a language other than English, songs, and changes to the
Motif fonts need no agreement**: they are never put under a proprietary licence.

## Licensing

Copyright (C) 2026-2027 CuriousTorvald

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.

The players — `taudplay`, [libtaudplay](https://github.com/Microtone-Project/taudplay-c)
and [Taudplay for Godot](https://github.com/Microtone-Project/taudplay-godot) —
are under the GNU Lesser General Public License, version 3 or later.

### The ready-made app and the website

Using Microtone at microtone.cc, Microtone Touch, or the desktop app as we
publish it comes with a short agreement about everything the GPL does not speak of: the price, updates,
refunds, online projects and the name. The app asks you to accept it once. It
takes away nothing the GPL gives you.

- [Microtone Desktop End User Licence Agreement](microtone-worker/assets/EULA_DESKTOP.md)
- [Microtone Web End User Licence Agreement](microtone-worker/assets/EULA_WEB.md)
- [Microtone Touch End User Licence Agreement](core/docs/EULA_TOUCH.md)

What personal data the apps and websites involve is in the
[Microtone Privacy Policy](https://microtone.cc/privacy)
([source](microtone-worker/assets/PRIVACY_POLICY.md)).

### Proprietary licence

Microtone and its players are also available under a **proprietary licence**,
for a product whose terms the GPL or the LGPL do not allow: a closed-source
application or game, a console title, a hardware instrument. Write to
**<microtone@curioustorvald.com>**. The free licences stay exactly as they are;
the proprietary one is offered beside them, never instead: it covers only code
already published here, with no proprietary-only edition and no exclusive deal.

A proprietary licence covers the code and its English text, and nothing else:

- **Languages other than English** are not included. A licensee receives the
  English language tables only; the other translations stay GPL.
- **Demo songs** are not included, the maintainer's own among them. Each keeps
  the terms recorded in `microtone-worker/assets/demo_projects/README.md`.
- **The Motif fonts** are not included: they are derived from Chivo Mono under
  the SIL Open Font License 1.1, which already lets you ship them in any
  product.
- **Third-party components** — the vendored libraries (`core/vendor/`,
  `microtone-worker/vendor/`), the bundled sound banks, the binaural filter set
  — are not the maintainer's to license, and keep their own licences.
