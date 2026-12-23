// The Microtone Player (item 373) — the browser twin of TSVM's playtaud.js,
// grown into a page to LISTEN on: the song's own words (title, author,
// tuning, its message), its rows marching past the playhead, and a radio
// that goes on to another song when this one comes round again.
//
// This page is still the reference consumer of `src/taudplay/` (item 179): it
// drives the standalone player library, not the editor's AudioSystem. The
// only things it takes from the editor are its Document, to READ the file
// (src/player/songfacts.js, marching.js), and the cell painter.
//
// It stands alone (drop files, or `?load=`), and it is the Music Hub's player
// (`?embed=1`, framed by music.microtone.cc): there the Hub hands it songs by
// postMessage and is told what it is doing — see `embed` below.

import { TaudPlayer } from "../taudplay/index.js";
import { StreamDeck, rankSources, variantOf } from "../player/stream.js";
import { unpackView } from "../player/timeline.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../doc/document.js";
import { applyIcons, setIconLabel } from "./icons.js";
import { startControlEnhancer } from "./components/spinner.js";
import { holdBrowserZoom } from "./zoom.js";
import { loadCanvasFonts } from "./fonts.js";
import { songFacts, displayTempo, tempoOf } from "../player/songfacts.js";
import { RadioWatch, pickNext } from "../player/radio.js";
// Tempo matching is off for now (item 405, the user: after the fade-out the
// next song plays at its own tempo). With openEntry's block below, restore:
// import { matchScale, glideSeconds } from "../player/radio.js";
import { RowMarch } from "../player/marching.js";
import { LaneBars } from "../player/lanebars.js";

const $ = (id) => document.getElementById(id);
const EMBEDDED = document.documentElement.classList.contains("pl-embedded");
/** The Hub's bottom bar: one strip — the bar's own buttons, the title as a
 *  marquee, the lanes' levels. */
const inBar = () => document.documentElement.dataset.layout === "bar";

applyIcons(document); // vector transport symbols (item 107)
startControlEnhancer(); // …and the song chooser as a step-button group (item 156)
holdBrowserZoom(); // a pinch beside a fader is a stray finger, not a zoom

const player = new TaudPlayer();
let audioReady = false;

// ── two ways to play a song ──
// The engine (`player`) plays the file itself. The Music Hub also sends most
// songs as an audio file rendered beforehand, exactly as the radio plays them
// (src/player/prerender.js), and `stream` plays that: nothing to synthesise,
// and an <audio> element goes on behind a phone's lock screen, where Web Audio
// is put to sleep. `deck` is the one that has the current song; both answer the
// same questions, and the visualisers ask whichever it is.
//
// The engine still plays local files, a song opened with Radio off (it goes
// round for ever), and the other songs of a file that holds several.

/** The Hub's page has an <audio> of its own, which it starts inside the
 *  listener's tap: a phone allows a first sound nowhere else, and it need not
 *  wait for this page. This page then takes it over. */
function streamElement() {
  if (EMBEDDED) {
    try {
      const el = window.parent.document.getElementById("hubStream");
      if (el?.tagName === "AUDIO") return el;
    } catch { /* framed by another origin */ }
  }
  return new Audio();
}
const stream = new StreamDeck(streamElement());
let deck = player;
const onStream = () => deck === stream;

// ── "Open the tracker" — the way back out of index.html's phone redirect ──
// index.html bounces a phone UA to this page; `tracker=1` is the override it
// looks for, and it remembers the choice, so a false positive costs one tap
// once. The rest of the query string rides along, which is what lets a
// `?load=` link open the same song on the other side. The note is only for
// someone who was SENT here — otherwise this is simply a link to the tracker.
{
  const back = new URLSearchParams(location.search);
  back.set("tracker", "1");
  const href = "index.html?" + back.toString() + location.hash;
  $("trackerLink").href = href;
  $("trackerLink2").href = href;
  let redirected = false;
  try {
    redirected = sessionStorage.getItem("microtone-phone-redirect") === "1";
  } catch { /* private mode — then it was never set either */ }
  $("phoneNote").hidden = !redirected || EMBEDDED;
}

// The page's handle on the library, for the browser smoke test (and for anyone
// poking at it from the console) — the same idea as the editor's `__microtone`.
window.__taudplay = player;
window.__stream = stream;

// One init for everyone: a Play pressed while the worklet module is still
// being fetched must wait for that same init, not start a second one that
// returns before there is a node to send the play to.
let audioInit = null;
function initAudio() {
  audioInit ??= player.init().then(() => {
    audioReady = true;
    player.onSnapshot = onSnapshot;
    player.onLoaded = onLoaded;
  });
  return audioInit;
}
async function ensureAudio() {
  await initAudio();
  await player.resume();
  updateAudioBadge();
}

function updateAudioBadge() {
  const el = $("audioState");
  if (onStream()) {
    el.textContent = `recording (${/opus/i.test(stream.source?.type ?? "") ? "Opus" : "AAC"})`;
    el.classList.add("on");
    return;
  }
  if (player.running) {
    const rate = player.sampleRate;
    el.textContent = `audio on @ ${rate} Hz${rate !== 48000 ? " (resampled)" : ""}`;
    el.classList.add("on");
  }
}

