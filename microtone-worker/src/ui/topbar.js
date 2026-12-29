// The top bar's shape (item 510): one line or two, and what its two badges say.
//
// The bar has two forms, written out once in index.html and drawn by
// css/microtone.css off `data-rows` on the <header>:
//
//   data-rows="1"  one line, its groups two rows tall: small figures in a wide
//                  face, a caption under each
//   data-rows="2"  two lines of groups one row tall, for a narrow window: the
//                  transport comes down to a line of its own
//
// Which one is MEASURED, not a breakpoint: the words' lengths are the
// language's, the room is the window's over the UI scale (a media query sees
// neither). The bar is laid out as one line, whose springs take what is left
// over; with nothing left over it is too long, and becomes two. No node moves
// between the forms, so a press that causes the change (the first one starts
// the audio, and the badge grows) still lands on the button it began on.

/** Room the one-line form must leave each spring, in layout pixels: less than
 *  this and the groups read as one run. */
const SPRING_MIN = 6;

/** Write `text` into `el` only when it changed, and into the text node already
 *  there. WebKit (Safari, a GTK webview) drops a click whose pressed node left
 *  the document, and `textContent =` replaces the node under the pointer: a
 *  press on the audio badge starts the audio, which rewrites the badge. */
export function writeText(el, text) {
  if (el.textContent === text) return;
  const node = el.firstChild;
  if (node?.nodeType === 3 && !node.nextSibling) node.data = text;
  else el.textContent = text;
}

/**
 * Keep `bar` in the form that fits. Returns `refit()`, for a change of what
 * the bar says (a language, a badge); a change of its room (the window, the
 * fonts coming in) is heard here.
 */
export function startTopbar(bar) {
  const spring = bar.querySelector(".tb-spring");
  const refit = () => {
    // What a lamp's label takes up lit, for the stylesheet to keep free.
    for (const lamp of bar.querySelectorAll(".tb-lamp")) {
      if (lamp.dataset.text !== lamp.textContent) lamp.dataset.text = lamp.textContent;
    }
    bar.dataset.rows = "1";
    if (spring.offsetWidth < SPRING_MIN) bar.dataset.rows = "2";
  };
  window.addEventListener("resize", refit);
  document.fonts?.ready.then(refit);
  document.fonts?.addEventListener?.("loadingdone", refit);
  refit();
  return refit;
}

/** "48 kHz", "44.1 kHz". */
export function kiloHertz(rate) {
  return `${Math.round(rate / 10) / 100} kHz`;
}

/**
 * The audio badge: {on, lines, title}. The rate the sound leaves at, and under
 * it the native host's buffer, or that the browser plays it. `audio` is the
 * AudioSystem, or null before there is one; `t` the translator.
 */
export function audioBadge(audio, t) {
  const title = t("topbar.audioTitle");
  if (!audio?.running) return { on: false, lines: [t("topbar.audioOff"), ""], title };
  const frames = audio.usingNative ? audio.native.hello.bufferFrames : 0;
  const what = audio.usingNative ? audio.outputApi : t("topbar.webAudio");
  return {
    on: true,
    lines: [kiloHertz(audio.outputRate), frames ? t("topbar.audioSamples", { n: frames }) : what],
    title: `${title}\n${[`${audio.outputRate} Hz`, frames ? t("topbar.audioSamples", { n: frames }) : null, what].filter(Boolean).join(" · ")}`,
  };
}

/** The MIDI badge's word under its port: which of the two kinds of device is
 *  open, keyboards, a control surface, both, or neither. */
export function midiBadge({ keyboards, surface }, t) {
  const on = keyboards || surface;
  const key = keyboards && surface ? "topbar.midiBoth" : keyboards ? "topbar.midiKeyboard"
    : surface ? "topbar.midiSurface" : "topbar.midiNone";
  return { on, text: t(key) };
}