// Resume-on-gesture: any key/pointer wakes the context.
for (const ev of ["pointerdown", "keydown"]) {
  window.addEventListener(ev, () => { if (audioReady) ensureAudio(); });
}

// ── the loading line (item 447) ──
// What a listener waits for before the first song shows, said where the song
// will be: the player itself (player.html shows that line before this module
// has even arrived), then the song's file — or why it did not come. Once a
// song is up, the next one is fetched behind it and nothing is said.

function showLoading(text, { failed = false } = {}) {
  document.documentElement.classList.remove("pl-booting");
  const el = $("loading");
  el.textContent = text;
  el.classList.toggle("failed", failed);
  el.hidden = !text;
}

// ── the songs ──
// An entry is one file: its bytes, the parsed file the library plays, the
// editor's Document the page reads, and the facts read from it. Standalone,
// the queue is every file dropped here; embedded, it is what the Hub sent —
// the song playing and the one it has lined up next.
//
// A song that came with a rendering has no bytes: its Document and facts are
// read from the view file (src/player/timeline.js: the song without its
// samples, and what it looks like at every moment), and are null until that
// is here. `fullEntry` fetches the file itself, should the engine be needed.

let serial = 0;
const queue = [];        // standalone: every file loaded, in order
let current = null;      // the entry playing (or loaded)
let upcoming = null;     // embedded: the Hub's next song, fetched ahead
const recent = [];       // ids played lately, so the radio does not repeat itself
const history = [];      // the entries played before this one, latest last (Previous)
const HISTORY_MAX = 20;
let playedSec = 0;       // how long the song has played since it opened or was sent back to its top

function makeEntry(name, bytes, extra = {}) {
  const parsed = parseTaud(bytes);
  if (parsed.kind !== "taud") throw new Error(`.${parsed.kind} has no song to play — a full .taud is needed`);
  const doc = new Document(parsed);
  return { id: extra.id ?? `local-${++serial}`, name, bytes, parsed, doc, facts: songFacts(doc, 0), hub: extra.hub ?? null };
}

const fileNameOf = (url) => decodeURIComponent(new URL(url, location.href).pathname.split("/").pop() || "song.taud");

/** A song with a rendering: `{id, url, stream: {view, sources, binaural?},
 *  title, author, art}` as the Hub describes it. Its view is on the way. */
function streamEntry({ id, url, stream: s, title = "", author = "", art = null }) {
  const entry = { id, name: fileNameOf(url), url, stream: s, title, author, art,
    bytes: null, parsed: null, doc: null, facts: null, timeline: null, view: null, blob: undefined, hub: null };
  viewOf(entry).catch(() => {}); // met where it is awaited
  return entry;
}

/** The entry's view, fetched once — or again, when that failed. */
function viewOf(entry) {
  entry.view ??= loadView(entry).catch((e) => { entry.view = null; throw e; });
  return entry.view;
}

/** Fetch and read an entry's view. A network that is down is asked again: the
 *  sound may well be playing on from what had already come. */
async function loadView(entry) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
    // A network can also just say nothing: give up on this request after a
    // while, or when a new network is there, and ask again.
    let resp = null, bytes = null;
    const stop = new AbortController(), give = () => stop.abort();
    const timer = setTimeout(give, 20000);
    addEventListener("online", give);
    try {
      resp = await fetch(new URL(entry.stream.view, location.href), { credentials: "same-origin", signal: stop.signal });
      if (resp.ok) bytes = new Uint8Array(await resp.arrayBuffer());
    } catch { /* offline, or cut off */ }
    clearTimeout(timer);
    removeEventListener("online", give);
    if (bytes) {
      const { score, timeline } = unpackView(bytes);
      entry.timeline = timeline;
      if (entry.bytes) return; // the whole file overtook it, and says more
      entry.parsed = parseTaud(score);
      entry.doc = new Document(entry.parsed);
      entry.facts = songFacts(entry.doc, 0);
      return;
    }
    if (resp && !resp.ok && resp.status < 500) throw new Error(`${resp.status} ${resp.statusText}`.trim());
    if (entry !== current && entry !== upcoming) throw new Error("no longer wanted");
    await new Promise((done) => { setTimeout(done, wait); addEventListener("online", done, { once: true }); });
  }
}

/** The song's own file, for the engine. */
async function fullEntry(entry) {
  if (entry.bytes) return;
  entry.full ??= fetchEntry(entry.url, entry.id).then(({ bytes, parsed, doc, facts }) => Object.assign(entry, { bytes, parsed, doc, facts }));
  try { await entry.full; } catch (e) { entry.full = null; throw e; }
}

/** Give back the memory of a song fetched ahead. */
function dropBlob(entry) {
  if (entry?.blob) URL.revokeObjectURL(entry.blob.url);
  if (entry) entry.blob = undefined;
}

const watch = new RadioWatch();
let watchArmed = false;   // false between a load and the worklet's LOADED
let barStopSent = false;  // the worklet was asked to fade out and halt on the seam's bar line
let pendingPlay = null;   // what to do once the worklet says it has the song
let startedId = null;     // the entry a "started" was reported for

/**
 * Put `entry` on the player. `how` is "manual" (the listener chose it, or
 * the last song faded out: the song as written) or "radio" (the radio moved
 * on after a seam or an end). Both play the song at its own tempo for now:
 * the radio's tempo match (the outgoing song's tempo, gliding to its own) is
 * commented out below. `play` starts it.
 */
async function openEntry(entry, { how = "manual", play = false, back = false } = {}) {
  // const outTempo = how === "radio" && current
  //   ? tempoOf(player.bpm || current.facts.bpm, player.speed || current.facts.speed) * (player.tempoScale || 1)
  //   : 0;
  // Previous goes back through what was played; going back is not itself played.
  if (!back && current && current !== entry) {
    history.push(current);
    if (history.length > HISTORY_MAX) history.shift();
  }
  const last = current;
  current = entry;
  playedSec = 0;
  watchArmed = false;
  nextWanted = 0;
  if (audioReady) player.stop();
  if (entry.stream && !entry.engineOnly && $("radio").checked && openStream(entry, play)) {
    if (last !== entry) dropBlob(last);
    return;
  }
  await openEngine(entry, { play });
  if (last !== entry) dropBlob(last);
}

/** The engine takes `entry`, fetching its file first if only the rendering is here. */
async function openEngine(entry, { play = false, songIndex = 0 } = {}) {
  stream.close();
  deck = player;
  initAudio().catch(() => {}); // the worklet beside the file, not after it
  if (!entry.bytes) {
    if (!entry.facts) showLoading("Loading song…");
    await fullEntry(entry);
    if (current !== entry || deck !== player) return; // another was asked for meanwhile
  }
  await player.load(entry.bytes);
  // if (how === "radio" && outTempo > 0) {
  //   const f = entry.facts;
  //   player.setTempoScale(matchScale(outTempo, f.tempo));
  //   player.setTempoScale(1, glideSeconds(f.bpm, f.speed, f.rowsPerBar));
  // } else {
  player.setTempoScale(1);
  // }
  pendingPlay = play;
  if (songIndex) player.selectSong(songIndex);
  showSong(entry, songIndex);
  remember(entry.id);
  // Not awaited: a context that has had no gesture yet may sit suspended
  // until one comes, and the Hub should hear what was loaded meanwhile.
  if (play) ensureAudio().catch(() => {});
  embed.post("loaded", { id: entry.id, facts: entry.facts });
  if (EMBEDDED) embed.post("wantNext", { id: entry.id });
}

/**
 * The rendering of `entry` plays. The sound first, before anything is waited
 * for (this may be the one moment the browser allows it, and a phone behind
 * its lock screen gives the next song no other); the picture joins it where
 * it is, whenever the view arrives. False when nothing in it can play here.
 */
function openStream(entry, play) {
  if (!stream.open(entry.id, entry.stream, { play, binaural: $("binaural").checked, blob: entry.blob })) return false;
  deck = stream;
  stream.setVolume(volume());
  updateAudioBadge();
  remember(entry.id);
  if (EMBEDDED) embed.post("wantNext", { id: entry.id });
  const arrived = () => {
    if (current !== entry || !onStream()) return;
    stream.timeline = entry.timeline;
    showSong(entry);
    embed.post("loaded", { id: entry.id, facts: entry.facts });
  };
  if (entry.timeline) arrived();
  else {
    showNames(entry);
    $("visualiser").hidden = true;
    viewOf(entry).then(arrived, (err) => {
      if (current === entry && onStream()) showLoading(`The song's rows could not be loaded (${err.message ?? err}).`, { failed: true });
    });
  }
  showOnLockScreen(entry);
  return true;
}

stream.onStarted = (id) => {
  if (startedId === id) return;
  startedId = id;
  embed.post("started", { id });
};
stream.onEnded = () => {
  const entry = current;
  if (!entry?.timeline?.loops || $("radio").checked) { seam(entry?.timeline?.ending === "seam" ? "seam" : "end"); return; }
  // Radio was turned off while it played: the song goes round again. The
  // engine does that as it is written, and has had the time to get ready; a
  // locked phone would give it no sound, so there the recording starts over.
  if (entry.bytes && audioReady && player.running && !document.hidden) openEngine(entry, { play: true }).catch(engineFailed);
  else stream.play();
};
stream.onFailed = ({ play }) => {
  if (current) openEngine(current, { play }).catch(engineFailed);
};
stream.onChange = () => {
  embed.post("state", { playing: deck.playing, ...choices() });
  const ms = mediaSession();
  if (ms && onStream()) ms.playbackState = stream.playing ? "playing" : "paused";
};
function engineFailed(err) {
  showLoading(`The song could not be loaded (${err.message ?? err}).`, { failed: true });
  embed.post("error", { id: current?.id ?? null, message: String(err.message ?? err) });
}

/** What the listener has set that decides how the next song starts. */
const choices = () => ({ radio: $("radio").checked, binaural: $("binaural").checked });

/** The radio's next song, whole, once this one has all arrived (or is in its
 *  last minute): a tunnel at the seam is then no silence. */
const AHEAD_RETRY_MS = 10000; // this is called several times a second
async function fetchAhead() {
  const next = upcoming;
  if (!next?.stream || next.blob !== undefined || !onStream() || !stream.playing || !$("radio").checked) return;
  if (navigator.connection?.saveData || performance.now() < (next.blobAfter ?? 0)) return;
  const left = stream.timeline ? stream.timeline.seconds - stream.time : Infinity;
  if (!stream.complete && left > 60) return;
  const source = rankSources(stream.audio, variantOf(next.stream, $("binaural").checked))[0];
  if (!source) return;
  next.blob = null; // under way
  try {
    const resp = await fetch(new URL(source.src, location.href), { credentials: "same-origin" });
    if (!resp.ok) return;
    const data = await resp.blob();
    if (next === upcoming) next.blob = { url: URL.createObjectURL(data), type: source.type };
  } catch { next.blob = undefined; next.blobAfter = performance.now() + AHEAD_RETRY_MS; }
}

// ── the lock screen ──

const mediaSession = () => (stream.audio.ownerDocument.defaultView ?? window).navigator.mediaSession ?? null;
function showOnLockScreen(entry) {
  const ms = mediaSession();
  if (!ms) return;
  const Meta = (stream.audio.ownerDocument.defaultView ?? window).MediaMetadata;
  if (Meta) {
    ms.metadata = new Meta({
      title: entry.facts?.title || entry.title || entry.name,
      artist: entry.facts?.author || entry.author || "",
      artwork: entry.art ? [{ src: new URL(entry.art, location.href).href, sizes: "1200x630", type: "image/png" }] : [],
    });
  }
  const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* not one this browser has */ } };
  on("play", () => { if (onStream()) stream.play(); else if (!player.playing) togglePlay(); });
  on("pause", () => { if (onStream()) stream.audio.pause(); else if (player.playing) togglePlay(); });
  on("previoustrack", skipPrev);
  on("nexttrack", skipNext);
  on("seekto", (d) => { if (onStream() && Number.isFinite(d.seekTime)) stream.seek(d.seekTime); });
}

function remember(id) {
  const i = recent.indexOf(id);
  if (i >= 0) recent.splice(i, 1);
  recent.push(id);
  while (recent.length > Math.max(1, Math.floor(queue.length / 2))) recent.shift();
}

/** Start watching the song from its top, bars counted in its own rows. */
function rewatch(firstCue = 0) {
  watch.reset(firstCue, current?.facts.rowsPerBar);
  barStopSent = false;
}

/** The worklet has the song: play it if asked to, and start watching. */
function onLoaded() {
  rewatch(0);
  watchArmed = true;
  if (pendingPlay) {
    pendingPlay = false;
    player.play();
  }
  refreshBinaural();
}

/** Every snapshot (≈60 Hz, also in a background tab): the radio's clock. */
function onSnapshot() {
  if (!watchArmed || !current || onStream()) return;
  march.heard(player.cue);
  if (player.playing) playedSec += player.span;
  if (player.playing && startedId !== current.id) {
    startedId = current.id;
    embed.post("started", { id: current.id });
  }
  const ev = watch.observe({
    cue: player.cue, row: player.row, playing: player.playing, dt: player.span, level: player.level,
  });
  if ((ev === "loop" || ev === "out" || ev === "fade") && player.playing && !$("radio").checked) {
    // Radio off: the song plays as it was written — round and round.
    rewatch(player.cue);
  } else {
    if (watch.armed && !barStopSent) {
      // The song has come round after its 170 s: the worklet fades it out
      // over the bars from here and halts on the last one's line, to the
      // sample, and the watch reads the halt as the seam.
      barStopSent = true;
      player.stopAtBarLine(watch.rowsPerBar, { bars: watch.outro, fade: true });
    }
    if (ev === "seam" || ev === "fade" || ev === "end") seam(ev);
  }
  if (ev) embed.post("state", { playing: player.playing, event: ev });
}

/** The song is over: it came round after its 170 s and the radio faded it
 *  out over four bars ("seam"), it faded out by itself ("fade": the next
 *  song is not matched to a silence), or it stopped ("end"). */
function seam(ev) {
  const next = nextEntry();
  watchArmed = false;
  if (next) {
    openEntry(next, { how: ev === "fade" ? "manual" : "radio", play: true }).then(() => {
      if (EMBEDDED) embed.post("changed", { id: next.id });
      upcoming = null;
    });
    return;
  }
  if (!onStream()) player.stop();
  embed.post("ended", { id: current?.id ?? null });
  paintQueue();
  // The Hub's radio goes on: its next song did not come in time (no network
  // when it was asked for, most likely), so it plays when it does.
  if (EMBEDDED && $("radio").checked) nextWanted = NEXT_TRIES;
}

/** Asks left for the song the radio is waiting on; 0 when it is not. */
let nextWanted = 0;
const NEXT_TRIES = 40;
let asked = 0;
function askForNext() {
  if (!nextWanted || ++asked % 5) return; // called once a second
  nextWanted--;
  embed.post("wantNext", { id: current?.id ?? null, now: true });
}
/** The Hub's next song is here: play it now if the radio is waiting for it. */
function lineUp(entry) {
  if (upcoming !== entry) dropBlob(upcoming);
  upcoming = entry;
  if (entry && nextWanted) {
    nextWanted = 0;
    openEntry(entry, { play: true }).then(() => { embed.post("changed", { id: entry.id }); });
    upcoming = null;
  }
}

/** What the radio plays next: the Hub's choice, or a random file of the
 *  queue — never the one playing unless it is the only one there is, which
 *  makes a single song end rather than loop. */
function nextEntry() {
  if (!$("radio").checked && !EMBEDDED) return null;
  if (EMBEDDED) return upcoming;
  if (queue.length < 2) return null;
  return pickNext(queue, current?.id, recent);
}

// ── showing a song ──

const march = new RowMarch($("meters"));
const bars = new LaneBars($("meters"));

/** The bar's levels: the march's lanes, and a width for as many as there are. */
function setBarLanes() {
  bars.setLanes(march.lanes);
  $("visualiser").style.setProperty("--pl-lanes", String(march.lanes.length));
}

// ── the bar's title and author: a marquee when they do not fit ──
// Each holds its text twice (the second copy for the eye only); when the
// first copy is wider than the box, the pair scrolls by one copy and a gap,
// so the loop has no seam. Measured on a new song, a layout change, a resize
// and a font arriving — never from the frame loop.

const MQ_SPEED = 40;   // px per second
const MQ_HOLD = 0.12;  // of each loop, still at the start
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function setMarqueeText(el, text) {
  const a = document.createElement("span");
  a.className = "mq-t";
  a.textContent = text;
  const b = a.cloneNode(true);
  b.classList.add("mq-copy");
  b.setAttribute("aria-hidden", "true");
  const wrap = document.createElement("span");
  wrap.className = "mq";
  wrap.append(a, b);
  el.replaceChildren(wrap);
  fitMarquee(el);
}

function fitMarquee(el) {
  el.classList.remove("mq-on");
  const t = el.querySelector(".mq-t");
  if (!t || !inBar() || el.hidden || reducedMotion.matches) return;
  if (t.getBoundingClientRect().width <= el.clientWidth + 0.5) return;
  el.classList.add("mq-on");
  const copy = el.querySelector(".mq-copy");
  const shift = copy.getBoundingClientRect().left - t.getBoundingClientRect().left;
  el.style.setProperty("--mq-shift", `${-shift.toFixed(1)}px`);
  el.style.setProperty("--mq-dur", `${(shift / MQ_SPEED / (1 - MQ_HOLD)).toFixed(2)}s`);
}

const marquees = [$("nowTitle"), $("nowAuthor")];
const fitMarquees = () => marquees.forEach(fitMarquee);
new ResizeObserver(fitMarquees).observe($("now"));
document.fonts?.addEventListener?.("loadingdone", fitMarquees);
reducedMotion.addEventListener?.("change", fitMarquees);

/** The song's title and author, which may be all there is to show yet. */
function showNames(entry) {
  const title = entry.facts?.title || entry.title || entry.name, author = entry.facts?.author || entry.author || "";
  showLoading("");
  $("now").hidden = false;
  $("nowAuthor").hidden = !author;
  setMarqueeText($("nowTitle"), title);
  setMarqueeText($("nowAuthor"), author ? `by ${author}` : "");
  $("transport").hidden = false;
  document.title = `${title} — Microtone Player`;
}

function showSong(entry, songIndex = 0) {
  const f = entry.facts;
  showNames(entry);
  const facts = $("nowFacts");
  facts.replaceChildren();
  const fact = (k, v, wide = false) => {
    if (v === "" || v == null) return;
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    const cell = document.createElement("div"); // dl > div groups a pair
    if (wide || v.length > 24) cell.className = "wide";
    cell.append(dt, dd);
    facts.append(cell);
  };
  fact("Tuning", f.tuning);
  fact("Tempo", String(displayTempo(f.tempo)));
  fact("Lanes", String(f.lanes));
  if (f.copyright) fact("©", f.copyright);
  if (f.songName && f.songName !== f.title) fact("Song", f.songName);
  const msg = f.message.trim();
  $("messageBox").hidden = msg === "";
  $("message").textContent = msg;

  const { songs, meta, fmtVer, is64Channel, ixmp } = entry.parsed;
  const sel = $("song");
  sel.innerHTML = "";
  songs.forEach((song, i) => {
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = `${i}: ${meta?.songMeta?.[i]?.name || `song ${i}`} (${song.patterns.length} pats, ${song.bpm} BPM)`;
    sel.appendChild(opt);
  });
  sel.value = String(songIndex);
  $("song").closest("label").hidden = songs.length < 2;

  $("fileinfo").textContent =
    `${entry.name} — ${meta?.projectName ?? "untitled"} · ${songs.length} ${songs.length === 1 ? "song" : "songs"} · ` +
    `format v${fmtVer} · ${is64Channel ? 64 : 32} lanes` +
    (ixmp.length ? ` · Ixmp on ${ixmp.length} inst` : "");
  $("visualiser").hidden = false; // the other half of the landscape split
  $("nextSong").hidden = !EMBEDDED && queue.length < 2;
  if (songIndex) entry.facts = songFacts(entry.doc, songIndex);
  march.setSong(entry.doc, songIndex, entry.facts);
  setBarLanes();
  refreshBinaural();
  // iOS leaves an <audio>'s loudness to the phone's own buttons.
  $("vol").closest("label").hidden = onStream() && !volumeSettable;
  paintQueue();
}

function paintQueue() {
  const box = $("queueBox");
  box.hidden = EMBEDDED || queue.length < 2;
  if (box.hidden) return;
  const list = $("queue");
  list.replaceChildren(...queue.map((e) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pl-queue-item" + (e === current ? " current" : "");
    const t = document.createElement("span"); t.className = "pl-q-title"; t.textContent = e.facts?.title || e.title || e.name;
    const a = document.createElement("span"); a.className = "pl-q-meta";
    a.textContent = [e.facts?.author, e.facts?.tuning, e.facts ? `tempo ${displayTempo(e.facts.tempo)}` : ""].filter(Boolean).join(" · ");
    b.append(t, a);
    if (e === current) b.setAttribute("aria-current", "true");
    b.addEventListener("click", () => openEntry(e, { play: true }));
    li.append(b);
    return li;
  }));
}

/** #998.3: the head model is only meaningful for a surround song, so the
 *  control appears with one. On by default, as in the editor — a fold cannot
 *  render height, and this player is where someone LISTENS to a spatial song. */
function refreshBinaural() {
  $("binauralWrap").hidden = !current?.facts?.surround;
  player.setBinaural($("binaural").checked);
  if (onStream()) stream.setBinaural($("binaural").checked);
}
$("binaural").addEventListener("change", () => refreshBinaural());

// ── files ──

async function addFiles(files, { play = true } = {}) {
  let first = null;
  const errors = [];
  for (const file of files) {
    try {
      const e = makeEntry(file.name, new Uint8Array(await file.arrayBuffer()));
      queue.push(e);
      first ??= e;
    } catch (err) {
      errors.push(`${file.name}: ${err.message}`);
    }
  }
  if (errors.length) $("fileinfo").textContent = errors.join(" · ");
  if (first) await openEntry(first, { play });
}

async function loadBytes(name, bytes, extra = {}) {
  try {
    const e = makeEntry(name, bytes, extra);
    if (!EMBEDDED) queue.push(e);
    await openEntry(e, { play: false });
    await ensureAudio();
    return e;
  } catch (err) {
    showLoading("");
    $("fileinfo").textContent = `${err.message}`;
    return null;
  }
}

$("file").addEventListener("change", (e) => { if (e.target.files.length) addFiles([...e.target.files]); });
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("hover"); });
drop.addEventListener("dragleave", () => drop.classList.remove("hover"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("hover");
  if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});

$("song").addEventListener("change", (e) => {
  if (onStream() && current) {
    // The rendering is of the file's first song only.
    const play = stream.playing;
    current.engineOnly = true;
    openEngine(current, { play, songIndex: parseInt(e.target.value, 10) }).catch(engineFailed);
    return;
  }
  player.selectSong(parseInt(e.target.value, 10));
  if (current) {
    current.facts = songFacts(current.doc, parseInt(e.target.value, 10));
    march.setSong(current.doc, parseInt(e.target.value, 10), current.facts);
    setBarLanes();
  }
  rewatch(0);
  refreshBinaural(); // …and the next song may not be surround
});

$("play").addEventListener("click", async () => {
  // The redirect note has said its piece by the time you reach for Play, and on
  // a landscape phone it is a fifth of the half it sits in — so it goes, and
  // stays gone across a reload.
  $("phoneNote").hidden = true;
  try { sessionStorage.removeItem("microtone-phone-redirect"); } catch { /* private mode */ }
  if (onStream()) {
    if (stream.playing) stream.seek(0); else stream.play();
    return;
  }
  await ensureAudio();
  rewatch(0);
  watchArmed = !!current;
  player.play();
});
$("stopBtn").addEventListener("click", stopPlaying);
function stopPlaying() {
  nextWanted = 0;
  if (onStream()) { stream.stop(); return; }
  player.stop();
  watchArmed = false;
}
// A seek is the listener's move, not the song's: watch afresh from there.
$("prevCue").addEventListener("click", () => {
  if (onStream()) { stream.stepCue(-1); return; }
  player.seekCue(Math.max(0, player.cue - 1)); rewatch(Math.max(0, player.cue - 1));
});
$("nextCue").addEventListener("click", () => {
  if (onStream()) { stream.stepCue(1); return; }
  player.seekCue(player.cue + 1); rewatch(player.cue + 1);
});
// Radio off: the song goes on round, as written — even if it was fading out.
$("radio").addEventListener("change", () => {
  if ($("radio").checked || !current) return;
  if (onStream()) {
    // The rendering plays to its end; then the engine has the song, for as
    // long as it is wanted (stream.onEnded). Get it ready, inside this click.
    if (current.stream) {
      fullEntry(current).catch(() => {});
      ensureAudio().catch(() => {});
    }
    return;
  }
  if (barStopSent) player.stopAtBarLine(0);
  rewatch(player.cue);
});
function skipNext() {
  const next = EMBEDDED ? upcoming : pickNext(queue, current?.id, recent);
  if (!next) { if (EMBEDDED) embed.post("wantNext", { id: current?.id ?? null, now: true }); return; }
  openEntry(next, { play: true }).then(() => { if (EMBEDDED) embed.post("changed", { id: next.id }); upcoming = null; });
}
$("nextSong").addEventListener("click", skipNext);

/** Previous, as on any music player: a song that has played a few seconds
 *  goes back to its top; one that has only just begun gives way to the song
 *  before it (and the first one played simply starts again). */
const RESTART_SEC = 3;
function skipPrev() {
  const back = history.at(-1);
  if (!back || (onStream() ? stream.time : playedSec) > RESTART_SEC) {
    if (onStream()) { stream.seek(0); return; }
    player.seekCue(0);
    rewatch(0);
    playedSec = 0;
    return;
  }
  history.pop();
  openEntry(back, { play: true, back: true }).then(() => { if (EMBEDDED) embed.post("changed", { id: back.id }); });
}

async function togglePlay() {
  if (onStream()) { if (stream.playing) stopPlaying(); else stream.play(); return; }
  await ensureAudio();
  if (player.playing) { player.stop(); watchArmed = false; return; }
  rewatch(0);
  watchArmed = !!current;
  player.play();
}

$("barPrev").addEventListener("click", skipPrev);
$("barToggle").addEventListener("click", togglePlay);
$("barNext").addEventListener("click", skipNext);
const volume = () => parseInt($("vol").value, 10) / 255;
$("vol").addEventListener("input", () => { player.setVolume(volume()); stream.setVolume(volume()); });
const volumeSettable = (() => { const a = new Audio(); a.volume = 0.5; return a.volume === 0.5; })();

// ── cues and rows, or bars and beats (item 447) ──
// As the tracker's top bar: a click on the reading changes how it counts. The
// song says which it wants (the tracker saves that with it); once a listener
// has chosen, their choice holds for every song, on this browser.

const BEATS_KEY = "microtone-player-beats";
let beatsChoice = null; // null: as the song says
try {
  const v = localStorage.getItem(BEATS_KEY);
  if (v === "1" || v === "0") beatsChoice = v === "1";
} catch { /* private mode */ }
const countsBeats = () => beatsChoice ?? march.position?.countsBeats ?? false;
$("posWhere").addEventListener("click", () => {
  beatsChoice = !countsBeats();
  try { localStorage.setItem(BEATS_KEY, beatsChoice ? "1" : "0"); } catch { /* private mode */ }
});

// ── the frame loop: the march and the readouts ──

const shown = new Map();
function showText(id, s) {
  if (shown.get(id) === s) return; // a textContent write costs a layout even when equal
  shown.set(id, s);
  $(id).textContent = s;
}

let shownBar = null;      // the layout the canvas was last painted for
let shownPlaying = null;  // what the bar's play/stop button shows
let shownWaiting = false; // "Waiting for the network…" is up

function frame(now) {
  if (onStream()) {
    stream.tick();
    if (stream.waiting !== shownWaiting && current?.timeline) {
      shownWaiting = stream.waiting;
      showLoading(shownWaiting ? "Waiting for the network…" : "");
    }
  } else shownWaiting = false;
  const bar = inBar();
  if (bar !== shownBar) { shownBar = bar; march.lastPaintKey = ""; bars.lastPaintKey = ""; }
  if (!$("visualiser").hidden) {
    if (bar) bars.frame(deck); else march.frame(deck, now);
  }
  if (deck.playing !== shownPlaying) {
    shownPlaying = deck.playing;
    const btn = $("barToggle"), word = shownPlaying ? "Stop" : "Play";
    setIconLabel(btn, shownPlaying ? "stop" : "play");
    btn.title = word;
    btn.setAttribute("aria-label", word);
  }
  if (march.position) {
    const [cueLabel, cue, rowLabel, row] = march.position.read(deck.cue, deck.row, countsBeats());
    showText("cueLabel", cueLabel);
    showText("cue", cue);
    showText("rowLabel", rowLabel);
    showText("rowIdx", row);
  }
  showText("bpm", deck.bpm ? String(deck.bpm) : "—");
  showText("speed", deck.speed ? String(deck.speed) : "—");
  const scale = deck.tempoScale || 1;
  const t = deck.bpm && deck.speed ? displayTempo(tempoOf(deck.bpm, deck.speed) * scale) : null;
  showText("tempo", t === null ? "—" : String(t) + (Math.abs(scale - 1) > 0.002 ? ` (${scale >= 1 ? "+" : "−"}${Math.abs((scale - 1) * 100).toFixed(1)}%)` : ""));
  requestAnimationFrame(frame);
}
// Canvas text never fetches a webfont itself; ask for the faces it draws in.
loadCanvasFonts([10, 12, 14, 16], () => { march.lastPaintKey = ""; });
requestAnimationFrame(frame);

// Once a second, seen or not: is the sound coming, may the next song be
// fetched, is the radio waiting for one? (Behind a lock screen timers slow
// down, but the sound's own events go on, and check there too.)
setInterval(() => { stream.check(); fetchAhead(); askForNext(); }, 1000);
stream.audio.addEventListener("timeupdate", fetchAhead);
/** The page is back in front of somebody, or the network is back. */
function wake() {
  stream.wake();
  // Web Audio put to sleep behind a lock screen does not wake by itself.
  if (!onStream() && audioReady && player.playing) player.resume().catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
window.addEventListener("pageshow", wake);
window.addEventListener("online", wake);

// ── embedded in the Music Hub ──
// The Hub frames this page and speaks to it by postMessage, both ways, in
// messages `{ mt: "player", cmd | ev, … }`. Only the frame's parent is
// listened to, and only from this page's own origin or the Hub's: the Hub
// serves a copy of this player beside itself (the same origin), and
// microtone.cc's copy may be framed by the Hub too.
//
//   in   load {url, id, autoplay}   the song to play now
//        next {url, id}             the one to follow it (fetched at once)
//          … both with {stream, title, author, art} when the song has a
//          rendering (streamEntry above); then the .taud stays where it is
//        play | stop | toggle
//        radio {on}
//        layout {layout: "bar" | "full"}
//        theme {theme}
//   out  ready {streams} (it can play renderings) · loaded {id, facts} ·
//        started {id} (the first sound: the Hub counts a play) · wantNext {id}
//        · changed {id} (the radio moved on) · ended {id} · state {playing,
//        event, radio, binaural} · size {height}

const HUB_ORIGINS = new Set(["https://music.microtone.cc", location.origin]);

const embed = {
  origin: null,
  post(ev, data = {}) {
    if (!EMBEDDED || window.parent === window) return;
    window.parent.postMessage({ mt: "player", ev, ...data }, this.origin ?? location.origin);
  },
};

async function fetchEntry(url, id) {
  // Same-origin credentials (fetch's default), not "omit": the Hub's console
  // serves its submissions behind HTTP sign-in, and an omitted credential is a
  // 401. The public Hub keeps no cookies, so this sends nothing there.
  const resp = await fetch(new URL(url, location.href), { credentials: "same-origin" });
  if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  return makeEntry(fileNameOf(url), bytes, { id });
}

let loadSerial = 0;
if (EMBEDDED) {
  window.addEventListener("message", async (e) => {
    if (e.source !== window.parent || !HUB_ORIGINS.has(e.origin)) return;
    const m = e.data;
    if (!m || m.mt !== "player") return;
    embed.origin = e.origin;
    try {
      switch (m.cmd) {
        case "load": {
          const mine = ++loadSerial;
          let entry;
          if (m.stream) entry = streamEntry(m);
          else {
            if (!current) showLoading("Loading song…");
            initAudio().catch(() => {}); // the worklet beside the file, not after it
            entry = await fetchEntry(m.url, m.id);
            if (mine !== loadSerial) break; // another was asked for meanwhile
          }
          lineUp(null);
          await openEntry(entry, { play: !!m.autoplay });
          break;
        }
        case "next":
          lineUp(m.stream ? streamEntry(m) : m.url ? await fetchEntry(m.url, m.id) : null);
          break;
        case "play":
          if (onStream()) { stream.play(); break; }
          await ensureAudio(); watchArmed = !!current; player.play(); break;
        case "stop": stopPlaying(); break;
        case "toggle": await togglePlay(); break;
        case "radio":
          $("radio").checked = !!m.on;
          $("radio").dispatchEvent(new Event("change"));
          break;
        case "layout":
          document.documentElement.dataset.layout = m.layout === "bar" ? "bar" : "full";
          fitMarquees();
          break;
        case "theme":
          if (["dark", "dim", "light"].includes(m.theme)) document.documentElement.dataset.theme = m.theme;
          break;
      }
    } catch (err) {
      if (!current) showLoading(`The song could not be loaded (${err.message ?? err}).`, { failed: true });
      embed.post("error", { id: m.id ?? null, message: String(err.message ?? err) });
    }
  });
  window.parent.postMessage({ mt: "player", ev: "ready", streams: true }, "*");
  // The bar's play button reports the state the Hub shows beside it.
  setInterval(() => embed.post("state", { playing: deck.playing, ...choices() }), 1000);
}

// ── ?load= bootstrap (demo links) ──
const bootParams = new URLSearchParams(location.search);
if (bootParams.has("load")) {
  const url = bootParams.get("load");
  showLoading("Loading song…");
  (async () => {
    // `&stream=` names the Hub's record of the song, which says whether there
    // is a rendering of it (/embed/<id> on another site's page).
    const song = bootParams.has("stream")
      ? await fetch(bootParams.get("stream")).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
    if (song?.stream) {
      const entry = streamEntry({ ...song, url, art: song.card ? `/cards/${song.id}.png` : null });
      queue.push(entry);
      await openEntry(entry, { play: false });
      return;
    }
    initAudio().catch(() => {});
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`.trim());
    await loadBytes(url.split("/").pop(), new Uint8Array(await resp.arrayBuffer()));
  })().catch((err) => {
    showLoading(`The song could not be loaded (${err.message}).`, { failed: true });
    console.error(`PLAYER: load failed ${err.message}`);
  });
} else {
  showLoading("");
}
